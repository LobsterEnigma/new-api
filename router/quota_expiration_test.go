package router

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWalletQuotaExpirationAdminRoutes(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(
		&model.UserSession{}, &model.UserAccessToken{}, &model.AuditLog{}, &model.WalletQuotaExpiryPolicy{}, &model.TopUp{},
	))
	previousOptions := common.OptionMap
	common.OptionMap = map[string]string{}
	t.Cleanup(func() { common.OptionMap = previousOptions })

	admin := model.User{Username: "quota-admin", AffCode: "qadmin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled}
	member := model.User{Quota: 123, Username: "quota-member", AffCode: "qmem", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
	require.NoError(t, model.DB.Create(&admin).Error)
	require.NoError(t, model.DB.Create(&member).Error)
	adminSession, err := service.CreateLoginSession(admin.Id, "password", "", "")
	require.NoError(t, err)
	memberSession, err := service.CreateLoginSession(member.Id, "password", "", "")
	require.NoError(t, err)

	adminPAT := model.AccessTokenPrefix + "quota-expiration-test"
	pat := model.UserAccessToken{UserId: admin.Id, Name: "quota PAT", TokenHash: model.AccessTokenFingerprint(adminPAT)}
	require.NoError(t, pat.SetScopes([]string{"billing:read", "billing:write"}))
	require.NoError(t, model.DB.Create(&pat).Error)

	engine := gin.New()
	SetApiRouter(engine)
	query := ""
	request := func(method, token, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/api/user/quota-expiration"+query, strings.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, req)
		return w
	}

	validSettings := fmt.Sprintf(`{"default_days":30,"overrides":[{"user_id":%d,"days":0}]}`, member.Id)
	for _, route := range []struct{ method, path string }{
		{http.MethodGet, fmt.Sprintf("?user_id=%d", member.Id)},
		{http.MethodPut, ""},
		{http.MethodPut, "/balance"},
		{http.MethodPost, "/cancel"},
	} {
		query = route.path
		for _, denial := range []struct {
			token  string
			status int
			code   string
		}{
			{"", http.StatusUnauthorized, "AUTH_UNAUTHORIZED"},
			{memberSession.AccessToken, http.StatusForbidden, "AUTH_INSUFFICIENT_PRIVILEGE"},
			{adminPAT, http.StatusForbidden, "AUTH_SESSION_REQUIRED"},
			{adminSession.AccessToken, http.StatusNotFound, "Plugin is disabled"},
		} {
			w := request(route.method, denial.token, validSettings)
			require.Equal(t, denial.status, w.Code, w.Body.String())
			assert.Contains(t, w.Body.String(), denial.code)
			assert.Contains(t, w.Header().Get("Cache-Control"), "no-store")
		}
	}

	query = ""
	common.OptionMap["BusinessPlugins"] = `[{"id":"quota-expiration","version":1,"enabled":true}]`
	assertSettings := func(w *httptest.ResponseRecorder, expected string) {
		t.Helper()
		require.Equal(t, http.StatusOK, w.Code, w.Body.String())
		var result struct {
			Success bool              `json:"success"`
			Data    common.RawMessage `json:"data"`
		}
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &result))
		require.True(t, result.Success, w.Body.String())
		assert.JSONEq(t, expected, string(result.Data))
	}
	assertSettings(request(http.MethodGet, adminSession.AccessToken, ""), `{"default_days":0,"overrides":[]}`)
	settings := fmt.Sprintf(`{"default_days":30,"overrides":[{"user_id":%d,"days":0,"username":"quota-member"}]}`, member.Id)
	assertSettings(request(http.MethodPut, adminSession.AccessToken, validSettings), settings)

	for _, invalid := range []string{
		`{"overrides":[]}`,
		`{"default_days":0}`,
		`{"default_days":36501,"overrides":[]}`,
		`{"default_days":0,"overrides":[{"user_id":999999,"days":7}]}`,
		fmt.Sprintf(`{"default_days":0,"overrides":[{"user_id":%d}]}`, member.Id),
		fmt.Sprintf(`{"default_days":0,"overrides":[{"user_id":%d,"days":1},{"user_id":%d,"days":2}]}`, member.Id, member.Id),
	} {
		w := request(http.MethodPut, adminSession.AccessToken, invalid)
		assert.Equal(t, http.StatusBadRequest, w.Code, w.Body.String())
	}
	assertSettings(request(http.MethodGet, adminSession.AccessToken, ""), settings)

	order := model.TopUp{UserId: member.Id, TradeNo: "member-order", CompleteTime: 1700000000, QuotaExpiresAt: 2000000000, QuotaRemaining: 123, Status: common.TopUpStatusSuccess}
	require.NoError(t, model.DB.Create(&order).Error)
	assertSettings(request(http.MethodGet, adminSession.AccessToken, ""), strings.Replace(settings, `"username"`, `"next_expiry":2000000000,"username"`, 1))
	query = fmt.Sprintf("?user_id=%d", member.Id)
	w := request(http.MethodGet, adminSession.AccessToken, "")
	require.Equal(t, http.StatusOK, w.Code)
	var response struct {
		Data struct {
			Items []model.WalletQuotaExpiryEntry `json:"items"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
	require.Len(t, response.Data.Items, 1)
	assert.Equal(t, order.TradeNo, response.Data.Items[0].TradeNo)
	assert.Equal(t, order.QuotaRemaining, response.Data.Items[0].QuotaRemaining)
	assert.NotContains(t, w.Body.String(), "payment_method")
	for _, query = range []string{"?user_id=0", "?user_id=-1", "?user_id=1&after_id=42"} {
		assert.Equal(t, http.StatusBadRequest, request(http.MethodGet, adminSession.AccessToken, "").Code)
	}
	query = "/cancel"
	cancel := fmt.Sprintf(`{"user_id":%d,"id":%d,"quota_expires_at":2000000000,"quota_remaining":123}`, member.Id, order.Id)
	assert.Equal(t, http.StatusBadRequest, request(http.MethodPost, adminSession.AccessToken, "{}").Code)
	assertSettings(request(http.MethodPost, adminSession.AccessToken, cancel), "true")
	assert.Contains(t, request(http.MethodPost, adminSession.AccessToken, cancel).Body.String(), "Balance or expiry changed")
	query = ""
	assertSettings(request(http.MethodGet, adminSession.AccessToken, ""), settings)
	query = "/balance"
	expiration := common.GetTimestamp() + 86400
	payload := fmt.Sprintf(`{"user_id":%d,"amount":123,"expires_at":%d,"expected":{"balance":123,"revision":%d}}`, member.Id, expiration, order.Id+1)
	for _, bad := range []string{strings.Replace(payload, `"amount":123`, `"amount":124`, 1), strings.Replace(payload, fmt.Sprint(expiration), "1", 1)} {
		assert.Equal(t, 400, request(http.MethodPut, adminSession.AccessToken, bad).Code)
	}
	self := strings.Replace(payload, fmt.Sprintf(`"user_id":%d`, member.Id), fmt.Sprintf(`"user_id":%d`, admin.Id), 1)
	assert.Equal(t, http.StatusForbidden, request(http.MethodPut, adminSession.AccessToken, self).Code)
	assertSettings(request(http.MethodPut, adminSession.AccessToken, payload), "true")
	query = ""
	require.NoError(t, model.DB.Delete(&member).Error)
	assertSettings(request(http.MethodGet, adminSession.AccessToken, ""), `{"default_days":30,"overrides":[]}`)
}
