// Package business manages versioned, locally compiled extensions. A manifest
// selects an installed implementation; an upload can never execute code.
package business

import (
	"slices"

	"github.com/QuantumNous/new-api/common"
)

const OptionKey = "BusinessPlugins"
const Subscription = "subscription-enhancer"

type Manifest struct {
	ID      string `json:"id"`
	Version int    `json:"version"`
	Enabled bool   `json:"enabled"`
}

type Registry []Manifest

func Parse(raw string) (Registry, error) {
	if raw == "" {
		return Registry{}, nil
	}
	var fields []map[string]any
	if len(raw) > 4096 || common.UnmarshalJsonStr(raw, &fields) != nil || fields == nil || len(fields) > 9 {
		return nil, common.NewMessage("Invalid parameters")
	}
	items := make(Registry, 0, len(fields))
	for _, field := range fields {
		id, _ := field["id"].(string)
		enabled, ok := field["enabled"].(bool)
		if !ok || len(field) != 3 || field["version"] != float64(1) || !slices.Contains([]string{"draw", "gift", "rebate", Subscription, "profile-ui", "usage-ui", "api-keys-ui", "marketplace-ui", "overview-ui"}, id) {
			return nil, common.NewMessage("Invalid parameters")
		}
		if slices.ContainsFunc(items, func(prev Manifest) bool { return prev.ID == id }) {
			return nil, common.NewMessage("Invalid parameters")
		}
		items = append(items, Manifest{ID: id, Version: 1, Enabled: enabled})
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
