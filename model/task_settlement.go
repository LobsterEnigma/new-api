package model

import (
	"context"
	"errors"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

var errTaskWalletSettlementClaimLost = errors.New("task wallet settlement claim lost")
var ErrTaskWalletSettlementRequired = errors.New("wallet task requires atomic settlement")

// publishTaskSettlement retries only the guarded write, never the funding operation.
func publishTaskSettlement(scope *gorm.DB, hold string, values map[string]any) error {
	// Start each write and verification from the same unmodified task scope.
	scope = scope.Session(&gorm.Session{})
	values[hold] = false
	var err error
	for attempt := range 3 {
		if attempt > 0 {
			time.Sleep(time.Duration(attempt) * 10 * time.Millisecond)
		}
		result := scope.Where(map[string]any{hold: true}).UpdateColumns(values)
		if result.Error == nil && result.RowsAffected == 1 {
			return nil
		}
		// A commit may have succeeded despite an error or a subsequent CAS miss.
		// Require an explicit false hold and, for billing, the exact settled quota.
		var matches int64
		err = scope.Where(values).Count(&matches).Error
		if err == nil && matches == 1 {
			return nil
		}
		if result.Error != nil {
			err = result.Error
		} else if err == nil {
			return gorm.ErrRecordNotFound
		}
	}
	return err
}

// ConfirmSubmissionFunding never writes quota: a poll may have adjusted it.
func (t *Task) ConfirmSubmissionFunding() error {
	scope := DB.Model(&Task{}).Where("id = ?", t.ID)
	if err := publishTaskSettlement(scope, "reward_submission_pending", map[string]any{}); err != nil {
		return err
	}
	t.SubmissionPending = false
	return nil
}

// FinalizeTaskBilling publishes only the settled quota. UpdateColumns keeps
// the terminal updated_at used as completion time when finish_time is absent.
func (t *Task) FinalizeTaskBilling() error {
	scope := DB.Model(&Task{}).Where("id = ? AND status = ?", t.ID, TaskStatusSuccess)
	if err := publishTaskSettlement(scope, "reward_billing_pending", map[string]any{"quota": t.Quota}); err != nil {
		return err
	}
	t.BillingPending = false
	return nil
}

// InsertWithWalletSettlement creates the task and settles submission funding
// atomically, so pollers only see tasks with a fully funded reservation.
func (t *Task) InsertWithWalletSettlement(ctx context.Context, delta int, token *SettlementToken, keepReservation bool, omitColumns ...string) error {
	if t.ID != 0 || t.PrivateData.WalletQuotaReservationID == "" {
		return ErrTaskWalletSettlementRequired
	}
	var settled Task
	err := settleQuotaWithWalletReservationVerified(int64(delta), token, t.UserId, nil, t.PrivateData.WalletQuotaReservationID, keepReservation, func(tx *gorm.DB) error {
		settled = *t
		settled.SubmissionPending = false
		if !keepReservation {
			settled.PrivateData.WalletQuotaReservationID = ""
		}
		insert := tx.WithContext(ctx)
		if len(omitColumns) > 0 {
			insert = insert.Omit(omitColumns...)
		}
		return insert.Create(&settled).Error
	}, func() (bool, error) {
		return settled.verifyWalletSubmissionCommit(ctx)
	})
	if err == nil {
		*t = settled
	}
	return err
}

// A primary-key lookup alone can race an unresolved commit. Wait for the
// original transaction's wallet lock before checking the task identity.
func (t *Task) verifyWalletSubmissionCommit(ctx context.Context) (bool, error) {
	if t.ID <= 0 || t.TaskID == "" {
		return false, ErrTaskWalletSettlementRequired
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	committed := false
	err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
			// SQLite serializes writes to the database with no row lock syntax.
			if err := tx.Unscoped().Model(&User{}).Where("id = ?", t.UserId).UpdateColumn("quota", gorm.Expr("quota")).Error; err != nil {
				return err
			}
		} else if err := lockForUpdate(tx.Unscoped()).Select("id").First(&User{}, t.UserId).Error; err != nil {
			return err
		}
		var persisted Task
		err := lockForUpdate(tx).Select("id", "status", "private_data").
			Where("id = ? AND user_id = ? AND task_id = ? AND created_at = ?", t.ID, t.UserId, t.TaskID, t.CreatedAt).Take(&persisted).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if persisted.Status != TaskStatusSuccess && persisted.Status != TaskStatusFailure &&
			persisted.PrivateData.WalletQuotaReservationID != t.PrivateData.WalletQuotaReservationID {
			return ErrTaskWalletSettlementRequired
		}
		committed = true
		return nil
	})
	return committed, err
}

// SettleTaskWalletQuota publishes the terminal result and releases the wallet
// reservation atomically. A stale poll or unconfirmed submission cannot win
// the status transition or change the wallet and token balance.
func (t *Task) SettleTaskWalletQuota(fromStatus TaskStatus, actualQuota int) (bool, error) {
	if t.ID <= 0 || t.PrivateData.WalletQuotaReservationID == "" ||
		fromStatus == TaskStatusSuccess || fromStatus == TaskStatusFailure ||
		(t.Status != TaskStatusSuccess && t.Status != TaskStatusFailure) ||
		t.Quota < 0 || t.Quota > common.MaxQuota || actualQuota < 0 || actualQuota > common.MaxQuota {
		return false, ErrTaskWalletSettlementRequired
	}

	delta := actualQuota - t.Quota
	var settlementToken *SettlementToken
	if t.PrivateData.TokenId > 0 && delta != 0 {
		token, err := GetTokenById(t.PrivateData.TokenId)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return false, err
		}
		if err == nil {
			settlementToken = &SettlementToken{ID: token.Id, Key: token.Key}
		}
	}

	settled := *t
	settled.Quota = actualQuota
	settled.BillingPending = false
	settled.PrivateData.WalletQuotaReservationID = ""
	err := settleQuotaWithWalletReservationFinalize(int64(delta), settlementToken, t.UserId, nil, t.PrivateData.WalletQuotaReservationID, false, func(tx *gorm.DB) error {
		result := tx.Model(&Task{}).
			Where("id = ? AND user_id = ? AND status = ? AND quota = ? AND reward_submission_pending = ?", t.ID, t.UserId, fromStatus, t.Quota, false).
			Select("status", "progress", "start_time", "finish_time", "fail_reason", "data", "private_data", "quota", "reward_billing_pending", "updated_at").
			Updates(&settled)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errTaskWalletSettlementClaimLost
		}
		return nil
	})
	if errors.Is(err, errTaskWalletSettlementClaimLost) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	*t = settled
	return true, nil
}
