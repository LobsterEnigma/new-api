package model

import (
	"context"
	"errors"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"gorm.io/gorm"
)

// Extensions register their own persistent types before InitDB. Disabling
// an extension must not drop its history or change its table names.
var extensionModels []any

func RegisterExtensionModels(models ...any) { extensionModels = append(extensionModels, models...) }

func LockForUpdate(tx *gorm.DB) *gorm.DB { return lockForUpdate(tx) }

func GroupColumns() (main, log string) { return commonGroupCol, logGroupCol }

// Serialize admissions against the same database row the administrator
// updates. A stale status cache on another replica cannot authorize a debit.
func RequireBusinessPlugin(tx *gorm.DB, kind string) error {
	var opt Option
	res := lockForUpdate(tx).Where(&Option{Key: business.OptionKey}).Limit(1).Find(&opt)
	if res.Error != nil {
		return res.Error
	}
	registry, err := business.Parse(opt.Value)
	if err != nil || !registry.Enabled(kind) {
		return common.NewMessage("Plugin disabled")
	}
	return nil
}

type WalletChange struct{ Debit, Credit int }

// ApplyWalletChange commits a plugin's idempotency record and wallet entries
// in one transaction. A replay leaves both amounts zero.
func ApplyWalletChange(uid int, record func(*gorm.DB, *WalletChange) error) error {
	var change WalletChange
	var creditGen *string
	var generation string
	var expiryGeneration *string
	var expired int64
	err := settlementTransaction(func(tx *gorm.DB) error {
		if err := record(tx, &change); err != nil {
			return err
		}
		if change.Debit < 0 || change.Credit < 0 || change.Debit > common.MaxWalletQuota || change.Credit > common.MaxWalletQuota {
			return ErrWalletQuotaLimitExceeded
		}
		if change.Debit > 0 && common.BatchUpdateEnabled && !common.RedisEnabled {
			return common.NewMessage("Reward unavailable")
		}
		if change.Debit > 0 {
			// Reserve the live cache counter too: SQL alone may lag in batch mode.
			if common.RedisEnabled {
				result, gen, err := cacheTryReserveUserQuota(uid, int64(change.Debit))
				if err != nil {
					return err
				}
				if result == cacheQuotaInsufficient {
					return common.NewMessage("Insufficient balance")
				}
				if result == cacheQuotaMiss {
					return common.NewMessage("Reward unavailable")
				}
				generation = gen
			}
			now := common.GetTimestamp()
			balance, expiredQuota, tracked, err := prepareWalletQuotaDebitTx(tx, uid, now)
			if err != nil {
				return err
			}
			if balance < change.Debit {
				return common.NewMessage("Insufficient balance")
			}
			expired = expiredQuota
			if tracked {
				if common.BatchUpdateEnabled && common.RedisEnabled && expired > 0 {
					if cached, err := cacheGetUserBase(uid); err == nil && int64(cached.Quota) < expired {
						return common.NewMessage("Insufficient balance")
					}
				}
				if err := consumeWalletQuotaLotsTx(tx, uid, int64(change.Debit), "", now); err != nil {
					return err
				}
				if expired > 0 {
					expiryGeneration, _ = settlementCacheGenerations(uid, nil)
				}
			}
			debit := tx.Model(&User{}).Where("id = ? AND quota >= ?", uid, change.Debit).Update("quota", gorm.Expr("quota - ?", change.Debit))
			if debit.Error != nil {
				return debit.Error
			}
			if debit.RowsAffected != 1 {
				return common.NewMessage("Insufficient balance")
			}
		}
		if change.Credit > 0 {
			if err := increaseUserQuota(tx, uid, change.Credit); err != nil {
				return err
			}

			creditGen, _ = settlementCacheGenerations(uid, nil)
		}
		return nil
	})
	if err != nil {
		if generation != "" && !errors.Is(err, ErrSettlementCommitUnknown) {
			if cacheErr := common.RDB.Eval(context.Background(), matchQuotaGeneration+userQuotaDeltaScript, []string{getUserCacheKey(uid)}, change.Debit, uid, userCacheSchemaVersion, generation).Err(); cacheErr != nil {
				common.SysError(common.LogText("failed to sync settlement for user %d: %s", uid, cacheErr))
			}
		}
		return err
	}
	syncTrackedWalletQuota(uid, -expired, expiryGeneration)
	syncWalletCredit(uid, change.Credit, creditGen)
	return nil
}

func syncWalletCredit(uid, amount int, generation *string) {
	if amount <= 0 {
		return
	}
	if generation != nil {
		if err := common.RDB.Eval(context.Background(), settleWalletCacheScript, []string{getUserCacheKey(uid)}, amount, uid, userCacheSchemaVersion, *generation).Err(); err != nil {
			common.SysError(common.LogText("failed to sync settlement for user %d: %s", uid, err))
		}
	}
	rearmWalletQuotaReminderIfRecovered(uid)
}
