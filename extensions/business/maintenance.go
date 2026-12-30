package business

import (
	"errors"

	"github.com/QuantumNous/new-api/common"
)

const MaintenanceCode = "MAINTENANCE_MODE"
const MaintenanceMessage = "The service is undergoing maintenance."

var ErrDashboardMaintenance = errors.New(MaintenanceMessage)

type MaintenancePolicy struct {
	Enabled         bool
	AllowModelCalls bool
}

func (r Registry) MaintenancePolicy() MaintenancePolicy {
	for _, item := range r {
		if item.ID == Maintenance && item.Enabled {
			return MaintenancePolicy{
				Enabled:         true,
				AllowModelCalls: item.AllowModelCalls != nil && *item.AllowModelCalls,
			}
		}
	}
	return MaintenancePolicy{}
}

// CurrentMaintenance reads the same live option used by the plugin manager.
// Skip decoding the registry on request paths when the plugin is absent.
func CurrentMaintenance() MaintenancePolicy {
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[OptionKey]
	common.OptionMapRWMutex.RUnlock()
	registry, _ := Parse(raw)
	return registry.MaintenancePolicy()
}

func CheckDashboardAccess(role int) error {
	if role != common.RoleAdminUser && role != common.RoleRootUser && CurrentMaintenance().Enabled {
		return ErrDashboardMaintenance
	}
	return nil
}
