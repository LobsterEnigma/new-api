package router

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAdminReviewPlugins(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserSession{}, &model.UserAccessToken{}, &model.AuditLog{}, &model.ConversationReview{}))
	sessions := map[int]string{}
	for _, role := range []int{common.RoleRootUser, common.RoleAdminUser, common.RoleCommonUser} {
		name := fmt.Sprintf("test%d", role)
		u := model.User{Username: name, AffCode: name, Role: role, Status: common.UserStatusEnabled}
		require.NoError(t, model.DB.Create(&u).Error)
		auth, err := service.CreateLoginSession(u.Id, "password", "", "")
		require.NoError(t, err)
		sessions[role] = auth.AccessToken
		if role == common.RoleRootUser {
			pat := model.AccessTokenPrefix + "review-test"
			token := model.UserAccessToken{UserId: u.Id, Name: "review", TokenHash: model.AccessTokenFingerprint(pat)}
			require.NoError(t, token.SetScopes([]string{"log:read"}))
			require.NoError(t, model.DB.Create(&token).Error)
			sessions[-1] = pat
		}
	}
	root, admin := common.RoleRootUser, common.RoleAdminUser
	engine := gin.New()
	SetApiRouter(engine)
	request := func(method string, role int, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/api/log/"+path, nil)
		if role != 0 {
			req.Header.Set("Authorization", "Bearer "+sessions[role])
		}
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, req)
		assert.Contains(t, w.Header().Get("Cache-Control"), "no-store")
		return w
	}
	get := func(role int, path string) *httptest.ResponseRecorder { return request(http.MethodGet, role, path) }
	const sharing = business.Sharing
	const chat = business.Conversations
	const both = `[{"id":"conversation-review","version":1,"enabled":true},{"id":"sharing-review","version":1,"enabled":true}]`
	business.ConfigureReviews("")
	t.Cleanup(func() { business.ConfigureReviews("") })
	require.Equal(t, 404, get(root, chat).Code)
	business.ConfigureReviews(both)
	for _, path := range []string{sharing, chat, chat + "/entry"} {
		assert.Equal(t, 401, get(0, path).Code)
		assert.Equal(t, 403, get(common.RoleCommonUser, path).Code)
		assert.Equal(t, 403, get(-1, path).Code)
	}
	assert.Equal(t, 403, get(admin, chat).Code)
	assert.Equal(t, 403, get(admin, chat+"/entry").Code)
	assert.Contains(t, get(root, chat).Body.String(), `"data":[]`)
	server := gin.New()
	require.NoError(t, server.SetTrustedProxies(nil))
	response := ""
	server.POST("/v1/*route", func(c *gin.Context) {
		c.Set("id", 17)
		c.Set("username", "reviewer")
		c.Set("token_id", 29)
		_, err := common.GetBodyStorage(c)
		require.NoError(t, err)
		defer common.CleanupBodyStorage(c)
		business.ObserveCalls(c, "test-model", model.SaveConversation)
	}, func(c *gin.Context) {
		c.Writer.WriteString(response[:5])
		c.Writer.Flush()
		_, err := c.Writer.Write([]byte(response[5:]))
		require.NoError(t, err)
	})
	for i, tc := range []struct{ path, input, output, expected string }{
		{"chat/completions", `{"messages":[{"role":"system","content":"hidden"},{"role":"user","content":"ask sk-notpublic"}]}`, `{"choices":[{"message":{"content":"first","reasoning_content":"hidden"}}]}`, "first"},
		{"messages", `{"messages":[{"role":"user","content":[{"type":"text","text":"ask"}]}]}`, "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"second\"}}\n\n", "second"},
		{"responses", `{"input":"ask"}`, "data: {\"type\":\"response.output_text.delta\",\"delta\":\"third\"}\n\n", "third"},
		{"models/test:generateContent", `{"contents":[{"role":"user","parts":[{"text":"ask"}]}]}`, `{"candidates":[{"content":{"parts":[{"thought":true,"text":"hidden"},{"text":"fourth"}]}}]}`, "fourth"},
		{"chat/completions", `{"messages":[{"role":"user","content":"ask"}]}`, "data: {\"choices\":[{\"delta\":{\"content\":\"fi\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"fth\"}}]}\n\n", "fifth"},
	} {
		response = tc.output
		req := httptest.NewRequest(http.MethodPost, "/v1/"+tc.path, strings.NewReader(tc.input))
		req.RemoteAddr = fmt.Sprintf("10.0.%d.3:1234", i%2)
		w := httptest.NewRecorder()
		server.ServeHTTP(w, req)
		require.Equal(t, response, w.Body.String())
		list := get(root, chat)
		require.Equal(t, 200, list.Code)
		var rows struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(list.Body.Bytes(), &rows))
		require.Len(t, rows.Data, i+1)
		assert.NotContains(t, list.Body.String(), "ask")
		assert.NotContains(t, list.Body.String(), tc.expected)
		detail := get(root, chat+"/"+rows.Data[0].ID).Body.String()
		assert.Contains(t, detail, "ask")
		assert.Contains(t, detail, tc.expected)
		assert.NotContains(t, detail, "hidden")
		assert.NotContains(t, detail, "sk-notpublic")
		report := get(admin, sharing).Body.String()
		assert.Contains(t, report, fmt.Sprintf(`"flagged":%t`, i == 4))
		assert.NotContains(t, report, "10.0.")
	}
	// A large Codex request may end with tool results. The final visible
	// question and the stream tail must survive both capture and persistence.
	question := strings.Repeat("提问", 2000) + "最后一行"
	reply := strings.Repeat("回答", 50000) + "回复结束"
	req := httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(`{"instructions":"`+strings.Repeat("x", 2<<20)+`","input":[{"role":"user","content":[{"type":"input_text","text":"`+question+`"}]},{"role":"user","content":[{"type":"tool_result","content":"hidden"}]}]}`))
	response = "data: " + `{"type":"response.output_text.delta","delta":"` + reply + `"}` + "\n\n"
	recorder := httptest.NewRecorder()
	server.ServeHTTP(recorder, req)
	require.True(t, recorder.Body.String() == response)
	var newest model.ConversationReview
	require.NoError(t, model.DB.Order("archive_seq DESC").First(&newest).Error)
	require.True(t, string(newest.Question) == question)
	require.True(t, string(newest.Reply) == reply)
	business.ConfigureReviews(`[{"id":"sharing-review","version":1,"enabled":true}]`)
	assert.Equal(t, 404, get(root, chat).Code)
	assert.Contains(t, get(admin, sharing).Body.String(), `"calls":6`)
	business.ConfigureReviews(both)
	var saved []model.ConversationReview
	require.NoError(t, model.DB.Order("archive_seq").Find(&saved).Error)
	require.Len(t, saved, 6)
	target := chat + "/" + saved[0].ID
	assert.Contains(t, get(root, target).Body.String(), "first")
	for _, role := range []int{0, -1, common.RoleCommonUser, admin} {
		expected := 403
		if role == 0 {
			expected = 401
		}
		assert.Equal(t, expected, request(http.MethodDelete, role, target).Code)
		assert.Equal(t, expected, request(http.MethodPost, role, target+"/delete").Code)
	}
	business.ConfigureReviews("")
	assert.Equal(t, 404, request(http.MethodDelete, root, target).Code)
	business.ConfigureReviews(both)
	assert.Equal(t, 200, request(http.MethodDelete, root, target).Code)
	assert.Equal(t, 404, get(root, target).Code)
	assert.Equal(t, 404, request(http.MethodDelete, root, target).Code)
	assert.Equal(t, 200, get(root, chat+"/"+saved[1].ID).Code)
	assert.Equal(t, 200, request(http.MethodPost, root, chat+"/"+saved[1].ID+"/delete").Code)
	assert.Equal(t, 404, get(root, chat+"/"+saved[1].ID).Code)
	assert.Equal(t, 400, get(root, chat+"?before=-1").Code)
	// Old records must remain reachable past the former in-memory cap.
	more := make([]model.ConversationReview, 500)
	for i := range more {
		more[i] = model.ConversationReview{ID: common.GetUUID(), Username: "another", UserID: 18, RecordedAt: 1, Question: "private", Reply: "answer"}
	}
	require.NoError(t, model.DB.CreateInBatches(more, 50).Error)
	oldest := get(root, chat+"?search=17")
	assert.Contains(t, oldest.Body.String(), saved[2].ID)
	assert.NotContains(t, oldest.Body.String(), more[0].ID)
	first := get(root, chat)
	assert.NotContains(t, first.Body.String(), "private")
	assert.NotContains(t, first.Body.String(), saved[2].ID)
	next := get(root, fmt.Sprintf("%s?before=%d", chat, more[0].Sequence))
	assert.Contains(t, next.Body.String(), saved[2].ID)
	assert.NotContains(t, next.Body.String(), more[0].ID)
	assert.Contains(t, get(root, chat+"/"+more[0].ID).Body.String(), "private")
}
