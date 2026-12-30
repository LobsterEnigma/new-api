package rewards

import (
	"slices"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/QuantumNous/new-api/model"
)

func enabledKinds() ([]string, error) {
	var opt model.Option
	if err := model.DB.Where(&model.Option{Key: business.OptionKey}).Limit(1).Find(&opt).Error; err != nil {
		return nil, err
	}
	registry, err := business.Parse(opt.Value)
	if err != nil {
		return nil, err
	}
	var kinds []string
	for _, kind := range []string{RewardDraw, RewardGift, RewardRebate} {
		if registry.Enabled(kind) {
			kinds = append(kinds, kind)
		}
	}
	if len(kinds) == 0 {
		return nil, common.NewMessage("Plugin disabled")
	}
	return kinds, nil
}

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

type WalletRebate struct {
	ID              int      `json:"id"`
	Title           string   `json:"title"`
	Kind            string   `json:"kind"`
	Enabled         bool     `json:"enabled"`
	StartAt         int64    `json:"start_at"`
	EndAt           int64    `json:"end_at"`
	SpendGroups     []string `json:"spend_groups,omitempty"`
	Threshold       int      `json:"threshold"`
	Fixed           int      `json:"fixed"`
	RateBPS         int      `json:"rate_bps"`
	RebateCap       int      `json:"rebate_cap"`
	Spend           int      `json:"spend"`
	EstimatedRebate int      `json:"estimated_rebate"`
}

// Wallet polling never loads history, participants' entries or draw terms.
func WalletRebates(uid int) ([]WalletRebate, error) {
	if uid <= 0 {
		return nil, common.NewMessage("Invalid parameters")
	}
	kinds, err := enabledKinds()
	if err != nil {
		return nil, err
	}
	if !slices.Contains(kinds, RewardRebate) {
		return nil, common.NewMessage("Plugin disabled")
	}
	now := common.GetTimestamp()
	var campaigns []RewardCampaign
	if err := model.DB.Where("kind = ? AND enabled = ? AND settled = ? AND start_at <= ? AND end_at > ?", RewardRebate, true, false, now, now).
		Order("end_at, id").Find(&campaigns).Error; err != nil {
		return nil, err
	}
	views := make([]WalletRebate, 0, len(campaigns))
	for _, r := range campaigns {
		if !r.Eligible(uid) {
			continue
		}
		if !common.LogConsumeEnabled {
			return nil, common.NewMessage("Reward unavailable")
		}
		sums, err := r.netSpend(model.DB, []int{uid})
		if err != nil {
			return nil, err
		}
		amount, err := r.rebateAmount(sums[uid])
		if err != nil {
			return nil, err
		}
		views = append(views, WalletRebate{
			ID: r.ID, Title: r.Title, Kind: r.Kind, Enabled: r.Enabled, StartAt: r.StartAt, EndAt: r.EndAt,
			SpendGroups: r.SpendGroups, Threshold: r.Threshold, Fixed: r.Fixed, RateBPS: r.RateBPS,
			RebateCap: r.RebateCap, Spend: sums[uid], EstimatedRebate: amount,
		})
	}
	return views, nil
}

func ListRewardCampaigns() ([]RewardCampaign, error) {
	var campaigns []RewardCampaign
	kinds, err := enabledKinds()
	if err != nil {
		return nil, err
	}
	err = model.DB.Where("kind IN ?", kinds).Order("id DESC").Find(&campaigns).Error
	return campaigns, err
}

// Never expose targeting, odds, global sequence numbers or other users' activity.
func PersonalRewards(uid int) ([]RewardView, []RewardEntry, error) {
	views := []RewardView{}
	var history []RewardEntry
	if uid < 1 {
		return nil, nil, common.NewMessage("Invalid parameters")
	}
	kinds, err := enabledKinds()
	if err != nil {
		return nil, nil, err
	}
	if err := model.DB.Where("user_id = ? AND kind IN ?", uid, kinds).Order("id DESC").Limit(50).Find(&history).Error; err != nil {
		return nil, nil, err
	}
	var campaigns []RewardCampaign
	if err := model.DB.Where("kind IN ? AND enabled = ? AND end_at > ?", kinds, true, common.GetTimestamp()-7*86400).Order("id DESC").Find(&campaigns).Error; err != nil {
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
		if err := model.DB.Model(&RewardEntry{}).Where("campaign_id = ? AND user_id = ?", r.ID, uid).Count(&view.Used).Error; err != nil {
			return nil, nil, err
		}
		if r.tracksSpend() && r.StartAt <= common.GetTimestamp() {
			totals, err := r.netSpend(model.DB, []int{uid})
			if err != nil {
				return nil, nil, err
			}
			view.Spend = totals[uid]
		}
		var err error
		view.EffectiveCost, view.FreeUsed, err = r.drawQuote(model.DB, uid, view.Spend)
		if err != nil {
			return nil, nil, err
		}
		views = append(views, view)
	}
	return views, history, nil
}
