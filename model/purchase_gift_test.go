package model

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/glebarez/sqlite"
	sqlmysql "github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func setupPurchaseGiftTest(t *testing.T, enabled bool) {
	t.Helper()
	dialect := os.Getenv("TEST_PURCHASE_GIFT_DIALECT")
	var driver gorm.Dialector
	var adminDriver gorm.Dialector
	database := "gift_test_" + strings.ReplaceAll(common.GetUUID(), "-", "")
	dbType := common.DatabaseTypeSQLite
	switch dialect {
	case "", "sqlite":
		driver = sqlite.Open(filepath.Join(t.TempDir(), "gifts.sqlite"))
	case "mysql":
		dsn := os.Getenv("TEST_MYSQL_DSN")
		config, err := sqlmysql.ParseDSN(dsn)
		require.NoError(t, err)
		require.Equal(t, "tcp", config.Net)
		host, _, err := net.SplitHostPort(config.Addr)
		require.NoError(t, err)
		require.True(t, net.ParseIP(host).IsLoopback(), "purchase gift tests require a local database")
		adminDriver = mysql.Open(dsn)
		config.DBName = database
		driver = mysql.Open(config.FormatDSN())
		dbType = common.DatabaseTypeMySQL
	case "postgres":
		dsn := os.Getenv("TEST_POSTGRES_DSN")
		parsed, err := url.Parse(dsn)
		require.NoError(t, err)
		require.True(t, net.ParseIP(parsed.Hostname()).IsLoopback(), "purchase gift tests require a local database URL")
		adminDriver = postgres.Open(dsn)
		parsed.Path = "/" + database
		driver = postgres.New(postgres.Config{DSN: parsed.String(), PreferSimpleProtocol: true})
		dbType = common.DatabaseTypePostgreSQL
	default:
		t.Fatalf("Unsupported test database %q", dialect)
	}
	if adminDriver != nil {
		admin, err := gorm.Open(adminDriver, &gorm.Config{})
		require.NoError(t, err)
		pool, err := admin.DB()
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, pool.Close()) })
		create := "CREATE DATABASE " + database
		if dbType == common.DatabaseTypeMySQL {
			create += " CHARACTER SET utf8mb4"
		}
		require.NoError(t, admin.Exec(create).Error)
		t.Cleanup(func() { require.NoError(t, admin.Exec("DROP DATABASE "+database).Error) })
	}
	db, err := gorm.Open(driver, &gorm.Config{})
	require.NoError(t, err)
	pool, err := db.DB()
	require.NoError(t, err)
	previousDB, previousLogDB := DB, LOG_DB
	previousDialect, previousLogDialect := common.MainDatabaseType(), common.LogDatabaseType()
	DB, LOG_DB = db, db
	common.SetDatabaseTypes(dbType, dbType)
	initCol()
	t.Cleanup(func() {
		DB, LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousDialect, previousLogDialect)
		initCol()
		require.NoError(t, pool.Close())
	})
	versionQuery := "SELECT version()"
	if dialect == "" || dialect == "sqlite" {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, DB.Raw(versionQuery).Scan(&version).Error)
	t.Logf("database version: %s", version)
	require.NoError(t, DB.AutoMigrate(
		&Option{}, &SubscriptionPlan{},
		&PurchaseGiftCampaign{}, &PurchaseGiftCode{}, &PurchaseGiftClaim{},
	))
	raw, err := common.Marshal(business.Registry{{ID: business.PurchaseGifts, Version: 1, Enabled: enabled}})
	require.NoError(t, err)
	require.NoError(t, DB.Create(&Option{Key: business.OptionKey, Value: string(raw)}).Error)
	common.OptionMapRWMutex.Lock()
	previous := common.OptionMap
	common.OptionMap = map[string]string{business.OptionKey: string(raw)}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previous
		common.OptionMapRWMutex.Unlock()
	})
}

func updatePurchaseGiftsEnabled(t *testing.T, enabled bool) {
	t.Helper()
	raw, err := common.Marshal(business.Registry{{ID: business.PurchaseGifts, Version: 1, Enabled: enabled}})
	require.NoError(t, err)
	require.NoError(t, DB.Model(&Option{}).Where(&Option{Key: business.OptionKey}).Update("value", string(raw)).Error)
	common.OptionMapRWMutex.Lock()
	common.OptionMap[business.OptionKey] = string(raw)
	common.OptionMapRWMutex.Unlock()
}

type previousPurchaseGiftCampaign struct {
	ID          int    `gorm:"primaryKey"`
	Enabled     bool   `gorm:"not null"`
	Kind        string `gorm:"type:varchar(16);not null"`
	TargetQuota int64  `gorm:"type:bigint;not null;default:0"`
	PlanID      int    `gorm:"not null;default:0"`
	Label       string `gorm:"type:varchar(120);not null"`
	Description string `gorm:"type:varchar(2000);not null;default:''"`
	CreatedAt   int64  `gorm:"type:bigint;not null"`
	UpdatedAt   int64  `gorm:"type:bigint;not null"`
}

func (previousPurchaseGiftCampaign) TableName() string {
	return "purchase_gift_campaigns"
}

func TestPurchaseGiftCampaignUpgradePreservesExistingCampaigns(t *testing.T) {
	setupPurchaseGiftTest(t, true)
	require.NoError(t, DB.Migrator().DropTable(&PurchaseGiftCampaign{}))
	require.NoError(t, DB.AutoMigrate(&previousPurchaseGiftCampaign{}))
	previous := previousPurchaseGiftCampaign{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: 500_000,
		Label: "Existing campaign", Description: "Existing description",
		CreatedAt: 100, UpdatedAt: 200,
	}
	require.NoError(t, DB.Create(&previous).Error)
	require.NoError(t, DB.AutoMigrate(&PurchaseGiftCampaign{}))

	var upgraded PurchaseGiftCampaign
	require.NoError(t, DB.First(&upgraded, previous.ID).Error)
	assert.True(t, upgraded.Enabled)
	assert.Equal(t, PurchaseGiftTopUp, upgraded.Kind)
	assert.EqualValues(t, 500_000, upgraded.TargetQuota)
	assert.Empty(t, upgraded.Trigger)
	assert.Zero(t, upgraded.TargetAmountCents)
	assert.Equal(t, previous.Label, upgraded.Label)
	assert.Equal(t, previous.Description, upgraded.Description)
}

func TestPurchaseGiftInventoryClaimsAndOwnerIsolation(t *testing.T) {
	setupPurchaseGiftTest(t, true)
	campaign, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: 100,
		Label: "Early access", Description: "One code per qualifying top-up",
	})
	require.NoError(t, err)
	require.NotZero(t, campaign.ID)

	added, err := ImportPurchaseGiftCodes(campaign.ID, []string{"ALPHA-1", "ALPHA-2", "ALPHA-1"})
	require.NoError(t, err)
	assert.EqualValues(t, 2, added)
	offers, err := ListPublicPurchaseGifts()
	require.NoError(t, err)
	require.Len(t, offers, 1)
	assert.Equal(t, "Early access", offers[0].Label)
	publicJSON, err := common.Marshal(offers)
	require.NoError(t, err)
	assert.NotContains(t, string(publicJSON), "ALPHA-")
	assert.NotContains(t, string(publicJSON), "available_codes")

	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftTx(tx, 101, PurchaseGiftTopUp, "topup-order-1", 100, 0)
	}))
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftTx(tx, 101, PurchaseGiftTopUp, "topup-order-1", 100, 0)
	}))
	var claims int64
	require.NoError(t, DB.Model(&PurchaseGiftClaim{}).Count(&claims).Error)
	assert.EqualValues(t, 1, claims)
	owned, err := ListOwnedPurchaseGiftCodes(101)
	require.NoError(t, err)
	require.Len(t, owned, 1)
	assert.Contains(t, []string{"ALPHA-1", "ALPHA-2"}, owned[0].Code)
	assert.Equal(t, "topup-order-1", owned[0].OrderRef)
	other, err := ListOwnedPurchaseGiftCodes(202)
	require.NoError(t, err)
	assert.Empty(t, other)

	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftTx(tx, 303, PurchaseGiftTopUp, "topup-order-2", 100, 0)
	}))
	second, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: 101, Label: "Another gift",
	})
	require.NoError(t, err)
	added, err = ImportPurchaseGiftCodes(second.ID, []string{"ALPHA-1", "ALPHA-3"})
	require.NoError(t, err)
	assert.EqualValues(t, 1, added, "a claimed code cannot be imported into another campaign")
	admin, err := ListPurchaseGiftCampaignsAdmin()
	require.NoError(t, err)
	require.Len(t, admin, 2)
	assert.EqualValues(t, 2, admin[1].ClaimedCodes)
	assert.Zero(t, admin[1].AvailableCodes)
	deleted, err := DeleteUnusedPurchaseGiftCodes(campaign.ID)
	require.NoError(t, err)
	assert.Zero(t, deleted, "clearing inventory cannot delete claimed codes")
}

func TestPurchaseGiftMatchesActualTopUpPaymentAmount(t *testing.T) {
	setupPurchaseGiftTest(t, true)
	campaign, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftTopUp, Trigger: PurchaseGiftTriggerPaymentAmount,
		TargetAmountCents: 2599, Label: "External software license", Description: "License supplied by the administrator",
	})
	require.NoError(t, err)
	_, err = ImportPurchaseGiftCodes(campaign.ID, []string{"EXTERNAL-LICENSE-1"})
	require.NoError(t, err)
	legacyCampaign, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: 500_000,
		Label: "Legacy quota benefit",
	})
	require.NoError(t, err)
	_, err = ImportPurchaseGiftCodes(legacyCampaign.ID, []string{"LEGACY-QUOTA-CODE"})
	require.NoError(t, err)
	paid := 25.99
	topUp := TopUp{UserId: 101, TradeNo: "amount-gift-order", CheckoutMoney: &paid}
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftForTopUpTx(tx, &topUp, 500_000)
	}))
	owned, err := ListOwnedPurchaseGiftCodes(101)
	require.NoError(t, err)
	require.Len(t, owned, 1)
	assert.Equal(t, "EXTERNAL-LICENSE-1", owned[0].Code)

	wrongAmount := 25.98
	wrongOrder := TopUp{UserId: 202, TradeNo: "wrong-amount-order", CheckoutMoney: &wrongAmount}
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftForTopUpTx(tx, &wrongOrder, 500_001)
	}))
	other, err := ListOwnedPurchaseGiftCodes(202)
	require.NoError(t, err)
	assert.Empty(t, other)
}

func TestPurchaseGiftSoldOutIsRecordedAndDoesNotBlockPurchase(t *testing.T) {
	setupPurchaseGiftTest(t, true)
	campaign, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: 200,
		Label: "Limited", Description: "Finite stock",
	})
	require.NoError(t, err)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftTx(tx, 101, PurchaseGiftTopUp, "sold-order", 200, 0)
	}))
	var claim PurchaseGiftClaim
	require.NoError(t, DB.Where("order_ref = ?", "sold-order").First(&claim).Error)
	assert.Equal(t, PurchaseGiftSoldOut, claim.Status)

	added, err := ImportPurchaseGiftCodes(campaign.ID, []string{"LATE-CODE"})
	require.NoError(t, err)
	assert.EqualValues(t, 1, added)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftTx(tx, 101, PurchaseGiftTopUp, "sold-order", 200, 0)
	}))
	var count int64
	require.NoError(t, DB.Model(&PurchaseGiftClaim{}).Where("order_ref = ?", "sold-order").Count(&count).Error)
	assert.EqualValues(t, 1, count)
	owned, err := ListOwnedPurchaseGiftCodes(101)
	require.NoError(t, err)
	assert.Empty(t, owned)

	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftTx(tx, 202, PurchaseGiftTopUp, "next-order", 200, 0)
	}))
	owned, err = ListOwnedPurchaseGiftCodes(202)
	require.NoError(t, err)
	require.Len(t, owned, 1)
	assert.Equal(t, "LATE-CODE", owned[0].Code)
}

func TestPurchaseGiftDisabledAndAmbiguousCampaignsFailClosed(t *testing.T) {
	setupPurchaseGiftTest(t, true)
	campaign, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: 300, Label: "Gift",
	})
	require.NoError(t, err)
	_, err = ImportPurchaseGiftCodes(campaign.ID, []string{"SAFE-1"})
	require.NoError(t, err)
	updatePurchaseGiftsEnabled(t, false)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftTx(tx, 101, PurchaseGiftTopUp, "disabled-order", 300, 0)
	}))
	var count int64
	require.NoError(t, DB.Model(&PurchaseGiftClaim{}).Count(&count).Error)
	assert.Zero(t, count)
	require.NoError(t, DB.Model(&PurchaseGiftCode{}).Where("campaign_id = ?", campaign.ID).Count(&count).Error)
	assert.EqualValues(t, 1, count)

	updatePurchaseGiftsEnabled(t, true)
	_, err = SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: 300, Label: "Gift",
	})
	require.ErrorIs(t, err, ErrPurchaseGiftAmbiguous)
	// Simulate a legacy/corrupt duplicate that bypassed validation.
	require.NoError(t, DB.Create(&PurchaseGiftCampaign{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: 300, Label: "Duplicate",
	}).Error)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftTx(tx, 101, PurchaseGiftTopUp, "ambiguous-order", 300, 0)
	}))
	require.NoError(t, DB.Model(&PurchaseGiftClaim{}).Count(&count).Error)
	assert.Zero(t, count)
}

func TestPurchaseGiftMatchesSubscriptionPlan(t *testing.T) {
	setupPurchaseGiftTest(t, true)
	plan := SubscriptionPlan{Title: "Gift plan", PriceAmount: 10, Currency: "USD", DurationUnit: SubscriptionDurationMonth, DurationValue: 1, Enabled: true}
	require.NoError(t, DB.Create(&plan).Error)
	t.Cleanup(func() { require.NoError(t, DB.Delete(&plan).Error) })
	campaign, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftSubscription, PlanID: plan.Id,
		Label: "Plan gift", Description: "Code for this plan",
	})
	require.NoError(t, err)
	_, err = ImportPurchaseGiftCodes(campaign.ID, []string{"PLAN-CODE"})
	require.NoError(t, err)
	offers, err := ListPublicPurchaseGifts()
	require.NoError(t, err)
	require.Len(t, offers, 1)
	assert.Equal(t, plan.Id, offers[0].PlanID)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftTx(tx, 606, PurchaseGiftSubscription, "sub-order-1", 0, plan.Id)
	}))
	owned, err := ListOwnedPurchaseGiftCodes(606)
	require.NoError(t, err)
	require.Len(t, owned, 1)
	assert.Equal(t, "PLAN-CODE", owned[0].Code)
}

func TestSubscriptionSaleCheckout(t *testing.T) {
	setupPurchaseGiftTest(t, false)
	require.NoError(t, DB.AutoMigrate(&SystemTask{}, &User{}, &TopUp{}, &SubscriptionOrder{}, &UserSubscription{}, &Log{}))
	require.NoError(t, PurgeSubscriptionPlanCache())
	t.Cleanup(func() { require.NoError(t, PurgeSubscriptionPlanCache()) })
	plan := SubscriptionPlan{Title: "Sale", PriceAmount: 10, DurationUnit: "day", DurationValue: 1, Enabled: true}
	require.NoError(t, DB.Create(&plan).Error)
	user := User{Username: "sale-buyer", AffCode: "sale-buyer", Quota: 10_000_000, Status: common.UserStatusEnabled}
	require.NoError(t, DB.Create(&user).Error)
	previous := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = previous })
	now := common.GetTimestamp()
	raw := fmt.Sprintf(`{"%d":{"price":4.5,"starts":%d,"ends":%d}}`, plan.Id, now-1, now+3600)
	require.NoError(t, UpdateOption(business.OptionKey, `[{"id":"subscription-sale","enabled":true,"version":1}]`))
	for _, invalid := range []string{"0", "-1", "10", "11", "4.501"} {
		require.Error(t, UpdateOption(business.PlanOffers, strings.Replace(raw, "4.5", invalid, 1)))
	}
	require.NoError(t, UpdateOption(business.PlanOffers, raw))
	for _, tc := range []struct {
		at       int64
		expected float64
	}{{now - 2, 10}, {now - 1, 4.5}, {now + 3599, 4.5}, {now + 3600, 10}} {
		actual, err := business.SubscriptionPrice(fmt.Sprint(plan.Id), 10, nil, tc.at)
		require.NoError(t, err)
		assert.Equal(t, tc.expected, actual)
	}
	sale := 4.5
	require.Error(t, PurchaseSubscriptionAtPrice(user.Id, plan.Id, common.GetPointer(0.01)))
	require.NoError(t, PurchaseSubscriptionAtPrice(user.Id, plan.Id, &sale))
	assert.Equal(t, 7_750_000, getUserQuotaFromDB(t, user.Id))
	var order SubscriptionOrder
	require.NoError(t, DB.First(&order).Error)
	assert.Equal(t, 4.5, order.Money)
	require.NoError(t, UpdateOption(business.OptionKey, "[]"))
	require.Error(t, PurchaseSubscriptionAtPrice(user.Id, plan.Id, &sale))
	assert.Equal(t, 7_750_000, getUserQuotaFromDB(t, user.Id))
	require.NoError(t, PurchaseSubscriptionWithBalance(user.Id, plan.Id))
	assert.Equal(t, 2_750_000, getUserQuotaFromDB(t, user.Id))
}

func TestPurchaseGiftDeliveryFromPaidOrders(t *testing.T) {
	setupPurchaseGiftTest(t, true)
	require.NoError(t, DB.AutoMigrate(&User{}, &TopUp{}, &SubscriptionOrder{}, &UserSubscription{}, &Log{}))
	user := User{
		Username: "gift-purchase-" + common.GetRandomString(8),
		AffCode:  "gift-purchase-" + common.GetRandomString(8),
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, DB.Create(&user).Error)
	t.Cleanup(func() {
		require.NoError(t, DB.Unscoped().Delete(&user).Error)
		require.NoError(t, DB.Where("user_id = ?", user.Id).Delete(&TopUp{}).Error)
		require.NoError(t, DB.Where("user_id = ?", user.Id).Delete(&SubscriptionOrder{}).Error)
		require.NoError(t, DB.Where("user_id = ?", user.Id).Delete(&UserSubscription{}).Error)
	})
	const credit = 1_000_000
	wallet, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: credit, Label: "Wallet gift",
	})
	require.NoError(t, err)
	_, err = ImportPurchaseGiftCodes(wallet.ID, []string{"WALLET-CODE"})
	require.NoError(t, err)

	for index, enabled := range []bool{true, true, false} {
		updatePurchaseGiftsEnabled(t, enabled)
		order := TopUp{
			UserId:      user.Id,
			TradeNo:     "gift-topup-" + common.GetRandomString(15),
			Status:      common.TopUpStatusPending,
			Money:       2,
			CreditQuota: common.GetPointer(credit),
		}
		require.NoError(t, DB.Create(&order).Error)
		require.NoError(t, ManualCompleteTopUp(order.TradeNo, "127.0.0.1"))
		require.NoError(t, ManualCompleteTopUp(order.TradeNo, "127.0.0.1"))
		owned, err := ListOwnedPurchaseGiftCodes(user.Id)
		require.NoError(t, err)
		require.Len(t, owned, 1)
		assert.Equal(t, "WALLET-CODE", owned[0].Code)
		assert.Equal(t, (index+1)*credit, getUserQuotaFromDB(t, user.Id))
	}

	updatePurchaseGiftsEnabled(t, true)
	plan := SubscriptionPlan{
		Title: "Paid plan", PriceAmount: 1, Currency: "USD",
		DurationUnit: SubscriptionDurationMonth, DurationValue: 1, Enabled: true,
	}
	require.NoError(t, DB.Create(&plan).Error)
	t.Cleanup(func() { require.NoError(t, DB.Delete(&plan).Error) })
	sub, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftSubscription, PlanID: plan.Id, Label: "Subscription gift",
	})
	require.NoError(t, err)
	_, err = ImportPurchaseGiftCodes(sub.ID, []string{"BALANCE-CODE", "PAYMENT-CODE"})
	require.NoError(t, err)
	require.NoError(t, PurchaseSubscriptionWithBalance(user.Id, plan.Id))
	order := SubscriptionOrder{
		UserId: user.Id, PlanId: plan.Id, Money: 1,
		TradeNo:       "gift-subscription-" + common.GetRandomString(15),
		PaymentMethod: PaymentMethodStripe, PaymentProvider: PaymentProviderStripe,
		Status: common.TopUpStatusPending,
	}
	require.NoError(t, order.Insert())
	require.NoError(t, CompleteSubscriptionOrder(order.TradeNo, "", PaymentProviderStripe, PaymentMethodStripe))
	require.NoError(t, CompleteSubscriptionOrder(order.TradeNo, "", PaymentProviderStripe, PaymentMethodStripe))
	owned, err := ListOwnedPurchaseGiftCodes(user.Id)
	require.NoError(t, err)
	require.Len(t, owned, 3)
	assert.ElementsMatch(t, []string{"WALLET-CODE", "BALANCE-CODE", "PAYMENT-CODE"}, []string{owned[0].Code, owned[1].Code, owned[2].Code})
}

func TestPurchaseGiftConcurrentTopUpsWithOneCodeBothCreditTheirWallets(t *testing.T) {
	setupPurchaseGiftTest(t, true)
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		pool, err := DB.DB()
		require.NoError(t, err)
		pool.SetMaxOpenConns(1)
	}
	require.NoError(t, DB.AutoMigrate(&User{}, &TopUp{}, &Log{}))
	campaign, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: 100, Label: "One left",
	})
	require.NoError(t, err)
	_, err = ImportPurchaseGiftCodes(campaign.ID, []string{"LAST-CODE"})
	require.NoError(t, err)
	users := [2]User{
		{Username: "first-buyer", AffCode: "first-buyer", Status: common.UserStatusEnabled},
		{Username: "second-buyer", AffCode: "second-buyer", Status: common.UserStatusEnabled},
	}
	orders := [2]TopUp{}
	for i := range users {
		require.NoError(t, DB.Create(&users[i]).Error)
		orders[i] = TopUp{
			UserId: users[i].Id, TradeNo: users[i].Username + "-order",
			Status: common.TopUpStatusPending, CreditQuota: new(100), Money: 1,
		}
		require.NoError(t, DB.Create(&orders[i]).Error)
	}
	start := make(chan struct{})
	var group sync.WaitGroup
	var results [2]error
	for i := range orders {
		group.Go(func() {
			<-start
			results[i] = ManualCompleteTopUp(orders[i].TradeNo, "127.0.0.1")
		})
	}
	close(start)
	group.Wait()
	for i, result := range results {
		require.NoError(t, result)
		assert.Equal(t, 100, getUserQuotaFromDB(t, users[i].Id))
	}
	admin, err := ListPurchaseGiftCampaignsAdmin()
	require.NoError(t, err)
	require.Len(t, admin, 1)
	assert.EqualValues(t, 0, admin[0].AvailableCodes)
	assert.EqualValues(t, 1, admin[0].ClaimedCodes)
	assert.EqualValues(t, 1, admin[0].SoldOutOrders)
}

func TestFirstTopUpCampaignIsIdempotentAndAddsBonusQuota(t *testing.T) {
	setupPurchaseGiftTest(t, false)
	require.NoError(t, DB.AutoMigrate(&TopUp{}, &User{}))
	updatePurchaseGiftsEnabled(t, false)
	raw, err := common.Marshal(business.Registry{{ID: business.FirstTopUp, Version: 1, Enabled: true}})
	require.NoError(t, err)
	require.NoError(t, DB.Model(&Option{}).Where(&Option{Key: business.OptionKey}).Update("value", string(raw)).Error)
	common.OptionMapRWMutex.Lock()
	common.OptionMap[business.OptionKey] = string(raw)
	common.OptionMapRWMutex.Unlock()
	campaign, err := SavePurchaseGiftCampaign(PurchaseGiftCampaignInput{
		Enabled: true, Kind: PurchaseGiftTopUp, TargetQuota: 100, PluginID: business.FirstTopUp,
		FirstTopUpOnly: true, BonusQuota: 50, Label: "First", Description: "Welcome",
	})
	require.NoError(t, err)
	_, err = ImportPurchaseGiftCodes(campaign.ID, []string{"FIRST-ONLY"})
	require.NoError(t, err)
	userID := 101
	require.NoError(t, DB.Create(&User{Id: userID, Username: "first-topup-user", Status: common.UserStatusEnabled}).Error)
	require.NoError(t, DB.Create(&TopUp{UserId: userID, TradeNo: "first-order", Status: common.TopUpStatusSuccess}).Error)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftForTopUpTx(tx, &TopUp{UserId: userID, TradeNo: "first-order"}, 100)
	}))
	assert.Equal(t, 50, getUserQuotaForPurchaseGiftTest(t, userID))
	owned, err := ListOwnedPurchaseGiftCodes(userID)
	require.NoError(t, err)
	require.Len(t, owned, 1)
	require.NoError(t, DB.Create(&TopUp{UserId: userID, TradeNo: "second-order", Status: common.TopUpStatusSuccess}).Error)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return GrantPurchaseGiftForTopUpTx(tx, &TopUp{UserId: userID, TradeNo: "second-order"}, 100)
	}))
	owned, err = ListOwnedPurchaseGiftCodes(userID)
	require.NoError(t, err)
	assert.Len(t, owned, 1)
}

func getUserQuotaForPurchaseGiftTest(t *testing.T, userID int) int {
	t.Helper()
	var user User
	require.NoError(t, DB.Select("quota").First(&user, userID).Error)
	return user.Quota
}

func TestYearReview(t *testing.T) {
	setupPurchaseGiftTest(t, false)
	require.NoError(t, DB.AutoMigrate(&QuotaData{}))
	const start int64 = 1767196800 // 2026-01-01 00:00 UTC+8
	const end = start + 365*86400
	entries := []QuotaData{
		{UserID: 7, CreatedAt: start - 3600, Count: 100, TokenUsed: 500},
		{UserID: 8, CreatedAt: start, Count: 200, TokenUsed: 999, ModelName: "private"},
		{UserID: 7, CreatedAt: start, Count: 2, TokenUsed: 20, ModelName: "A"},
		{UserID: 7, CreatedAt: start + 3600, Count: 1, TokenUsed: 200, ModelName: "B"},
		{UserID: 7, CreatedAt: start + 86400, Count: 1, TokenUsed: 30, ModelName: "A"},
		{UserID: 7, CreatedAt: end - 3600, Count: 1, TokenUsed: 40, ModelName: "B"},
		{UserID: 7, CreatedAt: end, Count: 500, TokenUsed: 900, ModelName: "C"},
	}
	require.NoError(t, DB.Create(&entries).Error)
	report, err := GetYearReview(t.Context(), 7, 2026)
	require.NoError(t, err)
	assert.Equal(t, YearReview{Year: 2026, ActiveDays: 3, Streak: 2, Requests: 5, Tokens: 290, Monthly: [12]int64{0: 250, 11: 40}, ModelCount: 2, Favorites: []ReviewModel{{"A", 3, 50}, {"B", 2, 240}}}, report)
	empty, err := GetYearReview(t.Context(), 9, 2026)
	require.NoError(t, err)
	assert.Equal(t, YearReview{Year: 2026, Favorites: []ReviewModel{}}, empty)
}
