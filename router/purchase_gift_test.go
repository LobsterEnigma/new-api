package router

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestPurchaseGiftRoutesProtectCodesAndPreserveIssuedClaims(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(
		&model.Option{}, &model.UserSession{}, &model.UserAccessToken{}, &model.AuditLog{},
		&model.PurchaseGiftCampaign{}, &model.PurchaseGiftCode{}, &model.PurchaseGiftClaim{},
	))

	previousOptions := common.OptionMap
	common.OptionMap = map[string]string{}
	t.Cleanup(func() { common.OptionMap = previousOptions })
	enabledRegistry := `[{"id":"purchase-gifts","version":1,"enabled":true}]`
	require.NoError(t, model.DB.Save(&model.Option{Key: business.OptionKey, Value: enabledRegistry}).Error)
	common.OptionMap[business.OptionKey] = enabledRegistry

	admin := model.User{Username: "gift-route-admin", AffCode: "gift-route-admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled}
	owner := model.User{Username: "gift-route-owner", AffCode: "gift-route-owner", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
	other := model.User{Username: "gift-route-other", AffCode: "gift-route-other", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
	for _, user := range []*model.User{&admin, &owner, &other} {
		require.NoError(t, model.DB.Create(user).Error)
	}
	adminSession, err := service.CreateLoginSession(admin.Id, "password", "", "")
	require.NoError(t, err)
	ownerSession, err := service.CreateLoginSession(owner.Id, "password", "", "")
	require.NoError(t, err)
	otherSession, err := service.CreateLoginSession(other.Id, "password", "", "")
	require.NoError(t, err)

	engine := gin.New()
	SetApiRouter(engine)
	request := func(method, path, token, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, req)
		return w
	}

	assert.Equal(t, http.StatusUnauthorized, request(http.MethodGet, "/api/purchase-gifts/admin", "", "").Code)
	assert.Equal(t, http.StatusForbidden, request(http.MethodGet, "/api/purchase-gifts/admin", ownerSession.AccessToken, "").Code)

	response := request(http.MethodPut, "/api/purchase-gifts/admin", adminSession.AccessToken,
		`{"enabled":true,"kind":"topup","target_quota":100,"label":"Starter gift","description":"Bonus access code"}`)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	var saved struct {
		Success bool                       `json:"success"`
		Data    model.PurchaseGiftCampaign `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &saved))
	require.True(t, saved.Success, response.Body.String())
	codePath := "/api/purchase-gifts/admin/" + strconv.Itoa(saved.Data.ID) + "/codes"
	response = request(http.MethodPost, codePath, adminSession.AccessToken,
		`{"codes":["CDK-PRIVATE-001","  "]}`)
	assert.Equal(t, http.StatusBadRequest, response.Code, response.Body.String())
	assert.NotContains(t, response.Body.String(), "CDK-PRIVATE-001")
	response = request(http.MethodPost, codePath, adminSession.AccessToken,
		`{"codes":["CDK-PRIVATE-001"]}`)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	assert.Contains(t, response.Body.String(), `"added":1`)
	assert.NotContains(t, response.Body.String(), "CDK-PRIVATE-001")
	response = request(http.MethodGet, "/api/purchase-gifts/admin", adminSession.AccessToken, "")
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	assert.NotContains(t, response.Body.String(), "CDK-PRIVATE-001")
	assert.Contains(t, response.Body.String(), "Bonus access code")
	response = request(http.MethodGet, "/api/purchase-gifts/public", ownerSession.AccessToken, "")
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	assert.Contains(t, response.Body.String(), "Bonus access code")
	assert.NotContains(t, response.Body.String(), "CDK-PRIVATE-001")

	require.NoError(t, model.DB.Transaction(func(tx *gorm.DB) error {
		return model.GrantPurchaseGiftTx(tx, owner.Id, model.PurchaseGiftTopUp, "gift-route-order", 100, 0)
	}))

	response = request(http.MethodGet, "/api/purchase-gifts/self", ownerSession.AccessToken, "")
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	assert.Contains(t, response.Body.String(), "CDK-PRIVATE-001")
	assert.Contains(t, response.Body.String(), "Bonus access code")
	assert.Contains(t, response.Header().Get("Cache-Control"), "no-store")

	response = request(http.MethodGet, "/api/purchase-gifts/self", otherSession.AccessToken, "")
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	assert.NotContains(t, response.Body.String(), "CDK-PRIVATE-001")
	assert.Contains(t, response.Body.String(), `"items":[]`)

	disabledRegistry := `[{"id":"purchase-gifts","version":1,"enabled":false}]`
	common.OptionMap[business.OptionKey] = disabledRegistry
	require.NoError(t, model.DB.Model(&model.Option{}).Where("key = ?", business.OptionKey).Update("value", disabledRegistry).Error)
	assert.Equal(t, http.StatusNotFound, request(http.MethodGet, "/api/purchase-gifts/admin", adminSession.AccessToken, "").Code)
	response = request(http.MethodGet, "/api/purchase-gifts/public", ownerSession.AccessToken, "")
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	assert.Contains(t, response.Body.String(), `"offers":[]`)
	response = request(http.MethodGet, "/api/purchase-gifts/self", ownerSession.AccessToken, "")
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	assert.Contains(t, response.Body.String(), "CDK-PRIVATE-001")
}
