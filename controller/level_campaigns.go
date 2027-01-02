package controller

import (
	"github.com/QuantumNous/new-api/extensions/levels"
	"github.com/QuantumNous/new-api/model"
)

func init() {
	model.SetUserLevelRankResolver(func(userID int) int {
		membership, err := levels.ForUser(userID)
		if err != nil || membership == nil {
			return 0
		}
		return membership.Rank
	})
}
