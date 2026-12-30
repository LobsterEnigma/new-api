package controller

import (
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/rewards"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRewardAdjustmentPrivate(t *testing.T) {
	setupRewards(t)
	now := common.GetTimestamp()
	body := fmt.Sprintf(`{"kind":"draw","title":"Weekly","enabled":true,"start_at":%d,"end_at":%d,"draw_limit":3,"prizes":[{"name":"Gold","quota":20,"bps":2000}],"draw_adjustments":[{"user_id":1,"delta_bps":-500},{"user_id":2,"delta_bps":200}]}`, now-600, now+300)
	require.Equal(t, true, callSubscriptionHandler(t, CreateReward, 3, 0, body)["success"])
	for _, uid := range []int{1, 2, 3} {
		res := callSubscriptionHandler(t, MyRewards, uid, 0, ``)
		require.Equal(t, true, res["success"], res)
		data := res["data"].(map[string]any)
		rows := data["campaigns"].([]any)
		require.Len(t, rows, 1)
		row := rows[0].(map[string]any)
		assert.NotContains(t, row, "draw_adjustment")
		assert.NotContains(t, row, "draw_adjustments")
		assert.NotContains(t, row["prizes"].([]any)[0].(map[string]any), "bps")
	}
}

func TestRewardWalletRebates(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	for _, tc := range []struct {
		name       string
		start, end int64
		enabled    bool
	}{
		{"active", now - 100, now + 100, true}, {"future", now + 100, now + 200, true},
		{"ended", now - 100, now, true}, {"disabled", now - 100, now + 100, false},
	} {
		c := rewards.RewardCampaign{Enabled: tc.enabled, Kind: rewards.RewardRebate, StartAt: tc.start, EndAt: tc.end,
			RewardTerms: rewards.RewardTerms{Title: tc.name, AllowUsers: []int{1, 2}, DenyUsers: []int{2}, Threshold: 20, RateBPS: 1500, RewardSpendRules: rewards.RewardSpendRules{RebateCap: 10, SpendGroups: []string{"vip"}}}}
		require.NoError(t, rewards.SaveRewardCampaign(&c, 3))
	}
	require.Equal(t, true, callSubscriptionHandler(t, CreateReward, 3, 0, drawConfig())["success"])
	check := func(uid, spend, want int) {
		t.Helper()
		res := callSubscriptionHandler(t, MyWalletRebates, uid, 0, ``)
		require.Equal(t, true, res["success"], res)
		data := res["data"].(map[string]any)
		require.Len(t, data, 1)
		rows := data["campaigns"].([]any)
		if uid != 1 {
			assert.Empty(t, rows)
			return
		}
		require.Len(t, rows, 1)
		row := rows[0].(map[string]any)
		assert.Equal(t, "active", row["title"])
		assert.NotContains(t, row, "allow_users")
		assert.NotContains(t, row, "deny_users")
		assert.EqualValues(t, spend, row["spend"])
		assert.EqualValues(t, want, row["estimated_rebate"])
	}
	check(2, 0, 0)
	check(3, 0, 0)
	require.NoError(t, db.Create(&[]model.Log{{UserId: 1, Group: "pro", Type: model.LogTypeConsume, CreatedAt: now, Quota: 99}, {UserId: 2, Group: "vip", Type: model.LogTypeConsume, CreatedAt: now, Quota: 90}}).Error)
	for _, step := range []struct{ kind, amount, net, estimate int }{
		{model.LogTypeConsume, 20, 20, 3}, {model.LogTypeRefund, 1, 19, 0},
		{model.LogTypeConsume, 12, 31, 4}, {model.LogTypeConsume, 69, 100, 10},
	} {
		require.NoError(t, db.Create(&model.Log{UserId: 1, Group: "vip", Type: step.kind, CreatedAt: now, Quota: step.amount}).Error)
		check(1, step.net, step.estimate)
	}
	var n int64
	require.NoError(t, db.Model(&rewards.RewardEntry{}).Count(&n).Error)
	assert.Zero(t, n)
}

// Match the CNY editor fixture (500,000 units/USD, 7 CNY/USD). Amounts on
// the wire are whole units, not yuan. Exercise both sides of the threshold.
func TestRewardWalletConvertedThreshold(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	body := fmt.Sprintf(`{"kind":"rebate","title":"Winter","enabled":true,"start_at":%d,"end_at":%d,"threshold":1428572,"fixed":250000,"rebate_cap":714285}`, now-600, now+600)
	res := callSubscriptionHandler(t, CreateReward, 3, 0, body)
	require.Equal(t, true, res["success"], res)
	for i, spend := range []int{21, 1428571, 1428572} {
		uid := i + 1
		require.NoError(t, db.Create(&model.Log{UserId: uid, Type: model.LogTypeConsume, CreatedAt: now, Quota: spend}).Error)
		data := callSubscriptionHandler(t, MyWalletRebates, uid, 0, ``)
		require.Equal(t, true, data["success"], data)
		rows := data["data"].(map[string]any)["campaigns"].([]any)
		require.Len(t, rows, 1)
		row := rows[0].(map[string]any)
		assert.EqualValues(t, spend, row["spend"])
		assert.EqualValues(t, 1428572, row["threshold"])
		assert.EqualValues(t, []int{0, 0, 250000}[i], row["estimated_rebate"])
	}
}

func TestRewardWalletFixedPreview(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	for _, cap := range []int{0, 10} {
		c := rewards.RewardCampaign{Enabled: true, Kind: rewards.RewardRebate, StartAt: now - 60, EndAt: now + 600,
			RewardTerms: rewards.RewardTerms{Title: "Fixed", Threshold: 20, Fixed: 15, RewardSpendRules: rewards.RewardSpendRules{RebateCap: cap}}}
		require.NoError(t, rewards.SaveRewardCampaign(&c, 3))
	}
	task := model.Task{UserId: 1, Quota: 20, Status: model.TaskStatusSuccess, FinishTime: now, BillingPending: true}
	require.NoError(t, db.Create(&task).Error)
	views, err := rewards.WalletRebates(1)
	require.NoError(t, err)
	require.Len(t, views, 2)
	assert.Zero(t, views[0].EstimatedRebate)
	assert.Zero(t, views[1].EstimatedRebate)
	require.NoError(t, task.FinalizeTaskBilling())
	views, err = rewards.WalletRebates(1)
	require.NoError(t, err)
	require.Len(t, views, 2)
	assert.Equal(t, 15, views[0].EstimatedRebate)
	assert.Equal(t, 10, views[1].EstimatedRebate)
}

func TestRewardRebateCap(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	for _, rule := range []string{`"fixed":40`, `"rate_bps":2500`} {
		body := fmt.Sprintf(`{"kind":"rebate","title":"Cap","enabled":true,"start_at":%d,"end_at":%d,"threshold":50,"rebate_cap":15,%s}`, now-3600, now-120, rule)
		resp := callSubscriptionHandler(t, CreateReward, 3, 0, body)
		require.Equal(t, true, resp["success"], resp)
		assert.EqualValues(t, 15, resp["data"].(map[string]any)["rebate_cap"])
	}
	require.NoError(t, db.Create(&[]model.Log{{UserId: 1, CreatedAt: now - 200, Type: model.LogTypeConsume, Quota: 100}, {UserId: 2, CreatedAt: now - 200, Type: model.LogTypeConsume, Quota: 52}}).Error)
	for range 2 {
		require.NoError(t, rewards.SettleDueRewards())
	}
	for uid, want := range map[int]int{1: 130, 2: 128, 3: 100} {
		var user model.User
		require.NoError(t, db.First(&user, uid).Error)
		assert.Equal(t, want, user.Quota)
	}
	var entries []rewards.RewardEntry
	require.NoError(t, db.Find(&entries).Error)
	require.Len(t, entries, 4)
	for _, e := range entries {
		assert.LessOrEqual(t, e.Reward, 15)
	}
}

func TestRewardRebateWaitsForPendingSpend(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	start, end := now-3600, now-120
	rebate := rewards.RewardCampaign{Kind: rewards.RewardRebate, Enabled: true, StartAt: start, EndAt: end,
		RewardTerms: rewards.RewardTerms{Title: "VIP", Threshold: 60, RateBPS: 2500, RewardSpendRules: rewards.RewardSpendRules{SpendGroups: []string{"vip"}}}}
	require.NoError(t, rewards.SaveRewardCampaign(&rebate, 3))
	other := rewards.RewardCampaign{Kind: rewards.RewardRebate, Enabled: true, StartAt: start, EndAt: end,
		RewardTerms: rewards.RewardTerms{Title: "Other", Threshold: 60, Fixed: 5, DenyUsers: []int{1, 2}}}
	require.NoError(t, rewards.SaveRewardCampaign(&other, 3))
	tasks := []model.Task{
		{UserId: 1, Group: "vip", Status: model.TaskStatusSuccess, UpdatedAt: start, BillingPending: true},
		{UserId: 2, Group: "vip", Status: model.TaskStatusSuccess, FinishTime: start, Quota: 60, SubmissionPending: true},
		{UserId: 2, Group: "vip", Status: model.TaskStatusSuccess, FinishTime: start, Quota: 100},
		{UserId: 3, Group: "vip", Status: model.TaskStatusSuccess, FinishTime: start, Quota: 80},
		{UserId: 3, Group: "vip", Status: model.TaskStatusSuccess, FinishTime: end, BillingPending: true},
		{UserId: 3, Group: "vip", Status: model.TaskStatusFailure, FinishTime: start, SubmissionPending: true},
		{UserId: 1, Group: "pro", Status: model.TaskStatusSuccess, FinishTime: start, BillingPending: true},
	}
	require.NoError(t, db.Create(&tasks).Error)
	// The confirmed task predates both pending columns.
	require.NoError(t, db.Model(&tasks[3]).UpdateColumns(map[string]any{"reward_billing_pending": nil, "reward_submission_pending": nil}).Error)
	require.NoError(t, rewards.SettleDueRewards())
	views, history, err := rewards.PersonalRewards(2)
	require.NoError(t, err)
	require.Len(t, views, 1)
	assert.Equal(t, 100, views[0].Spend)
	assert.False(t, views[0].Settled)
	assert.Empty(t, history, "do not lock in a partial percentage rebate")
	var settled []int
	require.NoError(t, db.Model(&rewards.RewardCampaign{}).Where("settled = ?", true).Pluck("id", &settled).Error)
	assert.Equal(t, []int{other.ID}, settled)
	var balances []int
	require.NoError(t, db.Model(&model.User{}).Order("id").Pluck("quota", &balances).Error)
	assert.Equal(t, []int{100, 100, 125}, balances)
	require.EqualError(t, rewards.DeleteRewardCampaign(rebate.ID, rebate.Version, 3), common.NewMessage("Rebates are being paid. Wait for settlement to finish before deleting this campaign.").Error())

	require.NoError(t, tasks[1].ConfirmSubmissionFunding())
	require.NoError(t, rewards.SettleDueRewards())
	require.NoError(t, db.Model(&model.User{}).Order("id").Pluck("quota", &balances).Error)
	assert.Equal(t, []int{100, 140, 125}, balances)
	require.NoError(t, db.First(&rebate, rebate.ID).Error)
	assert.False(t, rebate.Settled, "a zero reservation may still reach the threshold")
	tasks[0].Quota = 60
	require.NoError(t, tasks[0].FinalizeTaskBilling())
	for range 2 {
		require.NoError(t, rewards.SettleDueRewards())
	}
	require.NoError(t, db.First(&rebate, rebate.ID).Error)
	assert.True(t, rebate.Settled)
	require.NoError(t, rewards.DeleteRewardCampaign(rebate.ID, rebate.Version, 3))
	require.NoError(t, rewards.SettleDueRewards())
	var entries []rewards.RewardEntry
	require.NoError(t, db.Where("campaign_id = ?", rebate.ID).Order("user_id").Find(&entries).Error)
	require.Len(t, entries, 3)
	for i, e := range entries {
		assert.Equal(t, i+1, e.UserID)
		assert.Equal(t, []int{60, 160, 80}[i], e.Spend)
		assert.Equal(t, []int{15, 40, 20}[i], e.Reward)
	}
	require.NoError(t, db.Model(&model.User{}).Order("id").Pluck("quota", &balances).Error)
	assert.Equal(t, []int{115, 140, 125}, balances)
}

func TestRewardScopedSpend(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	start := now - 3600
	body := fmt.Sprintf(`{"kind":"rebate","title":"VIP","enabled":true,"start_at":%d,"end_at":%d,"threshold":100,"rebate_cap":11,"rate_bps":2000,"spend_groups":["vip","pro"]}`, start, now-120)
	resp := callSubscriptionHandler(t, CreateReward, 3, 0, body)
	require.Equal(t, true, resp["success"], resp)
	require.NoError(t, db.Create(&[]model.Log{
		{UserId: 1, Group: "vip", CreatedAt: start, Type: model.LogTypeConsume, Quota: 80},
		{UserId: 1, Group: "vip", CreatedAt: start, Type: model.LogTypeRefund, Quota: 10},
		{UserId: 1, Group: "VIP", CreatedAt: start, Type: model.LogTypeConsume, Quota: 200},
		{UserId: 1, Group: "default", CreatedAt: start, Type: model.LogTypeRefund, Quota: 800},
		{UserId: 1, Group: "pro", CreatedAt: start, Type: model.LogTypeConsume, Quota: 88, Other: `{"is_task":true}`},
		{UserId: 2, Group: "vip", CreatedAt: start, Type: model.LogTypeConsume, Quota: 99},
		{UserId: 2, Group: "default", CreatedAt: start, Type: model.LogTypeConsume, Quota: 900},
		{UserId: 2, CreatedAt: start, Type: model.LogTypeConsume, Quota: 100},
	}).Error)
	require.NoError(t, db.Create(&[]model.Task{
		{UserId: 1, Group: "pro", Status: model.TaskStatusSuccess, Quota: 30, FinishTime: start},
		{UserId: 2, Group: "default", Status: model.TaskStatusSuccess, Quota: 100, FinishTime: start},
	}).Error)
	for uid, spend := range map[int]int{1: 100, 2: 99} {
		res := callSubscriptionHandler(t, MyRewards, uid, 0, "")
		require.Equal(t, true, res["success"], res)
		v := res["data"].(map[string]any)["campaigns"].([]any)[0].(map[string]any)
		assert.EqualValues(t, spend, v["spend"])
		assert.EqualValues(t, 11, v["rebate_cap"])
		require.NotNil(t, v["spend_groups"])
		assert.ElementsMatch(t, []string{"vip", "pro"}, v["spend_groups"])
	}
	require.NoError(t, rewards.SettleDueRewards())
	var entries []rewards.RewardEntry
	require.NoError(t, db.Find(&entries).Error)
	require.Len(t, entries, 1)
	assert.Equal(t, 1, entries[0].UserID)
	assert.Equal(t, 11, entries[0].Reward)
	assert.Equal(t, 100, entries[0].Spend)
}

func TestRewardDrawCampaignWindow(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	start, end := now-300, now+600
	var campaign rewards.RewardCampaign
	require.NoError(t, common.UnmarshalJsonStr(drawConfig(), &campaign))
	campaign.StartAt, campaign.EndAt = start, end
	campaign.DrawThreshold, campaign.FreeThreshold = 100, 150
	require.NoError(t, rewards.SaveRewardCampaign(&campaign, 3))
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", 1).Update("used_quota", 1000000).Error)
	require.NoError(t, db.Create(&[]model.Log{
		{UserId: 1, CreatedAt: start - 1, Type: model.LogTypeConsume, Quota: 500},
		{UserId: 1, CreatedAt: start, Type: model.LogTypeConsume, Quota: 100},
		{UserId: 1, CreatedAt: start + 1, Type: model.LogTypeRefund, Quota: 1},
		{UserId: 1, CreatedAt: end, Type: model.LogTypeConsume, Quota: 500},
	}).Error)
	require.NoError(t, db.Create(&[]model.Task{
		{UserId: 1, Status: model.TaskStatusSuccess, FinishTime: start - 1, Quota: 500},
		{UserId: 1, Status: model.TaskStatusSuccess, FinishTime: end, Quota: 500},
	}).Error)
	check := func(spend, price int) {
		t.Helper()
		views, _, err := rewards.PersonalRewards(1)
		require.NoError(t, err)
		require.Len(t, views, 1)
		require.Equal(t, spend, views[0].Spend)
		require.Equal(t, price, views[0].EffectiveCost)
	}
	draw := func(price int) error {
		_, err := rewards.DrawReward(1, campaign.ID, campaign.Version, common.GetUUID(), &price)
		return err
	}
	check(99, 10)
	// Future timestamps inside the campaign cannot unlock either tier yet.
	require.NoError(t, db.Create(&model.Log{UserId: 1, CreatedAt: now + 120, Type: model.LogTypeConsume, Quota: 500}).Error)
	require.NoError(t, db.Create(&model.Task{UserId: 1, Status: model.TaskStatusSuccess, FinishTime: now + 120, Quota: 500}).Error)
	check(99, 10)
	require.EqualError(t, draw(10), common.NewMessage("Draw spend threshold not reached").Error())
	require.NoError(t, db.Create(&model.Log{UserId: 1, CreatedAt: now, Type: model.LogTypeConsume, Quota: 1}).Error)
	check(100, 10)
	require.Error(t, draw(0))
	require.NoError(t, draw(10))
	require.NoError(t, db.Create(&model.Task{UserId: 1, Status: model.TaskStatusSuccess, FinishTime: start, Quota: 50}).Error)
	check(150, 0)
	require.NoError(t, draw(0))
}

func TestRewardRunningRebateEdit(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	r := rewards.RewardCampaign{Kind: rewards.RewardRebate, Enabled: true, StartAt: now - 300, EndAt: now + 600,
		RewardTerms: rewards.RewardTerms{Title: "Week", Threshold: 200, Fixed: 5}}
	require.NoError(t, rewards.SaveRewardCampaign(&r, 3))
	require.NoError(t, db.Create(&[]model.Log{
		{UserId: 1, CreatedAt: now - 280, Type: model.LogTypeConsume, Quota: 40},
		{UserId: 1, CreatedAt: now - 200, Type: model.LogTypeConsume, Quota: 100},
	}).Error)
	before, err := rewards.WalletRebates(1)
	require.NoError(t, err)
	require.Len(t, before, 1)
	require.Equal(t, 140, before[0].Spend)
	require.Zero(t, before[0].EstimatedRebate)
	r.StartAt, r.EndAt = now-250, now+900
	r.Threshold, r.Fixed, r.RateBPS, r.RebateCap = 100, 0, 2000, 15
	body, err := common.Marshal(r)
	require.NoError(t, err)
	update := func() map[string]any { return callSubscriptionHandler(t, UpdateReward, 3, r.ID, string(body)) }
	result := update()
	require.Equal(t, true, result["success"], result)
	require.Equal(t, false, update()["success"], "stale revision")
	after, err := rewards.WalletRebates(1)
	require.NoError(t, err)
	require.Len(t, after, 1)
	require.Equal(t, 100, after[0].Spend)
	require.Equal(t, 15, after[0].EstimatedRebate)
	var revisions []rewards.RewardRevision
	require.NoError(t, db.Where("campaign_id = ?", r.ID).Order("version").Find(&revisions).Error)
	require.Len(t, revisions, 2)
	require.Equal(t, 2, revisions[1].Version)
	// Advance the fixture beyond settlement grace; edits must not reopen it.
	require.NoError(t, db.Model(&r).Update("end_at", now-120).Error)
	require.NoError(t, db.First(&r, r.ID).Error)
	changed := r
	changed.EndAt = now + 3600
	require.Error(t, rewards.SaveRewardCampaign(&changed, 3))
	for range 2 {
		require.NoError(t, rewards.SettleDueRewards())
	}
	var entries []rewards.RewardEntry
	require.NoError(t, db.Where("campaign_id = ?", r.ID).Find(&entries).Error)
	require.Len(t, entries, 1)
	require.Equal(t, 15, entries[0].Reward)
	require.Equal(t, 2, entries[0].Version)
	require.Error(t, rewards.SaveRewardCampaign(&r, 3))
}

func TestRewardDrawSpend(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	data := drawConfig()
	resp := callSubscriptionHandler(t, CreateReward, 3, 0, data[:len(data)-1]+`,"draw_limit":3,"draw_threshold":100,"free_threshold":150,"free_limit":1,"spend_groups":["vip","pro"]}`)
	require.Equal(t, true, resp["success"], resp)
	id := int(resp["data"].(map[string]any)["id"].(float64))
	log := func(group string, kind, amount int) {
		require.NoError(t, db.Create(&model.Log{UserId: 1, Group: group, CreatedAt: now, Type: kind, Quota: amount}).Error)
	}
	view := func() map[string]any {
		res := callSubscriptionHandler(t, MyRewards, 1, 0, "")
		require.Equal(t, true, res["success"], res)
		return res["data"].(map[string]any)["campaigns"].([]any)[0].(map[string]any)
	}
	draw := func(key string, cost int) map[string]any {
		return callSubscriptionHandler(t, DrawReward, 1, id, fmt.Sprintf(`{"version":1,"request_id":%q,"expected_cost":%d}`, key, cost))
	}
	log("default", model.LogTypeConsume, 600)
	log("vip", model.LogTypeConsume, 99)
	require.Equal(t, false, draw(common.GetUUID(), 10)["success"], "other groups cannot unlock admission")
	v := view()
	assert.EqualValues(t, 99, v["spend"])
	assert.EqualValues(t, 100, v["draw_threshold"])
	assert.EqualValues(t, 150, v["free_threshold"])
	assert.EqualValues(t, 1, v["free_limit"])
	assert.EqualValues(t, 0, v["used"])
	log("pro", model.LogTypeConsume, 1)
	require.Equal(t, false, draw(common.GetUUID(), 0)["success"], "cannot request free price")
	require.Equal(t, true, draw(common.GetUUID(), 10)["success"])
	require.NoError(t, db.Create(&model.Task{UserId: 1, Group: "pro", Status: model.TaskStatusSuccess, Quota: 50, FinishTime: now}).Error)
	v = view()
	assert.EqualValues(t, 0, v["effective_cost"])
	assert.EqualValues(t, 150, v["spend"])
	log("vip", model.LogTypeRefund, 1)
	require.Equal(t, false, draw(common.GetUUID(), 0)["success"], "stale free quote must never charge")
	log("vip", model.LogTypeConsume, 1)
	require.Equal(t, false, draw(common.GetUUID(), 10)["success"], "stale paid quote")
	key := common.GetUUID()
	free := draw(key, 0)
	require.Equal(t, true, free["success"], free)
	assert.EqualValues(t, 0, free["data"].(map[string]any)["cost"])
	require.Equal(t, free, draw(key, 0))
	v = view()
	assert.EqualValues(t, 1, v["free_used"])
	assert.EqualValues(t, 10, v["effective_cost"])
	assert.EqualValues(t, 2, v["used"])
	require.Equal(t, false, draw(common.GetUUID(), 0)["success"])
	require.Equal(t, false, callSubscriptionHandler(t, DrawReward, 1, id, fmt.Sprintf(`{"version":1,"request_id":%q}`, common.GetUUID()))["success"], "dynamic fee requires an explicit quote")
	require.Equal(t, true, draw(common.GetUUID(), 10)["success"])
	require.Equal(t, false, draw(common.GetUUID(), 10)["success"])
	var u model.User
	require.NoError(t, db.First(&u, 1).Error)
	assert.Equal(t, 230, u.Quota)
	var rows []rewards.RewardEntry
	require.NoError(t, db.Order("attempt").Find(&rows).Error)
	require.Len(t, rows, 3)
	assert.Equal(t, []int{10, 0, 10}, []int{rows[0].Cost, rows[1].Cost, rows[2].Cost})
}

func TestRewardSpendValidation(t *testing.T) {
	db := setupRewards(t)
	now := common.GetTimestamp()
	draw := drawConfig()
	rebate := fmt.Sprintf(`{"kind":"rebate","title":"VIP","enabled":true,"start_at":%d,"end_at":%d,"threshold":100,"fixed":20}`, now-3600, now+120)
	save := func(body, fields string) map[string]any {
		return callSubscriptionHandler(t, CreateReward, 3, 0, body[:len(body)-1]+","+fields+"}")
	}
	for _, bad := range []string{`"free_threshold":-1`, `"free_limit":1`, `"free_threshold":5,"free_limit":3`, `"draw_threshold":10,"free_threshold":9`, `"free_threshold":100,"cost":0`, `"draw_threshold":2147483648`, `"rebate_cap":1`, `"spend_groups":["vip"]`, `"draw_threshold":1,"spend_groups":["missing"]`} {
		assert.Equal(t, false, save(draw, bad)["success"], bad)
	}
	for _, bad := range []string{`"draw_threshold":1`, `"free_limit":1`, `"rebate_cap":-1`, `"rebate_cap":2147483648`, `"spend_groups":[" "]`, `"spend_groups":["pro","pro"]`, `"spend_groups":["missing"]`} {
		assert.Equal(t, false, save(rebate, bad)["success"], bad)
	}
	// Legacy campaigns keep their rules on pause and allow corrections until the end.
	old := rewards.RewardCampaign{Kind: rewards.RewardRebate, StartAt: now - 10, EndAt: now + 3600, Enabled: true, Version: 1, Rules: `{"title":"Legacy","allow_users":[],"deny_users":[],"cost":0,"draw_limit":0,"prizes":[],"threshold":50,"fixed":5,"rate_bps":0}`}
	require.NoError(t, db.Create(&old).Error)
	var loaded rewards.RewardCampaign
	require.NoError(t, db.First(&loaded, old.ID).Error)
	loaded.Enabled = false
	require.NoError(t, rewards.SaveRewardCampaign(&loaded, 3))
	assert.Equal(t, old.Rules, loaded.Rules)
	loaded.RebateCap = 3
	require.NoError(t, rewards.SaveRewardCampaign(&loaded, 3))
	loaded.SpendGroups = []string{"vip"}
	loaded.Enabled = true
	require.NoError(t, rewards.SaveRewardCampaign(&loaded, 3))
	var updated rewards.RewardCampaign
	require.NoError(t, db.First(&updated, old.ID).Error)
	assert.True(t, updated.Enabled)
	assert.Equal(t, 3, updated.RebateCap)
	assert.Equal(t, []string{"vip"}, updated.SpendGroups)
	updated.SpendGroups = []string{"missing"}
	require.Error(t, rewards.SaveRewardCampaign(&updated, 3))
	was := common.LogConsumeEnabled
	defer func() { common.LogConsumeEnabled = was }()
	common.LogConsumeEnabled = false
	res := save(draw, `"draw_threshold":15`)
	assert.Equal(t, false, res["success"])
	assert.Equal(t, "Consumption logging is required for spend-based draws", res["message_key"])
}

func TestRewardDrawGlobalSpendModes(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	campaign := func(extra string) int {
		body := drawConfig()
		resp := callSubscriptionHandler(t, CreateReward, 3, 0, body[:len(body)-1]+","+extra+"}")
		require.Equal(t, true, resp["success"], resp)
		return int(resp["data"].(map[string]any)["id"].(float64))
	}
	require.NoError(t, db.Create(&model.Log{UserId: 1, CreatedAt: now - 3600, Type: model.LogTypeConsume, Quota: 300}).Error)
	gated := campaign(`"cost":0,"draw_threshold":30`)
	discount := campaign(`"free_threshold":30`)
	paid := 10
	zero := 0
	_, err := rewards.DrawReward(1, gated, 1, common.GetUUID(), &zero)
	require.Error(t, err)
	first, err := rewards.DrawReward(1, discount, 1, common.GetUUID(), &paid)
	require.NoError(t, err)
	assert.Equal(t, 10, first.Cost)
	require.NoError(t, db.Create(&[]model.Log{{UserId: 1, Group: "vip", CreatedAt: now, Type: model.LogTypeConsume, Quota: 10}, {UserId: 1, Group: "default", CreatedAt: now, Type: model.LogTypeConsume, Quota: 20}}).Error)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", 1).Update("quota", 0).Error)
	for _, id := range []int{discount, gated, gated} {
		entry, err := rewards.DrawReward(1, id, 1, common.GetUUID(), &zero)
		require.NoError(t, err)
		assert.Zero(t, entry.Cost)
	}
	_, err = rewards.DrawReward(1, gated, 1, common.GetUUID(), &zero)
	require.Error(t, err)
	var user model.User
	require.NoError(t, db.First(&user, 1).Error)
	assert.Equal(t, 150, user.Quota)
}

func TestRewardDrawSingleWaiverRace(t *testing.T) {
	db := setupRewards(t)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	now := common.GetTimestamp()
	r := rewards.RewardCampaign{Kind: rewards.RewardDraw, Enabled: true, StartAt: now - 60, EndAt: now + 3600, RewardTerms: rewards.RewardTerms{Title: "One free", Cost: 10, DrawLimit: 3, Prizes: []rewards.RewardPrize{{Name: "Prize", Quota: 5, BPS: 10000}}, RewardSpendRules: rewards.RewardSpendRules{FreeThreshold: 1, FreeLimit: 1}}}
	require.NoError(t, rewards.SaveRewardCampaign(&r, 3))
	require.NoError(t, db.Create(&[]model.Log{{UserId: 1, Group: "default", CreatedAt: now, Type: model.LogTypeConsume, Quota: 1}, {UserId: 2, Group: "vip", CreatedAt: now, Type: model.LogTypeConsume, Quota: 1}}).Error)
	zero := 0
	results := make(chan error, 2)
	for range 2 {
		go func() { _, err := rewards.DrawReward(1, r.ID, 1, common.GetUUID(), &zero); results <- err }()
	}
	errs := []error{<-results, <-results}
	assert.NotEqual(t, errs[0] == nil, errs[1] == nil)
	other, err := rewards.DrawReward(2, r.ID, 1, common.GetUUID(), &zero)
	require.NoError(t, err)
	assert.Zero(t, other.Cost)
	var rows []rewards.RewardEntry
	require.NoError(t, db.Find(&rows).Error)
	require.Len(t, rows, 2)
	var u model.User
	require.NoError(t, db.First(&u, 1).Error)
	assert.Equal(t, 105, u.Quota)
}
