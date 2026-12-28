package service

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/bytedance/gopkg/util/gopool"
	"time"
)

func StartRewardSettlementTask() {
	if !common.IsMasterNode {
		return
	}
	gopool.Go(func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			if err := model.SettleDueRewards(); err != nil {
				common.SysError(common.LogText("reward settlement failed: %v", err))
			}
			<-ticker.C
		}
	})
}
