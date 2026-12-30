package controller

import "github.com/QuantumNous/new-api/common"

// Only publish the presentation fields supported by the bundled renderer.
// Callers hold OptionMapRWMutex while reading the status snapshot.
func publicWalletLayout(raw string) *walletLayout {
	if raw == "" || len(raw) > 4096 {
		return nil
	}
	var option struct {
		Enabled bool         `json:"enabled"`
		Layout  walletLayout `json:"layout"`
	}
	if common.UnmarshalJsonStr(raw, &option) != nil || !option.Enabled {
		return nil
	}
	layout := option.Layout
	if layout.Version != 1 || (layout.First != "funds" && layout.First != "subscriptions") {
		return nil
	}
	switch layout.Accent {
	case "jade", "indigo", "slate":
		return &layout
	default:
		return nil
	}
}

type walletLayout struct {
	Version int    `json:"version"`
	Accent  string `json:"accent"`
	First   string `json:"first"`
}
