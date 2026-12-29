package router

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRewardRoutesPrivate(t *testing.T) {
	setupRelayRouterTestDB(t)
	engine := gin.New()
	SetApiRouter(engine)
	for _, route := range []struct{ method, path string }{
		{"GET", "/api/rewards/rebates"},
		{"GET", "/api/rewards/self"}, {"POST", "/api/rewards/1/draw"},
		{"GET", "/api/rewards/admin"}, {"POST", "/api/rewards/admin"}, {"PUT", "/api/rewards/admin/1"},
	} {
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest(route.method, route.path, nil))
		require.Equal(t, http.StatusUnauthorized, w.Code, route.path)
		assert.Contains(t, w.Header().Get("Cache-Control"), "private", route.path)
		assert.Contains(t, w.Header().Get("Cache-Control"), "no-store", route.path)
	}
}
