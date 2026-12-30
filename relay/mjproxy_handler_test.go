package relay

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/rewards"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupMidjourneyBillingDB(t *testing.T) *gorm.DB {
	t.Helper()
	db := setupRelayChannelDB(t)
	t.Setenv("LOG_SQL_DSN", "")
	logDB, logType := model.LOG_DB, common.LogDatabaseType()
	redis, batch := common.RedisEnabled, common.BatchUpdateEnabled
	logging, export := common.LogConsumeEnabled, common.DataExportEnabled
	t.Cleanup(func() {
		model.LOG_DB = logDB
		common.SetLogDatabaseType(logType)
		common.RedisEnabled, common.BatchUpdateEnabled = redis, batch
		common.LogConsumeEnabled, common.DataExportEnabled = logging, export
	})
	common.RedisEnabled, common.BatchUpdateEnabled = false, false
	common.LogConsumeEnabled, common.DataExportEnabled = true, false
	require.NoError(t, model.InitLogDB())
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Token{}, &model.Log{}, &model.Midjourney{}))
	return db
}

func TestMidjourneyRefundReversesRoutedGroupSpend(t *testing.T) {
	db := setupMidjourneyBillingDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Midjourney{}, &model.Task{}, &rewards.RewardCampaign{}, &rewards.RewardEntry{}))
	require.NoError(t, db.Save(&model.Option{Key: "BusinessPlugins", Value: `[{"id":"draw","version":1,"enabled":true},{"id":"rebate","version":1,"enabled":true},{"id":"gift","version":1,"enabled":true},{"id":"subscription-enhancer","version":1,"enabled":true}]`}).Error)
	const balance = 1_000_000
	user := model.User{Username: "mj-user", Group: "default", Quota: balance}
	require.NoError(t, db.Create(&user).Error)
	token := model.Token{UserId: user.Id, Key: "mj-test-token", Group: "auto", RemainQuota: balance}
	require.NoError(t, db.Create(&token).Error)
	channel := model.Channel{Name: "mj-channel", Group: "default,vip"}
	require.NoError(t, db.Create(&channel).Error)
	now := common.GetTimestamp()
	require.NoError(t, db.Create(&rewards.RewardCampaign{
		Kind: rewards.RewardRebate, Enabled: true, StartAt: now - 60, EndAt: now + 3600,
		Rules: `{"title":"Routed spend","spend_groups":["vip"],"threshold":1,"fixed":1}`,
	}).Error)

	service.InitHttpClient()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"code":1,"result":"mj-routed"}`))
	}))
	t.Cleanup(upstream.Close)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/mj/submit/imagine", strings.NewReader(`{"prompt":"landscape"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	t.Cleanup(func() { common.CleanupBodyStorage(c) })
	c.Set("base_url", upstream.URL)
	c.Set("channel_id", channel.Id)
	c.Set("auto_group", "vip")
	info := &relaycommon.RelayInfo{
		RelayMode: relayconstant.RelayModeMidjourneyImagine, OriginModelName: "mj_imagine",
		UserId: user.Id, UserGroup: user.Group, UsingGroup: token.Group, TokenId: token.Id, TokenKey: token.Key,
	}
	info.UserSetting.QuotaWarningEnabled = common.GetPointer(false)
	require.Nil(t, RelayMidjourneySubmit(c, info))

	task := model.GetByMJId(user.Id, "mj-routed")
	require.NotNil(t, task)
	assert.Equal(t, common.GetPointer("vip"), task.BillingGroup)
	charged := task.Quota
	require.Positive(t, charged)
	require.NoError(t, db.First(&user, user.Id).Error)
	require.NoError(t, db.First(&token, token.Id).Error)
	assert.Equal(t, balance-charged, user.Quota)
	assert.Equal(t, balance-charged, token.RemainQuota)
	payload, err := common.Marshal(task)
	require.NoError(t, err)
	assert.NotContains(t, string(payload), "vip")
	views, _, err := rewards.PersonalRewards(user.Id)
	require.NoError(t, err)
	require.Len(t, views, 1)
	require.Equal(t, charged, views[0].Spend)

	require.True(t, service.RefundMidjourneyQuota(t.Context(), task, "failed"))
	var logs []model.Log
	require.NoError(t, db.Where("user_id = ?", user.Id).Order("id").Find(&logs).Error)
	require.Len(t, logs, 2)
	assert.Equal(t, model.LogTypeConsume, logs[0].Type)
	assert.Equal(t, "vip", logs[0].Group)
	assert.Equal(t, model.LogTypeRefund, logs[1].Type)
	assert.Equal(t, logs[0].Group, logs[1].Group)
	assert.Equal(t, charged, logs[1].Quota)
	views, _, err = rewards.PersonalRewards(user.Id)
	require.NoError(t, err)
	require.Len(t, views, 1)
	assert.Zero(t, views[0].Spend)
	require.NoError(t, db.First(&user, user.Id).Error)
	require.NoError(t, db.First(&token, token.Id).Error)
	assert.Equal(t, balance, user.Quota)
	assert.Equal(t, balance, token.RemainQuota)
}

func TestMidjourneyRefundDoesNotInferLegacyGroup(t *testing.T) {
	db := setupMidjourneyBillingDB(t)
	var version string
	require.NoError(t, db.Raw("SELECT sqlite_version()").Scan(&version).Error)
	t.Logf("SQLite %s", version)
	// Recreate the pre-upgrade schema with a pending, refundable job.
	require.NoError(t, db.Migrator().DropColumn(&model.Midjourney{}, "BillingGroup"))
	require.False(t, db.Migrator().HasColumn(&model.Midjourney{}, "billing_group"))
	user := model.User{Username: "legacy", Group: "vip", UsedQuota: 100}
	require.NoError(t, db.Create(&user).Error)
	channel := model.Channel{Name: "legacy", Group: "svip", UsedQuota: 100}
	require.NoError(t, db.Create(&channel).Error)
	legacy := model.Midjourney{UserId: user.Id, MjId: "legacy", ChannelId: channel.Id, Action: "IMAGINE", Quota: 100}
	require.NoError(t, db.Omit("BillingGroup").Create(&legacy).Error)
	for range 2 {
		require.NoError(t, db.AutoMigrate(&model.Midjourney{}))
	}
	task := model.GetByMJId(user.Id, legacy.MjId)
	require.NotNil(t, task)
	assert.Nil(t, task.BillingGroup)
	require.True(t, service.RefundMidjourneyQuota(t.Context(), task, "failed"))
	var refund model.Log
	require.NoError(t, db.Where("type = ?", model.LogTypeRefund).First(&refund).Error)
	assert.Empty(t, refund.Group)
	assert.Equal(t, legacy.Quota, refund.Quota)
}
