package service

import (
	"context"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/bytedance/gopkg/util/gopool"
)

const walletQuotaExpiryBatchSize = 300

var (
	walletQuotaExpiryTaskOnce    sync.Once
	walletQuotaExpiryTaskRunning atomic.Bool
)

func StartWalletQuotaExpiryTask() {
	walletQuotaExpiryTaskOnce.Do(func() {
		if !common.IsMasterNode {
			return
		}
		gopool.Go(func() {
			logger.LogInfo(context.Background(), common.LogText("wallet quota expiry task started: tick=%s", time.Minute))
			ticker := time.NewTicker(time.Minute)
			defer ticker.Stop()
			runWalletQuotaExpiryOnce()
			for range ticker.C {
				runWalletQuotaExpiryOnce()
			}
		})
	})
}

func runWalletQuotaExpiryOnce() {
	if !walletQuotaExpiryTaskRunning.CompareAndSwap(false, true) {
		return
	}
	defer walletQuotaExpiryTaskRunning.Store(false)
	for {
		results, err := model.ExpireDueWalletQuotaCredits(walletQuotaExpiryBatchSize)
		if err != nil {
			logger.LogWarn(context.Background(), common.LogText("wallet quota expiry task failed: %v", err))
			return
		}
		if len(results) < walletQuotaExpiryBatchSize {
			return
		}
	}
}
