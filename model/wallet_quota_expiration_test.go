package model

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func enableWalletQuotaExpiryForTest(t *testing.T, enabled bool) {
	t.Helper()
	previous := common.OptionMap
	common.OptionMapRWMutex.Lock()
	raw, err := common.Marshal(business.Registry{{ID: business.QuotaExpiration, Version: 1, Enabled: enabled}})
	require.NoError(t, err)
	common.OptionMap = map[string]string{business.OptionKey: string(raw)}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previous
		common.OptionMapRWMutex.Unlock()
	})
}

func seedWalletQuotaExpiryTopUp(t *testing.T, userID, quota int, completed int64) TopUp {
	t.Helper()
	order := TopUp{UserId: userID, TradeNo: "expiry-" + common.GetRandomString(12), Status: common.TopUpStatusSuccess, CompleteTime: completed}
	require.NoError(t, DB.Create(&order).Error)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		return creditPaidTopUpQuota(tx, &order, quota, nil)
	}))
	return order
}

func TestWalletQuotaExpiryDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(filepath.Join(t.TempDir(), "wallet-expiry.db"))
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "wallet_expiry_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			previousDB, previousType := DB, common.MainDatabaseType()
			DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			models := []any{&User{}, &TopUp{}, &SubscriptionOrder{}, &WalletQuotaExpiryPolicy{}, &WalletQuotaExpiryReservation{}, &WalletQuotaExpiryAllocation{}}
			t.Cleanup(func() {
				DB = previousDB
				common.SetMainDatabaseType(previousType)
				initCol()
				assert.NoError(t, db.Migrator().DropTable(models...))
				assert.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.AutoMigrate(models...))
			if dialect == "sqlite" {
				var version string
				require.NoError(t, db.Raw("SELECT sqlite_version()").Scan(&version).Error)
				t.Log("SQLite", version)
			}
			resetBatchUpdateTestState(t)
			checkWalletQuotaExpiryLifecycle(t)
			checkManualBalanceExpiry(t)
			checkWalletExpiryCancellation(t)
		})
	}
}

func checkWalletQuotaExpiryLifecycle(t *testing.T) {
	enableWalletQuotaExpiryForTest(t, true)

	user := User{Username: "expiry-test-" + common.GetRandomString(8), Password: "unused", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, Quota: 1000, AffCode: "expiry-" + common.GetRandomString(8)}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, ReplaceWalletQuotaExpiryPolicies(3, nil))

	backfillUser := createReserveTestUser(t, 150)
	backfillNow := common.GetTimestamp()
	oldQuota, recentQuota := 100, 100
	oldOrder := TopUp{UserId: backfillUser.Id, Amount: 100, CreditQuota: &oldQuota, TradeNo: "backfill-old-" + common.GetRandomString(6), Status: common.TopUpStatusSuccess, CompleteTime: backfillNow - 400*24*60*60}
	recentOrder := TopUp{UserId: backfillUser.Id, Amount: 100, CreditQuota: &recentQuota, TradeNo: "backfill-recent-" + common.GetRandomString(6), Status: common.TopUpStatusSuccess, CompleteTime: backfillNow - 200*24*60*60}
	require.NoError(t, DB.Create(&[]*TopUp{&oldOrder, &recentOrder}).Error)
	subscription := SubscriptionOrder{UserId: backfillUser.Id, TradeNo: "subscription-only", Money: 25}
	require.NoError(t, DB.Create(&subscription).Error)
	require.NoError(t, DB.Create(&TopUp{UserId: backfillUser.Id, TradeNo: subscription.TradeNo, CompleteTime: backfillNow, Status: common.TopUpStatusSuccess}).Error)
	backfilled, err := BackfillWalletQuotaExpiry(backfillUser.Id, 365)
	require.NoError(t, err)
	require.Equal(t, []WalletQuotaExpiryBackfillResult{{UserID: backfillUser.Id, OrdersUpdated: 2, QuotaAssigned: 150, QuotaExpired: 50}}, backfilled)
	assert.Equal(t, 100, getUserQuotaFromDB(t, backfillUser.Id))
	require.NoError(t, DB.First(&oldOrder, oldOrder.Id).Error)
	require.NoError(t, DB.First(&recentOrder, recentOrder.Id).Error)
	assert.Zero(t, oldOrder.QuotaRemaining)
	assert.EqualValues(t, 100, recentOrder.QuotaRemaining)
	backfilled, err = BackfillWalletQuotaExpiry(backfillUser.Id, 365)
	require.NoError(t, err)
	assert.Empty(t, backfilled, "re-running the backfill must not double-expire credit")

	// Several payments may expire in the same second. A spent order
	// disappearing between pages must not make us skip another order.
	scheduleUser := createReserveTestUser(t, 0)
	later := seedWalletQuotaExpiryTopUp(t, scheduleUser.Id, 80, backfillNow)
	for range WalletExpiryPageSize + 1 {
		seedWalletQuotaExpiryTopUp(t, scheduleUser.Id, 50, backfillNow-60)
	}
	dates, err := NextWalletQuotaExpiries([]int{scheduleUser.Id, backfillUser.Id})
	require.NoError(t, err)
	assert.Equal(t, map[int]int64{scheduleUser.Id: later.QuotaExpiresAt - 60, backfillUser.Id: recentOrder.CompleteTime + 365*86400}, dates)
	page, more, err := WalletQuotaExpirySchedule(scheduleUser.Id, 0, 0)
	require.NoError(t, err)
	require.Len(t, page, WalletExpiryPageSize)
	require.True(t, more)
	last := page[len(page)-1]
	require.NoError(t, DB.Model(&TopUp{}).Where("id = ?", page[0].ID).Update("quota_remaining", 0).Error)
	rest, more, err := WalletQuotaExpirySchedule(scheduleUser.Id, last.QuotaExpiresAt, last.ID)
	require.NoError(t, err)
	require.Len(t, rest, 2)
	assert.False(t, more)
	assert.Greater(t, rest[0].ID, last.ID)
	assert.Equal(t, later.TradeNo, rest[1].TradeNo)
	assert.Equal(t, later.QuotaExpiresAt, rest[1].QuotaExpiresAt)
	assert.EqualValues(t, 80, rest[1].QuotaRemaining)

	completed := common.GetTimestamp()
	order := seedWalletQuotaExpiryTopUp(t, user.Id, 300, completed)
	var credited TopUp
	require.NoError(t, DB.First(&credited, order.Id).Error)
	assert.EqualValues(t, completed+3*24*60*60, credited.QuotaExpiresAt)
	assert.EqualValues(t, 300, credited.QuotaRemaining)

	reserved, err := ReserveWalletQuotaWithExpiry(user.Id, "refund-before-expiry", 200, true)
	require.NoError(t, err)
	assert.True(t, reserved)
	assert.Equal(t, 1100, getUserQuotaFromDB(t, user.Id))
	active, _, err := WalletQuotaExpirySchedule(user.Id, 0, 0)
	require.NoError(t, err)
	require.Len(t, active, 1)
	assert.EqualValues(t, 100, active[0].QuotaRemaining)
	require.NoError(t, SettleWalletQuotaWithReservation(user.Id, -200, nil, "refund-before-expiry", false))
	assert.Equal(t, 1300, getUserQuotaFromDB(t, user.Id))
	require.NoError(t, DB.First(&credited, order.Id).Error)
	assert.EqualValues(t, 300, credited.QuotaRemaining)

	reserved, err = ReserveWalletQuotaWithExpiry(user.Id, "refund-after-expiry", 200, true)
	require.NoError(t, err)
	assert.True(t, reserved)
	results, err := ExpireDueWalletQuotaCredits(10)
	require.NoError(t, err)
	assert.Empty(t, results)
	require.NoError(t, DB.Model(&TopUp{}).Where("id = ?", order.Id).Update("quota_expires_at", common.GetTimestamp()-1).Error)
	results, err = ExpireDueWalletQuotaCredits(10)
	require.NoError(t, err)
	assert.Equal(t, []WalletQuotaExpiryResult{{UserID: user.Id, Quota: 100}}, results)
	results, err = ExpireDueWalletQuotaCredits(10)
	require.NoError(t, err)
	assert.Empty(t, results)
	assert.Equal(t, 1000, getUserQuotaFromDB(t, user.Id))
	enableWalletQuotaExpiryForTest(t, false)
	require.NoError(t, SettleWalletQuotaWithReservation(user.Id, -200, nil, "refund-after-expiry", false))
	assert.Equal(t, 1000, getUserQuotaFromDB(t, user.Id))
	require.NoError(t, DB.First(&credited, order.Id).Error)
	assert.Zero(t, credited.QuotaRemaining)
	assert.False(t, walletQuotaExpiryEnabled())

	enableWalletQuotaExpiryForTest(t, true)
	exempt := createReserveTestUser(t, 0)
	require.NoError(t, ReplaceWalletQuotaExpiryPolicies(3, []WalletQuotaExpiryPolicy{{UserID: exempt.Id, Days: 0}}))
	exemptOrder := seedWalletQuotaExpiryTopUp(t, exempt.Id, 50, completed)
	assert.Zero(t, exemptOrder.QuotaExpiresAt)
	assert.Equal(t, 50, getUserQuotaFromDB(t, exempt.Id))

	// A pre-activation batch debt consumes the part of a new top-up which
	// covers that debt. It cannot later turn into a second debit at expiry.
	debtor := createReserveTestUser(t, 0)
	common.BatchUpdateEnabled = true
	addNewRecord(BatchUpdateTypeUserQuota, debtor.Id, -80)
	debtOrder := seedWalletQuotaExpiryTopUp(t, debtor.Id, 100, completed)
	require.NoError(t, batchUpdate())
	assert.Equal(t, 20, getUserQuotaFromDB(t, debtor.Id))
	var reconciled TopUp
	require.NoError(t, DB.First(&reconciled, debtOrder.Id).Error)
	assert.EqualValues(t, 20, reconciled.QuotaRemaining)
	require.NoError(t, DB.Model(&TopUp{}).Where("id = ?", debtOrder.Id).Update("quota_expires_at", common.GetTimestamp()-1).Error)
	results, err = ExpireDueWalletQuotaCredits(10)
	require.NoError(t, err)
	assert.Equal(t, []WalletQuotaExpiryResult{{UserID: debtor.Id, Quota: 20}}, results)
	assert.Zero(t, getUserQuotaFromDB(t, debtor.Id))

	useUserCacheMiniRedis(t)
	rewardBuyer := createReserveTestUser(t, 0)
	rewardOrder := seedWalletQuotaExpiryTopUp(t, rewardBuyer.Id, 100, completed)
	_, err = GetUserCache(rewardBuyer.Id)
	require.NoError(t, err)
	require.NoError(t, ApplyWalletChange(rewardBuyer.Id, func(_ *gorm.DB, change *WalletChange) error {
		change.Debit = 60
		return nil
	}))
	assert.Equal(t, 40, getUserQuotaFromDB(t, rewardBuyer.Id))
	cachedBuyer, err := GetUserCache(rewardBuyer.Id)
	require.NoError(t, err)
	assert.Equal(t, 40, cachedBuyer.Quota)
	require.NoError(t, DB.First(&rewardOrder, rewardOrder.Id).Error)
	assert.EqualValues(t, 40, rewardOrder.QuotaRemaining)
	tracked, err := HasWalletQuotaExpiry(rewardBuyer.Id)
	require.NoError(t, err)
	assert.True(t, tracked)

	// A replica that missed the top-up's Redis write can still have an old
	// negative routing hint after the extension is disabled.
	enableWalletQuotaExpiryForTest(t, false)
	require.NoError(t, common.RDB.HSet(t.Context(), getUserCacheKey(rewardBuyer.Id), "WalletQuotaExpiry", "0").Err())
	reserved, err = TryReserveUserQuota(rewardBuyer.Id, 25)
	require.NoError(t, err)
	require.True(t, reserved)
	assert.Equal(t, 15, getUserQuotaFromDB(t, rewardBuyer.Id))
	require.NoError(t, DB.First(&rewardOrder, rewardOrder.Id).Error)
	assert.EqualValues(t, 15, rewardOrder.QuotaRemaining)
}

func checkManualBalanceExpiry(t *testing.T) {
	enableWalletQuotaExpiryForTest(t, true)
	user := createReserveTestUser(t, 500)
	now := common.GetTimestamp()
	// An incomplete legacy payment record must not be needed to date a balance.
	order := TopUp{UserId: user.Id, TradeNo: "ref_ambiguous", Status: common.TopUpStatusSuccess, CompleteTime: now, CreateTime: now}
	require.NoError(t, DB.Create(&order).Error)
	_, err := BackfillWalletQuotaExpiry(user.Id, 365)
	require.ErrorIs(t, err, ErrInvalidTopUpQuota)
	snap, err := GetWalletExpirySnapshot(user.Id)
	require.NoError(t, err)
	req := BalanceExpiryRequest{UserID: user.Id, Amount: 200, Expected: &snap, ExpiresAt: now + 3600}
	require.NoError(t, SetBalanceExpiry(req, common.RoleRootUser))
	require.ErrorIs(t, SetBalanceExpiry(req, common.RoleRootUser), ErrWalletExpiryChanged)
	rows, _, err := WalletQuotaExpirySchedule(user.Id, 0, 0)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.True(t, rows[0].Manual)
	assert.Empty(t, rows[0].TradeNo)
	assert.EqualValues(t, 200, rows[0].QuotaRemaining)
	assert.Equal(t, 500, getUserQuotaFromDB(t, user.Id))
	payments, count, err := GetUserTopUps(user.Id, &common.PageInfo{Page: 1, PageSize: 20})
	require.NoError(t, err)
	require.Len(t, payments, 1)
	assert.EqualValues(t, 1, count)
	assert.Equal(t, order.TradeNo, payments[0].TradeNo)
	snap, err = GetWalletExpirySnapshot(user.Id)
	require.NoError(t, err)
	req.Amount = 500
	req.ExpiresAt = now + 7200
	require.NoError(t, SetBalanceExpiry(req, common.RoleRootUser))
	rows, _, err = WalletQuotaExpirySchedule(user.Id, 0, 0)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.EqualValues(t, 500, rows[0].QuotaRemaining)
	assert.Equal(t, req.ExpiresAt, rows[0].QuotaExpiresAt)
	snap, err = GetWalletExpirySnapshot(user.Id)
	require.NoError(t, err)
	require.NoError(t, ReplaceWalletQuotaExpiryPolicies(365, nil))
	paid := seedWalletQuotaExpiryTopUp(t, user.Id, 80, now)
	require.ErrorIs(t, SetBalanceExpiry(req, common.RoleRootUser), ErrWalletExpiryChanged)
	ok, err := ReserveWalletQuotaWithExpiry(user.Id, "", 120, true)
	require.NoError(t, err)
	require.True(t, ok)
	require.NoError(t, DB.Model(&TopUp{}).Where("id = ?", rows[0].ID).Update("quota_expires_at", now-1).Error)
	_, err = ExpireDueWalletQuotaCredits(100)
	require.NoError(t, err)
	assert.Equal(t, 80, getUserQuotaFromDB(t, user.Id))
	rows, _, err = WalletQuotaExpirySchedule(user.Id, 0, 0)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, paid.TradeNo, rows[0].TradeNo)
	assert.EqualValues(t, 80, rows[0].QuotaRemaining)
}

func checkWalletExpiryCancellation(t *testing.T) {
	enableWalletQuotaExpiryForTest(t, true)
	require.NoError(t, ReplaceWalletQuotaExpiryPolicies(365, nil))
	now := common.GetTimestamp()
	// 500,000 units per dollar. Verify the schedule after each wallet movement.
	for _, tc := range []struct{ spent, left, added int }{
		{5_000_000, 39_305_000, 15_000_000},  // $88.61 - $10 + $30
		{15_000_000, 29_305_000, 50_000_000}, // $88.61 - $30 + $100
	} {
		user := createReserveTestUser(t, 44_305_000)
		snap, err := GetWalletExpirySnapshot(user.Id)
		require.NoError(t, err)
		req := BalanceExpiryRequest{UserID: user.Id, Amount: snap.Balance, Expected: &snap, ExpiresAt: now + 3600}
		require.NoError(t, SetBalanceExpiry(req, common.RoleRootUser))
		ok, err := ReserveWalletQuotaWithExpiry(user.Id, "", tc.spent, true)
		require.NoError(t, err)
		require.True(t, ok)
		rows, _, err := WalletQuotaExpirySchedule(user.Id, 0, 0)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		assert.EqualValues(t, tc.left, rows[0].QuotaRemaining)
		paid := seedWalletQuotaExpiryTopUp(t, user.Id, tc.added, now)
		assert.Equal(t, tc.left+tc.added, getUserQuotaFromDB(t, user.Id))
		rows, _, err = WalletQuotaExpirySchedule(user.Id, 0, 0)
		require.NoError(t, err)
		require.Len(t, rows, 2)
		assert.EqualValues(t, tc.left, rows[0].QuotaRemaining)
		assert.Equal(t, paid.Id, rows[1].ID)
		require.NoError(t, DB.Model(&TopUp{}).Where("id = ?", rows[0].ID).Update("quota_expires_at", now-1).Error)
		require.ErrorIs(t, CancelWalletExpiry(CancelWalletExpiryRequest{UserID: user.Id, ID: rows[0].ID, Remaining: int64(tc.left), ExpiresAt: now - 1}, common.RoleRootUser), ErrWalletExpiryChanged)
		result, err := ExpireDueWalletQuotaCredits(100)
		require.NoError(t, err)
		assert.Equal(t, []WalletQuotaExpiryResult{{UserID: user.Id, Quota: int64(tc.left)}}, result)
		assert.Equal(t, tc.added, getUserQuotaFromDB(t, user.Id))
	}

	user := createReserveTestUser(t, 500)
	snap, err := GetWalletExpirySnapshot(user.Id)
	require.NoError(t, err)
	req := BalanceExpiryRequest{UserID: user.Id, Amount: 500, Expected: &snap, ExpiresAt: now + 3600}
	require.NoError(t, SetBalanceExpiry(req, common.RoleRootUser))
	paid := seedWalletQuotaExpiryTopUp(t, user.Id, 80, now)
	rows, _, err := WalletQuotaExpirySchedule(user.Id, 0, 0)
	require.NoError(t, err)
	require.Len(t, rows, 2)
	cancel := CancelWalletExpiryRequest{UserID: user.Id, ID: rows[0].ID, Remaining: 500, ExpiresAt: req.ExpiresAt}
	require.ErrorIs(t, CancelWalletExpiry(cancel, common.RoleCommonUser), ErrUserQuotaPermission)
	other := cancel
	other.UserID = createReserveTestUser(t, 100).Id
	require.ErrorIs(t, CancelWalletExpiry(other, common.RoleRootUser), ErrWalletExpiryChanged)
	ok, err := ReserveWalletQuotaWithExpiry(user.Id, "cancel-in-flight", 120, true)
	require.NoError(t, err)
	require.True(t, ok)
	require.ErrorIs(t, CancelWalletExpiry(cancel, common.RoleRootUser), ErrWalletExpiryChanged)
	cancel.Remaining = 380
	snap, err = GetWalletExpirySnapshot(user.Id)
	require.NoError(t, err)
	require.NoError(t, CancelWalletExpiry(cancel, common.RoleRootUser))
	assert.Equal(t, 460, getUserQuotaFromDB(t, user.Id))
	require.ErrorIs(t, CancelWalletExpiry(cancel, common.RoleRootUser), ErrWalletExpiryChanged)
	req.Amount = 100
	require.ErrorIs(t, SetBalanceExpiry(req, common.RoleRootUser), ErrWalletExpiryChanged)
	require.NoError(t, SettleWalletQuotaWithReservation(user.Id, -120, nil, "cancel-in-flight", false))
	assert.Equal(t, 580, getUserQuotaFromDB(t, user.Id))
	rows, _, err = WalletQuotaExpirySchedule(user.Id, 0, 0)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, paid.Id, rows[0].ID)
	assert.EqualValues(t, 80, rows[0].QuotaRemaining)
	require.NoError(t, CancelWalletExpiry(CancelWalletExpiryRequest{UserID: user.Id, ID: paid.Id, Remaining: 80, ExpiresAt: paid.QuotaExpiresAt}, common.RoleRootUser))
	results, err := BackfillWalletQuotaExpiry(user.Id, 365)
	require.NoError(t, err)
	assert.Empty(t, results)
	rows, _, err = WalletQuotaExpirySchedule(user.Id, 0, 0)
	require.NoError(t, err)
	assert.Empty(t, rows)
	assert.Equal(t, 580, getUserQuotaFromDB(t, user.Id))
}
