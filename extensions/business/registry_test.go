package business

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/require"
)

func TestParseAcceptsNineInstalledInterfacePlugins(t *testing.T) {
	ids := []string{"draw", "gift", "rebate", Subscription, "profile-ui", "usage-ui", "api-keys-ui", "marketplace-ui", "overview-ui"}
	fields := make([]string, 0, len(ids))
	for _, id := range ids {
		fields = append(fields, `{"id":"`+id+`","version":1,"enabled":true}`)
	}

	registry, err := Parse("[" + strings.Join(fields, ",") + "]")

	require.NoError(t, err)
	require.Len(t, registry, len(ids))
	require.True(t, registry.Enabled("overview-ui"))
}

func TestMaintenancePolicyDefaultsModelCallsToPaused(t *testing.T) {
	registry, err := Parse(`[{"id":"maintenance-mode","version":1,"enabled":true}]`)

	require.NoError(t, err)
	require.Equal(t, MaintenancePolicy{Enabled: true}, registry.MaintenancePolicy())
}

func TestMaintenancePolicyRespectsModelCallSwitch(t *testing.T) {
	registry, err := Parse(`[{"id":"maintenance-mode","version":1,"enabled":true,"allow_model_calls":true}]`)

	require.NoError(t, err)
	require.Equal(t, MaintenancePolicy{Enabled: true, AllowModelCalls: true}, registry.MaintenancePolicy())
}

func TestCurrentMaintenanceReadsLiveOption(t *testing.T) {
	common.OptionMapRWMutex.Lock()
	previousMap := common.OptionMap
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	previous := common.OptionMap[OptionKey]
	common.OptionMap[OptionKey] = `[{"id":"maintenance-mode","version":1,"enabled":true,"allow_model_calls":true}]`
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if previousMap == nil {
			common.OptionMap = nil
		} else {
			common.OptionMap[OptionKey] = previous
		}
		common.OptionMapRWMutex.Unlock()
	})

	require.Equal(t, MaintenancePolicy{Enabled: true, AllowModelCalls: true}, CurrentMaintenance())
}
