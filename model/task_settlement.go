package model

import (
	"gorm.io/gorm"
	"time"
)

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
