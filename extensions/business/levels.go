package business

import (
	"math"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
)

const LevelOption = "UserLevelPolicy"

type LevelPolicy struct {
	Enabled      bool        `json:"enabled"`
	RechargeDays int         `json:"recharge_days"`
	SpendDays    int         `json:"spend_days"`
	Levels       []UserLevel `json:"levels"`
}

// Discounts are percentages off the effective group price, not price multipliers.
// An explicit zero exempts a group from the level's default discount.
type UserLevel struct {
	Name     string             `json:"name"`
	Recharge float64            `json:"recharge"`
	Spend    float64            `json:"spend"`
	Either   bool               `json:"either"`
	Discount float64            `json:"discount"`
	Groups   map[string]float64 `json:"groups"`
}

func validLevelNumber(n float64, limit float64) bool {
	return n >= 0 && n < limit && !math.IsInf(n, 0) && decimal.NewFromFloat(n).Exponent() >= -2
}

func ParseLevelPolicy(raw string) (*LevelPolicy, error) {
	var cfg *LevelPolicy
	invalid := common.NewMessage("Invalid parameters")
	if len(raw) > 65535 || common.UnmarshalJsonStr(raw, &cfg) != nil || cfg == nil || cfg.RechargeDays < 0 || cfg.RechargeDays > 3650 || cfg.SpendDays < 0 || cfg.SpendDays > 3650 || len(cfg.Levels) > 30 || (cfg.Enabled && len(cfg.Levels) == 0) {
		return nil, invalid
	}
	names := map[string]bool{}
	for i, tier := range cfg.Levels {
		if tier.Name == "" || strings.TrimSpace(tier.Name) != tier.Name || utf8.RuneCountInString(tier.Name) > 40 || names[tier.Name] || !validLevelNumber(tier.Recharge, 1e10) || !validLevelNumber(tier.Spend, 1e10) || tier.Recharge+tier.Spend <= 0 || !validLevelNumber(tier.Discount, 100) || len(tier.Groups) > 500 {
			return nil, invalid
		}
		names[tier.Name] = true
		if i > 0 {
			prev := cfg.Levels[i-1]
			if tier.Discount < prev.Discount {
				return nil, invalid
			}
			for g, off := range prev.Groups {
				if tier.Rate(g) < off {
					return nil, invalid
				}
			}
			for g, off := range tier.Groups {
				if off < prev.Rate(g) {
					return nil, invalid
				}
			}
		}
		for group, off := range tier.Groups {
			if strings.TrimSpace(group) == "" || group == "auto" || !validLevelNumber(off, 100) {
				return nil, invalid
			}
		}
	}
	return cfg, nil
}

func (l UserLevel) Qualifies(recharge, spend decimal.Decimal) bool {
	paid := l.Recharge > 0 && recharge.GreaterThanOrEqual(decimal.NewFromFloat(l.Recharge))
	used := l.Spend > 0 && spend.GreaterThanOrEqual(decimal.NewFromFloat(l.Spend))
	if l.Either {
		return paid || used
	}
	return (l.Recharge == 0 || paid) && (l.Spend == 0 || used)
}

func (l UserLevel) Rate(group string) float64 {
	if off, ok := l.Groups[group]; ok {
		return off
	}
	return l.Discount
}
