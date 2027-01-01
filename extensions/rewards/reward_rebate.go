package rewards

import (
	"errors"
	"fmt"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Match exact routing names, including on case-insensitive MySQL setups.
func (r *RewardCampaign) scopeSpend(q *gorm.DB, groupColumn string) *gorm.DB {
	if len(r.SpendGroups) == 0 {
		return q
	}
	if q.Dialector.Name() == "mysql" {
		groupColumn = "CAST(" + groupColumn + " AS BINARY)"
	}
	return q.Where(groupColumn+" IN ?", r.SpendGroups)
}

// Progress and draws use confirmed spend even while other tasks are pending.
func (r *RewardCampaign) netSpend(db *gorm.DB, ids []int) (map[int]int, error) {
	// A provider may report a completion time ahead of the server clock.
	// Include the current second, never the campaign's exclusive end.
	window := *r
	window.EndAt = min(r.EndAt, common.GetTimestamp()+1)
	sums, _, err := window.spendWithPending(db, ids)
	return sums, err
}

// Ordinary requests count by posting time; asynchronous tasks count only
// once, at successful completion, never by their provisional debit or delta.
// Aggregate separately: the usage log can be on a different server.
func (r *RewardCampaign) spendWithPending(db *gorm.DB, ids []int) (map[int]int, map[int]bool, error) {
	type total struct {
		UserID  int
		Amount  int64
		Pending int
	}
	commonGroupCol, logGroupCol := model.GroupColumns()
	var logs, tasks []total
	logDB := model.LOG_DB
	if model.LOG_DB == model.DB {
		logDB = db
	}
	if err := r.scopeSpend(logDB.Model(&model.Log{}), logGroupCol).Select("user_id, SUM(CASE WHEN type = ? THEN quota ELSE -quota END) AS amount", model.LogTypeConsume).
		Where("user_id IN ? AND created_at >= ? AND created_at < ? AND type IN ? AND quota > 0", ids, r.StartAt, r.EndAt, []int{model.LogTypeConsume, model.LogTypeRefund}).
		Where("(other IS NULL OR other NOT LIKE ?)", `%"is_task"%`).Group("user_id").Scan(&logs).Error; err != nil {
		return nil, nil, err
	}
	// Some batch providers omit the completion time on successful tasks.
	const completedAt = "COALESCE(NULLIF(finish_time, 0), updated_at)"
	// Read both values in one snapshot: even a zero reservation can increase.
	// CASE falls through for legacy NULL flags unless the other flag is true.
	const held = "reward_billing_pending OR reward_submission_pending"
	if err := r.scopeSpend(db.Model(&model.Task{}), commonGroupCol).
		Select("user_id, SUM(CASE WHEN "+held+" THEN 0 WHEN quota > 0 THEN quota ELSE 0 END) AS amount, "+
			"MAX(CASE WHEN "+held+" THEN 1 ELSE 0 END) AS pending").
		Where("user_id IN ? AND status = ?", ids, model.TaskStatusSuccess).
		Where(completedAt+" >= ? AND "+completedAt+" < ?", r.StartAt, r.EndAt).
		Group("user_id").Scan(&tasks).Error; err != nil {
		return nil, nil, err
	}
	sums := make(map[int]int, len(ids))
	pending := make(map[int]bool)
	for _, row := range append(logs, tasks...) {
		if row.Amount > common.MaxWalletQuota || row.Amount < -common.MaxWalletQuota || row.Amount > int64(common.MaxWalletQuota-sums[row.UserID]) {
			return nil, nil, model.ErrWalletQuotaLimitExceeded
		}
		sums[row.UserID] += int(row.Amount)
		if row.Pending != 0 {
			pending[row.UserID] = true
		}
	}
	for id, amount := range sums {
		sums[id] = max(0, amount)
	}
	return sums, pending, nil
}

func (r *RewardCampaign) rebateAmount(spend int) (int, error) {
	if spend < r.Threshold {
		return 0, nil
	}
	amount := r.Fixed
	if r.RateBPS > 0 {
		// Round down to whole quota units without overflowing spend * bps.
		n := decimal.NewFromInt(int64(spend)).Mul(decimal.NewFromInt(int64(r.RateBPS))).Shift(-4).Floor()
		var err error
		amount, err = common.WalletQuotaFromDecimalStrict(n)
		if err != nil {
			return 0, err
		}
	}
	if r.RebateCap > 0 {
		amount = min(amount, r.RebateCap)
	}
	return amount, nil
}

func (r *RewardCampaign) creditRebate(uid, spend int) error {
	amount, err := r.rebateAmount(spend)
	if err != nil || amount <= 0 {
		return err
	}
	return model.ApplyWalletChange(uid, func(tx *gorm.DB, change *model.WalletChange) error {
		var current RewardCampaign
		if err := model.LockForUpdate(tx).First(&current, r.ID).Error; err != nil {
			return err
		}
		if !current.Enabled || current.Version != r.Version || current.Settled || !current.Eligible(uid) {
			return nil
		}
		var existing int64
		if err := tx.Model(&RewardEntry{}).Where("campaign_id = ? AND user_id = ?", r.ID, uid).Count(&existing).Error; err != nil || existing != 0 {
			return err
		}
		var user model.User
		if err := model.LockForUpdate(tx).Select("id", "status").First(&user, uid).Error; err != nil {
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
		change.Credit = amount
		return nil
	})
}

func (r *RewardCampaign) settle() error {
	if err := r.normalize(); err != nil {
		return err
	}
	var firstErr error
	hasPending := false
	last := 0
	for {
		var page []int
		q := model.DB.Model(&model.User{}).Where("id > ? AND status = ?", last, common.UserStatusEnabled)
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
		totals, pending, err := r.spendWithPending(model.DB, page)
		if err != nil {
			return err
		}
		for _, id := range page {
			if !r.Eligible(id) {
				continue
			}
			if pending[id] {
				hasPending = true
				continue
			}
			if err := r.creditRebate(id, totals[id]); err != nil && firstErr == nil {
				firstErr = err
			}
		}
	}
	if firstErr != nil || hasPending {
		return firstErr
	}
	return model.DB.Model(&RewardCampaign{}).Where("id = ? AND version = ? AND enabled = ?", r.ID, r.Version, true).Update("settled", true).Error
}

// Each successful credit is durable on its own. A failed run retries without
// paying earlier users again. Give in-flight log writes a minute to finish.
func SettleDueRewards() error {
	if !operation_setting.IsPaymentComplianceConfirmed() || !common.LogConsumeEnabled {
		return nil
	}
	var due []RewardCampaign
	if err := model.DB.Where("kind = ? AND enabled = ? AND settled = ? AND end_at <= ?", RewardRebate, true, false, common.GetTimestamp()-60).Find(&due).Error; err != nil {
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

// LevelSpendQuota uses the same settled task and net refund rules as rebates.
func LevelSpendQuota(userID int, start, end int64) (int, error) {
	window := RewardCampaign{StartAt: start, EndAt: end}
	totals, _, err := window.spendWithPending(model.DB, []int{userID})
	return totals[userID], err
}
