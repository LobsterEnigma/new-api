package controller

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type walletQuotaExpirationOverride struct {
	model.WalletQuotaExpiryPolicy
	NextExpiry int64  `json:"next_expiry,omitempty"`
	Username   string `json:"username"`
}

type walletQuotaExpirationSettings struct {
	DefaultDays int                             `json:"default_days"`
	Overrides   []walletQuotaExpirationOverride `json:"overrides"`
}

func businessPluginEnabled(id string) bool {
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[business.OptionKey]
	common.OptionMapRWMutex.RUnlock()
	registry, err := business.Parse(raw)
	return err == nil && registry.Enabled(id)
}

func walletQuotaExpirationAvailable(c *gin.Context) bool {
	if businessPluginEnabled(business.QuotaExpiration) {
		return true
	}
	common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Plugin is disabled"))
	return false
}

// readWalletQuotaExpirationSettings assembles the settings from active users.
// A deleted user's override can no longer apply and is dropped on the next save.
func readWalletQuotaExpirationSettings(c *gin.Context) {
	policies, err := model.GetWalletQuotaExpiryPolicies()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	settings := walletQuotaExpirationSettings{Overrides: make([]walletQuotaExpirationOverride, 0, len(policies))}
	userIDs := make([]int, 0, len(policies))
	for _, policy := range policies {
		if policy.UserID == 0 {
			settings.DefaultDays = policy.Days
			continue
		}
		userIDs = append(userIDs, policy.UserID)
	}
	if len(userIDs) != 0 {
		var users []model.User
		err = model.DB.WithContext(c.Request.Context()).Select("id", "username").
			Where("id IN ?", userIDs).Find(&users).Error
		if err != nil {
			common.ApiError(c, err)
			return
		}
		dates, err := model.NextWalletQuotaExpiries(userIDs)
		if err != nil {
			common.ApiErrorT(c, "Failed to load")
			return
		}
		usernames := make(map[int]string, len(users))
		for _, user := range users {
			usernames[user.Id] = user.Username
		}
		for _, policy := range policies {
			if username, ok := usernames[policy.UserID]; ok {
				settings.Overrides = append(settings.Overrides, walletQuotaExpirationOverride{
					WalletQuotaExpiryPolicy: policy,
					Username:                username,
					NextExpiry:              dates[policy.UserID],
				})
			}
		}
	}
	common.ApiSuccess(c, settings)
}

func GetWalletQuotaExpiration(c *gin.Context) {
	if !walletQuotaExpirationAvailable(c) {
		return
	}
	if _, ok := c.GetQuery("user_id"); !ok {
		readWalletQuotaExpirationSettings(c)
		return
	}
	userID, err := strconv.Atoi(c.Query("user_id"))
	afterTime, timeErr := strconv.ParseInt(c.DefaultQuery("after_time", "0"), 10, 64)
	afterID, idErr := strconv.Atoi(c.DefaultQuery("after_id", "0"))
	if err != nil || userID <= 0 || timeErr != nil || idErr != nil || afterTime < 0 || afterID < 0 || (afterTime == 0) != (afterID == 0) {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	rows, more, err := model.WalletQuotaExpirySchedule(userID, afterTime, afterID)
	if err != nil {
		common.ApiErrorT(c, "Failed to load")
		return
	}
	snapshot, err := model.GetWalletExpirySnapshot(userID)
	if err != nil {
		common.ApiErrorT(c, "Failed to load")
		return
	}
	common.ApiSuccess(c, gin.H{"snapshot": snapshot, "items": rows, "has_more": more, "now": common.GetTimestamp()})
}

func UpdateWalletQuotaExpiration(c *gin.Context) {
	if !walletQuotaExpirationAvailable(c) {
		return
	}
	var req struct {
		DefaultDays *int `json:"default_days"`
		Overrides   []struct {
			UserID int  `json:"user_id"`
			Days   *int `json:"days"`
		} `json:"overrides"`
	}
	body := http.MaxBytesReader(c.Writer, c.Request.Body, 64*1024)
	if err := common.DecodeJsonBody(body, &req); err != nil || req.DefaultDays == nil || req.Overrides == nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}

	policies := make([]model.WalletQuotaExpiryPolicy, 0, len(req.Overrides))
	for _, override := range req.Overrides {
		if override.Days == nil {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
		policies = append(policies, model.WalletQuotaExpiryPolicy{UserID: override.UserID, Days: *override.Days})
	}
	switch err := model.ReplaceWalletQuotaExpiryPolicies(*req.DefaultDays, policies); {
	case errors.Is(err, model.ErrInvalidWalletQuotaExpiryPolicy):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("User does not exist"))
	case err != nil:
		common.ApiError(c, err)
	default:
		readWalletQuotaExpirationSettings(c)
	}
}

func BackfillWalletQuotaExpiration(c *gin.Context) {
	if !walletQuotaExpirationAvailable(c) {
		return
	}
	var req struct {
		UserID int  `json:"user_id"`
		Days   *int `json:"days"`
	}
	if err := common.DecodeJsonBody(http.MaxBytesReader(c.Writer, c.Request.Body, 16*1024), &req); err != nil || req.Days == nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	results, err := model.BackfillWalletQuotaExpiry(req.UserID, *req.Days)
	if errors.Is(err, model.ErrInvalidTopUpQuota) {
		common.ApiErrorT(c, "Cannot verify a historical order. Set the balance expiry directly.")
		return
	}
	if errors.Is(err, model.ErrInvalidWalletQuotaExpiryPolicy) {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if err != nil {
		common.ApiErrorT(c, "Failed to apply expiry to historical top-ups")
		return
	}
	summary := struct {
		Users         int   `json:"users"`
		Orders        int   `json:"orders"`
		QuotaAssigned int64 `json:"quota_assigned"`
		QuotaExpired  int64 `json:"quota_expired"`
	}{Users: len(results)}
	for _, result := range results {
		summary.Orders += result.OrdersUpdated
		summary.QuotaAssigned += result.QuotaAssigned
		summary.QuotaExpired += result.QuotaExpired
	}
	common.ApiSuccess(c, summary)
}

func SetWalletBalanceExpiry(c *gin.Context) {
	if !walletQuotaExpirationAvailable(c) {
		return
	}
	var req model.BalanceExpiryRequest
	if err := common.DecodeJsonBody(http.MaxBytesReader(c.Writer, c.Request.Body, 4096), &req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	err := model.SetBalanceExpiry(req, c.GetInt("role"))
	finishWalletExpiryChange(c, err, "Set wallet balance expiry", "user.balance_expiry", model.AuditFields{"target_user_id": req.UserID, "quota": req.Amount, "expires_at": req.ExpiresAt})
}

func CancelWalletBalanceExpiry(c *gin.Context) {
	if !walletQuotaExpirationAvailable(c) {
		return
	}
	var req model.CancelWalletExpiryRequest
	if err := common.DecodeJsonBody(http.MaxBytesReader(c.Writer, c.Request.Body, 4096), &req); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	err := model.CancelWalletExpiry(req, c.GetInt("role"))
	if errors.Is(err, model.ErrInvalidWalletQuotaExpiryPolicy) {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	finishWalletExpiryChange(c, err, "Cancel wallet balance expiry", "user.cancel_balance_expiry", model.AuditFields{"target_user_id": req.UserID, "top_up_id": req.ID, "quota": req.Remaining, "expires_at": req.ExpiresAt})
}

func finishWalletExpiryChange(c *gin.Context, err error, message, action string, fields model.AuditFields) {
	switch {
	case errors.Is(err, model.ErrUserQuotaPermission):
		common.ApiErrorStatus(c, http.StatusForbidden, common.NewMessage("No permission to update users of same or higher permission level"))
	case errors.Is(err, model.ErrWalletExpiryChanged):
		common.ApiErrorT(c, "Balance or expiry changed. Refresh and try again.")
	case errors.Is(err, model.ErrInvalidWalletQuotaExpiryPolicy):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Choose a future expiry and an amount within the balance."))
	case errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorT(c, "User does not exist")
	case err != nil:
		common.ApiErrorT(c, "Failed to update settings")
	default:
		model.RecordOperationAuditLog(c.GetInt("id"), c.GetInt("role"), message, c.ClientIP(),
			action, fields, auditOperatorInfo(c), &model.AuditRequestInfo{
				Method: c.Request.Method, Route: c.FullPath(), Status: http.StatusOK, Success: true,
			}, c)
		markAuditLogged(c)
		common.ApiSuccess(c, true)
	}
}
