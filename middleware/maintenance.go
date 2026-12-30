package middleware

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/gin-gonic/gin"
)

func RequireModelService(c *gin.Context) {
	if !modelCallsPaused(c) {
		c.Next()
	}
}

func modelCallsPaused(c *gin.Context) bool {
	policy := business.CurrentMaintenance()
	if !policy.Enabled || policy.AllowModelCalls {
		return false
	}
	c.Header("Cache-Control", "no-store")
	abortWithOpenAiMessage(c, http.StatusServiceUnavailable, common.TranslateMessage(c, i18n.MsgMaintenance), "maintenance_mode")
	return true
}
