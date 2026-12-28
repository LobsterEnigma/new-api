package model

import (
	"errors"
	"fmt"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Ordinary requests count by posting time; asynchronous tasks count only
// once, at successful completion, never by their provisional debit or delta.
// Aggregate separately: the usage log can be on a different server.
func (r *RewardCampaign) netSpend(ids []int) (map[int]int, error) {
	type total struct {
		UserID int
		Amount int64
	}
	var logs, tasks []total
	if err := LOG_DB.Model(&Log{}).Select("user_id, SUM(CASE WHEN type = ? THEN quota ELSE -quota END) AS amount", LogTypeConsume).
		Where("user_id IN ? AND created_at >= ? AND created_at < ? AND type IN ? AND quota > 0", ids, r.StartAt, r.EndAt, []int{LogTypeConsume, LogTypeRefund}).
		Where("(other IS NULL OR other NOT LIKE ?)", `%"is_task"%`).Group("user_id").Scan(&logs).Error; err != nil {
		return nil, err
	}
	// Some batch providers omit the completion time on successful tasks.
	const completedAt = "COALESCE(NULLIF(finish_time, 0), updated_at)"
	if err := DB.Model(&Task{}).Select("user_id, SUM(quota) AS amount").
		Where("user_id IN ? AND status = ? AND quota > 0", ids, TaskStatusSuccess).
		Where(completedAt+" >= ? AND "+completedAt+" < ?", r.StartAt, r.EndAt).
		Group("user_id").Scan(&tasks).Error; err != nil {
		return nil, err
	}
	sums := make(map[int]int, len(ids))
	for _, row := range append(logs, tasks...) {
		if row.Amount > common.MaxWalletQuota || row.Amount < -common.MaxWalletQuota || row.Amount > int64(common.MaxWalletQuota-sums[row.UserID]) {
			return nil, ErrWalletQuotaLimitExceeded
		}
		sums[row.UserID] += int(row.Amount)
	}
	for id, amount := range sums {
		sums[id] = max(0, amount)
	}
	return sums, nil
}

func (r *RewardCampaign) creditRebate(uid, spend int) error {
	amount := r.Fixed
	if r.RateBPS > 0 {
		// Round down to whole quota units without overflowing spend * bps.
		n := decimal.NewFromInt(int64(spend)).Mul(decimal.NewFromInt(int64(r.RateBPS))).Shift(-4).Floor()
		var err error
		amount, err = common.WalletQuotaFromDecimalStrict(n)
		if err != nil {
			return err
		}
	}
	if amount <= 0 {
		return nil
	}
	credited := false
	var generation *string
	err := DB.Transaction(func(tx *gorm.DB) error {
		var current RewardCampaign
		if err := lockForUpdate(tx).First(&current, r.ID).Error; err != nil {
			return err
		}
		if !current.Enabled || current.Version != r.Version || current.Settled || !current.Eligible(uid) {
			return nil
		}
		var existing int64
		if err := tx.Model(&RewardEntry{}).Where("campaign_id = ? AND user_id = ?", r.ID, uid).Count(&existing).Error; err != nil || existing != 0 {
			return err
		}
		var user User
		if err := lockForUpdate(tx).Select("id", "status").First(&user, uid).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		if user.Status != common.UserStatusEnabled {
			return nil
		}
		e := RewardEntry{UserID: uid, CampaignID: r.ID, Attempt: 1, Version: r.Version, Kind: RewardRebate, Title: r.Title, RequestID: "rebate", Reward: amount, Spend: spend, CreatedAt: common.GetTimestamp()}
		if err := tx.Create(&e).Error; err != nil {
			return err
		}
		if err := increaseUserQuota(tx, uid, amount); err != nil {
			return err
		}
		generation, _ = settlementCacheGenerations(uid, nil)
		credited = true
		return nil
	})
	if err == nil && credited {
		syncRewardCredit(uid, amount, generation)
	}
	return err
}

func (r *RewardCampaign) settle() error {
	if err := r.normalize(); err != nil {
		return err
	}
	var firstErr error
	last := 0
	for {
		var page []int
		q := DB.Model(&User{}).Where("id > ? AND status = ?", last, common.UserStatusEnabled)
		if len(r.AllowUsers) > 0 {
			q = q.Where("id IN ?", r.AllowUsers)
		}
		if err := q.Order("id").Limit(250).Pluck("id", &page).Error; err != nil {
			return err
		}
		if len(page) == 0 {
			break
		}
		last = page[len(page)-1]
		totals, err := r.netSpend(page)
		if err != nil {
			return err
		}
		for _, id := range page {
			if !r.Eligible(id) || totals[id] < r.Threshold {
				continue
			}
			if err := r.creditRebate(id, totals[id]); err != nil && firstErr == nil {
				firstErr = err
			}
		}
	}
	if firstErr != nil {
		return firstErr
	}
	return DB.Model(&RewardCampaign{}).Where("id = ? AND version = ? AND enabled = ?", r.ID, r.Version, true).Update("settled", true).Error
}

// Each successful credit is durable on its own. A failed run retries without
// paying earlier users again. Give in-flight log writes a minute to finish.
func SettleDueRewards() error {
	if !operation_setting.IsPaymentComplianceConfirmed() || !common.LogConsumeEnabled {
		return nil
	}
	var due []RewardCampaign
	if err := DB.Where("kind = ? AND enabled = ? AND settled = ? AND end_at <= ?", RewardRebate, true, false, common.GetTimestamp()-60).Find(&due).Error; err != nil {
		return err
	}
	var failed []error
	for _, r := range due {
		if err := r.settle(); err != nil {
			failed = append(failed, fmt.Errorf("campaign %d: %w", r.ID, err))
		}
	}
	return errors.Join(failed...)
}
