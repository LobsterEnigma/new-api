package model

import "github.com/QuantumNous/new-api/common"

type RewardView struct {
	ID        int           `json:"id"`
	Version   int           `json:"version"`
	Kind      string        `json:"kind"`
	Enabled   bool          `json:"enabled"`
	StartAt   int64         `json:"start_at"`
	EndAt     int64         `json:"end_at"`
	Settled   bool          `json:"settled"`
	Title     string        `json:"title"`
	Cost      int           `json:"cost"`
	DrawLimit int           `json:"draw_limit"`
	Prizes    []RewardPrize `json:"prizes"`
	Threshold int           `json:"threshold"`
	Fixed     int           `json:"fixed"`
	RateBPS   int           `json:"rate_bps"`
	RewardSpendRules
	EffectiveCost int   `json:"effective_cost"`
	FreeUsed      int64 `json:"free_used"`
	Used          int64 `json:"used"`
	Spend         int   `json:"spend"`
}

func ListRewardCampaigns() ([]RewardCampaign, error) {
	var campaigns []RewardCampaign
	err := DB.Order("id DESC").Find(&campaigns).Error
	return campaigns, err
}

// Never expose targeting, odds, global sequence numbers or other users' activity.
func PersonalRewards(uid int) ([]RewardView, []RewardEntry, error) {
	views := []RewardView{}
	var history []RewardEntry
	if uid < 1 {
		return nil, nil, common.NewMessage("Invalid parameters")
	}
	if err := DB.Where("user_id = ?", uid).Order("id DESC").Limit(50).Find(&history).Error; err != nil {
		return nil, nil, err
	}
	var campaigns []RewardCampaign
	if err := DB.Where("enabled = ? AND end_at > ?", true, common.GetTimestamp()-7*86400).Order("id DESC").Find(&campaigns).Error; err != nil {
		return nil, nil, err
	}
	for _, r := range campaigns {
		if !r.Eligible(uid) {
			continue
		}
		view := RewardView{ID: r.ID, Version: r.Version, Title: r.Title, StartAt: r.StartAt, EndAt: r.EndAt, Kind: r.Kind, Enabled: r.Enabled, Settled: r.Settled, Cost: r.Cost, DrawLimit: r.DrawLimit, Prizes: []RewardPrize{}, Threshold: r.Threshold, Fixed: r.Fixed, RateBPS: r.RateBPS, RewardSpendRules: r.RewardSpendRules}
		for _, p := range r.Prizes {
			view.Prizes = append(view.Prizes, RewardPrize{Name: p.Name, Quota: p.Quota})
		}
		if err := DB.Model(&RewardEntry{}).Where("campaign_id = ? AND user_id = ?", r.ID, uid).Count(&view.Used).Error; err != nil {
			return nil, nil, err
		}
		if r.tracksSpend() && r.StartAt <= common.GetTimestamp() {
			totals, err := r.netSpend(DB, []int{uid})
			if err != nil {
				return nil, nil, err
			}
			view.Spend = totals[uid]
		}
		var err error
		view.EffectiveCost, view.FreeUsed, err = r.drawQuote(DB, uid, view.Spend)
		if err != nil {
			return nil, nil, err
		}
		views = append(views, view)
	}
	return views, history, nil
}
