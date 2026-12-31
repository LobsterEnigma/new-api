package model

import (
	"errors"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

var errMidjourneyWalletSettlementLost = errors.New("Midjourney wallet settlement claim lost")

type Midjourney struct {
	Id          int    `json:"id"`
	Code        int    `json:"code"`
	UserId      int    `json:"user_id" gorm:"index"`
	Action      string `json:"action" gorm:"type:varchar(40);index"`
	MjId        string `json:"mj_id" gorm:"index"`
	Prompt      string `json:"prompt"`
	PromptEn    string `json:"prompt_en"`
	Description string `json:"description"`
	State       string `json:"state"`
	SubmitTime  int64  `json:"submit_time" gorm:"index"`
	StartTime   int64  `json:"start_time" gorm:"index"`
	FinishTime  int64  `json:"finish_time" gorm:"index"`
	ImageUrl    string `json:"image_url"`
	VideoUrl    string `json:"video_url"`
	VideoUrls   string `json:"video_urls"`
	Status      string `json:"status" gorm:"type:varchar(20);index"`
	Progress    string `json:"progress" gorm:"type:varchar(30);index"`
	FailReason  string `json:"fail_reason"`
	ChannelId   int    `json:"channel_id"`
	Quota       int    `json:"quota"`
	Buttons     string `json:"buttons"`
	Properties  string `json:"properties"`

	TokenId                  int     `json:"-" gorm:"default:0"`
	BillingChannelId         int     `json:"-" gorm:"default:0"`
	WalletQuotaReservationID string  `json:"-" gorm:"type:varchar(64)"`
	BillingGroup             *string `json:"-"` // Routed group at submission; unknown for legacy rows.
}

// TaskQueryParams 用于包含所有搜索条件的结构体，可以根据需求添加更多字段
type TaskQueryParams struct {
	ChannelID      string
	MjID           string
	StartTimestamp string
	EndTimestamp   string
}

func GetAllUserTask(userId int, startIdx int, num int, queryParams TaskQueryParams) []*Midjourney {
	var tasks []*Midjourney
	var err error

	// 初始化查询构建器
	query := DB.Where("user_id = ?", userId)

	if queryParams.MjID != "" {
		query = query.Where("mj_id = ?", queryParams.MjID)
	}
	if queryParams.StartTimestamp != "" {
		// 假设您已将前端传来的时间戳转换为数据库所需的时间格式，并处理了时间戳的验证和解析
		query = query.Where("submit_time >= ?", queryParams.StartTimestamp)
	}
	if queryParams.EndTimestamp != "" {
		query = query.Where("submit_time <= ?", queryParams.EndTimestamp)
	}

	// 获取数据
	err = query.Order("id desc").Limit(num).Offset(startIdx).Find(&tasks).Error
	if err != nil {
		return nil
	}

	return tasks
}

func GetAllTasks(startIdx int, num int, queryParams TaskQueryParams) []*Midjourney {
	var tasks []*Midjourney
	var err error

	// 初始化查询构建器
	query := DB

	// 添加过滤条件
	if queryParams.ChannelID != "" {
		query = query.Where("channel_id = ?", queryParams.ChannelID)
	}
	if queryParams.MjID != "" {
		query = query.Where("mj_id = ?", queryParams.MjID)
	}
	if queryParams.StartTimestamp != "" {
		query = query.Where("submit_time >= ?", queryParams.StartTimestamp)
	}
	if queryParams.EndTimestamp != "" {
		query = query.Where("submit_time <= ?", queryParams.EndTimestamp)
	}

	// 获取数据
	err = query.Order("id desc").Limit(num).Offset(startIdx).Find(&tasks).Error
	if err != nil {
		return nil
	}

	return tasks
}

func GetAllUnFinishTasks() []*Midjourney {
	var tasks []*Midjourney
	var err error
	// get all tasks progress is not 100%
	err = DB.Where("progress != ?", "100%").Find(&tasks).Error
	if err != nil {
		return nil
	}
	return tasks
}

// HasUnfinishedMidjourneyTasks reports whether at least one Midjourney task is
// still in progress. It is a cheap existence check (LIMIT 1) used to decide
// whether the midjourney_poll system task needs to run; when no task is pending
// the scheduler skips creating a row entirely.
func HasUnfinishedMidjourneyTasks() bool {
	var id int
	err := DB.Model(&Midjourney{}).
		Where("progress != ?", "100%").
		Limit(1).
		Pluck("id", &id).Error
	return err == nil && id != 0
}

func GetByOnlyMJId(mjId string) *Midjourney {
	var mj *Midjourney
	var err error
	err = DB.Where("mj_id = ?", mjId).First(&mj).Error
	if err != nil {
		return nil
	}
	return mj
}

func GetByMJId(userId int, mjId string) *Midjourney {
	var mj *Midjourney
	var err error
	err = DB.Where("user_id = ? and mj_id = ?", userId, mjId).First(&mj).Error
	if err != nil {
		return nil
	}
	return mj
}

func GetByMJIds(userId int, mjIds []string) []*Midjourney {
	var mj []*Midjourney
	var err error
	err = DB.Where("user_id = ? and mj_id in (?)", userId, mjIds).Find(&mj).Error
	if err != nil {
		return nil
	}
	return mj
}

func GetMjByuId(id int) *Midjourney {
	var mj *Midjourney
	var err error
	err = DB.Where("id = ?", id).First(&mj).Error
	if err != nil {
		return nil
	}
	return mj
}

func UpdateProgress(id int, progress string) error {
	return DB.Model(&Midjourney{}).Where("id = ?", id).Update("progress", progress).Error
}

func (midjourney *Midjourney) Insert() error {
	var err error
	err = DB.Create(midjourney).Error
	return err
}

// InsertWithWalletSettlement makes the task visible to pollers only after its
// wallet and token charge and any refundable credit allocation are committed.
func (midjourney *Midjourney) InsertWithWalletSettlement(token *SettlementToken) error {
	if midjourney.Id != 0 || midjourney.Quota <= 0 || midjourney.Quota > common.MaxQuota {
		return ErrInvalidUserQuotaAdjustment
	}
	keepReservation := midjourney.Progress != "100%"
	reservationID := ""
	if keepReservation {
		reservationID = common.GetUUID()
	}
	var settled Midjourney
	err := settleQuotaWithWalletReservationFinalize(int64(midjourney.Quota), token, midjourney.UserId, nil, reservationID, keepReservation, func(tx *gorm.DB) error {
		settled = *midjourney
		settled.WalletQuotaReservationID = reservationID
		if token != nil {
			settled.TokenId = token.ID
		}
		return tx.Create(&settled).Error
	})
	if err == nil {
		*midjourney = settled
	}
	return err
}

// CompleteWalletSettlement publishes terminal progress with the refund or
// release of the original reservation. A stale poll cannot apply it twice.
func (midjourney *Midjourney) CompleteWalletSettlement(fromStatus string, refund bool) (bool, error) {
	if midjourney.Id <= 0 || midjourney.WalletQuotaReservationID == "" || midjourney.Quota <= 0 || midjourney.Progress != "100%" {
		return false, ErrInvalidUserQuotaAdjustment
	}
	var token *SettlementToken
	var delta int64
	settled := *midjourney
	settled.WalletQuotaReservationID = ""
	if refund {
		delta = -int64(midjourney.Quota)
		settled.Quota = 0
		if midjourney.TokenId > 0 {
			persisted, err := GetTokenById(midjourney.TokenId)
			if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return false, err
			}
			if err == nil {
				token = &SettlementToken{ID: persisted.Id, Key: persisted.Key}
			}
		}
	}
	err := settleQuotaWithWalletReservationFinalize(delta, token, midjourney.UserId, nil, midjourney.WalletQuotaReservationID, false, func(tx *gorm.DB) error {
		result := tx.Model(&Midjourney{}).Where("id = ? AND status = ? AND progress <> ? AND wallet_quota_reservation_id = ?", midjourney.Id, fromStatus, "100%", midjourney.WalletQuotaReservationID).
			Select("*").Omit("id").Updates(&settled)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errMidjourneyWalletSettlementLost
		}
		return nil
	})
	if errors.Is(err, errMidjourneyWalletSettlementLost) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	*midjourney = settled
	return true, nil
}

func (midjourney *Midjourney) Update() error {
	var err error
	err = DB.Save(midjourney).Error
	return err
}

func (midjourney *Midjourney) UpdateBillingState() error {
	return DB.Model(midjourney).
		Select("quota", "token_id", "billing_channel_id", "billing_group", "wallet_quota_reservation_id").
		Updates(midjourney).Error
}

func (midjourney *Midjourney) GetBillingChannelId() int {
	if midjourney.BillingChannelId > 0 {
		return midjourney.BillingChannelId
	}
	return midjourney.ChannelId
}

// UpdateWithStatus performs a conditional UPDATE guarded by fromStatus (CAS).
// Returns (true, nil) if this caller won the update, (false, nil) if
// another process already moved the task out of fromStatus.
// UpdateWithStatus performs a conditional UPDATE guarded by fromStatus (CAS).
// Uses Model().Select("*").Updates() to avoid GORM Save()'s INSERT fallback.
func (midjourney *Midjourney) UpdateWithStatus(fromStatus string) (bool, error) {
	query := DB.Model(midjourney).Where("status = ?", fromStatus).Select("*")
	if midjourney.WalletQuotaReservationID != "" {
		if midjourney.Progress == "100%" {
			return false, ErrInvalidUserQuotaAdjustment
		}
		query = query.Where("wallet_quota_reservation_id = ? AND progress <> ?", midjourney.WalletQuotaReservationID, "100%").
			Omit("quota", "token_id", "billing_channel_id", "billing_group", "wallet_quota_reservation_id")
	}
	result := query.Updates(midjourney)
	if result.Error != nil {
		return false, result.Error
	}
	return result.RowsAffected > 0, nil
}

func MjBulkUpdate(mjIds []string, params map[string]any) error {
	return DB.Model(&Midjourney{}).
		Where("mj_id in (?)", mjIds).
		Updates(params).Error
}

func MjBulkUpdateByTaskIds(taskIDs []int, params map[string]any) error {
	return DB.Model(&Midjourney{}).
		Where("id in (?)", taskIDs).
		Updates(params).Error
}

// CountAllTasks returns total midjourney tasks for admin query
func CountAllTasks(queryParams TaskQueryParams) int64 {
	var total int64
	query := DB.Model(&Midjourney{})
	if queryParams.ChannelID != "" {
		query = query.Where("channel_id = ?", queryParams.ChannelID)
	}
	if queryParams.MjID != "" {
		query = query.Where("mj_id = ?", queryParams.MjID)
	}
	if queryParams.StartTimestamp != "" {
		query = query.Where("submit_time >= ?", queryParams.StartTimestamp)
	}
	if queryParams.EndTimestamp != "" {
		query = query.Where("submit_time <= ?", queryParams.EndTimestamp)
	}
	_ = query.Count(&total).Error
	return total
}

// CountAllUserTask returns total midjourney tasks for user
func CountAllUserTask(userId int, queryParams TaskQueryParams) int64 {
	var total int64
	query := DB.Model(&Midjourney{}).Where("user_id = ?", userId)
	if queryParams.MjID != "" {
		query = query.Where("mj_id = ?", queryParams.MjID)
	}
	if queryParams.StartTimestamp != "" {
		query = query.Where("submit_time >= ?", queryParams.StartTimestamp)
	}
	if queryParams.EndTimestamp != "" {
		query = query.Where("submit_time <= ?", queryParams.EndTimestamp)
	}
	_ = query.Count(&total).Error
	return total
}
