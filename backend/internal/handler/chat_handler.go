package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"

	"github.com/Mrruigege/devflow/backend/internal/middleware"
	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type ChatHandler struct {
	svc *service.ChatService
}

func NewChatHandler(svc *service.ChatService) *ChatHandler {
	return &ChatHandler{svc: svc}
}

func (h *ChatHandler) RegisterAuthed(r *gin.RouterGroup) {
	g := r.Group("/chat")
	g.GET("/bots", h.listBots)
	g.GET("/sessions", h.listSessions)
	g.POST("/sessions", h.createSession)
	g.PUT("/sessions/:id", h.renameSession)
	g.DELETE("/sessions/:id", h.deleteSession)
	g.GET("/sessions/:id/messages", h.listMessages)
	g.POST("/sessions/:id/messages/stream", h.streamMessage)
}

func (h *ChatHandler) listBots(c *gin.Context) {
	res, err := h.svc.ListAvailableBots()
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *ChatHandler) listSessions(c *gin.Context) {
	var botID *uint64
	if raw := c.Query("botRoleId"); raw != "" {
		if n, err := strconv.ParseUint(raw, 10, 64); err == nil && n > 0 {
			botID = &n
		}
	}
	res, err := h.svc.ListSessions(middleware.CurrentUsername(c), botID)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *ChatHandler) createSession(c *gin.Context) {
	var req struct {
		BotRoleID uint64 `json:"botRoleId" binding:"required"`
		Title     string `json:"title"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请选择机器人")
		return
	}
	res, err := h.svc.CreateSession(middleware.CurrentUsername(c), req.BotRoleID, req.Title)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *ChatHandler) renameSession(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req struct {
		Title string `json:"title"`
	}
	_ = c.ShouldBindJSON(&req)
	res, err := h.svc.RenameSession(middleware.CurrentUsername(c), id, req.Title)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *ChatHandler) deleteSession(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	if err := h.svc.DeleteSession(middleware.CurrentUsername(c), id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除对话", nil)
}

func (h *ChatHandler) listMessages(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	res, err := h.svc.ListMessages(middleware.CurrentUsername(c), id)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *ChatHandler) streamMessage(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req struct {
		Content string `json:"content" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "消息内容不能为空")
		return
	}
	w := c.Writer
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	flusher, _ := w.(http.Flusher)
	emit := func(event string, data any) {
		b, _ := json.Marshal(data)
		fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, string(b))
		if flusher != nil {
			flusher.Flush()
		}
	}
	_ = h.svc.StreamMessage(c.Request.Context(), middleware.CurrentUsername(c), id, req.Content, emit)
}
