package controller

import (
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/rewards"
	"github.com/QuantumNous/new-api/model"
	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRewards(t *testing.T) *gorm.DB {
	t.Helper()
	db := setupSubscriptionGroupTest(t)
	tables := []any{&rewards.RewardCampaign{}, &rewards.RewardEntry{}, &rewards.RewardRevision{}}
	require.NoError(t, db.AutoMigrate(tables...))
	t.Cleanup(func() { require.NoError(t, db.Migrator().DropTable(tables...)) })
	for i := 1; i <= 3; i++ {
		require.NoError(t, db.Create(&model.User{Id: i, Username: fmt.Sprintf("reader%d", i), AffCode: fmt.Sprintf("rw%d", i), Quota: 100, Status: common.UserStatusEnabled}).Error)
	}
	return db
}

func drawConfig() string {
	now := common.GetTimestamp()
	return fmt.Sprintf(`{"title":"Daily", "kind":"draw","enabled":true,"start_at":%d,"end_at":%d,"allow_users":[1,2],"deny_users":[2],"cost":10,"draw_limit":2,"prizes":[{"name":"Gold","quota":50,"bps":10000}]}`, now-60, now+3600)
}

func TestRewardConfig(t *testing.T) {
	db := setupRewards(t)
	save := func(body string) map[string]any { return callSubscriptionHandler(t, CreateReward, 1, 0, body) }
	body := drawConfig()
	for _, bad := range []string{`"cost":-1`, `"draw_limit":0`, `"prizes":[{"name":"X","quota":50,"bps":10001}]`, `"prizes":[{"name":"X","quota":50,"bps":7000},{"name":"Y","quota":50,"bps":3001}]`, `"allow_users":[0]`, `"end_at":1`, `"kind":"other"`} {
		assert.Equal(t, false, save(body[:len(body)-1] + "," + bad + "}")["success"], bad)
	}
	response := save(body)
	require.Equal(t, true, response["success"], response)
	data := response["data"].(map[string]any)
	id := int(data["id"].(float64))
	require.Equal(t, float64(1), data["version"])
	var c rewards.RewardCampaign
	require.NoError(t, db.First(&c, id).Error)
	assert.True(t, c.Eligible(1))
	assert.False(t, c.Eligible(2))
	assert.False(t, c.Eligible(3))
	update := body[:len(body)-1] + `,"version":1,"enabled":false}`
	require.Equal(t, true, callSubscriptionHandler(t, UpdateReward, 1, id, update)["success"])
	assert.Equal(t, false, callSubscriptionHandler(t, UpdateReward, 1, id, update)["success"])
	var n int64
	require.NoError(t, db.Model(&rewards.RewardRevision{}).Count(&n).Error)
	assert.Equal(t, int64(2), n)
}

func TestRewardDeleteDrawPreservesHistory(t *testing.T) {
	db := setupRewards(t)
	var r rewards.RewardCampaign
	require.NoError(t, common.UnmarshalJsonStr(drawConfig(), &r))
	require.NoError(t, rewards.SaveRewardCampaign(&r, 3))
	key := common.GetUUID()
	paid, err := rewards.DrawReward(1, r.ID, r.Version, key, &r.Cost)
	require.NoError(t, err)
	remove := func(body string) bool {
		return callSubscriptionHandler(t, DeleteReward, 3, r.ID, body)["success"].(bool)
	}
	for _, body := range []string{`{}`, `{"version":0}`, `{"version":2}`} {
		require.False(t, remove(body))
	}
	require.True(t, remove(`{"version":1}`))
	require.False(t, remove(`{"version":1}`))
	require.False(t, remove(`{"version":2}`))
	list, err := rewards.ListRewardCampaigns()
	require.NoError(t, err)
	require.Empty(t, list)
	views, history, err := rewards.PersonalRewards(1)
	require.NoError(t, err)
	require.Empty(t, views)
	require.Equal(t, []rewards.RewardEntry{paid}, history)
	replay, err := rewards.DrawReward(1, r.ID, r.Version, key, nil)
	require.NoError(t, err)
	require.Equal(t, paid, replay)
	_, err = rewards.DrawReward(1, r.ID, r.Version, common.GetUUID(), &r.Cost)
	require.Error(t, err)
	r.Version++
	require.Error(t, rewards.SaveRewardCampaign(&r, 3), "deletion cannot be undone by sending the new version")
	var user model.User
	require.NoError(t, db.First(&user, 1).Error)
	require.Equal(t, 140, user.Quota)
	var revisions []rewards.RewardRevision
	require.NoError(t, db.Where("campaign_id = ?", r.ID).Order("version").Find(&revisions).Error)
	require.Len(t, revisions, 2)
	require.Equal(t, 3, revisions[1].AdminID)
	require.Contains(t, revisions[0].Snapshot, `"kind":"draw"`)
	require.Contains(t, revisions[1].Snapshot, `"kind":"deleted"`)
}

func TestRewardDeleteRebate(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	r := rewards.RewardCampaign{Kind: rewards.RewardRebate, Enabled: true, StartAt: now - 3600, EndAt: now + 300, RewardTerms: rewards.RewardTerms{Title: "Correction", Threshold: 1, Fixed: 15}}
	require.NoError(t, rewards.SaveRewardCampaign(&r, 3))
	require.NoError(t, db.Create(&model.Log{UserId: 1, CreatedAt: now - 600, Type: model.LogTypeConsume, Quota: 10}).Error)
	wallet, err := rewards.WalletRebates(1)
	require.NoError(t, err)
	require.Len(t, wallet, 1)
	require.NoError(t, rewards.DeleteRewardCampaign(r.ID, r.Version, 3))
	wallet, err = rewards.WalletRebates(1)
	require.NoError(t, err)
	require.Empty(t, wallet)
	// Simulate the deadline passing after cancellation.
	require.NoError(t, db.Model(&r).Update("end_at", now-120).Error)
	require.NoError(t, rewards.SettleDueRewards())
	var count int64
	require.NoError(t, db.Model(&rewards.RewardEntry{}).Count(&count).Error)
	require.Zero(t, count)
	var user model.User
	require.NoError(t, db.First(&user, 1).Error)
	require.Equal(t, 100, user.Quota)
}

func TestRewardDrawAdjustmentConfig(t *testing.T) {
	db := setupRewards(t)
	var config map[string]any
	require.NoError(t, common.UnmarshalJsonStr(drawConfig(), &config))
	config["prizes"] = []rewards.RewardPrize{{Name: "Gold", Quota: 50, BPS: 4000}, {Name: "Silver", Quota: 10, BPS: 1000}}
	config["cost"], config["fixed"], config["threshold"] = 0, 5, 10
	row := func(id, delta int) map[string]int { return map[string]int{"user_id": id, "delta_bps": delta} }
	rows := make([]map[string]int, 101)
	for i := range rows {
		rows[i] = row(i+1, -1)
	}
	save := func(kind string, adjustments ...map[string]int) map[string]any {
		config["kind"], config["draw_adjustments"] = kind, adjustments
		body, err := common.Marshal(config)
		require.NoError(t, err)
		return callSubscriptionHandler(t, CreateReward, 3, 0, string(body))
	}
	for _, invalid := range [][]map[string]int{
		{row(0, 1)}, {row(-1, 1)}, {row(common.MaxWalletQuota+1, 1)}, {row(1, 0)},
		{row(1, 5001)}, {row(1, -5001)}, {row(1, 1), row(1, -1)}, rows,
	} {
		assert.Equal(t, "Invalid reward rules", save("draw", invalid...)["message_key"])
	}
	for _, kind := range []string{"gift", "rebate"} {
		assert.Equal(t, "Invalid reward rules", save(kind, row(1, 1))["message_key"])
	}
	rows[0], rows[1] = row(1, -5000), row(2, 5000)
	created := save("draw", rows[:100]...)
	require.Equal(t, true, created["success"])
	data := created["data"].(map[string]any)
	require.Len(t, data["draw_adjustments"], 100)
	admin := callSubscriptionHandler(t, AdminRewards, 3, 0, "")["data"].(map[string]any)
	assert.Equal(t, []any{data}, admin["campaigns"])
	var revisions []rewards.RewardRevision
	require.NoError(t, db.Find(&revisions).Error)
	require.Len(t, revisions, 1)
	assert.Equal(t, 3, revisions[0].AdminID)
	var snapshot map[string]any
	require.NoError(t, common.UnmarshalJsonStr(revisions[0].Snapshot, &snapshot))
	assert.Equal(t, data, snapshot)
}

func TestRewardFreeDrawAdjustment(t *testing.T) {
	db := setupRewards(t)
	now := common.GetTimestamp()
	r := rewards.RewardCampaign{Kind: rewards.RewardDraw, Enabled: true, StartAt: now - 60, EndAt: now + 3600,
		RewardTerms: rewards.RewardTerms{Title: "Free", DrawLimit: 1,
			Prizes:          []rewards.RewardPrize{{Name: "Gold", Quota: 50, BPS: 5000}},
			DrawAdjustments: []rewards.DrawAdjustment{{UserID: 1, DeltaBPS: 5000}, {UserID: 2, DeltaBPS: -5000}}}}
	for _, terms := range []struct{ cost, entry, waiver int }{{10, 0, 0}, {0, 10, 0}, {10, 0, 20}} {
		r.Cost, r.DrawThreshold, r.FreeThreshold = terms.cost, terms.entry, terms.waiver
		require.Error(t, rewards.SaveRewardCampaign(&r, 3), "zero odds may not require payment or qualifying spend")
	}
	r.Cost, r.DrawThreshold, r.FreeThreshold = 0, 0, 0
	require.NoError(t, rewards.SaveRewardCampaign(&r, 3))
	for uid, amount := range map[int]int{1: 50, 2: 0} {
		key := common.GetUUID()
		play := func(k string) map[string]any {
			return callSubscriptionHandler(t, DrawReward, uid, r.ID, fmt.Sprintf(`{"version":1,"request_id":%q,"expected_cost":0}`, k))
		}
		res := play(key)
		require.Equal(t, true, res["success"], res)
		assert.EqualValues(t, amount, res["data"].(map[string]any)["reward"])
		assert.Equal(t, res, play(key))
		assert.Equal(t, "Participation limit reached", play(common.GetUUID())["message_key"])
		var user model.User
		require.NoError(t, db.First(&user, uid).Error)
		assert.Equal(t, 100+amount, user.Quota)
	}
}

func TestRewardPaidDrawRequiresExpectedCost(t *testing.T) {
	for _, tc := range []struct {
		name        string
		adjustments []rewards.DrawAdjustment
	}{
		{"no adjustments", nil},
		{"another user adjusted", []rewards.DrawAdjustment{{UserID: 2, DeltaBPS: -5000}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := setupRewards(t)
			now := common.GetTimestamp()
			r := rewards.RewardCampaign{Kind: rewards.RewardDraw, Enabled: true, StartAt: now - 60, EndAt: now + 3600,
				RewardTerms: rewards.RewardTerms{Title: "Daily", DrawLimit: 2, Cost: 10,
					Prizes: []rewards.RewardPrize{{Name: "Gold", Quota: 50, BPS: 10000}}, DrawAdjustments: tc.adjustments}}
			require.NoError(t, rewards.SaveRewardCampaign(&r, 3))
			key := common.GetUUID()
			missing := fmt.Sprintf(`{"version":1,"request_id":%q}`, key)
			const message = "Reward rules changed. Refresh and try again."
			assert.Equal(t, map[string]any{"success": false, "message": message, "message_key": message},
				callSubscriptionHandler(t, DrawReward, 1, r.ID, missing))
			var user model.User
			var attempts int64
			require.NoError(t, db.First(&user, 1).Error)
			assert.Equal(t, 100, user.Quota)
			require.NoError(t, db.Model(&rewards.RewardEntry{}).Count(&attempts).Error)
			assert.Zero(t, attempts)

			confirmed := fmt.Sprintf(`{"version":1,"request_id":%q,"expected_cost":10}`, key)
			first := callSubscriptionHandler(t, DrawReward, 1, r.ID, confirmed)
			require.Equal(t, true, first["success"], first)
			assert.Equal(t, first, callSubscriptionHandler(t, DrawReward, 1, r.ID, missing))
			require.NoError(t, db.First(&user, 1).Error)
			assert.Equal(t, 140, user.Quota)
			require.NoError(t, db.Model(&rewards.RewardEntry{}).Count(&attempts).Error)
			assert.EqualValues(t, 1, attempts)
		})
	}
}

func TestRewardDrawAdjustmentReplay(t *testing.T) {
	db := setupRewards(t)
	server := miniredis.RunT(t)
	oldRDB := common.RDB
	common.RDB = redis.NewClient(&redis.Options{Addr: server.Addr(), MaxRetries: -1})
	common.RedisEnabled = true
	t.Cleanup(func() { _ = common.RDB.Close(); common.RDB = oldRDB })
	now := common.GetTimestamp()
	r := rewards.RewardCampaign{Kind: rewards.RewardDraw, Enabled: true, StartAt: now - 60, EndAt: now + 3600,
		RewardTerms: rewards.RewardTerms{Title: "Daily", DrawLimit: 2, Cost: 10,
			Prizes:          []rewards.RewardPrize{{Name: "Gold", Quota: 50, BPS: 1}},
			DrawAdjustments: []rewards.DrawAdjustment{{UserID: 1, DeltaBPS: 9999}}}}
	require.NoError(t, rewards.SaveRewardCampaign(&r, 3))
	checkBalance := func(want int, attempts int64) {
		var user model.User
		require.NoError(t, db.First(&user, 1).Error)
		assert.Equal(t, want, user.Quota)
		cached, err := model.GetUserCache(1)
		require.NoError(t, err)
		assert.Equal(t, want, cached.Quota)
		var count int64
		require.NoError(t, db.Model(&rewards.RewardEntry{}).Where("user_id = ?", 1).Count(&count).Error)
		assert.Equal(t, attempts, count)
	}
	// Fail once after the debit and the cache reservation, before commit.
	failDebit := true
	require.NoError(t, db.Callback().Update().After("gorm:update").Register("test:reward_debit", func(tx *gorm.DB) {
		if failDebit && tx.Statement.Schema.Name == "User" {
			failDebit = false
			tx.AddError(gorm.ErrInvalidTransaction)
		}
	}))
	key := common.GetUUID()
	play := func(key string) map[string]any {
		body := fmt.Sprintf(`{"version":1,"request_id":%q,"expected_cost":10}`, key)
		return callSubscriptionHandler(t, DrawReward, 1, r.ID, body)
	}
	_, err := rewards.DrawReward(1, r.ID, r.Version, common.GetUUID(), nil)
	require.Error(t, err)
	require.True(t, failDebit)
	require.Equal(t, false, play(key)["success"])
	require.False(t, failDebit)
	checkBalance(100, 0)
	first := play(key)
	require.Equal(t, true, first["success"], first)
	assert.EqualValues(t, 50, first["data"].(map[string]any)["reward"])
	r.DrawAdjustments[0].DeltaBPS = 100
	require.NoError(t, rewards.SaveRewardCampaign(&r, 3))
	_, history, err := rewards.PersonalRewards(1)
	require.NoError(t, err)
	require.Len(t, history, 1)
	assert.Equal(t, 1, history[0].Version)
	assert.Equal(t, first, play(key))
	assert.Equal(t, "Reward rules changed. Refresh and try again.", play(common.GetUUID())["message_key"])
	checkBalance(140, 1)
}

func TestRewardDraw(t *testing.T) {
	db := setupRewards(t)
	setup := callSubscriptionHandler(t, CreateReward, 1, 0, drawConfig())
	require.Equal(t, true, setup["success"], setup)
	id := int(setup["data"].(map[string]any)["id"].(float64))
	play := func(uid, version, index int) map[string]any {
		return callSubscriptionHandler(t, DrawReward, uid, id, fmt.Sprintf(`{"version":%d,"request_id":"3a73ca76-6ad0-4af8-b97c-%012d","expected_cost":10}`, version, index))
	}
	for _, uid := range []int{2, 3} {
		assert.Equal(t, false, play(uid, 1, 1)["success"])
	}
	assert.Equal(t, false, play(1, 2, 1)["success"])
	first := play(1, 1, 1)
	require.Equal(t, true, first["success"], first)
	assert.Equal(t, first, play(1, 1, 1))
	assert.Equal(t, true, play(1, 1, 2)["success"])
	assert.Equal(t, false, play(1, 1, 3)["success"])
	var user model.User
	require.NoError(t, db.First(&user, 1).Error)
	assert.Equal(t, 180, user.Quota)
	var n int64
	require.NoError(t, db.Model(&rewards.RewardEntry{}).Count(&n).Error)
	assert.Equal(t, int64(2), n)
	for _, uid := range []int{1, 2, 3} {
		resp := callSubscriptionHandler(t, MyRewards, uid, 0, ``)
		require.Equal(t, true, resp["success"], resp)
		data := resp["data"].(map[string]any)
		encoded, err := common.Marshal(data)
		require.NoError(t, err)
		for _, field := range []string{"bps\"", "alias", "recent", "allow_users", "deny_users", "user_id", "reader", "participants", "request_id"} {
			assert.NotContains(t, string(encoded), `"`+field)
		}
		if uid == 1 {
			assert.Len(t, data["history"], 2)
			assert.Len(t, data["campaigns"], 1)
		} else {
			assert.Empty(t, data["history"])
			assert.Empty(t, data["campaigns"])
		}
	}
	admin := callSubscriptionHandler(t, AdminRewards, 1, 0, ``)["data"].(map[string]any)
	assert.Empty(t, admin["history"])
	assert.Contains(t, fmt.Sprint(admin["campaigns"]), "bps:10000")
}

func TestRewardDrawBatchWithoutRedis(t *testing.T) {
	db := setupRewards(t)
	batch, redis := common.BatchUpdateEnabled, common.RedisEnabled
	t.Cleanup(func() { common.BatchUpdateEnabled, common.RedisEnabled = batch, redis })
	common.BatchUpdateEnabled, common.RedisEnabled = false, false

	now := common.GetTimestamp()
	r := rewards.RewardCampaign{Kind: rewards.RewardDraw, StartAt: now - 60, EndAt: now + 3600, Enabled: true,
		RewardTerms: rewards.RewardTerms{Title: "Daily", Cost: 10, DrawLimit: 2, Prizes: []rewards.RewardPrize{{Name: "Gold", Quota: 50, BPS: 10000}}}}
	require.NoError(t, rewards.SaveRewardCampaign(&r, 1))
	key := common.GetUUID()
	first, err := rewards.DrawReward(1, r.ID, r.Version, key, &r.Cost)
	require.NoError(t, err)

	common.BatchUpdateEnabled = true
	replay, err := rewards.DrawReward(1, r.ID, r.Version, key, nil)
	require.NoError(t, err)
	assert.Equal(t, first, replay)
	rejected, err := rewards.DrawReward(1, r.ID, r.Version, common.GetUUID(), &r.Cost)
	assert.Equal(t, common.NewMessage("Reward unavailable"), err)
	assert.Zero(t, rejected)
	var entries []rewards.RewardEntry
	require.NoError(t, db.Find(&entries).Error)
	assert.Equal(t, []rewards.RewardEntry{first}, entries)
	var user model.User
	require.NoError(t, db.First(&user, 1).Error)
	assert.Equal(t, 140, user.Quota)

	r.Cost = 0
	require.NoError(t, rewards.SaveRewardCampaign(&r, 1))
	free, err := rewards.DrawReward(1, r.ID, r.Version, common.GetUUID(), nil)
	require.NoError(t, err)
	assert.Equal(t, 2, free.Attempt)
	assert.Zero(t, free.Cost)
	require.NoError(t, db.First(&user, 1).Error)
	assert.Equal(t, 190, user.Quota)
}

// The complete response for an eligible viewer, and the admin configuration,
// must be invariant under another person's activity in the same draw.
func TestRewardDrawPrivacy(t *testing.T) {
	setupRewards(t)
	now := common.GetTimestamp()
	r := rewards.RewardCampaign{Kind: rewards.RewardDraw, StartAt: now - 60, EndAt: now + 3600, Enabled: true,
		RewardTerms: rewards.RewardTerms{Title: "Shared draw", DrawLimit: 2, Prizes: []rewards.RewardPrize{{Name: "Gold", Quota: 5, BPS: 5000}},
			DrawAdjustments: []rewards.DrawAdjustment{{UserID: 1, DeltaBPS: 5000}}}}
	require.NoError(t, rewards.SaveRewardCampaign(&r, 3))
	view := func(uid int) map[string]any {
		resp := callSubscriptionHandler(t, MyRewards, uid, 0, "")
		require.Equal(t, true, resp["success"])
		return resp["data"].(map[string]any)
	}
	admin := func() map[string]any { return callSubscriptionHandler(t, AdminRewards, 3, 0, "") }
	before, config := view(2), admin()
	require.Len(t, before["campaigns"], 1)
	require.Empty(t, before["history"])
	for _, uid := range []int{1, 2, 1} {
		other := 3 - uid
		unchanged := view(other)
		body := fmt.Sprintf(`{"version":1,"request_id":%q}`, common.GetUUID())
		resp := callSubscriptionHandler(t, DrawReward, uid, r.ID, body)
		require.Equal(t, true, resp["success"], resp)
		entry := resp["data"].(map[string]any)
		require.Equal(t, unchanged, view(other))
		require.Equal(t, config, admin())
		history := view(uid)["history"].([]any)
		require.Equal(t, history[0], entry)
		assert.Equal(t, float64(len(history)), entry["id"], "ids must be local to each user and campaign")
		for _, key := range []string{"user_id", "username", "alias", "participants", "total", "request_id", "bps", "draw_adjustments", "delta_bps", "adjustment_ack"} {
			assert.NotContains(t, entry, key)
		}
	}
}

func TestRewardRebate(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	end := common.GetTimestamp() - 120
	start := end - 1000
	makeRebate := func(threshold, fixed, rate int) rewards.RewardCampaign {
		r := rewards.RewardCampaign{Kind: "rebate", StartAt: start, EndAt: end, Enabled: true, RewardTerms: rewards.RewardTerms{Title: "Week", Threshold: threshold, Fixed: fixed, RateBPS: rate, AllowUsers: []int{1, 2}, DenyUsers: []int{2}}}
		require.NoError(t, rewards.SaveRewardCampaign(&r, 1))
		return r
	}
	require.NoError(t, db.Create(&[]model.Log{
		{UserId: 1, CreatedAt: start - 1, Type: model.LogTypeConsume, Quota: 500},
		{UserId: 1, CreatedAt: start, Type: model.LogTypeConsume, Quota: 110},
		{UserId: 1, CreatedAt: start + 1, Type: model.LogTypeRefund, Quota: 30},
		{UserId: 1, CreatedAt: start + 2, Type: model.LogTypeTopup, Quota: 500},
		{UserId: 1, CreatedAt: end - 1, Type: model.LogTypeConsume, Quota: 500, Other: `{"is_task":true}`},
		{UserId: 1, CreatedAt: end, Type: model.LogTypeConsume, Quota: 500},
		{UserId: 2, CreatedAt: start, Type: model.LogTypeConsume, Quota: 500},
		{UserId: 3, CreatedAt: start, Type: model.LogTypeConsume, Quota: 500},
	}).Error)
	require.NoError(t, db.Create(&[]model.Task{{UserId: 1, Quota: 20, Status: model.TaskStatusSuccess, FinishTime: end - 1}, {UserId: 1, Quota: 400, Status: model.TaskStatusInProgress, SubmitTime: start}, {UserId: 1, Quota: 400, Status: model.TaskStatusFailure, FinishTime: end - 1}}).Error)
	a := makeRebate(100, 0, 1250)
	makeRebate(99, 42, 0)
	makeRebate(101, 55, 0)
	a.RateBPS = 9000
	require.Error(t, rewards.SaveRewardCampaign(&a, 1))
	views, _, err := rewards.PersonalRewards(1)
	require.NoError(t, err)
	require.Len(t, views, 3)
	assert.Equal(t, 100, views[0].Spend)
	// Outstanding campaigns must still settle exactly once after uninstall.
	require.NoError(t, db.Save(&model.Option{Key: "BusinessPlugins", Value: "[]"}).Error)
	for range 2 {
		require.NoError(t, rewards.SettleDueRewards())
	}
	var users []model.User
	require.NoError(t, db.Order("id").Find(&users).Error)
	require.Len(t, users, 3)
	assert.Equal(t, 154, users[0].Quota)
	assert.Equal(t, 100, users[1].Quota)
	assert.Equal(t, 100, users[2].Quota)
	var entries []rewards.RewardEntry
	require.NoError(t, db.Find(&entries).Error)
	require.Len(t, entries, 2)
	for _, e := range entries {
		assert.Equal(t, 1, e.UserID)
		assert.Equal(t, 100, e.Spend)
	}
	var done int64
	require.NoError(t, db.Model(&rewards.RewardCampaign{}).Where("settled = ?", true).Count(&done).Error)
	assert.Equal(t, int64(3), done)
}

func TestRewardRebateTaskCompletionTime(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	end := common.GetTimestamp() - 120
	start := end - 1000
	r := rewards.RewardCampaign{Kind: rewards.RewardRebate, StartAt: start, EndAt: end, Enabled: true,
		RewardTerms: rewards.RewardTerms{Title: "Task rebate", Threshold: 1, RateBPS: 10000}}
	require.NoError(t, rewards.SaveRewardCampaign(&r, 1))
	require.NoError(t, db.Create(&[]model.Task{
		{UserId: 1, Quota: 10, Status: model.TaskStatusSuccess, FinishTime: 0, UpdatedAt: start},
		{UserId: 1, Quota: 100, Status: model.TaskStatusSuccess, FinishTime: 0, UpdatedAt: start - 1},
		{UserId: 1, Quota: 100, Status: model.TaskStatusSuccess, FinishTime: 0, UpdatedAt: end},
		{UserId: 1, Quota: 100, Status: model.TaskStatusFailure, FinishTime: 0, UpdatedAt: start},
		{UserId: 1, Quota: 30, Status: model.TaskStatusSuccess, FinishTime: start, UpdatedAt: end},
		{UserId: 1, Quota: 100, Status: model.TaskStatusSuccess, FinishTime: start - 1, UpdatedAt: start},
		{UserId: 1, Quota: 100, Status: model.TaskStatusSuccess, FinishTime: end, UpdatedAt: start},
	}).Error)
	// Omit the column to persist SQL NULL rather than Go's zero value.
	require.NoError(t, db.Omit("FinishTime").Create(&model.Task{UserId: 1, Quota: 20, Status: model.TaskStatusSuccess, UpdatedAt: end - 1}).Error)

	views, _, err := rewards.PersonalRewards(1)
	require.NoError(t, err)
	require.Len(t, views, 1)
	assert.Equal(t, 60, views[0].Spend)
	require.NoError(t, rewards.SettleDueRewards())
	var entry rewards.RewardEntry
	require.NoError(t, db.Where("campaign_id = ? AND user_id = ?", r.ID, 1).First(&entry).Error)
	assert.Equal(t, 60, entry.Spend)
	assert.Equal(t, 60, entry.Reward)
	var user model.User
	require.NoError(t, db.First(&user, 1).Error)
	assert.Equal(t, 160, user.Quota)
}

func TestRewardWalletAndGift(t *testing.T) {
	db := setupRewards(t)
	r := rewards.RewardCampaign{Kind: "draw", StartAt: common.GetTimestamp() - 5, EndAt: common.GetTimestamp() + 3600, Enabled: true, RewardTerms: rewards.RewardTerms{Title: "Fee", DrawLimit: 1, Prizes: []rewards.RewardPrize{{Name: "A", Quota: 1, BPS: 5000}, {Name: "B", Quota: 50, BPS: 5000}}, Cost: 101}}
	require.NoError(t, rewards.SaveRewardCampaign(&r, 1))
	_, err := rewards.DrawReward(1, r.ID, 1, common.GetUUID(), &r.Cost)
	require.Equal(t, common.NewMessage("Insufficient balance"), err)
	r.Cost = 0
	require.NoError(t, rewards.SaveRewardCampaign(&r, 1))
	_, err = rewards.DrawReward(1, r.ID, 1, common.GetUUID(), nil)
	require.Error(t, err)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", 1).Update("quota", common.MaxWalletQuota-2).Error)
	// Even a potentially overflowing payout must stop the draw before selection.
	require.Error(t, r.CheckWallet(common.MaxWalletQuota-2))
	_, err = rewards.DrawReward(1, r.ID, 2, common.GetUUID(), nil)
	require.Error(t, err)
	var n int64
	require.NoError(t, db.Model(&rewards.RewardEntry{}).Count(&n).Error)
	assert.Zero(t, n)
	key := common.GetUUID()
	results := make(chan error, 2)
	for range 2 {
		go func() { _, e := rewards.DrawReward(2, r.ID, 2, key, nil); results <- e }()
	}
	require.NoError(t, <-results)
	require.NoError(t, <-results)
	require.NoError(t, db.Model(&rewards.RewardEntry{}).Count(&n).Error)
	assert.Equal(t, int64(1), n)
	g := rewards.RewardCampaign{Kind: "gift", StartAt: r.StartAt, EndAt: r.EndAt, Enabled: true, RewardTerms: rewards.RewardTerms{Title: "Bonus", Fixed: 10}}
	require.Error(t, rewards.SaveRewardCampaign(&g, 1))
	g.AllowUsers = []int{3}
	require.NoError(t, rewards.SaveRewardCampaign(&g, 1))
	_, err = rewards.DrawReward(2, g.ID, 1, common.GetUUID(), nil)
	require.Error(t, err)
	entry, err := rewards.DrawReward(3, g.ID, 1, common.GetUUID(), nil)
	require.NoError(t, err)
	assert.Equal(t, 10, entry.Reward)
	assert.Zero(t, entry.Cost)
	_, err = rewards.DrawReward(3, g.ID, 1, common.GetUUID(), nil)
	require.Error(t, err)
	var u model.User
	require.NoError(t, db.First(&u, 3).Error)
	assert.Equal(t, 110, u.Quota)
}

func TestRewardPluginLifecycle(t *testing.T) {
	db := setupRewards(t)
	var r rewards.RewardCampaign
	require.NoError(t, common.UnmarshalJsonStr(drawConfig(), &r))
	require.NoError(t, rewards.SaveRewardCampaign(&r, 3))
	key := common.GetUUID()
	paid, err := rewards.DrawReward(1, r.ID, r.Version, key, &r.Cost)
	require.NoError(t, err)
	require.NoError(t, db.Save(&model.Option{Key: "BusinessPlugins", Value: `[{"id":"gift","version":1,"enabled":true}]`}).Error)
	views, history, err := rewards.PersonalRewards(1)
	require.NoError(t, err)
	assert.Empty(t, views)
	assert.Empty(t, history)
	assert.Error(t, rewards.SaveRewardCampaign(&r, 3))
	_, err = rewards.DrawReward(1, r.ID, r.Version, common.GetUUID(), &r.Cost)
	require.Error(t, err)
	replay, err := rewards.DrawReward(1, r.ID, r.Version, key, nil)
	require.NoError(t, err)
	assert.Equal(t, paid, replay)
	require.NoError(t, db.Save(&model.Option{Key: "BusinessPlugins", Value: `[{"id":"draw","version":1,"enabled":true}]`}).Error)
	views, history, err = rewards.PersonalRewards(1)
	require.NoError(t, err)
	require.Len(t, views, 1)
	require.Len(t, history, 1)
	var user model.User
	require.NoError(t, db.First(&user, 1).Error)
	assert.Equal(t, 140, user.Quota)
}
