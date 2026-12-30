package subscriptions

import (
	"database/sql/driver"
	"fmt"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// SubscriptionGroups is a group allowlist stored as a JSON array in a TEXT
// column. An empty list means every group; it is stored as NULL, the value
// rows written before the column existed have.
type SubscriptionGroups []string

func (SubscriptionGroups) GormDataType() string { return "text" }

func (g SubscriptionGroups) Value() (driver.Value, error) {
	if len(g) == 0 {
		return nil, nil
	}
	data, err := common.Marshal([]string(g))
	if err != nil {
		return nil, err
	}
	// PostgreSQL's simple protocol encodes []byte as bytea.
	return string(data), nil
}

// Scan fails on malformed data: reading it as an empty list would lift the
// restriction.
func (g *SubscriptionGroups) Scan(value any) error {
	var text string
	switch v := value.(type) {
	case nil:
	case string:
		text = v
	case []byte:
		text = string(v)
	default:
		return fmt.Errorf("unsupported subscription groups type %T", value)
	}
	*g = nil
	if text == "" {
		return nil
	}
	return common.UnmarshalJsonStr(text, (*[]string)(g))
}

// Allows reports whether group is on the list.
func (g SubscriptionGroups) Allows(group string) bool {
	return len(g) == 0 || slices.Contains(g, group)
}

// Normalize trims the names and drops blanks and duplicates. A nil list stays
// nil, so an omitted request field can be told from an explicit empty one.
func (g SubscriptionGroups) Normalize() SubscriptionGroups {
	if g == nil {
		return nil
	}
	normalized := make(SubscriptionGroups, 0, len(g))
	for _, group := range g {
		group = strings.TrimSpace(group)
		if group != "" && !slices.Contains(normalized, group) {
			normalized = append(normalized, group)
		}
	}
	return normalized
}
