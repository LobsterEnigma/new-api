package model

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"math"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/logger"
)

const (
	PurchaseGiftTopUp                = "topup"
	PurchaseGiftSubscription         = "subscription"
	PurchaseGiftClaimed              = "claimed"
	PurchaseGiftSoldOut              = "sold_out"
	PurchaseGiftTriggerPaymentAmount = "payment_amount"
	purchaseGiftAvailable            = "available"
	purchaseGiftClaimedCode          = "claimed"
	maxPurchaseGiftCodesPerImport    = 5000
	maxPurchaseGiftAmountCents       = int64(100_000_000_000)
)

var (
	ErrInvalidPurchaseGift   = errors.New("invalid purchase gift")
	ErrPurchaseGiftNotFound  = errors.New("purchase gift not found")
	ErrPurchaseGiftAmbiguous = errors.New("multiple active purchase gift campaigns match")
	ErrPurchaseGiftImport    = errors.New("purchase gift code import failed")
)

func init() {
	RegisterExtensionModels(&PurchaseGiftCampaign{}, &PurchaseGiftCode{}, &PurchaseGiftClaim{})
}

type PurchaseGiftCampaign struct {
	ID                int    `json:"id" gorm:"primaryKey"`
	Enabled           bool   `json:"enabled" gorm:"not null;index:idx_purchase_gift_match"`
	Kind              string `json:"kind" gorm:"type:varchar(16);not null;index:idx_purchase_gift_match"`
	Trigger           string `json:"trigger" gorm:"column:trigger_type;type:varchar(24);not null;default:''"`
	TargetQuota       int64  `json:"target_quota" gorm:"type:bigint;not null;default:0;index:idx_purchase_gift_match"`
	TargetAmountCents int64  `json:"target_amount_cents" gorm:"type:bigint;not null;default:0"`
	PlanID            int    `json:"plan_id" gorm:"not null;default:0;index:idx_purchase_gift_match"`
	Label             string `json:"label" gorm:"type:varchar(120);not null"`
	Description       string `json:"description" gorm:"type:varchar(2000);not null;default:''"`
	CreatedAt         int64  `json:"created_at" gorm:"type:bigint;not null"`
	UpdatedAt         int64  `json:"updated_at" gorm:"type:bigint;not null"`
}

type PurchaseGiftCode struct {
	ID          int    `json:"-" gorm:"primaryKey"`
	CampaignID  int    `json:"-" gorm:"not null;index:idx_purchase_gift_stock,priority:1"`
	Code        string `json:"-" gorm:"type:varchar(512);not null"`
	Fingerprint string `json:"-" gorm:"type:char(64);not null;uniqueIndex"`
	Status      string `json:"-" gorm:"type:varchar(16);not null;index:idx_purchase_gift_stock,priority:2"`
	ClaimedAt   int64  `json:"-" gorm:"type:bigint;not null;default:0"`
}

type PurchaseGiftClaim struct {
	ID          int    `json:"id" gorm:"primaryKey"`
	OrderKind   string `json:"-" gorm:"type:varchar(16);not null;uniqueIndex:idx_purchase_gift_order,priority:1"`
	OrderRef    string `json:"-" gorm:"type:varchar(255);not null;uniqueIndex:idx_purchase_gift_order,priority:2"`
	CampaignID  int    `json:"-" gorm:"not null;index"`
	UserID      int    `json:"-" gorm:"not null;index"`
	CodeID      *int   `json:"-" gorm:"uniqueIndex"`
	Status      string `json:"-" gorm:"type:varchar(16);not null;index"`
	Label       string `json:"-" gorm:"type:varchar(120);not null"`
	Description string `json:"-" gorm:"type:varchar(2000);not null;default:''"`
	CreatedAt   int64  `json:"-" gorm:"type:bigint;not null"`
}

type PurchaseGiftCampaignInput struct {
	ID                int    `json:"id"`
	Enabled           bool   `json:"enabled"`
	Kind              string `json:"kind"`
	Trigger           string `json:"trigger"`
	TargetQuota       int64  `json:"target_quota"`
	TargetAmountCents int64  `json:"target_amount_cents"`
	PlanID            int    `json:"plan_id"`
	Label             string `json:"label"`
	Description       string `json:"description"`
}

type PurchaseGiftCampaignAdmin struct {
	Campaign       PurchaseGiftCampaign `json:"campaign"`
	AvailableCodes int64                `json:"available_codes"`
	ClaimedCodes   int64                `json:"claimed_codes"`
	SoldOutOrders  int64                `json:"sold_out_orders"`
}

type PublicPurchaseGift struct {
	ID                int    `json:"id"`
	Kind              string `json:"kind"`
	Trigger           string `json:"trigger" gorm:"column:trigger_type"`
	TargetQuota       int64  `json:"target_quota,omitempty"`
	TargetAmountCents int64  `json:"target_amount_cents,omitempty"`
	PlanID            int    `json:"plan_id,omitempty"`
	Label             string `json:"label"`
	Description       string `json:"description"`
}

type OwnedPurchaseGiftCode struct {
	ID          int    `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description"`
	Code        string `json:"code"`
	CreatedAt   int64  `json:"created_at"`
	OrderRef    string `json:"order_ref"`
}

func validatePurchaseGiftCampaign(input PurchaseGiftCampaignInput) error {
	if input.ID < 0 || input.Label == "" || strings.TrimSpace(input.Label) != input.Label || !utf8.ValidString(input.Label) || len(input.Label) > 120 ||
		strings.TrimSpace(input.Description) != input.Description || !utf8.ValidString(input.Description) || len(input.Description) > 2000 {
		return ErrInvalidPurchaseGift
	}
	switch input.Kind {
	case PurchaseGiftTopUp:
		if input.PlanID != 0 {
			return ErrInvalidPurchaseGift
		}
		switch input.Trigger {
		case "":
			if input.TargetQuota <= 0 || input.TargetQuota > common.MaxWalletQuota || input.TargetAmountCents != 0 {
				return ErrInvalidPurchaseGift
			}
		case PurchaseGiftTriggerPaymentAmount:
			if input.TargetQuota != 0 || input.TargetAmountCents <= 0 || input.TargetAmountCents > maxPurchaseGiftAmountCents {
				return ErrInvalidPurchaseGift
			}
		default:
			return ErrInvalidPurchaseGift
		}
	case PurchaseGiftSubscription:
		if input.PlanID <= 0 || input.TargetQuota != 0 || input.TargetAmountCents != 0 || input.Trigger != "" {
			return ErrInvalidPurchaseGift
		}
	default:
		return ErrInvalidPurchaseGift
	}
	return nil
}

func SavePurchaseGiftCampaign(input PurchaseGiftCampaignInput) (*PurchaseGiftCampaign, error) {
	if err := validatePurchaseGiftCampaign(input); err != nil {
		return nil, err
	}
	var saved PurchaseGiftCampaign
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := RequireBusinessPlugin(tx, business.PurchaseGifts); err != nil {
			return err
		}
		if input.Kind == PurchaseGiftSubscription && input.Enabled {
			var plan SubscriptionPlan
			if err := tx.Select("id").First(&plan, input.PlanID).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return ErrInvalidPurchaseGift
				}
				return err
			}
		}
		if input.Enabled {
			query := tx.Model(&PurchaseGiftCampaign{}).Where("enabled = ? AND kind = ? AND trigger_type = ? AND target_quota = ? AND target_amount_cents = ? AND plan_id = ?", true, input.Kind, input.Trigger, input.TargetQuota, input.TargetAmountCents, input.PlanID)
			if input.ID > 0 {
				query = query.Where("id <> ?", input.ID)
			}
			var count int64
			if err := query.Count(&count).Error; err != nil {
				return err
			}
			if count > 0 {
				return ErrPurchaseGiftAmbiguous
			}
		}
		now := common.GetTimestamp()
		if input.ID == 0 {
			saved = PurchaseGiftCampaign{Enabled: input.Enabled, Kind: input.Kind, Trigger: input.Trigger, TargetQuota: input.TargetQuota, TargetAmountCents: input.TargetAmountCents, PlanID: input.PlanID, Label: input.Label, Description: input.Description, CreatedAt: now, UpdatedAt: now}
			return tx.Create(&saved).Error
		}
		if err := lockForUpdate(tx).First(&saved, input.ID).Error; err != nil {
			return err
		}
		saved.Enabled, saved.Kind, saved.Trigger = input.Enabled, input.Kind, input.Trigger
		saved.TargetQuota, saved.TargetAmountCents, saved.PlanID = input.TargetQuota, input.TargetAmountCents, input.PlanID
		saved.Label, saved.Description, saved.UpdatedAt = input.Label, input.Description, now
		return tx.Save(&saved).Error
	})
	if errors.Is(err, gorm.ErrRecordNotFound) && input.ID > 0 {
		return nil, ErrPurchaseGiftNotFound
	}
	if err != nil {
		return nil, err
	}
	return &saved, nil
}

func ListPurchaseGiftCampaignsAdmin() ([]PurchaseGiftCampaignAdmin, error) {
	var campaigns []PurchaseGiftCampaign
	if err := DB.Order("id desc").Find(&campaigns).Error; err != nil {
		return nil, err
	}
	result := make([]PurchaseGiftCampaignAdmin, 0, len(campaigns))
	for _, campaign := range campaigns {
		item := PurchaseGiftCampaignAdmin{Campaign: campaign}
		if err := DB.Model(&PurchaseGiftCode{}).Where("campaign_id = ? AND status = ?", campaign.ID, purchaseGiftAvailable).Count(&item.AvailableCodes).Error; err != nil {
			return nil, err
		}
		if err := DB.Model(&PurchaseGiftCode{}).Where("campaign_id = ? AND status = ?", campaign.ID, purchaseGiftClaimedCode).Count(&item.ClaimedCodes).Error; err != nil {
			return nil, err
		}
		if err := DB.Model(&PurchaseGiftClaim{}).Where("campaign_id = ? AND status = ?", campaign.ID, PurchaseGiftSoldOut).Count(&item.SoldOutOrders).Error; err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, nil
}

func ImportPurchaseGiftCodes(campaignID int, rawCodes []string) (int64, error) {
	if campaignID <= 0 || len(rawCodes) == 0 || len(rawCodes) > maxPurchaseGiftCodesPerImport {
		return 0, ErrInvalidPurchaseGift
	}
	codes := make([]PurchaseGiftCode, 0, len(rawCodes))
	seen := make(map[string]struct{}, len(rawCodes))
	for _, raw := range rawCodes {
		code := strings.TrimSpace(raw)
		if code == "" || len(code) > 512 || !utf8.ValidString(code) || strings.IndexFunc(code, unicode.IsControl) >= 0 {
			return 0, ErrInvalidPurchaseGift
		}
		if _, exists := seen[code]; exists {
			continue
		}
		seen[code] = struct{}{}
		hash := sha256.Sum256([]byte(code))
		codes = append(codes, PurchaseGiftCode{
			CampaignID: campaignID, Code: code, Fingerprint: hex.EncodeToString(hash[:]), Status: purchaseGiftAvailable,
		})
	}
	var added int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		var campaign PurchaseGiftCampaign
		if err := lockForUpdate(tx).First(&campaign, campaignID).Error; err != nil {
			return err
		}
		// SQL errors and debug traces from this insert can include bound codes.
		// Keep the raw database error and SQL statement out of both API and logs.
		silent := tx.Session(&gorm.Session{Logger: tx.Logger.LogMode(logger.Silent)})
		result := silent.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(codes, 100)
		if result.Error != nil {
			return ErrPurchaseGiftImport
		}
		added = result.RowsAffected
		return nil
	})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, ErrPurchaseGiftNotFound
	}
	return added, err
}

func DeleteUnusedPurchaseGiftCodes(campaignID int) (int64, error) {
	if campaignID <= 0 {
		return 0, ErrPurchaseGiftNotFound
	}
	var deleted int64
	err := DB.Transaction(func(tx *gorm.DB) error {
		var campaign PurchaseGiftCampaign
		if err := lockForUpdate(tx).First(&campaign, campaignID).Error; err != nil {
			return err
		}
		result := tx.Where("campaign_id = ? AND status = ?", campaignID, purchaseGiftAvailable).Delete(&PurchaseGiftCode{})
		deleted = result.RowsAffected
		return result.Error
	})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, ErrPurchaseGiftNotFound
	}
	return deleted, err
}

func ListPublicPurchaseGifts() ([]PublicPurchaseGift, error) {
	offers := make([]PublicPurchaseGift, 0)
	stock := DB.Model(&PurchaseGiftCode{}).Select("1").
		Where("campaign_id = purchase_gift_campaigns.id AND status = ?", purchaseGiftAvailable)
	// Exclude malformed configurations with multiple enabled campaigns for
	// one purchase target. Those orders also never receive a code.
	matches := DB.Table("purchase_gift_campaigns AS other").Select("1").
		Where("other.enabled = ? AND other.id <> purchase_gift_campaigns.id AND other.kind = purchase_gift_campaigns.kind AND other.trigger_type = purchase_gift_campaigns.trigger_type AND other.target_quota = purchase_gift_campaigns.target_quota AND other.target_amount_cents = purchase_gift_campaigns.target_amount_cents AND other.plan_id = purchase_gift_campaigns.plan_id", true)
	err := DB.Model(&PurchaseGiftCampaign{}).
		Select("id", "kind", "trigger_type", "target_quota", "target_amount_cents", "plan_id", "label", "description").
		Where("enabled = ? AND EXISTS (?) AND NOT EXISTS (?)", true, stock, matches).
		Order("id asc").Scan(&offers).Error
	return offers, err
}

func ListOwnedPurchaseGiftCodes(userID int) ([]OwnedPurchaseGiftCode, error) {
	if userID <= 0 {
		return nil, ErrInvalidPurchaseGift
	}
	items := make([]OwnedPurchaseGiftCode, 0)
	err := DB.Table("purchase_gift_claims").Select("purchase_gift_claims.id, purchase_gift_claims.label, purchase_gift_claims.description, purchase_gift_codes.code, purchase_gift_claims.created_at, purchase_gift_claims.order_ref").
		Joins("JOIN purchase_gift_codes ON purchase_gift_codes.id = purchase_gift_claims.code_id").
		Where("purchase_gift_claims.user_id = ? AND purchase_gift_claims.status = ?", userID, PurchaseGiftClaimed).
		Order("purchase_gift_claims.created_at desc, purchase_gift_claims.id desc").Scan(&items).Error
	return items, err
}

// PurchaseGiftsEnabled uses the live option snapshot so payment transactions
// that do not use this extension need no additional database operations.
func PurchaseGiftsEnabled() bool {
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[business.OptionKey]
	common.OptionMapRWMutex.RUnlock()
	registry, _ := business.Parse(raw)
	return registry.Enabled(business.PurchaseGifts)
}

// GrantPurchaseGiftTx is called from a successful payment transaction. The
// durable unique order claim makes callback retries idempotent. Empty stock
// produces a sold-out claim without altering the purchase transaction outcome.
func GrantPurchaseGiftTx(tx *gorm.DB, userID int, kind string, orderRef string, quota int64, planID int) error {
	if !PurchaseGiftsEnabled() {
		return nil
	}
	if tx == nil || userID <= 0 || orderRef == "" || len(orderRef) > 255 {
		return ErrInvalidPurchaseGift
	}
	query := lockForUpdate(tx).Where("enabled = ? AND kind = ?", true, kind)
	switch kind {
	case PurchaseGiftTopUp:
		if quota <= 0 || quota > common.MaxWalletQuota || planID != 0 {
			return ErrInvalidPurchaseGift
		}
		query = query.Where("trigger_type <> ? AND target_quota = ?", PurchaseGiftTriggerPaymentAmount, quota)
	case PurchaseGiftSubscription:
		if quota != 0 || planID <= 0 {
			return ErrInvalidPurchaseGift
		}
		query = query.Where("plan_id = ?", planID)
	default:
		return ErrInvalidPurchaseGift
	}

	var campaigns []PurchaseGiftCampaign
	if err := query.Order("id asc").Limit(2).Find(&campaigns).Error; err != nil {
		return err
	}
	if len(campaigns) != 1 {
		return nil
	}
	return claimPurchaseGiftCampaignTx(tx, campaigns[0], userID, kind, orderRef)
}

func GrantPurchaseGiftForTopUpTx(tx *gorm.DB, topUp *TopUp, quota int64) error {
	if !PurchaseGiftsEnabled() {
		return nil
	}
	if tx == nil || topUp == nil || topUp.UserId <= 0 || topUp.TradeNo == "" || len(topUp.TradeNo) > 255 || quota <= 0 || quota > common.MaxWalletQuota {
		return ErrInvalidPurchaseGift
	}
	paidAmount := topUp.PaymentAmount()
	amountCents := int64(0)
	if paidAmount > 0 && !math.IsInf(paidAmount, 0) && !math.IsNaN(paidAmount) {
		cents := decimal.NewFromFloat(paidAmount).Mul(decimal.NewFromInt(100)).Round(0)
		if cents.LessThanOrEqual(decimal.NewFromInt(maxPurchaseGiftAmountCents)) {
			amountCents = cents.IntPart()
		}
	}
	if amountCents > 0 {
		var paidCampaigns []PurchaseGiftCampaign
		if err := lockForUpdate(tx).Where("enabled = ? AND kind = ? AND trigger_type = ? AND target_amount_cents = ?", true, PurchaseGiftTopUp, PurchaseGiftTriggerPaymentAmount, amountCents).
			Order("id asc").Limit(2).Find(&paidCampaigns).Error; err != nil {
			return err
		}
		if len(paidCampaigns) == 1 {
			return claimPurchaseGiftCampaignTx(tx, paidCampaigns[0], topUp.UserId, PurchaseGiftTopUp, topUp.TradeNo)
		}
		if len(paidCampaigns) > 1 {
			return nil
		}
	}
	query := lockForUpdate(tx).Where("enabled = ? AND kind = ? AND trigger_type <> ? AND target_quota = ?", true, PurchaseGiftTopUp, PurchaseGiftTriggerPaymentAmount, quota)
	var campaigns []PurchaseGiftCampaign
	if err := query.Order("id asc").Limit(2).Find(&campaigns).Error; err != nil {
		return err
	}
	if len(campaigns) != 1 {
		return nil
	}
	return claimPurchaseGiftCampaignTx(tx, campaigns[0], topUp.UserId, PurchaseGiftTopUp, topUp.TradeNo)
}

func claimPurchaseGiftCampaignTx(tx *gorm.DB, campaign PurchaseGiftCampaign, userID int, kind, orderRef string) error {
	var config Option
	if err := tx.Where(&Option{Key: business.OptionKey}).Limit(1).Find(&config).Error; err != nil {
		return err
	}
	registry, err := business.Parse(config.Value)
	if err != nil || !registry.Enabled(business.PurchaseGifts) {
		return nil
	}

	var existing PurchaseGiftClaim
	if err := tx.Select("id").Where("order_kind = ? AND order_ref = ?", kind, orderRef).Limit(1).Find(&existing).Error; err != nil {
		return err
	}
	if existing.ID != 0 {
		return nil
	}

	claim := PurchaseGiftClaim{
		OrderKind: kind, OrderRef: orderRef, CampaignID: campaign.ID, UserID: userID,
		Status: PurchaseGiftSoldOut, Label: campaign.Label, Description: campaign.Description,
		CreatedAt: common.GetTimestamp(),
	}
	var code PurchaseGiftCode
	err = lockForUpdate(tx).Select("id").
		Where("campaign_id = ? AND status = ?", campaign.ID, purchaseGiftAvailable).
		Order("id asc").Limit(1).Find(&code).Error
	if err != nil {
		return err
	}
	if code.ID == 0 {
		return tx.Create(&claim).Error
	}
	result := tx.Model(&PurchaseGiftCode{}).Where("id = ? AND status = ?", code.ID, purchaseGiftAvailable).
		Updates(map[string]any{"status": purchaseGiftClaimedCode, "claimed_at": claim.CreatedAt})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return nil
	}
	claim.Status = PurchaseGiftClaimed
	claim.CodeID = &code.ID
	return tx.Create(&claim).Error
}
