// Package levels computes personal discounts without changing user groups.
package levels

import (
	"math"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/QuantumNous/new-api/extensions/rewards"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/samber/hot"
	"github.com/shopspring/decimal"
)

type snapshot struct {
	raw    string
	policy *business.LevelPolicy
	err    error
}

var current atomic.Pointer[snapshot]

type key struct {
	policy *business.LevelPolicy
	user   int
	unit   float64
}

type Progress struct {
	Policy   *business.LevelPolicy
	Rank     int
	Recharge float64
	Spend    float64
}

var cache = hot.NewHotCache[key, *Progress](hot.LRU, 8192).WithTTL(30 * time.Second).Build()

// A new policy snapshot invalidates quotes on this node immediately. The cache
// bounds aggregation work on model requests.
func ForUser(userID int) (*Progress, error) {
	if userID <= 0 {
		return nil, nil
	}
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[business.LevelOption]
	common.OptionMapRWMutex.RUnlock()
	if raw == "" {
		return nil, nil
	}
	state := current.Load()
	if state == nil || state.raw != raw {
		policy, err := business.ParseLevelPolicy(raw)
		state = &snapshot{raw, policy, err}
		current.Store(state)
	}
	if state.err != nil {
		return nil, state.err
	}
	if !state.policy.Enabled {
		return nil, nil
	}
	k := key{state.policy, userID, common.QuotaPerUnit}
	if !(k.unit > 0) || math.IsInf(k.unit, 0) {
		return nil, common.NewMessage("Invalid parameters")
	}
	progress, ok, err := cache.GetWithLoaders(k, load)
	if err != nil || !ok || progress == nil {
		if err != nil {
			common.SysError(common.LogText("Failed to compute user level: %s", err.Error()))
		}
		return nil, common.NewMessage("User level unavailable")
	}
	return progress, nil
}

func startOfWindow(now int64, days int) int64 {
	if days == 0 {
		return 1
	}
	return now - int64(days)*86400 + 1
}

func load(keys []key) (map[key]*Progress, error) {
	out := make(map[key]*Progress, len(keys))
	now := common.GetTimestamp()
	for _, k := range keys {
		cfg := k.policy
		var paid, spent int
		var err error
		var needPaid, needSpend bool
		for _, tier := range cfg.Levels {
			needPaid = needPaid || tier.Recharge > 0
			needSpend = needSpend || tier.Spend > 0
		}
		if needPaid {
			paid, err = model.LevelRechargeQuota(k.user, startOfWindow(now, cfg.RechargeDays), now+1)
			if err != nil {
				return nil, err
			}
		}
		if needSpend {
			spent, err = rewards.LevelSpendQuota(k.user, startOfWindow(now, cfg.SpendDays), now+1)
			if err != nil {
				return nil, err
			}
		}
		unit := decimal.NewFromFloat(k.unit)
		recharge := decimal.NewFromInt(int64(paid)).Div(unit)
		spend := decimal.NewFromInt(int64(spent)).Div(unit)
		p := &Progress{Policy: cfg, Recharge: recharge.InexactFloat64(), Spend: spend.InexactFloat64()}
		for i, tier := range cfg.Levels {
			if tier.Qualifies(recharge, spend) {
				p.Rank = i + 1
			}
		}
		out[k] = p
	}
	return out, nil
}

func (p *Progress) Discount(group string) float64 {
	if p == nil || p.Rank == 0 || group == "auto" {
		return 0
	}
	return p.Policy.Levels[p.Rank-1].Rate(group)
}

func (p *Progress) Quote(userGroup, group string, now int64) (float64, bool, *ratio_setting.GroupOffer) {
	ratio, special, offer := ratio_setting.QuoteGroupRatio(userGroup, group, now)
	off := p.Discount(group)
	if off == 0 {
		return ratio, special, offer
	}
	factor := decimal.NewFromInt(100).Sub(decimal.NewFromFloat(off)).Shift(-2)
	if offer != nil {
		offer.Price = decimal.NewFromFloat(offer.Price).Mul(factor).InexactFloat64()
		offer.Regular = decimal.NewFromFloat(offer.Regular).Mul(factor).InexactFloat64()
	}
	return decimal.NewFromFloat(ratio).Mul(factor).InexactFloat64(), true, offer
}

// View excludes private group names and the rules of unrelated levels.
func (p *Progress) View(usable map[string]string) map[string]any {
	result := map[string]any{"rank": p.Rank, "recharge_days": p.Policy.RechargeDays, "spend_days": p.Policy.SpendDays, "recharge": p.Recharge, "spend": p.Spend}
	if p.Rank > 0 {
		result["name"] = p.Policy.Levels[p.Rank-1].Name
		discounts := map[string]float64{}
		for group := range usable {
			if off := p.Discount(group); off > 0 && ratio_setting.ContainsGroupRatio(group) {
				discounts[group] = off
			}
		}
		result["discounts"] = discounts
	}
	if p.Rank < len(p.Policy.Levels) {
		next := p.Policy.Levels[p.Rank]
		nextDiscounts := map[string]float64{}
		for group := range usable {
			if off := next.Rate(group); off > 0 && ratio_setting.ContainsGroupRatio(group) {
				nextDiscounts[group] = off
			}
		}
		result["next"] = map[string]any{"name": next.Name, "recharge": next.Recharge, "spend": next.Spend, "either": next.Either, "discounts": nextDiscounts}
	}
	return result
}
