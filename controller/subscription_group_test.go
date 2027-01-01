package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/QuantumNous/new-api/extensions/levels"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	kittypes "github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// initSubscriptionGroupColumnNames quotes reserved columns for the dialect
// under test, which only model.InitDB does.
func initSubscriptionGroupColumnNames(t *testing.T) {
	t.Helper()
	dsn := os.Getenv("TEST_" + strings.ToUpper(os.Getenv("TEST_TASK_DB_DIALECT")) + "_DSN")
	if dsn == "" {
		initModelListColumnNames(t)
		return
	}
	db, master := model.DB, common.IsMasterNode
	mainType, logType := common.MainDatabaseType(), common.LogDatabaseType()
	t.Setenv("SQL_DSN", dsn)
	common.IsMasterNode = false
	require.NoError(t, model.InitDB())
	pool, err := model.DB.DB()
	require.NoError(t, err)
	require.NoError(t, pool.Close())
	model.DB, common.IsMasterNode = db, master
	common.SetDatabaseTypes(mainType, logType)
}

func setupSubscriptionGroupTest(t *testing.T) *gorm.DB {
	t.Helper()
	confirmPaymentComplianceForTest(t)
	require.NoError(t, i18n.Init())
	initSubscriptionGroupColumnNames(t)
	db := setupTaskBillingDatabase(t)
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		// Purchases read outside their own transaction, which the shared
		// fixture's single in-memory connection cannot serve.
		file, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "groups.db")+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_txlock=immediate"), &gorm.Config{})
		require.NoError(t, err)
		pool, err := file.DB()
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, pool.Close()) })
		require.NoError(t, file.AutoMigrate(&model.User{}, &model.Token{}, &model.Log{}, &model.SubscriptionPlan{}, &model.UserSubscription{}, &model.SubscriptionPreConsumeRecord{}))
		model.DB, model.LOG_DB, db = file, file, file
	}
	extra := []any{&model.SubscriptionOrder{}, &model.TopUp{}, &model.Option{}}
	require.NoError(t, db.AutoMigrate(extra...))
	require.NoError(t, db.Save(&model.Option{Key: "BusinessPlugins", Value: `[{"id":"draw","version":1,"enabled":true},{"id":"rebate","version":1,"enabled":true},{"id":"gift","version":1,"enabled":true},{"id":"subscription-enhancer","version":1,"enabled":true}]`}).Error)
	t.Cleanup(func() { require.NoError(t, db.Migrator().DropTable(extra...)) })
	require.NoError(t, model.PurgeSubscriptionPlanCache())
	ratios := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1,"pro":1}`))
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(ratios)) })
	return db
}

func callSubscriptionHandler(t *testing.T, handler gin.HandlerFunc, userID int, planID int, body string) map[string]any {
	t.Helper()
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("id", userID)
	c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(planID)}}
	handler(c)
	var response map[string]any
	require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
	return response
}

func TestSubscriptionEpayPricePlugin(t *testing.T) {
	db := setupSubscriptionGroupTest(t)
	plan := model.SubscriptionPlan{Title: "CNY checkout", PriceAmount: 29.9, Currency: "USD", Enabled: true}
	require.NoError(t, db.Create(&plan).Error)
	previous := common.OptionMap
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previous
		common.OptionMapRWMutex.Unlock()
	})
	for _, enabled := range []bool{true, false} {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = map[string]string{"BusinessPlugins": fmt.Sprintf(`[{"id":"subscription-epay-cny","version":1,"enabled":%t}]`, enabled)}
		common.OptionMapRWMutex.Unlock()
		for _, handler := range []gin.HandlerFunc{GetSubscriptionPlans, AdminListSubscriptionPlans} {
			response := callSubscriptionHandler(t, handler, 1, 0, "")
			require.Equal(t, true, response["success"])
			records := response["data"].([]any)
			require.Len(t, records, 1)
			record := records[0].(map[string]any)
			if enabled {
				assert.Equal(t, "29.90", record["epay_cny"])
			} else {
				assert.NotContains(t, record, "epay_cny")
			}
			original := record["plan"].(map[string]any)
			assert.Equal(t, 29.9, original["price_amount"])
			assert.Equal(t, "USD", original["currency"])
		}
	}
}

func TestAdminSubscriptionPlanGroups(t *testing.T) {
	db := setupSubscriptionGroupTest(t)
	save := func(handler gin.HandlerFunc, id int, fields string) map[string]any {
		return callSubscriptionHandler(t, handler, 1, id, `{"plan":{"title":"Plan","enabled":true`+fields+`}}`)
	}
	load := func() model.SubscriptionPlan {
		var plan model.SubscriptionPlan
		require.NoError(t, db.First(&plan).Error)
		return plan
	}

	for _, field := range []string{"allowed_groups", "purchase_groups"} {
		assert.Equal(t, false, save(AdminCreateSubscriptionPlan, 0, `,"`+field+`":["missing"]`)["success"], field)
	}
	require.Equal(t, true, save(AdminCreateSubscriptionPlan, 0, `,"allowed_groups":[" vip ","vip",""],"purchase_groups":["default"]`)["success"])
	plan := load()
	assert.Equal(t, model.SubscriptionGroups{"vip"}, plan.AllowedGroups)
	assert.Equal(t, model.SubscriptionGroups{"default"}, plan.PurchaseGroups)

	assert.Equal(t, false, save(AdminUpdateSubscriptionPlan, plan.Id, `,"allowed_groups":["missing"]`)["success"])
	require.Equal(t, true, save(AdminUpdateSubscriptionPlan, plan.Id, "")["success"])
	assert.Equal(t, model.SubscriptionGroups{"vip"}, load().AllowedGroups, "a client that omits the field must not lift the restriction")
	assert.Equal(t, model.SubscriptionGroups{"default"}, load().PurchaseGroups)

	require.Equal(t, true, save(AdminUpdateSubscriptionPlan, plan.Id, `,"allowed_groups":["pro"],"purchase_groups":[]`)["success"])
	assert.Equal(t, model.SubscriptionGroups{"pro"}, load().AllowedGroups)
	assert.Empty(t, load().PurchaseGroups)
	require.NoError(t, db.Save(&model.Option{Key: "BusinessPlugins", Value: "[]"}).Error)
	assert.Equal(t, false, save(AdminUpdateSubscriptionPlan, plan.Id, `,"allowed_groups":[]`)["success"])
	assert.Equal(t, false, save(AdminCreateSubscriptionPlan, 0, `,"purchase_groups":["vip"]`)["success"])
	require.Equal(t, true, save(AdminUpdateSubscriptionPlan, plan.Id, "")["success"])
	assert.Equal(t, model.SubscriptionGroups{"pro"}, load().AllowedGroups)
}

func setSubscriptionGatewayCredentials(t *testing.T) {
	t.Helper()
	for target, value := range map[*string]string{
		&setting.StripeApiSecret: "sk_test", &setting.StripeWebhookSecret: "whsec", &setting.CreemWebhookSecret: "creem",
		&setting.WaffoPancakeMerchantID: "merchant", &setting.WaffoPancakePrivateKey: "key",
	} {
		original := *target
		*target = value
		t.Cleanup(func() { *target = original })
	}
}

func TestSubscriptionPurchaseGroups(t *testing.T) {
	db := setupSubscriptionGroupTest(t)
	payMethods := operation_setting.PayMethods
	operation_setting.PayMethods = []map[string]string{{"type": "alipay"}}
	t.Cleanup(func() { operation_setting.PayMethods = payMethods })
	setSubscriptionGatewayCredentials(t)

	vip := model.User{Username: "vip", AffCode: "vip", Group: "vip", Quota: 1000}
	other := model.User{Username: "other", AffCode: "other", Group: "default", Quota: 1000}
	require.NoError(t, db.Create(&vip).Error)
	require.NoError(t, db.Create(&other).Error)
	restricted := model.SubscriptionPlan{
		Title: "VIP", Enabled: true, PriceAmount: 1, DurationUnit: "day", DurationValue: 1, TotalAmount: 100,
		StripePriceId: "price_x", CreemProductId: "prod_x", WaffoPancakeProductId: "pancake_x",
		PurchaseGroups: model.SubscriptionGroups{"vip"}, AllowedGroups: model.SubscriptionGroups{"pro"},
	}
	free := model.SubscriptionPlan{
		Title: "VIP free", Enabled: true, DurationUnit: "day", DurationValue: 1,
		PurchaseGroups: model.SubscriptionGroups{"vip"}, AllowedGroups: model.SubscriptionGroups{"pro"},
	}
	open := model.SubscriptionPlan{Title: "Open", Enabled: true, DurationUnit: "day", DurationValue: 1}
	require.NoError(t, db.Create(&restricted).Error)
	require.NoError(t, db.Create(&free).Error)
	require.NoError(t, db.Create(&open).Error)

	assert.Len(t, callSubscriptionHandler(t, GetSubscriptionPlans, vip.Id, 0, "")["data"], 3)
	assert.Len(t, callSubscriptionHandler(t, GetSubscriptionPlans, other.Id, 0, "")["data"], 1)

	body := fmt.Sprintf(`{"plan_id":%d,"payment_method":"alipay"}`, restricted.Id)
	for name, handler := range map[string]gin.HandlerFunc{
		"balance": SubscriptionRequestBalancePay, "epay": SubscriptionRequestEpay, "stripe": SubscriptionRequestStripePay,
		"creem": SubscriptionRequestCreemPay, "pancake": SubscriptionRequestWaffoPancakePay,
	} {
		response := callSubscriptionHandler(t, handler, other.Id, 0, body)
		assert.Equal(t, "This plan is not available to your user group", response["message"], name)
	}
	var orders int64
	require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&orders).Error)
	assert.Zero(t, orders)

	require.Equal(t, true, callSubscriptionHandler(t, SubscriptionRequestBalancePay, vip.Id, 0, fmt.Sprintf(`{"plan_id":%d}`, free.Id))["success"])
	var sub model.UserSubscription
	require.NoError(t, db.Where("user_id = ?", vip.Id).First(&sub).Error)
	assert.Equal(t, model.SubscriptionGroups{"pro"}, sub.AllowedGroups)

	// The buyer already paid: a group change before the callback must not
	// withhold the plan.
	order := model.SubscriptionOrder{UserId: other.Id, PlanId: free.Id, TradeNo: "paid", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending}
	require.NoError(t, order.Insert())
	require.NoError(t, model.CompleteSubscriptionOrder("paid", "", model.PaymentProviderStripe, ""))
	var delivered int64
	require.NoError(t, db.Model(&model.UserSubscription{}).Where("user_id = ?", other.Id).Count(&delivered).Error)
	assert.EqualValues(t, 1, delivered)
}

type subscriptionGroupFixture struct {
	db   *gorm.DB
	user model.User
	tok  model.Token
}

func newSubscriptionGroupFixture(t *testing.T, db *gorm.DB, wallet int) *subscriptionGroupFixture {
	t.Helper()
	key := common.GetRandomString(12)
	f := &subscriptionGroupFixture{db: db, user: model.User{Username: key, AffCode: key, Quota: wallet, Group: "default"}}
	require.NoError(t, db.Create(&f.user).Error)
	f.tok = model.Token{UserId: f.user.Id, Key: key, RemainQuota: 10000}
	require.NoError(t, db.Create(&f.tok).Error)
	return f
}

func (f *subscriptionGroupFixture) subscribe(t *testing.T, total int64, overflow bool, groups ...string) int {
	t.Helper()
	plan := model.SubscriptionPlan{Title: "Plan", Enabled: true, DurationUnit: "day", DurationValue: 1, TotalAmount: total, AllowWalletOverflow: &overflow, AllowedGroups: groups}
	require.NoError(t, f.db.Create(&plan).Error)
	_, err := model.AdminBindSubscription(f.user.Id, plan.Id, "")
	require.NoError(t, err)
	var sub model.UserSubscription
	require.NoError(t, f.db.Where("plan_id = ?", plan.Id).First(&sub).Error)
	return sub.Id
}

func (f *subscriptionGroupFixture) request(preference, group string) (*gin.Context, *relaycommon.RelayInfo) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	info := &relaycommon.RelayInfo{
		RequestId: common.NewRequestId(), UserId: f.user.Id, TokenId: f.tok.Id, TokenKey: f.tok.Key,
		OriginModelName: "test-model", UsingGroup: group, ForcePreConsume: true,
		UserSetting: kitdto.UserSetting{BillingPreference: preference, QuotaWarningEnabled: common.GetPointer(false)},
	}
	info.PriceData.GroupRatioInfo.GroupRatio = 1
	return c, info
}

func (f *subscriptionGroupFixture) assertCharged(t *testing.T, wallet int, token int, subs map[int]int64) {
	t.Helper()
	var user model.User
	require.NoError(t, f.db.First(&user, f.user.Id).Error)
	assert.Equal(t, f.user.Quota-wallet, user.Quota, "wallet")
	var tok model.Token
	require.NoError(t, f.db.First(&tok, f.tok.Id).Error)
	assert.Equal(t, f.tok.RemainQuota-token, tok.RemainQuota, "token")
	for id, want := range subs {
		var sub model.UserSubscription
		require.NoError(t, f.db.First(&sub, id).Error)
		assert.Equal(t, want, sub.AmountUsed, "subscription %d", id)
	}
}

func TestSubscriptionAllowedGroupsFunding(t *testing.T) {
	db := setupSubscriptionGroupTest(t)
	for _, tc := range []struct {
		name, preference, group string
		wallet                  int
		allowed                 []string
		source                  string
	}{
		{"unrestricted plan pays for any group", "subscription_first", "default", 1000, nil, service.BillingSourceSubscription},
		{"listed group uses the plan", "subscription_first", "vip", 1000, []string{"vip", "pro"}, service.BillingSourceSubscription},
		{"other group uses the wallet although overflow is off", "subscription_first", "default", 1000, []string{"vip"}, service.BillingSourceWallet},
		{"other group is rejected with subscription only", "subscription_only", "default", 1000, []string{"vip"}, ""},
		{"empty wallet does not fall back to the plan", "wallet_first", "default", 0, []string{"vip"}, ""},
		{"empty wallet falls back for a listed group", "wallet_first", "vip", 0, []string{"vip"}, service.BillingSourceSubscription},
		{"group names match exactly", "subscription_only", "vip2", 0, []string{"vip"}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newSubscriptionGroupFixture(t, db, tc.wallet)
			sub := f.subscribe(t, 1000, false, tc.allowed...)
			c, info := f.request(tc.preference, tc.group)
			apiErr := service.PreConsumeBilling(c, 100, info)
			if tc.source == "" {
				require.NotNil(t, apiErr)
				assert.Equal(t, http.StatusForbidden, apiErr.StatusCode)
				assert.Equal(t, kittypes.ErrorCodeInsufficientUserQuota, apiErr.GetErrorCode())
				f.assertCharged(t, 0, 0, map[int]int64{sub: 0})
				return
			}
			require.Nil(t, apiErr)
			assert.Equal(t, tc.source, info.BillingSource)
			require.NoError(t, service.SettleBilling(c, info, 150))
			if tc.source == service.BillingSourceWallet {
				f.assertCharged(t, 150, 150, map[int]int64{sub: 0})
			} else {
				f.assertCharged(t, 0, 150, map[int]int64{sub: 150})
			}
		})
	}

	t.Run("an exhausted strict plan of another group does not block the wallet", func(t *testing.T) {
		f := newSubscriptionGroupFixture(t, db, 1000)
		f.subscribe(t, 10, false, "vip")
		f.subscribe(t, 10, true, "pro")
		c, info := f.request("subscription_first", "pro")
		require.Nil(t, service.PreConsumeBilling(c, 100, info))
		assert.Equal(t, service.BillingSourceWallet, info.BillingSource)
	})
}

// An auto token can move to another group between attempts. The reservation
// must follow it, or the first group would open the plan to every later group.
func TestSubscriptionAllowedGroupsAcrossRetries(t *testing.T) {
	db := setupSubscriptionGroupTest(t)
	attempts := map[string]func(*gin.Context, *relaycommon.RelayInfo) *kittypes.NewAPIError{
		"relay": service.PrepareTieredBillingForSelectedGroup,
		"task": func(c *gin.Context, info *relaycommon.RelayInfo) *kittypes.NewAPIError {
			return service.PreConsumeBilling(c, 100, info)
		},
	}
	for name, retry := range attempts {
		t.Run(name, func(t *testing.T) {
			t.Run("moves to the wallet", func(t *testing.T) {
				f := newSubscriptionGroupFixture(t, db, 1000)
				sub := f.subscribe(t, 1000, false, "vip")
				c, info := f.request("subscription_first", "vip")
				require.Nil(t, service.PreConsumeBilling(c, 100, info))
				require.NoError(t, info.Billing.Reserve(120))
				info.UsingGroup = "default"
				require.Nil(t, retry(c, info))
				assert.Equal(t, service.BillingSourceWallet, info.BillingSource)
				require.NoError(t, service.SettleBilling(c, info, 150))
				f.assertCharged(t, 150, 150, map[int]int64{sub: 0})
			})
			t.Run("moves to the plan of the new group", func(t *testing.T) {
				f := newSubscriptionGroupFixture(t, db, 0)
				first := f.subscribe(t, 1000, false, "vip")
				second := f.subscribe(t, 1000, false, "pro")
				c, info := f.request("subscription_only", "vip")
				require.Nil(t, service.PreConsumeBilling(c, 100, info))
				info.UsingGroup = "pro"
				require.Nil(t, retry(c, info))
				assert.Equal(t, second, info.SubscriptionId)
				require.NoError(t, service.SettleBilling(c, info, 150))
				f.assertCharged(t, 0, 150, map[int]int64{first: 0, second: 150})
			})
			t.Run("rejects and refunds once without other funding", func(t *testing.T) {
				f := newSubscriptionGroupFixture(t, db, 0)
				sub := f.subscribe(t, 1000, true, "vip")
				c, info := f.request("subscription_first", "vip")
				require.Nil(t, service.PreConsumeBilling(c, 100, info))
				info.UsingGroup = "default"
				apiErr := retry(c, info)
				require.NotNil(t, apiErr)
				assert.Equal(t, http.StatusForbidden, apiErr.StatusCode)
				assert.Nil(t, info.Billing)
				f.assertCharged(t, 0, 0, map[int]int64{sub: 0})
			})
			t.Run("keeps the reservation in a covered group", func(t *testing.T) {
				f := newSubscriptionGroupFixture(t, db, 1000)
				sub := f.subscribe(t, 1000, false, "vip", "pro")
				c, info := f.request("subscription_first", "vip")
				require.Nil(t, service.PreConsumeBilling(c, 100, info))
				session := info.Billing
				info.UsingGroup = "pro"
				require.Nil(t, retry(c, info))
				assert.Same(t, session, info.Billing)
				f.assertCharged(t, 0, 100, map[int]int64{sub: 100})
			})
			t.Run("a free group needs no other funding", func(t *testing.T) {
				f := newSubscriptionGroupFixture(t, db, 0)
				sub := f.subscribe(t, 1000, false, "vip")
				c, info := f.request("subscription_first", "vip")
				require.Nil(t, service.PreConsumeBilling(c, 100, info))
				info.UsingGroup = "default"
				info.PriceData.GroupRatioInfo.GroupRatio = 0
				require.Nil(t, retry(c, info))
				require.NoError(t, service.SettleBilling(c, info, 0))
				f.assertCharged(t, 0, 0, map[int]int64{sub: 0})
			})
		})
	}
}

func TestSubscriptionSaleEpay(t *testing.T) {
	db := setupSubscriptionGroupTest(t)
	setupEpayCallbackTest(t)
	model.DB = db
	operation_setting.EpayKey = "test-only"
	operation_setting.GetPaymentSetting().EpaySignType = "MD5"
	plan := model.SubscriptionPlan{Title: "Sale", PriceAmount: 10, Currency: "USD", Enabled: true}
	require.NoError(t, db.Create(&plan).Error)
	now := common.GetTimestamp()
	common.OptionMapRWMutex.Lock()
	previous := common.OptionMap
	common.OptionMap = map[string]string{
		"BusinessPlugins":        `[{"id":"subscription-sale","version":1,"enabled":true},{"id":"subscription-epay-cny","version":1,"enabled":true}]`,
		"SubscriptionSaleOffers": fmt.Sprintf(`{"%d":{"price":4.5,"starts":1,"ends":%d}}`, plan.Id, now+3600),
	}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() { common.OptionMapRWMutex.Lock(); common.OptionMap = previous; common.OptionMapRWMutex.Unlock() })
	response := callSubscriptionHandler(t, GetSubscriptionPlans, 1, 0, "")
	require.Equal(t, true, response["success"])
	records := response["data"].([]any)
	require.Len(t, records, 1)
	record := records[0].(map[string]any)
	assert.Equal(t, "10.00", record["epay_cny"])
	assert.Equal(t, 4.5, record["sale"].(map[string]any)["price"])
	body := fmt.Sprintf(`{"plan_id":%d,"expected_price":4.5,"payment_method":"alipay"}`, plan.Id)
	response = callSubscriptionHandler(t, SubscriptionRequestEpay, 1, 0, body)
	require.Equal(t, "success", response["message"])
	assert.Equal(t, "4.50", response["data"].(map[string]any)["money"])
	common.OptionMapRWMutex.Lock()
	common.OptionMap["SubscriptionSaleOffers"] = fmt.Sprintf(`{"%d":{"price":4.5,"starts":1,"ends":%d}}`, plan.Id, now)
	common.OptionMapRWMutex.Unlock()
	response = callSubscriptionHandler(t, SubscriptionRequestEpay, 1, 0, body)
	assert.Equal(t, false, response["success"])
	var orders []model.SubscriptionOrder
	require.NoError(t, db.Find(&orders).Error)
	require.Len(t, orders, 1)
	assert.Equal(t, 4.5, orders[0].Money)
}

func TestUserLevelPricing(t *testing.T) {
	db := setupTaskBillingDatabase(t)
	require.NoError(t, db.AutoMigrate(&model.TopUp{}))
	t.Cleanup(func() { require.NoError(t, db.Migrator().DropTable(&model.TopUp{})) })
	groups, special, unit := ratio_setting.GroupRatio2JSONString(), ratio_setting.GroupGroupRatio2JSONString(), common.QuotaPerUnit
	previous := common.OptionMap
	common.QuotaPerUnit = 1000
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previous
		common.OptionMapRWMutex.Unlock()
		common.QuotaPerUnit = unit
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(groups))
		require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(special))
	})
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"X":0.65,"Y":1,"Z":2}`))
	require.NoError(t, ratio_setting.UpdateGroupGroupRatioByJSONString(`{"vip":{"X":0.3}}`))
	now := common.GetTimestamp()
	const day = 86400
	require.NoError(t, db.Create(&[]model.TopUp{
		{UserId: 1, TradeNo: "credit", Status: common.TopUpStatusSuccess, CreditQuota: common.GetPointer(10000), Amount: 99, Money: 198, CompleteTime: now - 2*day},
		{UserId: 1, TradeNo: "legacy", Status: common.TopUpStatusSuccess, Amount: 2, CompleteTime: now},
		{UserId: 1, TradeNo: "subscription", Status: common.TopUpStatusSuccess, Money: 100, CompleteTime: now},
		{UserId: 1, TradeNo: "expired", Status: common.TopUpStatusSuccess, Amount: 200, CompleteTime: now - 35*day},
		{UserId: 1, TradeNo: "pending", Status: common.TopUpStatusPending, Amount: 300, CompleteTime: now},
		{UserId: 2, TradeNo: "other", Status: common.TopUpStatusSuccess, Amount: 100, CompleteTime: now},
	}).Error)
	// Use a separate log connection, as supported by production.
	logDB, _ := openTaskDialectDatabase(t, &model.Log{})
	model.LOG_DB = logDB
	require.NoError(t, logDB.Create(&[]model.Log{
		{UserId: 1, Type: model.LogTypeConsume, CreatedAt: now, Quota: 7500},
		{UserId: 1, Type: model.LogTypeRefund, CreatedAt: now, Quota: 500},
		{UserId: 1, Type: model.LogTypeConsume, CreatedAt: now - 8*day, Quota: 99000},
		{UserId: 1, Type: model.LogTypeConsume, CreatedAt: now, Quota: 9000, Other: `{"is_task":true}`},
		{UserId: 3, Type: model.LogTypeConsume, CreatedAt: now, Quota: 8000},
	}).Error)
	require.NoError(t, db.Create(&[]model.Task{
		{UserId: 1, TaskID: "done", Status: model.TaskStatusSuccess, Quota: 1000, FinishTime: now},
		{UserId: 1, TaskID: "pending", Status: model.TaskStatusSuccess, Quota: 50000, FinishTime: now, BillingPending: true},
	}).Error)
	const raw = `{"enabled":true,"recharge_days":30,"spend_days":7,"levels":[{"name":"Silver","recharge":5,"spend":5,"either":true,"discount":3,"groups":{"Z":0}},{"name":"Gold","recharge":12,"spend":8,"discount":5,"groups":{"X":10,"Z":0}}]}`
	for _, bad := range []string{strings.Replace(raw, "Gold", "Silver", 1), strings.Replace(raw, ":10", ":100", 1), strings.Replace(raw, ":30", ":-1", 1), strings.Replace(raw, ":10", ":2", 1)} {
		_, err := business.ParseLevelPolicy(bad)
		require.Error(t, err)
	}
	common.OptionMapRWMutex.Lock()
	common.OptionMap = map[string]string{business.LevelOption: raw, business.OptionKey: `[{"id":"group-sale","version":1,"enabled":true}]`, business.GroupOffers: fmt.Sprintf(`{"X":{"starts":1,"ends":%d,"price":0.45}}`, now+600)}
	common.OptionMapRWMutex.Unlock()
	p, err := levels.ForUser(1)
	require.NoError(t, err)
	require.NotNil(t, p)
	assert.Equal(t, 12.0, p.Recharge)
	assert.Equal(t, 8.0, p.Spend)
	assert.Equal(t, 2, p.Rank)
	assert.Equal(t, 5.0, p.Discount("Y"))
	assert.Zero(t, p.Discount("Z"))
	for _, id := range []int{2, 3} {
		other, err := levels.ForUser(id)
		require.NoError(t, err)
		assert.Equal(t, 1, other.Rank)
	}
	ratio, _, offer := p.Quote("default", "X", now)
	require.NotNil(t, offer)
	assert.Equal(t, 0.405, ratio)
	assert.Equal(t, 0.585, offer.Regular)
	assert.Equal(t, 0.405, offer.Price)
	ratio, _, _ = p.Quote("vip", "X", now)
	assert.Equal(t, 0.27, ratio)
	ratio, _, _ = p.Quote("default", "X", now+600)
	assert.Equal(t, 0.585, ratio)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Set("auto_group", "X")
	info := &relaycommon.RelayInfo{UserId: 1, UserGroup: "default", UsingGroup: "auto"}
	quote, err := helper.HandleGroupRatio(ctx, info)
	require.NoError(t, err)
	assert.Equal(t, 0.405, quote.GroupRatio)
	prices := ratio_setting.ModelPrice2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(prices)) })
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"level-test":1}`))
	info.OriginModelName = "level-test"
	price, err := helper.ModelPriceHelperPerCall(ctx, info)
	require.NoError(t, err)
	assert.Equal(t, 405, price.Quota)
	assert.Equal(t, map[string]float64{"X": 10}, p.View(map[string]string{"X": "public"})["discounts"])
	assert.True(t, quote.Promotion)
	common.OptionMapRWMutex.Lock()
	common.OptionMap[business.LevelOption] = strings.Replace(raw, ":30", ":1", 1)
	common.OptionMapRWMutex.Unlock()
	p, err = levels.ForUser(1)
	require.NoError(t, err)
	assert.Equal(t, 1, p.Rank)
	assert.Equal(t, 2.0, p.Recharge)
	common.OptionMapRWMutex.Lock()
	common.OptionMap[business.LevelOption] = strings.Replace(raw, "true", "false", 1)
	common.OptionMapRWMutex.Unlock()
	quote, err = helper.HandleGroupRatio(ctx, info)
	require.NoError(t, err)
	assert.Equal(t, 0.45, quote.GroupRatio)
}
