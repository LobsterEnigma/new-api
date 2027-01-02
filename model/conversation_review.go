package model

import (
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// This archive is independent of log retention and the lifecycle of users and keys.
// Sequence provides stable paging. A separate public ID prevents stale deletes
// from targeting a different row even if a database reuses a sequence number.
type ConversationReview struct {
	Sequence   int64    `gorm:"column:archive_seq;primaryKey;autoIncrement" json:"cursor,string"`
	ID         string   `gorm:"size:32;not null;uniqueIndex" json:"id"`
	UserID     int      `gorm:"index" json:"user_id"`
	KeyID      int      `json:"key_id"`
	Username   string   `gorm:"type:text" json:"username"`
	ModelName  string   `gorm:"type:text" json:"model"`
	RecordedAt int64    `json:"at"`
	Question   LongText `json:"question,omitempty"`
	Reply      LongText `json:"reply,omitempty"`
}

func init() {
	RegisterExtensionModels(&ConversationReview{})
}

func SaveConversation(v business.Conversation) error {
	row := ConversationReview{ID: common.GetUUID(), UserID: v.UserID, KeyID: v.KeyID,
		Username: strings.ReplaceAll(v.Username, "\x00", "�"), ModelName: strings.ReplaceAll(v.Model, "\x00", "�"),
		RecordedAt: v.At, Question: LongText(strings.ReplaceAll(v.Question, "\x00", "�")), Reply: LongText(strings.ReplaceAll(v.Reply, "\x00", "�"))}
	// Never include conversation contents in slow-query or failed SQL logs.
	return DB.Session(&gorm.Session{Logger: logger.Discard}).Create(&row).Error
}

func ListConversations(before int64, filter string) ([]ConversationReview, error) {
	q := DB.Model(&ConversationReview{}).Omit("Question", "Reply")
	if before > 0 {
		q = q.Where("archive_seq < ?", before)
	}
	if filter != "" {
		pattern := "%" + strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(filter)) + "%"
		clause := "LOWER(username) LIKE ? ESCAPE '!' OR LOWER(model_name) LIKE ? ESCAPE '!'"
		if uid, err := strconv.Atoi(filter); err == nil && uid > 0 {
			q = q.Where("("+clause+" OR user_id = ?)", pattern, pattern, uid)
		} else {
			q = q.Where("("+clause+")", pattern, pattern)
		}
	}
	rows := []ConversationReview{}
	err := q.Order("archive_seq DESC").Limit(30).Find(&rows).Error
	return rows, err
}

func ReadConversation(id string) (ConversationReview, error) {
	var row ConversationReview
	err := DB.Where("id = ?", id).Take(&row).Error
	return row, err
}

func DeleteConversation(id string) error {
	result := DB.Where("id = ?", id).Delete(&ConversationReview{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
