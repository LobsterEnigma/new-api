package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWalletLayoutPublicStatus(t *testing.T) {
	original := common.OptionMap
	t.Cleanup(func() { common.OptionMap = original })
	common.OptionMap = map[string]string{}
	for _, tc := range []struct {
		name, option string
		active       bool
	}{
		{"absent", "", false},
		{"disabled", `{"enabled":false,"layout":{"version":1,"accent":"jade","first":"funds"}}`, false},
		{"broken", `{"enabled":true,`, false},
		{"unsupported", `{"enabled":true,"layout":{"version":2,"accent":"jade","first":"funds"}}`, false},
		{"unknown theme", `{"enabled":true,"layout":{"version":1,"accent":"other","first":"funds"}}`, false},
		{"active only exposes layout fields", `{"enabled":true,"layout":{"version":1,"accent":"jade","first":"funds","extra":"private"}}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			common.OptionMap["WalletLayout"] = tc.option
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodGet, "/api/status", nil)
			GetStatus(c)
			var body struct {
				Data map[string]any `json:"data"`
			}
			require.NoError(t, common.Unmarshal(w.Body.Bytes(), &body))
			require.NotNil(t, body.Data)
			if !tc.active {
				assert.NotContains(t, body.Data, "wallet_layout")
				return
			}
			assert.Equal(t, map[string]any{"version": float64(1), "accent": "jade", "first": "funds"}, body.Data["wallet_layout"])
		})
	}
}

func TestBusinessPluginPublicStatus(t *testing.T) {
	original := common.OptionMap
	t.Cleanup(func() { common.OptionMap = original })
	for _, tc := range []struct {
		raw  string
		want []string
	}{
		{`[{"id":"draw","version":1,"enabled":true},{"id":"gift","version":1,"enabled":false}]`, []string{"draw"}},
		{`[{"id":"draw","version":1,"enabled":true},{"id":"draw","version":1,"enabled":false}]`, []string{}},
		{`[{"id":"draw","version":1,"enabled":null}]`, []string{}},
		{`[{"id":"unknown","version":1,"enabled":true}]`, []string{}},
		{`[{"id":"draw","version":2,"enabled":true}]`, []string{}},
		{`[{"id":"draw","version":1,"enabled":true,"script":"bad"}]`, []string{}},
	} {
		common.OptionMap = map[string]string{"BusinessPlugins": tc.raw}
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/status", nil)
		GetStatus(c)
		var body struct {
			Data struct {
				Plugins []string `json:"business_plugins"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &body))
		assert.Equal(t, tc.want, body.Data.Plugins)
	}
}
