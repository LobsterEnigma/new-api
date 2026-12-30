package business

import (
	"strings"
	"testing"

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
