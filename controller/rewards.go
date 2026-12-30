package controller

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/rewards"
	"github.com/gin-gonic/gin"
)

func CreateReward(c *gin.Context) { saveReward(c, 0) }
func UpdateReward(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	saveReward(c, id)
}
func saveReward(c *gin.Context, id int) {
	if !requirePaymentCompliance(c) {
		return
	}
	var reward rewards.RewardCampaign
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	if c.ShouldBindJSON(&reward) != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	reward.ID = id
	if err := rewards.SaveRewardCampaign(&reward, c.GetInt("id")); err != nil {
		rewardError(c, err)
		return
	}
	common.ApiSuccess(c, reward)
}

func DeleteReward(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}
	id, err := strconv.Atoi(c.Param("id"))
	var input struct {
		Version int `json:"version"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
	if err != nil || id <= 0 || c.ShouldBindJSON(&input) != nil || input.Version <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := rewards.DeleteRewardCampaign(id, input.Version, c.GetInt("id")); err != nil {
		rewardError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func MyRewards(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}
	campaigns, history, err := rewards.PersonalRewards(c.GetInt("id"))
	if err != nil {
		rewardError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"campaigns": campaigns, "history": history})
}
func MyWalletRebates(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}
	campaigns, err := rewards.WalletRebates(c.GetInt("id"))
	if err != nil {
		rewardError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"campaigns": campaigns})
}

func AdminRewards(c *gin.Context) {
	campaigns, err := rewards.ListRewardCampaigns()
	if err != nil {
		rewardError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"campaigns": campaigns, "history": []rewards.RewardEntry{}})
}
func DrawReward(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}
	var input struct {
		Version      int    `json:"version"`
		RequestID    string `json:"request_id"`
		ExpectedCost *int   `json:"expected_cost"`
	}
	id, err := strconv.Atoi(c.Param("id"))
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
	if err != nil || c.ShouldBindJSON(&input) != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	result, err := rewards.DrawReward(c.GetInt("id"), id, input.Version, input.RequestID, input.ExpectedCost)
	if err != nil {
		rewardError(c, err)
		return
	}
	common.ApiSuccess(c, result)
}

func rewardError(c *gin.Context, err error) {
	if msg, ok := errors.AsType[*common.Message](err); ok {
		common.ApiError(c, msg)
		return
	}
	common.SysError(common.LogText("reward action failed: %v", err))
	common.ApiErrorT(c, "Reward unavailable")
}
