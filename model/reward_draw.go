package model

import (
	"context"
	"crypto/rand"
	"errors"
	"math/big"

	"github.com/QuantumNous/new-api/common"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// Reject before drawing if even one possible outcome would overflow.
func (r *RewardCampaign) CheckWallet(balance int) error {
	if r.Cost > 0 && balance < r.Cost {
		return common.NewMessage("Insufficient balance")
	}
	highest := r.Fixed
	for _, p := range r.Prizes {
		highest = max(highest, p.Quota)
	}
	if balance > common.MaxWalletQuota-highest+r.Cost {
		return ErrWalletQuotaLimitExceeded
	}
	return nil
}

type drawOdds struct {
	prizes  []RewardPrize
	tickets int
	weight  int
}

func (r *RewardCampaign) drawOdds(uid int) drawOdds {
	odds := drawOdds{prizes: r.Prizes, tickets: 10000, weight: 1}
	for _, adjustment := range r.DrawAdjustments {
		if adjustment.UserID != uid {
			continue
		}
		base := 0
		for _, prize := range r.Prizes {
			base += prize.BPS
		}
		// Each tier gets BPS * adjusted winning tickets out of 10000 * base.
		// This preserves exact relative weights without rounding small tiers away.
		odds.tickets = 10000 * base
		odds.weight = base + adjustment.DeltaBPS
		break
	}
	return odds
}

func (o drawOdds) prizeFor(ticket int) RewardPrize {
	for _, prize := range o.prizes {
		weight := prize.BPS * o.weight
		if ticket < weight {
			return prize
		}
		ticket -= weight
	}
	return RewardPrize{}
}

// Only a zero-price draw with a positive qualifying spend is an earned
// waiver. Earlier always-free versions never consume the earned allowance.
func (r *RewardCampaign) drawQuote(db *gorm.DB, uid, spend int) (int, int64, error) {
	if r.FreeThreshold == 0 {
		return r.Cost, 0, nil
	}
	var used int64
	if err := db.Model(&RewardEntry{}).Where("campaign_id = ? AND user_id = ? AND cost = 0 AND spend > 0", r.ID, uid).Count(&used).Error; err != nil {
		return 0, 0, err
	}
	if spend >= r.FreeThreshold && (r.FreeLimit == 0 || used < int64(r.FreeLimit)) {
		return 0, used, nil
	}
	return r.Cost, used, nil
}

// Recompute on the locked campaign. The submitted price records consent,
// never the amount to charge. Only an always-free draw may omit the quote.
func (r *RewardCampaign) confirmPrice(tx *gorm.DB, uid int, expected *int) (int, error) {
	spend := 0
	if r.tracksSpend() {
		if !common.LogConsumeEnabled {
			return 0, common.NewMessage("Reward unavailable")
		}
		totals, err := r.netSpend(tx, []int{uid})
		if err != nil {
			return 0, err
		}
		spend = totals[uid]
		if spend < r.DrawThreshold {
			return 0, common.NewMessage("Draw spend threshold not reached")
		}
	}
	cost, _, err := r.drawQuote(tx, uid, spend)
	if err != nil {
		return 0, err
	}
	if (expected == nil && (cost > 0 || r.FreeThreshold > 0)) || (expected != nil && *expected != cost) {
		return 0, common.NewMessage("Reward rules changed. Refresh and try again.")
	}
	// The caller checks wallet headroom and reserves only this effective price.
	r.Cost = cost
	if r.FreeThreshold > 0 && cost == 0 {
		return spend, nil
	}
	return 0, nil
}

// Replays return the first result before reevaluating terms or consent.
func DrawReward(uid, id, version int, requestID string, expectedCost *int) (RewardEntry, error) {
	var entry RewardEntry
	key, err := uuid.Parse(requestID)
	if err != nil || key == uuid.Nil || id <= 0 || uid <= 0 || version <= 0 {
		return entry, common.NewMessage("Invalid parameters")
	}
	requestID = key.String()
	if common.RedisEnabled {
		if _, err := GetUserCache(uid); err != nil {
			return entry, err
		}
	}
	var credit int
	var creditGen *string
	var generation string
	err = settlementTransaction(func(tx *gorm.DB) error {
		var r RewardCampaign
		if err := lockForUpdate(tx).First(&r, id).Error; err != nil {
			return err
		}
		query := tx.Model(&RewardEntry{}).Where("campaign_id = ? AND user_id = ?", id, uid).Session(&gorm.Session{})
		hit := query.Where("request_id = ?", requestID).Limit(1).Find(&entry)
		if hit.Error != nil || hit.RowsAffected > 0 {
			return hit.Error
		}
		if r.Kind != RewardDraw && r.Kind != RewardGift || !r.Enabled || !r.Eligible(uid) {
			return common.NewMessage("Reward unavailable")
		}
		if r.Version != version {
			return common.NewMessage("Reward rules changed. Refresh and try again.")
		}
		if err := r.normalize(); err != nil {
			return err
		}
		var user User
		if err := lockForUpdate(tx).Select("id", "quota", "status").First(&user, uid).Error; err != nil {
			return err
		}
		now := common.GetTimestamp()
		if user.Status != common.UserStatusEnabled || now < r.StartAt || now >= r.EndAt {
			return common.NewMessage("Reward unavailable")
		}
		var count int64
		if err := query.Count(&count).Error; err != nil {
			return err
		}
		if count >= int64(r.DrawLimit) {
			return common.NewMessage("Participation limit reached")
		}
		waiverSpend, err := r.confirmPrice(tx, uid, expectedCost)
		if err != nil {
			return err
		}
		// Pending batch debits are not reflected in SQL, even under a row lock.
		if r.Cost > 0 && common.BatchUpdateEnabled && !common.RedisEnabled {
			return common.NewMessage("Reward unavailable")
		}
		if err := r.CheckWallet(user.Quota); err != nil {
			return err
		}
		entry = RewardEntry{CampaignID: id, Version: r.Version, UserID: uid, Attempt: int(count) + 1, RequestID: requestID, Kind: r.Kind, Title: r.Title, CreatedAt: now, Cost: r.Cost, Reward: r.Fixed, Spend: waiverSpend}
		if r.Kind == RewardDraw {
			odds := r.drawOdds(uid)
			ticket, err := rand.Int(rand.Reader, big.NewInt(int64(odds.tickets)))
			if err != nil {
				return err
			}
			prize := odds.prizeFor(int(ticket.Int64()))
			entry.Reward, entry.Prize = prize.Quota, prize.Name
		}
		if err := tx.Create(&entry).Error; err != nil {
			return err
		}
		if entry.Cost > 0 {
			// Reserve the live cache counter too: SQL alone may lag in batch mode.
			if common.RedisEnabled {
				result, gen, err := cacheTryReserveUserQuota(uid, int64(entry.Cost))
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
			debit := tx.Model(&User{}).Where("id = ? AND quota >= ?", uid, entry.Cost).Update("quota", gorm.Expr("quota - ?", entry.Cost))
			if debit.Error != nil {
				return debit.Error
			}
			if debit.RowsAffected != 1 {
				return common.NewMessage("Insufficient balance")
			}

		}
		if entry.Reward > 0 {
			if err := increaseUserQuota(tx, uid, entry.Reward); err != nil {
				return err
			}
			credit = entry.Reward
			creditGen, _ = settlementCacheGenerations(uid, nil)
		}
		return nil
	})
	if err != nil {
		if generation != "" && !errors.Is(err, ErrSettlementCommitUnknown) {
			if cacheErr := common.RDB.Eval(context.Background(), matchQuotaGeneration+userQuotaDeltaScript, []string{getUserCacheKey(uid)}, entry.Cost, uid, userCacheSchemaVersion, generation).Err(); cacheErr != nil {
				common.SysError(common.LogText("failed to sync settlement for user %d: %s", uid, cacheErr))
			}
		}
		return RewardEntry{}, err
	}
	syncRewardCredit(uid, credit, creditGen)
	return entry, nil
}

func syncRewardCredit(uid, amount int, generation *string) {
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
