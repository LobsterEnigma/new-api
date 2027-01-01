package model

import (
	"github.com/QuantumNous/new-api/common"
)

// LevelRechargeQuota counts completed wallet credits only. Subscription mirror
// rows have zero units and no credit snapshot. Manual expiry lots and pending
// or failed payments do not have a successful payment status.
func LevelRechargeQuota(userID int, start, end int64) (int, error) {
	rows, err := DB.Model(&TopUp{}).Select("amount, credit_quota, money, payment_method, payment_provider, trade_no").
		Where("user_id = ? AND status = ? AND complete_time >= ? AND complete_time < ?", userID, common.TopUpStatusSuccess, start, end).
		Where("(credit_quota > 0 OR amount > 0)").Rows()
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	sum := 0
	for rows.Next() {
		var order TopUp
		if err := DB.ScanRows(rows, &order); err != nil {
			return 0, err
		}
		quota, err := order.creditedQuota()
		if err != nil {
			continue
		}
		if quota > common.MaxWalletQuota-sum {
			return 0, ErrWalletQuotaLimitExceeded
		}
		sum += quota
	}
	return sum, rows.Err()
}
