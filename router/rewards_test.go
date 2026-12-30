package router

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/rewards"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestRewardRoutesPrivate(t *testing.T) {
	setupRelayRouterTestDB(t)
	engine := gin.New()
	SetApiRouter(engine)
	for _, route := range []struct{ method, path string }{
		{"GET", "/api/rewards/rebates"},
		{"GET", "/api/rewards/self"}, {"POST", "/api/rewards/1/draw"},
		{"GET", "/api/rewards/admin"}, {"POST", "/api/rewards/admin"}, {"PUT", "/api/rewards/admin/1"},
		{"DELETE", "/api/rewards/admin/1"},
	} {
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest(route.method, route.path, nil))
		require.Equal(t, http.StatusUnauthorized, w.Code, route.path)
		assert.Contains(t, w.Header().Get("Cache-Control"), "private", route.path)
		assert.Contains(t, w.Header().Get("Cache-Control"), "no-store", route.path)
	}
}

// The memory limiter outlives the router. Use fresh user IDs and IPs on -count runs.
var drawRateRun int

func setupDrawRateTest(t *testing.T) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	pool, err := db.DB()
	require.NoError(t, err)
	pool.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, pool.Close()) })
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.User{}, &model.UserSession{}, &rewards.RewardCampaign{}, &rewards.RewardRevision{}, &rewards.RewardEntry{}))
	require.NoError(t, db.Save(&model.Option{Key: "BusinessPlugins", Value: `[{"id":"draw","version":1,"enabled":true},{"id":"rebate","version":1,"enabled":true},{"id":"gift","version":1,"enabled":true},{"id":"subscription-enhancer","version":1,"enabled":true}]`}).Error)

	payment := operation_setting.GetPaymentSetting()
	confirmed, terms := payment.ComplianceConfirmed, payment.ComplianceTermsVersion
	exposeRatio := ratio_setting.IsExposeRatioEnabled()
	ga, gaNum, gaDuration := common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration
	ct, ctNum, ctDuration := common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration
	previousDB, dialect := model.DB, common.MainDatabaseType()
	enabled, rdb := common.RedisEnabled, common.RDB
	t.Cleanup(func() {
		payment.ComplianceConfirmed, payment.ComplianceTermsVersion = confirmed, terms
		ratio_setting.SetExposeRatioEnabled(exposeRatio)
		common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration = ga, gaNum, gaDuration
		common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = ct, ctNum, ctDuration
		model.DB = previousDB
		common.SetMainDatabaseType(dialect)
		common.RedisEnabled, common.RDB = enabled, rdb
	})
	model.DB = db
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	common.RedisEnabled, common.RDB = false, nil
	payment.ComplianceConfirmed, payment.ComplianceTermsVersion = true, operation_setting.CurrentComplianceTermsVersion
	ratio_setting.SetExposeRatioEnabled(false)
	// Match InitEnv defaults without parsing the test process's flags.
	common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration = true, 360, 180
	common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = true, 20, 20*60
}

func TestRewardDeleteAdmin(t *testing.T) {
	setupDrawRateTest(t)
	engine := gin.New()
	SetApiRouter(engine)
	now := common.GetTimestamp()
	r := rewards.RewardCampaign{Kind: rewards.RewardDraw, Enabled: true, StartAt: now - 5, EndAt: now + 3600, RewardTerms: rewards.RewardTerms{Title: "Delete me", DrawLimit: 1, Prizes: []rewards.RewardPrize{{Name: "Prize", Quota: 1, BPS: 10000}}}}
	require.NoError(t, rewards.SaveRewardCampaign(&r, 1))
	request := func(role int) *httptest.ResponseRecorder {
		name := fmt.Sprintf("delete%d", role)
		user := model.User{Username: name, AffCode: name, Role: role, Status: common.UserStatusEnabled}
		require.NoError(t, model.DB.Create(&user).Error)
		session, err := service.CreateLoginSession(user.Id, "password", "", "")
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/rewards/admin/%d", r.ID), strings.NewReader(`{"version":1}`))
		req.Header.Set("Authorization", "Bearer "+session.AccessToken)
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, req)
		return w
	}
	denied := request(common.RoleCommonUser)
	require.Equal(t, http.StatusForbidden, denied.Code, denied.Body.String())
	rows, err := rewards.ListRewardCampaigns()
	require.NoError(t, err)
	require.Len(t, rows, 1)
	accepted := request(common.RoleAdminUser)
	require.Equal(t, http.StatusOK, accepted.Code, accepted.Body.String())
	require.Contains(t, accepted.Body.String(), `"success":true`)
	rows, err = rewards.ListRewardCampaigns()
	require.NoError(t, err)
	require.Empty(t, rows)
}

func TestRewardDrawRateLimit(t *testing.T) {
	for _, backend := range []string{"memory", "redis"} {
		t.Run(backend, func(t *testing.T) {
			setupDrawRateTest(t)
			var server *miniredis.Miniredis
			if backend == "redis" {
				server = miniredis.RunT(t)
				client := redis.NewClient(&redis.Options{Addr: server.Addr()})
				t.Cleanup(func() { _ = client.Close() })
				common.RedisEnabled, common.RDB = true, client
			}
			drawRateRun++
			base := 50000 + drawRateRun*10
			login := func(id int) string {
				name := fmt.Sprintf("draw%d", id)
				require.NoError(t, model.DB.Create(&model.User{Id: id, Username: name, AffCode: name, Status: common.UserStatusEnabled}).Error)
				session, err := service.CreateLoginSession(id, "password", "", "")
				require.NoError(t, err)
				return session.AccessToken
			}
			a, b, c := login(base), login(base+1), login(base+2)
			now := common.GetTimestamp()
			campaign := rewards.RewardCampaign{Kind: rewards.RewardDraw, Enabled: true, StartAt: now - 60, EndAt: now + 3600,
				RewardTerms: rewards.RewardTerms{Title: "Free", DrawLimit: 50, Prizes: []rewards.RewardPrize{{Name: "Prize", Quota: 1, BPS: 10000}}}}
			require.NoError(t, rewards.SaveRewardCampaign(&campaign, 1))
			engine := gin.New()
			SetApiRouter(engine)
			shared := fmt.Sprintf("[2001:db8:%x::1]:1234", drawRateRun)
			other := fmt.Sprintf("[2001:db8:%x::2]:1234", drawRateRun)
			draw := func(token, addr string, id int) *httptest.ResponseRecorder {
				body := fmt.Sprintf(`{"version":1,"request_id":%q,"expected_cost":0}`, common.GetUUID())
				req := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/rewards/%d/draw", id), strings.NewReader(body))
				req.RemoteAddr = addr
				req.Header.Set("Authorization", "Bearer "+token)
				if id != campaign.ID {
					// Client-supplied IDs cannot select another account's allowance.
					req.Header.Set("New-Api-User", fmt.Sprint(base+1))
					req.URL.RawQuery = fmt.Sprintf("user_id=%d", base+1)
				}
				w := httptest.NewRecorder()
				engine.ServeHTTP(w, req)
				return w
			}
			play := func(t *testing.T, token, addr string, n int) {
				t.Helper()
				for i := range n {
					w := draw(token, addr, campaign.ID)
					require.Equal(t, http.StatusOK, w.Code, "draw %d, Retry-After=%s", i+1, w.Header().Get("Retry-After"))
					var result struct {
						Success bool
						Data    rewards.RewardEntry
					}
					require.NoError(t, common.Unmarshal(w.Body.Bytes(), &result))
					require.True(t, result.Success, w.Body.String())
					require.Equal(t, i+1, result.Data.Attempt)
				}
			}
			t.Run("per account", func(t *testing.T) {
				play(t, a, shared, 30)
				w := draw(a, shared, campaign.ID)
				require.Equal(t, http.StatusTooManyRequests, w.Code)
				w = draw(a, other, campaign.ID+1)
				require.Equal(t, http.StatusTooManyRequests, w.Code)
				assert.Equal(t, "60", w.Header().Get("Retry-After"))
				play(t, b, shared, 10)
				var entries int64
				require.NoError(t, model.DB.Model(&rewards.RewardEntry{}).Where("user_id = ?", base).Count(&entries).Error)
				assert.EqualValues(t, 30, entries)
				if server != nil {
					server.FastForward(time.Minute)
					assert.Equal(t, http.StatusOK, draw(a, shared, campaign.ID).Code)
				}
			})
			t.Run("separate critical budget", func(t *testing.T) {
				critical := func() *httptest.ResponseRecorder {
					req := httptest.NewRequest(http.MethodGet, "/api/ratio_config", nil)
					req.RemoteAddr = other
					w := httptest.NewRecorder()
					engine.ServeHTTP(w, req)
					return w
				}
				// A disabled ratio endpoint returns 403 after passing the critical guard.
				for range 11 {
					require.Equal(t, http.StatusForbidden, critical().Code)
				}
				play(t, c, other, 10)
				for range 9 {
					require.Equal(t, http.StatusForbidden, critical().Code)
				}
				w := critical()
				assert.Equal(t, http.StatusTooManyRequests, w.Code)
				assert.Equal(t, "1200", w.Header().Get("Retry-After"))
				assert.Equal(t, http.StatusOK, draw(c, other, campaign.ID).Code)
			})
			t.Run("global IP guard", func(t *testing.T) {
				common.GlobalApiRateLimitNum = 1
				engine = gin.New()
				SetApiRouter(engine)
				ip := fmt.Sprintf("[2001:db8:%x::3]:1234", drawRateRun)
				require.Equal(t, http.StatusOK, draw(b, ip, campaign.ID).Code)
				w := draw(c, ip, campaign.ID)
				assert.Equal(t, http.StatusTooManyRequests, w.Code)
				assert.Equal(t, "180", w.Header().Get("Retry-After"))
			})
		})
	}
}
