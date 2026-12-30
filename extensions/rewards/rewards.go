package rewards

import (
	"math"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
)

func init() { model.RegisterExtensionModels(&RewardCampaign{}, &RewardRevision{}, &RewardEntry{}) }

const (
	RewardDraw   = "draw"
	RewardGift   = "gift"
	RewardRebate = "rebate"
	// Internal tombstone, never accepted by normalize as a campaign type.
	rewardDeleted = "deleted"
)

type RewardPrize struct {
	Name  string `json:"name"`
	Quota int    `json:"quota"`
	BPS   int    `json:"bps,omitempty"`
}

// Optional fields keep serialized rules of existing locked campaigns unchanged.
type RewardSpendRules struct {
	DrawThreshold int      `json:"draw_threshold,omitempty"`
	FreeThreshold int      `json:"free_threshold,omitempty"`
	FreeLimit     int      `json:"free_limit,omitempty"`
	SpendGroups   []string `json:"spend_groups,omitempty"`
	RebateCap     int      `json:"rebate_cap,omitempty"`
}

type DrawAdjustment struct {
	UserID   int `json:"user_id"`
	DeltaBPS int `json:"delta_bps"`
}

type RewardTerms struct {
	Title      string        `json:"title"`
	AllowUsers []int         `json:"allow_users"`
	DenyUsers  []int         `json:"deny_users"`
	Cost       int           `json:"cost"`
	DrawLimit  int           `json:"draw_limit"`
	Prizes     []RewardPrize `json:"prizes"`
	Threshold  int           `json:"threshold"`
	Fixed      int           `json:"fixed"`
	RateBPS    int           `json:"rate_bps"`
	RewardSpendRules
	DrawAdjustments []DrawAdjustment `json:"draw_adjustments,omitempty"`
}

type RewardCampaign struct {
	ID          int    `json:"id" gorm:"primaryKey"`
	Version     int    `json:"version"`
	Kind        string `json:"kind" gorm:"type:varchar(16);index:idx_reward_due"`
	Enabled     bool   `json:"enabled"`
	StartAt     int64  `json:"start_at" gorm:"type:bigint"`
	EndAt       int64  `json:"end_at" gorm:"type:bigint;index:idx_reward_due"`
	Settled     bool   `json:"settled"`
	Rules       string `json:"-" gorm:"type:text;not null"`
	RewardTerms `gorm:"-"`
}

// Keep immutable rule versions for reviewing a draw after a campaign changes.
type RewardRevision struct {
	ID         int `gorm:"primaryKey"`
	CampaignID int `gorm:"uniqueIndex:idx_reward_revision"`
	Version    int `gorm:"uniqueIndex:idx_reward_revision"`
	AdminID    int
	CreatedAt  int64
	Snapshot   string `gorm:"type:text;not null"`
}

type RewardEntry struct {
	ID         int    `json:"-" gorm:"primaryKey"`
	CampaignID int    `json:"campaign_id" gorm:"uniqueIndex:idx_reward_attempt;uniqueIndex:idx_reward_request"`
	Version    int    `json:"version"`
	UserID     int    `json:"-" gorm:"index;uniqueIndex:idx_reward_attempt;uniqueIndex:idx_reward_request"`
	Attempt    int    `json:"id" gorm:"uniqueIndex:idx_reward_attempt"`
	RequestID  string `json:"-" gorm:"type:varchar(64);uniqueIndex:idx_reward_request"`
	Kind       string `json:"kind" gorm:"type:varchar(16)"`
	Title      string `json:"title" gorm:"type:varchar(80)"`
	Prize      string `json:"prize" gorm:"type:varchar(40)"`
	Cost       int    `json:"cost" gorm:"type:bigint"`
	Reward     int    `json:"reward" gorm:"type:bigint"`
	Spend      int    `json:"spend" gorm:"type:bigint"`
	CreatedAt  int64  `json:"created_at" gorm:"type:bigint"`
}

func (r *RewardCampaign) AfterFind(_ *gorm.DB) error {
	var terms *RewardTerms
	if err := common.UnmarshalJsonStr(r.Rules, &terms); err != nil {
		return err
	}
	if terms == nil || terms.Title == "" {
		return common.NewMessage("Invalid reward rules")
	}
	r.RewardTerms = *terms
	return nil
}

func (r *RewardCampaign) Eligible(uid int) bool {
	if uid <= 0 || slices.Contains(r.DenyUsers, uid) {
		return false
	}
	return (len(r.AllowUsers) == 0 && r.Kind != RewardGift) || slices.Contains(r.AllowUsers, uid)
}

func (r *RewardCampaign) tracksSpend() bool {
	return r.Kind == RewardRebate || r.Kind == RewardDraw && (r.DrawThreshold > 0 || r.FreeThreshold > 0)
}

func (r *RewardCampaign) normalize() error {
	invalid := common.NewMessage("Invalid reward rules")
	r.Title = strings.TrimSpace(r.Title)
	if r.Title == "" || utf8.RuneCountInString(r.Title) > 80 || r.StartAt <= 0 || r.EndAt <= r.StartAt || r.EndAt > 253402300799 {
		return invalid
	}
	for _, ids := range [][]int{r.AllowUsers, r.DenyUsers} {
		if len(ids) > 1000 {
			return invalid
		}
		for _, id := range ids {
			if id <= 0 || id > common.MaxWalletQuota {
				return invalid
			}
		}
	}
	if r.AllowUsers == nil {
		r.AllowUsers = []int{}
	}
	if r.DenyUsers == nil {
		r.DenyUsers = []int{}
	}
	if r.Prizes == nil {
		r.Prizes = []RewardPrize{}
	}
	if r.RebateCap < 0 || r.RebateCap > math.MaxInt32 || (r.Kind != RewardRebate && r.RebateCap != 0) {
		return invalid
	}
	if len(r.SpendGroups) > 100 || (len(r.SpendGroups) > 0 && !r.tracksSpend()) {
		return invalid
	}
	for i, group := range r.SpendGroups {
		if strings.TrimSpace(group) != group || group == "" || utf8.RuneCountInString(group) > 64 || strings.ContainsRune(group, 0) || slices.Contains(r.SpendGroups[:i], group) {
			return invalid
		}
	}
	if r.Kind != RewardDraw && (r.DrawThreshold != 0 || r.FreeThreshold != 0 || r.FreeLimit != 0 || len(r.DrawAdjustments) != 0) {
		return invalid
	}
	switch r.Kind {
	case RewardDraw:
		if r.DrawThreshold < 0 || r.DrawThreshold > math.MaxInt32 || r.FreeThreshold < 0 || r.FreeThreshold > math.MaxInt32 || r.FreeLimit < 0 || r.FreeLimit > r.DrawLimit {
			return invalid
		}
		if r.FreeThreshold == 0 && r.FreeLimit != 0 || r.FreeThreshold > 0 && (r.Cost == 0 || r.FreeThreshold < r.DrawThreshold) {
			return invalid
		}
		if r.DrawLimit < 1 || r.DrawLimit > 1000 || r.Cost < 0 || r.Cost > math.MaxInt32 || len(r.Prizes) < 1 || len(r.Prizes) > 20 {
			return invalid
		}
		total := 0
		for i := range r.Prizes {
			p := &r.Prizes[i]
			p.Name = strings.TrimSpace(p.Name)
			if p.Name == "" || utf8.RuneCountInString(p.Name) > 40 || p.Quota <= 0 || p.Quota > math.MaxInt32 || p.BPS < 1 || p.BPS > 10000-total {
				return invalid
			}
			total += p.BPS
		}
		if len(r.DrawAdjustments) > 100 {
			return invalid
		}
		seen := make(map[int]bool, len(r.DrawAdjustments))
		for _, a := range r.DrawAdjustments {
			if a.UserID <= 0 || a.UserID > common.MaxWalletQuota || seen[a.UserID] {
				return invalid
			}
			if a.DeltaBPS == 0 || a.DeltaBPS < -total || a.DeltaBPS > 10000-total {
				return invalid
			}
			// A draw with no chance of winning must never require a fee or spending.
			if a.DeltaBPS == -total && (r.Cost > 0 || r.tracksSpend()) {
				return invalid
			}
			seen[a.UserID] = true
		}
		r.Fixed, r.Threshold, r.RateBPS = 0, 0, 0
	case RewardGift:
		if len(r.AllowUsers) == 0 || r.Fixed < 1 || r.Fixed > math.MaxInt32 || r.Cost != 0 {
			return invalid
		}
		r.Threshold, r.RateBPS, r.DrawLimit, r.Prizes = 0, 0, 1, []RewardPrize{}
	case RewardRebate:
		if r.Threshold < 1 || r.Threshold > math.MaxInt32 || r.Fixed < 0 || r.Fixed > math.MaxInt32 || r.RateBPS < 0 || r.RateBPS > 10000 || (r.Fixed == 0) == (r.RateBPS == 0) || r.Cost != 0 {
			return invalid
		}
		r.DrawLimit, r.Prizes = 0, []RewardPrize{}
	default:
		return invalid
	}
	encoded, err := common.Marshal(r.RewardTerms)
	r.Rules = string(encoded)
	return err
}

// Validate only new selections. Removing a routing group later must not
// broaden a campaign or block settlement of historical spend in that group.
func (r *RewardCampaign) checkSpendGroups(previous []string) error {
	for _, group := range r.SpendGroups {
		if !slices.Contains(previous, group) && !ratio_setting.ContainsGroupRatio(group) {
			return common.NewMessage("Group {{group}} does not exist", map[string]any{"group": group})
		}
	}
	return nil
}

func SaveRewardCampaign(r *RewardCampaign, adminID int) error {
	if err := r.normalize(); err != nil {
		return err
	}
	if r.tracksSpend() && r.Enabled && !common.LogConsumeEnabled {
		if r.Kind == RewardDraw {
			return common.NewMessage("Consumption logging is required for spend-based draws")
		}
		return common.NewMessage("Consumption logging is required for rebates")
	}
	r.Settled = false
	return model.DB.Transaction(func(tx *gorm.DB) error {
		if r.ID == 0 {
			if err := model.RequireBusinessPlugin(tx, r.Kind); err != nil {
				return err
			}
			if err := r.checkSpendGroups(nil); err != nil {
				return err
			}
			r.Version = 1
			if err := tx.Create(r).Error; err != nil {
				return err
			}
		} else {
			var old RewardCampaign
			if err := model.LockForUpdate(tx).First(&old, r.ID).Error; err != nil {
				return err
			}
			if old.Version != r.Version || old.Kind != r.Kind || old.Settled {
				return common.NewMessage("Reward rules changed. Refresh and try again.")
			}
			if err := model.RequireBusinessPlugin(tx, r.Kind); err != nil {
				return err
			}
			// Settlement can credit users in separate transactions. Lock terms
			// at the original end, even before the final settled flag is set.
			if old.Kind == RewardRebate && common.GetTimestamp() >= old.EndAt && (old.StartAt != r.StartAt || old.EndAt != r.EndAt || old.Rules != r.Rules) {
				return common.NewMessage("Rebate terms are locked after the end")
			}
			if err := r.checkSpendGroups(old.SpendGroups); err != nil {
				return err
			}
			r.Version++
			result := tx.Model(&RewardCampaign{}).Where("id = ? AND version = ? AND settled = ?", r.ID, old.Version, false).Updates(map[string]any{"version": r.Version, "start_at": r.StartAt, "end_at": r.EndAt, "rules": r.Rules, "enabled": r.Enabled})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return common.NewMessage("Reward rules changed. Refresh and try again.")
			}
		}
		return r.recordRevision(tx, adminID)
	})
}

func (r *RewardCampaign) recordRevision(tx *gorm.DB, adminID int) error {
	data, err := common.Marshal(r)
	if err != nil {
		return err
	}
	return tx.Create(&RewardRevision{CampaignID: r.ID, Version: r.Version, AdminID: adminID, Snapshot: string(data), CreatedAt: common.GetTimestamp()}).Error
}

// Keep the row for idempotent draw replays, and preserve entries and original
// revisions. Draws, edits and per-user credits all lock this same row first.
func DeleteRewardCampaign(id, version, adminID int) error {
	if id <= 0 || version <= 0 || adminID <= 0 {
		return common.NewMessage("Invalid parameters")
	}
	return model.DB.Transaction(func(tx *gorm.DB) error {
		var r RewardCampaign
		if err := model.LockForUpdate(tx).First(&r, id).Error; err != nil {
			return err
		}
		if r.Version != version || r.Kind == rewardDeleted {
			return common.NewMessage("Reward rules changed. Refresh and try again.")
		}
		if err := model.RequireBusinessPlugin(tx, r.Kind); err != nil {
			return err
		}
		// A worker can have committed some users' credits while waiting for
		// others' pending tasks. Never cancel the remainder of such a batch.
		if r.Kind == RewardRebate && !r.Settled {
			var paid int64
			if err := tx.Model(&RewardEntry{}).Where("campaign_id = ?", id).Count(&paid).Error; err != nil {
				return err
			}
			if paid > 0 {
				return common.NewMessage("Rebates are being paid. Wait for settlement to finish before deleting this campaign.")
			}
		}
		r.Kind, r.Enabled, r.Version = rewardDeleted, false, version+1
		result := tx.Model(&RewardCampaign{}).Where("id = ? AND version = ?", id, version).Updates(map[string]any{"enabled": false, "kind": r.Kind, "version": r.Version})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return common.NewMessage("Reward rules changed. Refresh and try again.")
		}
		return r.recordRevision(tx, adminID)
	})
}
