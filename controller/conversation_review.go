package controller

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/extensions/business"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func ConversationReport(c *gin.Context) {
	if !business.ConversationsEnabled() {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	id := c.Param("id")
	var data any
	var err error
	switch {
	case id == "":
		before, e := strconv.ParseInt(c.DefaultQuery("before", "0"), 10, 64)
		filter := strings.TrimSpace(c.Query("search"))
		if e != nil || before < 0 || len(filter) > 256 || strings.ContainsRune(filter, 0) {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
		data, err = model.ListConversations(before, filter)
	case len(id) != 32:
		c.AbortWithStatus(http.StatusNotFound)
		return
	case c.Request.Method == http.MethodGet:
		data, err = model.ReadConversation(id)
	case c.Request.Method == http.MethodDelete || c.Request.Method == http.MethodPost:
		err = model.DeleteConversation(id)
		data = true
	default:
		c.AbortWithStatus(http.StatusMethodNotAllowed)
		return
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	if err != nil {
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Database error, please contact the administrator"))
		return
	}
	common.ApiSuccess(c, data)
}
