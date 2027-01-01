// Package business manages versioned, locally compiled extensions. A manifest
// selects an installed implementation; an upload can never execute code.
package business

import (
	"slices"

	"github.com/QuantumNous/new-api/common"
)

const YearReview = "year-review"
const OptionKey = "BusinessPlugins"
const Subscription = "subscription-enhancer"
const Maintenance = "maintenance-mode"
const TopUpHistory = "topup-history"
const QuotaExpiration = "quota-expiration"
const SubscriptionEpayCNY = "subscription-epay-cny"
const PurchaseGifts = "purchase-gifts"

var pluginIDs = [...]string{
	"draw", "gift", "rebate", Subscription, "profile-ui", "usage-ui",
	"api-keys-ui", "marketplace-ui", "overview-ui", Maintenance, TopUpHistory,
	QuotaExpiration, PurchaseGifts, SubscriptionEpayCNY, PlanSale, GroupSale, YearReview, "reading-overview",
}

type Manifest struct {
	ID              string `json:"id"`
	Version         int    `json:"version"`
	Enabled         bool   `json:"enabled"`
	AllowModelCalls *bool  `json:"allow_model_calls,omitempty"`
}

type Registry []Manifest

func Parse(raw string) (Registry, error) {
	if raw == "" {
		return Registry{}, nil
	}
	var fields []map[string]any
	if len(raw) > 4096 || common.UnmarshalJsonStr(raw, &fields) != nil || fields == nil || len(fields) > len(pluginIDs) {
		return nil, common.NewMessage("Invalid parameters")
	}
	items := make(Registry, 0, len(fields))
	for _, field := range fields {
		id, _ := field["id"].(string)
		enabled, ok := field["enabled"].(bool)
		if !ok || field["version"] != float64(1) || !slices.Contains(pluginIDs[:], id) {
			return nil, common.NewMessage("Invalid parameters")
		}
		if slices.ContainsFunc(items, func(prev Manifest) bool { return prev.ID == id }) {
			return nil, common.NewMessage("Invalid parameters")
		}
		item := Manifest{ID: id, Version: 1, Enabled: enabled}
		expectedFields := 3
		if value, present := field["allow_model_calls"]; present {
			allowed, ok := value.(bool)
			if id != Maintenance || !ok {
				return nil, common.NewMessage("Invalid parameters")
			}
			item.AllowModelCalls = &allowed
			expectedFields++
		}
		if len(field) != expectedFields {
			return nil, common.NewMessage("Invalid parameters")
		}
		items = append(items, item)
	}
	return items, nil
}

func (r Registry) Enabled(id string) bool {
	for _, m := range r {
		if m.ID == id {
			return m.Enabled
		}
	}
	return false
}
