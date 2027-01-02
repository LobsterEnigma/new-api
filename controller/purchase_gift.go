package controller

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func PublicPurchaseGiftOffers(c *gin.Context) {
	if !businessPluginEnabled(business.PurchaseGifts) && !businessPluginEnabled(business.LevelCampaigns) && !businessPluginEnabled(business.FirstTopUp) {
		common.ApiSuccess(c, gin.H{"offers": []model.PublicPurchaseGift{}})
		return
	}
	offers, err := model.ListPublicPurchaseGifts(c.GetInt("id"))
	if err != nil {
		common.ApiErrorT(c, "Failed to load purchase gifts")
		return
	}
	common.ApiSuccess(c, gin.H{"offers": offers})
}

func MyPurchaseGiftCodes(c *gin.Context) {
	userID := c.GetInt("id")
	if c.Query("summary") == "1" {
		var claim model.PurchaseGiftClaim
		err := model.DB.WithContext(c.Request.Context()).Select("id").
			Where("user_id = ? AND status = ?", userID, model.PurchaseGiftClaimed).Limit(1).Find(&claim).Error
		if err != nil {
			common.ApiErrorT(c, "Failed to load purchase gifts")
			return
		}
		common.ApiSuccess(c, gin.H{"has_claims": claim.ID != 0})
		return
	}
	items, err := model.ListOwnedPurchaseGiftCodes(userID)
	if err != nil {
		common.ApiErrorT(c, "Failed to load purchase gifts")
		return
	}
	if items == nil {
		items = []model.OwnedPurchaseGiftCode{}
	}
	common.ApiSuccess(c, gin.H{"items": items})
}

func purchaseGiftAdminEnabled(c *gin.Context) bool {
	if businessPluginEnabled(business.PurchaseGifts) || businessPluginEnabled(business.LevelCampaigns) || businessPluginEnabled(business.FirstTopUp) {
		return true
	}
	common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Plugin is disabled"))
	return false
}

func writePurchaseGiftError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrInvalidPurchaseGift):
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
	case errors.Is(err, model.ErrPurchaseGiftAmbiguous):
		common.ApiErrorStatus(c, http.StatusConflict, common.NewMessage("An active gift already matches this purchase."))
	case errors.Is(err, model.ErrPurchaseGiftNotFound), errors.Is(err, gorm.ErrRecordNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, common.NewMessage("Purchase gift or subscription plan not found."))
	default:
		common.ApiErrorT(c, "Failed to save purchase gifts")
	}
}

func AdminPurchaseGiftCampaigns(c *gin.Context) {
	if !purchaseGiftAdminEnabled(c) {
		return
	}
	pluginID := c.Query("plugin_id")
	if pluginID != "" && pluginID != business.PurchaseGifts && pluginID != business.LevelCampaigns && pluginID != business.FirstTopUp {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	campaigns, err := model.ListPurchaseGiftCampaignsAdmin(pluginID)
	if err != nil {
		common.ApiErrorT(c, "Failed to load purchase gifts")
		return
	}
	common.ApiSuccess(c, gin.H{"campaigns": campaigns})
}

func SavePurchaseGiftCampaign(c *gin.Context) {
	if !purchaseGiftAdminEnabled(c) {
		return
	}
	var input model.PurchaseGiftCampaignInput
	if err := common.DecodeJsonBody(http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10), &input); err != nil || input.ID < 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	saved, err := model.SavePurchaseGiftCampaign(input)
	if err != nil {
		writePurchaseGiftError(c, err)
		return
	}
	common.ApiSuccess(c, saved)
}

func ImportPurchaseGiftCodes(c *gin.Context) {
	if !purchaseGiftAdminEnabled(c) {
		return
	}
	campaignID, err := strconv.Atoi(c.Param("id"))
	if err != nil || campaignID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	var input struct {
		Codes []string `json:"codes"`
	}
	if err := common.DecodeJsonBody(http.MaxBytesReader(c.Writer, c.Request.Body, 8<<20), &input); err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	added, err := model.ImportPurchaseGiftCodes(campaignID, input.Codes)
	if err != nil {
		writePurchaseGiftError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"added": added})
}

func DeleteUnusedPurchaseGiftCodes(c *gin.Context) {
	if !purchaseGiftAdminEnabled(c) {
		return
	}
	campaignID, err := strconv.Atoi(c.Param("id"))
	if err != nil || campaignID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	deleted, err := model.DeleteUnusedPurchaseGiftCodes(campaignID)
	if err != nil {
		writePurchaseGiftError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}
