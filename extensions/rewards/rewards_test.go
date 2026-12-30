package rewards

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRewardDrawAdjustmentDistribution(t *testing.T) {
	r := RewardCampaign{Kind: RewardDraw, RewardTerms: RewardTerms{
		Prizes:          []RewardPrize{{Name: "A", Quota: 50, BPS: 1}, {Name: "B", Quota: 10, BPS: 2}},
		DrawAdjustments: []DrawAdjustment{{UserID: 1, DeltaBPS: 4}, {UserID: 2, DeltaBPS: -2}, {UserID: 3, DeltaBPS: 9997}, {UserID: 4, DeltaBPS: -3}},
	}}
	// Even a single winning basis point must retain the exact 1:2 split.
	for _, tc := range []struct {
		uid                 int
		tickets, endA, endB int
	}{
		{1, 30000, 7, 21},
		{2, 30000, 1, 3},
		{3, 30000, 10000, 30000},
		{5, 10000, 1, 3},
	} {
		odds := r.drawOdds(tc.uid)
		require.Equal(t, tc.tickets, odds.tickets)
		assert.Equal(t, "A", odds.prizeFor(0).Name)
		assert.Equal(t, "A", odds.prizeFor(tc.endA-1).Name)
		assert.Equal(t, "B", odds.prizeFor(tc.endA).Name)
		assert.Equal(t, "B", odds.prizeFor(tc.endB-1).Name)
		if tc.endB < tc.tickets {
			assert.Zero(t, odds.prizeFor(tc.endB))
			assert.Zero(t, odds.prizeFor(tc.tickets-1))
		}
	}
	zero := r.drawOdds(4)
	assert.Zero(t, zero.prizeFor(0))
	assert.Zero(t, zero.prizeFor(zero.tickets-1))
}
