package handler

import (
	"strconv"

	"github.com/Mrruigege/devflow/backend/internal/middleware"
	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type InboxHandler struct {
	svc *service.InboxService
}

func NewInboxHandler(svc *service.InboxService) *InboxHandler {
	return &InboxHandler{svc: svc}
}

func (h *InboxHandler) RegisterAuthed(r *gin.RouterGroup) {
	g := r.Group("/inbox")
	g.GET("", h.list)
	g.GET("/unread-count", h.unreadCount)
	g.POST("/read-all", h.readAll)
	g.POST("/:id/read", h.markRead)
	g.POST("/:id/unread", h.markUnread)
	g.POST("/:id/snooze", h.snooze)
	g.POST("/:id/archive", h.archive)
	g.POST("/:id/unarchive", h.unarchive)
	g.DELETE("/:id", h.delete)
}

func (h *InboxHandler) list(c *gin.Context) {
	res, err := h.svc.ListInbox(middleware.CurrentUsername(c), middleware.IsAdmin(c), c.DefaultQuery("tab", "active"), c.Query("category"))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *InboxHandler) unreadCount(c *gin.Context) {
	cnt, err := h.svc.GetUnreadCount(middleware.CurrentUsername(c), middleware.IsAdmin(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, map[string]any{"unreadCount": cnt})
}

func (h *InboxHandler) readAll(c *gin.Context) {
	if err := h.svc.MarkAllRead(middleware.CurrentUsername(c)); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已全部标为已读", map[string]any{"ok": true})
}

func (h *InboxHandler) markRead(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	n, err := h.svc.UpdateStatus(middleware.CurrentUsername(c), id, "READ", 0)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, n)
}

func (h *InboxHandler) markUnread(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	n, err := h.svc.UpdateStatus(middleware.CurrentUsername(c), id, "UNREAD", 0)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, n)
}

func (h *InboxHandler) snooze(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req struct {
		Minutes int `json:"minutes"`
	}
	_ = c.ShouldBindJSON(&req)
	n, err := h.svc.UpdateStatus(middleware.CurrentUsername(c), id, "SNOOZED", req.Minutes)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已延后提醒", n)
}

func (h *InboxHandler) archive(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	n, err := h.svc.UpdateStatus(middleware.CurrentUsername(c), id, "ARCHIVED", 0)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已归档", n)
}

func (h *InboxHandler) unarchive(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	n, err := h.svc.UpdateStatus(middleware.CurrentUsername(c), id, "UNREAD", 0)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已恢复到收件箱", n)
}

func (h *InboxHandler) delete(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	if err := h.svc.Delete(middleware.CurrentUsername(c), id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除", map[string]any{"id": id})
}
