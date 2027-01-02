package router

import (
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/gin-gonic/gin"
)

func registerBusinessExtensions(apiRouter *gin.RouterGroup) {
	// Personal results and admin rules must never pass through shared caches.
	apiRouter.GET("/log/sharing-review", middleware.DisableCache(), middleware.AdminAuth(), business.SharingReport)
	conversations := apiRouter.Group("/log/conversation-review", middleware.DisableCache(), middleware.RootAuth())
	conversations.GET("", controller.ConversationReport)
	conversations.GET("/:id", controller.ConversationReport)
	registerDashboardWrite(conversations, "DELETE", "/:id", "/:id/delete", middleware.CriticalRateLimit(), controller.ConversationReport)
	rewards := apiRouter.Group("/rewards", middleware.DisableCache())
	rewards.GET("/self", middleware.UserAuth(), controller.MyRewards)
	rewards.GET("/rebates", middleware.UserAuth(), controller.MyWalletRebates)
	rewards.POST("/:id/draw", middleware.UserAuth(), middleware.RewardDrawRateLimit(), controller.DrawReward)
	rewards.GET("/admin", middleware.AdminAuth(), controller.AdminRewards)
	rewards.POST("/admin", middleware.AdminAuth(), middleware.CriticalRateLimit(), controller.CreateReward)
	rewards.PUT("/admin/:id", middleware.AdminAuth(), middleware.CriticalRateLimit(), controller.UpdateReward)
	rewards.DELETE("/admin/:id", middleware.AdminAuth(), middleware.CriticalRateLimit(), controller.DeleteReward)

	quotaExpiration := apiRouter.Group("/user/quota-expiration", middleware.DisableCache(), middleware.AdminAuth())
	quotaExpiration.GET("", controller.GetWalletQuotaExpiration)
	quotaExpiration.PUT("", middleware.CriticalRateLimit(), controller.UpdateWalletQuotaExpiration)
	quotaExpiration.PUT("/balance", middleware.CriticalRateLimit(), controller.SetWalletBalanceExpiry)
	quotaExpiration.POST("/cancel", middleware.CriticalRateLimit(), controller.CancelWalletBalanceExpiry)
	quotaExpiration.POST("/backfill", middleware.CriticalRateLimit(), controller.BackfillWalletQuotaExpiration)

	gifts := apiRouter.Group("/purchase-gifts", middleware.DisableCache())
	gifts.GET("/public", middleware.UserAuth(), controller.PublicPurchaseGiftOffers)
	gifts.GET("/self", middleware.UserAuth(), controller.MyPurchaseGiftCodes)
	giftAdmin := gifts.Group("/admin", middleware.AdminAuth())
	giftAdmin.GET("", controller.AdminPurchaseGiftCampaigns)
	giftAdmin.PUT("", middleware.CriticalRateLimit(), controller.SavePurchaseGiftCampaign)
	giftAdmin.POST("/:id/codes", middleware.CriticalRateLimit(), controller.ImportPurchaseGiftCodes)
	giftAdmin.DELETE("/:id/codes", middleware.CriticalRateLimit(), controller.DeleteUnusedPurchaseGiftCodes)
}
