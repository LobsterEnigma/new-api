package business

import (
	"math"
	"sync/atomic"

	"github.com/QuantumNous/new-api/common"
	"github.com/shopspring/decimal"
)

const (
	PlanSale    = "subscription-sale"
	GroupSale   = "group-sale"
	PlanOffers  = "SubscriptionSaleOffers"
	GroupOffers = "GroupSaleOffers"
)

type Offer struct {
	Price  float64 `json:"price"`
	Starts int64   `json:"starts"`
	Ends   int64   `json:"ends"`
}

func (o Offer) Active(now int64) bool {
	return o.Starts <= now && now < o.Ends
}

func ParseOffers(raw string, plans bool) (map[string]Offer, error) {
	var offers map[string]Offer
	if len(raw) > 65536 || common.UnmarshalJsonStr(raw, &offers) != nil || offers == nil || len(offers) > 500 {
		return nil, common.NewMessage("Invalid parameters")
	}
	for target, o := range offers {
		if target == "" || o.Starts <= 0 || o.Ends <= o.Starts || o.Ends > 253402300799 || o.Price <= 0 || math.IsInf(o.Price, 0) || math.IsNaN(o.Price) {
			return nil, common.NewMessage("Invalid parameters")
		}
		if plans && (o.Price > 9999 || decimal.NewFromFloat(o.Price).Exponent() < -2) {
			return nil, common.NewMessage("Invalid parameters")
		}
	}
	return offers, nil
}

// Parse only on option changes. Time boundaries are evaluated for each quote.
type offerSnapshot struct {
	raw, registry string
	offers        map[string]Offer
}

var planSnapshot, groupSnapshot atomic.Pointer[offerSnapshot]

func Offers(plugin string) map[string]Offer {
	key, cache := GroupOffers, &groupSnapshot
	if plugin == PlanSale {
		key, cache = PlanOffers, &planSnapshot
	}
	common.OptionMapRWMutex.RLock()
	raw, registry := common.OptionMap[key], common.OptionMap[OptionKey]
	common.OptionMapRWMutex.RUnlock()
	if raw == "" || raw == "{}" {
		return nil
	}
	if current := cache.Load(); current != nil && current.registry == registry && current.raw == raw {
		return current.offers
	}
	current := &offerSnapshot{raw: raw, registry: registry}
	if installed, err := Parse(registry); err == nil && installed.Enabled(plugin) {
		current.offers, _ = ParseOffers(raw, plugin == PlanSale)
	}
	cache.Store(current)
	return current.offers
}

// Never trust the amount submitted by a client. A stale discounted order
// must be confirmed again instead of silently charging the regular price.
func SubscriptionPrice(id string, regular float64, expected *float64, now int64) (float64, error) {
	price := regular
	if offer, ok := Offers(PlanSale)[id]; ok && offer.Active(now) && offer.Price < regular {
		price = offer.Price
	}
	if expected != nil && *expected != price {
		return 0, common.NewMessage("Price changed. Refresh and confirm the new price.")
	}
	return price, nil
}
