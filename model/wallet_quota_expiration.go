package model

import (
	"context"
	"errors"
	"math"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const MaxWalletQuotaExpiryDays = 36500

var ErrInvalidWalletQuotaExpiryPolicy = errors.New("invalid wallet quota expiry policy")

// UserID zero stores the default rule. A user row with Days zero explicitly
// opts that user out of the default rule.
type WalletQuotaExpiryPolicy struct {
	UserID int `gorm:"primaryKey;autoIncrement:false" json:"user_id"`
	Days   int `gorm:"not null" json:"days"`
}

// WalletQuotaExpiryReservation records the wallet amount held by one request
// so a failure refund can restore only the unexpired top-up credits it used.
type WalletQuotaExpiryReservation struct {
	ID      string `gorm:"primaryKey;type:varchar(64)"`
	UserID  int    `gorm:"index;not null"`
	Quota   int64  `gorm:"not null"`
	Created int64  `gorm:"bigint;not null"`
}

// WalletQuotaExpiryAllocation associates expiring top-up credits with a
// request-level wallet reservation.
type WalletQuotaExpiryAllocation struct {
	ID            int64  `gorm:"primaryKey"`
	ReservationID string `gorm:"type:varchar(64);index;not null"`
	UserID        int    `gorm:"index;not null"`
	TopUpID       int    `gorm:"index;not null"`
	Quota         int64  `gorm:"not null"`
	Created       int64  `gorm:"bigint;not null"`
}

func GetWalletQuotaExpiryPolicies() ([]WalletQuotaExpiryPolicy, error) {
	var policies []WalletQuotaExpiryPolicy
	err := DB.Order("user_id asc").Find(&policies).Error
	return policies, err
}

func ReplaceWalletQuotaExpiryPolicies(defaultDays int, overrides []WalletQuotaExpiryPolicy) error {
	if defaultDays < 0 || defaultDays > MaxWalletQuotaExpiryDays || len(overrides) > 500 {
		return ErrInvalidWalletQuotaExpiryPolicy
	}
	seen := make(map[int]struct{}, len(overrides))
	for _, policy := range overrides {
		if policy.UserID <= 0 || policy.Days < 0 || policy.Days > MaxWalletQuotaExpiryDays {
			return ErrInvalidWalletQuotaExpiryPolicy
		}
		if _, ok := seen[policy.UserID]; ok {
			return ErrInvalidWalletQuotaExpiryPolicy
		}
		seen[policy.UserID] = struct{}{}
	}

	return DB.Transaction(func(tx *gorm.DB) error {
		if len(overrides) > 0 {
			ids := make([]int, 0, len(overrides))
			for _, policy := range overrides {
				ids = append(ids, policy.UserID)
			}
			var count int64
			if err := tx.Model(&User{}).Where("id IN ?", ids).Count(&count).Error; err != nil {
				return err
			}
			if count != int64(len(ids)) {
				return gorm.ErrRecordNotFound
			}
		}
		global := WalletQuotaExpiryPolicy{Days: defaultDays}
		if err := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "user_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"days"}),
		}).Create(&global).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id <> 0").Delete(&WalletQuotaExpiryPolicy{}).Error; err != nil {
			return err
		}
		if len(overrides) == 0 {
			return nil
		}
		return tx.Create(&overrides).Error
	})
}

// A manual lot shares the existing expiry, debit and refund ledger. It has
// no payment, cannot be fulfilled, and is excluded from order history.
const manualBalanceStatus = "balance_expiry"

// Distinguish a cancelled expiry from an undated historical payment (zero)
// and from expired credit, which cannot be refunded.
const cancelledWalletExpiry int64 = -1

var ErrWalletExpiryChanged = errors.New("wallet balance or expiry changed")

type WalletExpirySnapshot struct {
	Balance  int `json:"balance"`
	Revision int `json:"revision"`
}

func walletExpirySnapshot(tx *gorm.DB, userID, balance int) (WalletExpirySnapshot, error) {
	snapshot := WalletExpirySnapshot{Balance: balance}
	// Cancellation changes the schedule without adding an order or changing the balance.
	err := tx.Model(&TopUp{}).Where("user_id = ? AND status IN ?", userID, []string{common.TopUpStatusSuccess, manualBalanceStatus}).
		Select("COALESCE(MAX(id), 0) + COUNT(CASE WHEN quota_expires_at = ? THEN 1 END)", cancelledWalletExpiry).Scan(&snapshot.Revision).Error
	return snapshot, err
}

func GetWalletExpirySnapshot(userID int) (WalletExpirySnapshot, error) {
	var user User
	if err := DB.Select("id", "quota").First(&user, userID).Error; err != nil {
		return WalletExpirySnapshot{}, err
	}
	return walletExpirySnapshot(DB, userID, user.Quota)
}

type BalanceExpiryRequest struct {
	UserID    int                   `json:"user_id"`
	Amount    int                   `json:"amount"`
	ExpiresAt int64                 `json:"expires_at"`
	Expected  *WalletExpirySnapshot `json:"expected"`
}

func SetBalanceExpiry(req BalanceExpiryRequest, operatorRole int) error {
	if req.UserID <= 0 || req.Amount <= 0 || req.Amount > common.MaxWalletQuota || req.Expected == nil || req.Amount > req.Expected.Balance {
		return ErrInvalidWalletQuotaExpiryPolicy
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		var user User
		if err := lockForUpdate(tx).Select("id", "quota", "role", "wallet_quota_expiry_tracked").First(&user, req.UserID).Error; err != nil {
			return err
		}
		if operatorRole < common.RoleAdminUser || (operatorRole != common.RoleRootUser && operatorRole <= user.Role) {
			return ErrUserQuotaPermission
		}
		now := common.GetTimestamp()
		if req.ExpiresAt <= now || req.ExpiresAt > now+int64(MaxWalletQuotaExpiryDays)*86400 {
			return ErrInvalidWalletQuotaExpiryPolicy
		}
		snapshot, err := walletExpirySnapshot(tx, user.Id, user.Quota)
		if err != nil {
			return err
		}
		if snapshot != *req.Expected {
			return ErrWalletExpiryChanged
		}
		// Never extend credit already due for removal while the expiry worker catches up.
		var due int64
		if err := tx.Model(&TopUp{}).Where("user_id = ? AND quota_remaining > 0 AND quota_expires_at > 0 AND quota_expires_at <= ?", user.Id, now).Count(&due).Error; err != nil {
			return err
		}
		if due > 0 {
			return ErrWalletExpiryChanged
		}
		// Allocate unscheduled funds first, then move the earliest expiring credit.
		// Never change the wallet total, payment amounts or outstanding reservations.
		if err := reconcileWalletLotsWithBalanceTx(tx, user.Id, int64(user.Quota-req.Amount)); err != nil {
			return err
		}
		lot := TopUp{
			UserId: user.Id, Status: manualBalanceStatus,
			TradeNo:    "balance-expiry-" + common.GetRandomString(32),
			CreateTime: now, QuotaExpiresAt: req.ExpiresAt, QuotaRemaining: int64(req.Amount),
		}
		if err := tx.Create(&lot).Error; err != nil {
			return err
		}
		if !user.WalletQuotaExpiryTracked {
			return tx.Model(&user).Update("wallet_quota_expiry_tracked", true).Error
		}
		return nil
	})
	if err == nil {
		markWalletQuotaExpiryCache(req.UserID, true)
	}
	return err
}

type CancelWalletExpiryRequest struct {
	UserID    int   `json:"user_id"`
	ID        int   `json:"id"`
	Remaining int64 `json:"quota_remaining"`
	ExpiresAt int64 `json:"quota_expires_at"`
}

func CancelWalletExpiry(req CancelWalletExpiryRequest, operatorRole int) error {
	if req.UserID <= 0 || req.ID <= 0 || req.Remaining <= 0 || req.ExpiresAt <= 0 {
		return ErrInvalidWalletQuotaExpiryPolicy
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		var user User
		if err := lockForUpdate(tx).Select("id", "role").First(&user, req.UserID).Error; err != nil {
			return err
		}
		if operatorRole < common.RoleAdminUser || (operatorRole != common.RoleRootUser && operatorRole <= user.Role) {
			return ErrUserQuotaPermission
		}
		result := tx.Model(&TopUp{}).
			Where("user_id = ? AND id = ? AND status IN ?", user.Id, req.ID, []string{common.TopUpStatusSuccess, manualBalanceStatus}).
			Where("quota_remaining = ? AND quota_expires_at = ? AND quota_expires_at > ?", req.Remaining, req.ExpiresAt, common.GetTimestamp()).
			Updates(map[string]any{"quota_expires_at": cancelledWalletExpiry, "quota_remaining": 0})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrWalletExpiryChanged
		}
		return nil
	})
}

// Only unspent, scheduled credits belong in the expiry view. Reading this
// view never runs the expiry task or recalculates dates from today's policy.
func scheduledWalletCredits(userIDs []int) *gorm.DB {
	return DB.Model(&TopUp{}).Where("user_id IN ? AND status IN ? AND quota_expires_at > 0 AND quota_remaining > 0", userIDs, []string{common.TopUpStatusSuccess, manualBalanceStatus})
}

func NextWalletQuotaExpiries(userIDs []int) (map[int]int64, error) {
	var rows []struct {
		UserID     int
		NextExpiry int64
	}
	err := scheduledWalletCredits(userIDs).Select("user_id, MIN(quota_expires_at) AS next_expiry").Group("user_id").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	dates := make(map[int]int64, len(rows))
	for _, row := range rows {
		dates[row.UserID] = row.NextExpiry
	}
	return dates, nil
}

type WalletQuotaExpiryEntry struct {
	Status         string `json:"-"`
	Manual         bool   `json:"manual,omitempty" gorm:"-"`
	ID             int    `json:"id"`
	TradeNo        string `json:"trade_no"`
	CompleteTime   int64  `json:"complete_time"`
	QuotaExpiresAt int64  `json:"quota_expires_at"`
	QuotaRemaining int64  `json:"quota_remaining"`
}

const WalletExpiryPageSize = 20

func WalletQuotaExpirySchedule(userID int, afterTime int64, afterID int) ([]WalletQuotaExpiryEntry, bool, error) {
	query := scheduledWalletCredits([]int{userID})
	if afterTime > 0 {
		query = query.Where("(quota_expires_at > ? OR (quota_expires_at = ? AND id > ?))", afterTime, afterTime, afterID)
	}
	rows := make([]WalletQuotaExpiryEntry, 0)
	err := query.Select("id, status, trade_no, complete_time, quota_expires_at, quota_remaining").
		Order("quota_expires_at asc, id asc").Limit(WalletExpiryPageSize + 1).Scan(&rows).Error
	if err != nil {
		return nil, false, err
	}
	for i := range rows {
		if rows[i].Status == manualBalanceStatus {
			rows[i].Manual = true
			rows[i].TradeNo = ""
		}
	}
	if len(rows) > WalletExpiryPageSize {
		return rows[:WalletExpiryPageSize], true, nil
	}
	return rows, false, nil
}

type WalletQuotaExpiryBackfillResult struct {
	UserID        int   `json:"user_id"`
	OrdersUpdated int   `json:"orders_updated"`
	QuotaAssigned int64 `json:"quota_assigned"`
	QuotaExpired  int64 `json:"quota_expired"`
}

// Subscription purchases also have payment-history rows, but never credited the wallet.
func historicalWalletOrders(tx *gorm.DB) *gorm.DB {
	subscriptions := tx.Model(&SubscriptionOrder{}).Select("trade_no").Where("trade_no IS NOT NULL")
	return tx.Model(&TopUp{}).Where("status = ? AND complete_time > 0 AND quota_expires_at = 0", common.TopUpStatusSuccess).Where("trade_no NOT IN (?)", subscriptions)
}

// BackfillWalletQuotaExpiry applies a manually selected validity period to
// successful historical top-ups that do not yet have an expiry. For each
// wallet, its current balance is assigned to the newest eligible top-ups
// first, matching the order in which expiring credits are consumed.
func BackfillWalletQuotaExpiry(userID, days int) ([]WalletQuotaExpiryBackfillResult, error) {
	if userID < 0 || days <= 0 || days > MaxWalletQuotaExpiryDays {
		return nil, ErrInvalidWalletQuotaExpiryPolicy
	}
	var userIDs []int
	query := historicalWalletOrders(DB).Distinct("user_id")
	if userID > 0 {
		query = query.Where("user_id = ?", userID)
	} else {
		query = query.Order("user_id asc")
	}
	if err := query.Pluck("user_id", &userIDs).Error; err != nil {
		return nil, err
	}
	results := make([]WalletQuotaExpiryBackfillResult, 0, len(userIDs))
	for _, id := range userIDs {
		result, generation, err := backfillWalletQuotaExpiryUser(id, days)
		if err != nil {
			return results, err
		}
		results = append(results, result)
		tracked, err := HasWalletQuotaExpiry(id)
		if err != nil {
			return results, err
		}
		markWalletQuotaExpiryCache(id, tracked)
		if result.QuotaExpired > 0 {
			syncTrackedWalletQuota(id, -result.QuotaExpired, generation)
		}
	}
	return results, nil
}

func backfillWalletQuotaExpiryUser(userID, days int) (WalletQuotaExpiryBackfillResult, *string, error) {
	result := WalletQuotaExpiryBackfillResult{UserID: userID}
	var generation *string
	err := DB.Transaction(func(tx *gorm.DB) error {
		var user User
		if err := lockForUpdate(tx).Select("id", "quota", "wallet_quota_expiry_tracked").First(&user, userID).Error; err != nil {
			return err
		}
		var lots []TopUp
		if err := lockForUpdate(historicalWalletOrders(tx)).Where("user_id = ?", userID).
			Order("complete_time desc, id desc").Find(&lots).Error; err != nil {
			return err
		}
		if len(lots) == 0 {
			return nil
		}
		var existingLots int64
		if err := tx.Model(&TopUp{}).Select("COALESCE(SUM(quota_remaining), 0)").
			Where("user_id = ? AND quota_expires_at > 0 AND quota_remaining > 0", userID).Scan(&existingLots).Error; err != nil {
			return err
		}
		remainingBalance := max(int64(0), int64(user.Quota)-existingLots)
		now := common.GetTimestamp()
		hasLiveHistoricalQuota := false
		for _, lot := range lots {
			quota, err := lot.creditedQuota()
			if err != nil || quota <= 0 {
				return ErrInvalidTopUpQuota
			}
			expiresAt := lot.CompleteTime + int64(days)*int64((24*time.Hour)/time.Second)
			if expiresAt < lot.CompleteTime {
				return ErrInvalidWalletQuotaExpiryPolicy
			}
			remaining := min(remainingBalance, int64(quota))
			remainingBalance -= remaining
			result.QuotaAssigned += remaining
			if expiresAt <= now {
				result.QuotaExpired += remaining
				remaining = 0
			} else if remaining > 0 {
				hasLiveHistoricalQuota = true
			}
			if err := tx.Model(&TopUp{}).Where("id = ? AND quota_expires_at = 0", lot.Id).
				Updates(map[string]any{"quota_expires_at": expiresAt, "quota_remaining": remaining}).Error; err != nil {
				return err
			}
			result.OrdersUpdated++
		}
		if result.QuotaExpired > int64(user.Quota) {
			return ErrWalletQuotaLimitExceeded
		}
		if result.QuotaExpired > 0 {
			if err := applyUserQuotaDelta(tx, userID, -int(result.QuotaExpired)); err != nil {
				return err
			}
		}
		if hasLiveHistoricalQuota && !user.WalletQuotaExpiryTracked {
			if err := tx.Model(&User{}).Where("id = ?", userID).Update("wallet_quota_expiry_tracked", true).Error; err != nil {
				return err
			}
		}
		if result.QuotaExpired > 0 {
			generation, _ = settlementCacheGenerations(userID, nil)
		}
		return nil
	})
	return result, generation, err
}

func walletQuotaExpiryEnabled() bool {
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[business.OptionKey]
	common.OptionMapRWMutex.RUnlock()
	registry, err := business.Parse(raw)
	return err == nil && registry.Enabled(business.QuotaExpiration)
}

func walletQuotaExpiryDays(tx *gorm.DB, userID int) (int, error) {
	if !walletQuotaExpiryEnabled() {
		return 0, nil
	}
	var policies []WalletQuotaExpiryPolicy
	if err := tx.Where("user_id IN ?", []int{0, userID}).Order("user_id desc").Limit(1).Find(&policies).Error; err != nil {
		return 0, err
	}
	if len(policies) == 0 {
		return 0, nil
	}
	return policies[0].Days, nil
}

func creditPaidTopUpQuota(tx *gorm.DB, topUp *TopUp, quota int, updates map[string]any) error {
	days, err := walletQuotaExpiryDays(tx, topUp.UserId)
	if err != nil {
		return err
	}
	if err := creditTopUpQuota(tx, topUp.UserId, quota, updates); err != nil {
		return err
	}
	if days == 0 {
		return nil
	}
	if days < 0 || days > MaxWalletQuotaExpiryDays || topUp.CompleteTime <= 0 {
		return ErrInvalidWalletQuotaExpiryPolicy
	}
	expiresAt := topUp.CompleteTime + int64(days)*int64((24*time.Hour)/time.Second)
	if expiresAt < topUp.CompleteTime {
		return ErrInvalidWalletQuotaExpiryPolicy
	}
	var user User
	if err := tx.Select("id", "quota", "wallet_quota_expiry_tracked").First(&user, topUp.UserId).Error; err != nil {
		return err
	}
	remaining := int64(min(quota, max(0, user.Quota)))
	result := tx.Model(&TopUp{}).Where("id = ?", topUp.Id).Updates(map[string]any{
		"quota_expires_at": expiresAt,
		"quota_remaining":  remaining,
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	if !user.WalletQuotaExpiryTracked && remaining > 0 {
		if err := tx.Model(&User{}).Where("id = ?", user.Id).Update("wallet_quota_expiry_tracked", true).Error; err != nil {
			return err
		}
	}
	topUp.QuotaExpiresAt = expiresAt
	topUp.QuotaRemaining = remaining
	return nil
}

func HasWalletQuotaExpiry(userID int) (bool, error) {
	var user User
	err := DB.Select("id").Where("id = ? AND wallet_quota_expiry_tracked = ?", userID, true).Find(&user).Error
	return user.Id != 0, err
}

// WalletQuotaExpiryApplies is also true for existing credits after the
// rule is disabled, so disabling the extension cannot detach their expiry.
func WalletQuotaExpiryApplies(userID int) (bool, error) {
	if walletQuotaExpiryEnabled() {
		return true, nil
	}
	if common.RedisEnabled {
		value, err := common.RDB.HGet(context.Background(), getUserCacheKey(userID), "WalletQuotaExpiry").Result()
		if err == nil && value == "1" {
			return true, nil
		}
	}
	return HasWalletQuotaExpiry(userID)
}

// Cache only positive wallet routing hints. A stale or failed cache write can
// never route an expiring wallet through a legacy debit path.
func markWalletQuotaExpiryCache(userID int, tracked bool) {
	if !common.RedisEnabled || !tracked {
		return
	}
	const script = `
if redis.call('HEXISTS', KEYS[1], 'Quota') == 0 then return 0 end
return redis.call('HSET', KEYS[1], 'WalletQuotaExpiry', '1')`
	if err := common.RDB.Eval(context.Background(), script, []string{getUserCacheKey(userID)}).Err(); err != nil {
		common.SysError(common.LogText("failed to sync wallet quota expiry state for user %d: %s", userID, err))
	}
}

// prepareWalletQuotaDebitTx serializes all lot changes for a wallet with
// the user row, including expiry, paid credits and refunds.
func prepareWalletQuotaDebitTx(tx *gorm.DB, userID int, now int64) (int, int64, bool, error) {
	var user User
	if err := lockForUpdate(tx).Select("id", "quota", "wallet_quota_expiry_tracked").First(&user, userID).Error; err != nil {
		return 0, 0, false, err
	}
	if !user.WalletQuotaExpiryTracked {
		return user.Quota, 0, false, nil
	}
	expired, err := expireUserWalletQuotaTx(tx, userID, now)
	return user.Quota - int(expired), expired, true, err
}

func expireUserWalletQuotaTx(tx *gorm.DB, userID int, now int64) (int64, error) {
	var lots []TopUp
	if err := lockForUpdate(tx).
		Select("id", "quota_remaining").
		Where("user_id = ? AND quota_expires_at > 0 AND quota_expires_at <= ? AND quota_remaining > 0", userID, now).
		Order("id asc").Find(&lots).Error; err != nil {
		return 0, err
	}
	var expired int64
	for _, lot := range lots {
		if lot.QuotaRemaining > math.MaxInt64-expired {
			return 0, ErrWalletQuotaLimitExceeded
		}
		expired += lot.QuotaRemaining
		result := tx.Model(&TopUp{}).
			Where("id = ? AND quota_remaining = ?", lot.Id, lot.QuotaRemaining).
			Update("quota_remaining", 0)
		if result.Error != nil {
			return 0, result.Error
		}
		if result.RowsAffected != 1 {
			return 0, errors.New("wallet quota expiry lot changed during expiry")
		}
	}
	if expired == 0 {
		return 0, nil
	}
	if expired > common.MaxWalletQuota {
		return 0, ErrWalletQuotaLimitExceeded
	}
	if err := applyUserQuotaDelta(tx, userID, -int(expired)); err != nil {
		return 0, err
	}
	return expired, nil
}

func reconcileWalletLotsWithBalanceTx(tx *gorm.DB, userID int, balance int64) error {
	var total int64
	if err := tx.Model(&TopUp{}).Select("COALESCE(SUM(quota_remaining), 0)").
		Where("user_id = ? AND quota_expires_at > 0 AND quota_remaining > 0", userID).Scan(&total).Error; err != nil {
		return err
	}
	if excess := total - max(int64(0), balance); excess > 0 {
		return consumeWalletQuotaLotsTx(tx, userID, excess, "", 0)
	}
	return nil
}

func consumeWalletQuotaLotsTx(tx *gorm.DB, userID int, quota int64, reservationID string, now int64) error {
	if quota <= 0 {
		return nil
	}
	var lots []TopUp
	if err := lockForUpdate(tx).
		Where("user_id = ? AND quota_expires_at > ? AND quota_remaining > 0", userID, now).
		Order("quota_expires_at asc, id asc").Find(&lots).Error; err != nil {
		return err
	}
	remaining := quota
	for _, lot := range lots {
		if remaining == 0 {
			break
		}
		used := min(remaining, lot.QuotaRemaining)
		result := tx.Model(&TopUp{}).
			Where("id = ? AND quota_remaining >= ?", lot.Id, used).
			Update("quota_remaining", gorm.Expr("quota_remaining - ?", used))
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errors.New("wallet quota expiry lot changed during debit")
		}
		if reservationID != "" {
			allocation := WalletQuotaExpiryAllocation{
				ReservationID: reservationID,
				UserID:        userID,
				TopUpID:       lot.Id,
				Quota:         used,
				Created:       now,
			}
			if err := tx.Create(&allocation).Error; err != nil {
				return err
			}
		}
		remaining -= used
	}
	return nil
}

func ExpireDueWalletQuotaCredits(limit int) ([]WalletQuotaExpiryResult, error) {
	if limit <= 0 {
		return nil, nil
	}
	now := common.GetTimestamp()
	var userIDs []int
	if err := DB.Model(&TopUp{}).
		Distinct("user_id").
		Where("quota_expires_at > 0 AND quota_expires_at <= ? AND quota_remaining > 0", now).
		Order("user_id asc").Limit(limit).Pluck("user_id", &userIDs).Error; err != nil {
		return nil, err
	}
	results := make([]WalletQuotaExpiryResult, 0, len(userIDs))
	for _, userID := range userIDs {
		var expired int64
		var generation *string
		err := DB.Transaction(func(tx *gorm.DB) error {
			if err := lockForUpdate(tx).Select("id").First(&User{}, userID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return tx.Model(&TopUp{}).
						Where("user_id = ? AND quota_expires_at > 0 AND quota_expires_at <= ? AND quota_remaining > 0", userID, now).
						Update("quota_remaining", 0).Error
				}
				return err
			}
			var err error
			expired, err = expireUserWalletQuotaTx(tx, userID, now)
			if err == nil && expired > 0 {
				generation, _ = settlementCacheGenerations(userID, nil)
			}
			return err
		})
		if err != nil {
			return results, err
		}
		results = append(results, WalletQuotaExpiryResult{UserID: userID, Quota: expired})
		if expired > 0 {
			syncTrackedWalletQuota(userID, -expired, generation)
		}
	}
	return results, nil
}

type WalletQuotaExpiryResult struct {
	UserID int
	Quota  int64
}

func syncTrackedWalletQuota(userID int, delta int64, generation *string) {
	if delta == 0 || generation == nil {
		return
	}
	if err := common.RDB.Eval(context.Background(), settleWalletCacheScript,
		[]string{getUserCacheKey(userID)}, delta, userID, userCacheSchemaVersion, *generation).Err(); err != nil {
		common.SysError(common.LogText("failed to sync settlement for user %d: %s", userID, err))
	}
}

func ReserveWalletQuotaWithExpiry(userID int, reservationID string, quota int, requireAvailable bool) (bool, error) {
	if userID <= 0 || quota < 0 || quota > common.MaxWalletQuota {
		return false, ErrInvalidUserQuotaAdjustment
	}
	if quota == 0 {
		return true, nil
	}
	var generation *string
	var cacheDelta int64
	var reserved bool
	err := settlementTransaction(func(tx *gorm.DB) error {
		now := common.GetTimestamp()
		balance, expired, tracked, err := prepareWalletQuotaDebitTx(tx, userID, now)
		if err != nil {
			return err
		}
		cacheDelta = -expired
		if requireAvailable {
			if common.RedisEnabled && common.BatchUpdateEnabled {
				cached, err := cacheGetUserBase(userID)
				if err == nil {
					balance = min(balance, cached.Quota-int(expired))
				}
			}
			if balance < quota {
				generation, _ = settlementCacheGenerations(userID, nil)
				return nil
			}
		}
		if tracked {
			if err := consumeWalletQuotaLotsTx(tx, userID, int64(quota), reservationID, now); err != nil {
				return err
			}
		}
		if err := applyUserQuotaDelta(tx, userID, -quota); err != nil {
			return err
		}
		if reservationID != "" {
			if err := addWalletQuotaExpiryReservationTx(tx, userID, reservationID, int64(quota), now); err != nil {
				return err
			}
		}
		reserved = true
		cacheDelta -= int64(quota)
		generation, _ = settlementCacheGenerations(userID, nil)
		return nil
	})
	if err != nil {
		return false, err
	}
	syncTrackedWalletQuota(userID, cacheDelta, generation)
	return reserved, nil
}

func addWalletQuotaExpiryReservationTx(tx *gorm.DB, userID int, reservationID string, quota int64, now int64) error {
	var reservation WalletQuotaExpiryReservation
	err := lockForUpdate(tx).Take(&reservation, "id = ?", reservationID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return tx.Create(&WalletQuotaExpiryReservation{ID: reservationID, UserID: userID, Quota: quota, Created: now}).Error
	}
	if err != nil {
		return err
	}
	if reservation.UserID != userID || quota > common.MaxWalletQuota-reservation.Quota {
		return ErrInvalidUserQuotaAdjustment
	}
	return tx.Model(&reservation).Update("quota", reservation.Quota+quota).Error
}

func finalizeWalletQuotaExpiryReservationTx(tx *gorm.DB, userID int, reservationID string) error {
	if err := tx.Where("reservation_id = ? AND user_id = ?", reservationID, userID).Delete(&WalletQuotaExpiryAllocation{}).Error; err != nil {
		return err
	}
	return tx.Where("id = ? AND user_id = ?", reservationID, userID).Delete(&WalletQuotaExpiryReservation{}).Error
}

func FinalizeWalletQuotaExpiryReservation(userID int, reservationID string) error {
	if reservationID == "" {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Select("id").First(&User{}, userID).Error; err != nil {
			return err
		}
		return finalizeWalletQuotaExpiryReservationTx(tx, userID, reservationID)
	})
}

func refundWalletQuotaExpiryReservationTx(tx *gorm.DB, userID int, reservationID string, refund int64, now int64) (int64, error) {
	var reservation WalletQuotaExpiryReservation
	if err := lockForUpdate(tx).Take(&reservation, "id = ? AND user_id = ?", reservationID, userID).Error; err != nil {
		return 0, err
	}
	if refund > reservation.Quota {
		return 0, ErrInvalidUserQuotaAdjustment
	}
	var allocations []WalletQuotaExpiryAllocation
	if err := lockForUpdate(tx).Where("reservation_id = ? AND user_id = ?", reservationID, userID).
		Order("id desc").Find(&allocations).Error; err != nil {
		return 0, err
	}
	var allocated int64
	for _, allocation := range allocations {
		allocated += allocation.Quota
	}
	plain := reservation.Quota - allocated
	if plain < 0 {
		return 0, ErrInvalidUserQuotaAdjustment
	}
	refunded := min(refund, plain)
	remaining := refund - refunded
	for _, allocation := range allocations {
		if remaining == 0 {
			break
		}
		restore := min(remaining, allocation.Quota)
		result := tx.Model(&TopUp{}).
			Where("id = ? AND user_id = ? AND quota_expires_at > ?", allocation.TopUpID, userID, now).
			Update("quota_remaining", gorm.Expr("quota_remaining + ?", restore))
		if result.Error != nil {
			return 0, result.Error
		}
		if result.RowsAffected == 1 {
			refunded += restore
		} else {
			// A cancelled lot's outstanding holds return as ordinary wallet credit.
			var cancelled int64
			if err := tx.Model(&TopUp{}).Where("id = ? AND user_id = ? AND quota_expires_at = ?", allocation.TopUpID, userID, cancelledWalletExpiry).Count(&cancelled).Error; err != nil {
				return 0, err
			}
			if cancelled == 1 {
				refunded += restore
			}
		}
		remaining -= restore
		if restore == allocation.Quota {
			if err := tx.Delete(&allocation).Error; err != nil {
				return 0, err
			}
		} else if err := tx.Model(&allocation).Update("quota", allocation.Quota-restore).Error; err != nil {
			return 0, err
		}
	}
	if err := tx.Model(&reservation).Update("quota", reservation.Quota-refund).Error; err != nil {
		return 0, err
	}
	return refunded, nil
}
