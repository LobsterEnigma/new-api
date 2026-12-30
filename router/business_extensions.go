package router

import (
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/gin-gonic/gin"
)

func registerBusinessExtensions(apiRouter *gin.RouterGroup) {
	// Personal results and admin rules must never pass through shared caches.
	rewards := apiRouter.Group("/rewards", middleware.DisableCache())
	rewards.GET("/self", middleware.UserAuth(), controller.MyRewards)
	rewards.GET("/rebates", middleware.UserAuth(), controller.MyWalletRebates)
	rewards.POST("/:id/draw", middleware.UserAuth(), middleware.RewardDrawRateLimit(), controller.DrawReward)
	rewards.GET("/admin", middleware.AdminAuth(), controller.AdminRewards)
	rewards.POST("/admin", middleware.AdminAuth(), middleware.CriticalRateLimit(), controller.CreateReward)
	rewards.PUT("/admin/:id", middleware.AdminAuth(), middleware.CriticalRateLimit(), controller.UpdateReward)
	rewards.DELETE("/admin/:id", middleware.AdminAuth(), middleware.CriticalRateLimit(), controller.DeleteReward)

}
