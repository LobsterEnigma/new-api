package service

import (
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/rewards"
	"github.com/bytedance/gopkg/util/gopool"
)

func StartRewardSettlementTask() {
	if !common.IsMasterNode {
		return
	}
	gopool.Go(func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			if err := rewards.SettleDueRewards(); err != nil {
				common.SysError(common.LogText("reward settlement failed: %v", err))
			}
			<-ticker.C
		}
	})
}
