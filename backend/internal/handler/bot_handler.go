package handler

import (
	"strconv"

	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type BotHandler struct {
	svc *service.BotService
}

func NewBotHandler(svc *service.BotService) *BotHandler {
	return &BotHandler{svc: svc}
}

func (h *BotHandler) RegisterPublic(r *gin.RouterGroup) {
	r.POST("/hooks/cc-connect", func(c *gin.Context) {
		var body map[string]any
		_ = c.ShouldBindJSON(&body)
		response.OK(c, h.svc.HandleCcConnectHook(body))
	})
}

func (h *BotHandler) RegisterAuthed(r *gin.RouterGroup) {
	r.GET("/bots", h.list)
}

func (h *BotHandler) RegisterAdmin(r *gin.RouterGroup) {
	g := r.Group("/bots")
	g.POST("", h.create)
	g.PUT("/:id", h.update)
	g.DELETE("/:id", h.delete)
	g.POST("/:id/sync", h.sync)
	g.POST("/sync-feishu-avatars", h.syncAllAvatars)
	g.POST("/:id/sync-feishu-avatar", h.syncAvatar)
	g.POST("/feishu-qr/start", h.startFeishuQr)
	g.GET("/feishu-qr/:taskId", h.feishuQrStatus)
}

func (h *BotHandler) list(c *gin.Context) {
	list, err := h.svc.ListBots()
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *BotHandler) create(c *gin.Context) {
	var in service.BotRoleInput
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	res, err := h.svc.SaveBot(nil, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *BotHandler) update(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var in service.BotRoleInput
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	res, err := h.svc.SaveBot(&id, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *BotHandler) delete(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	if err := h.svc.DeleteBot(id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除机器人", nil)
}

func (h *BotHandler) sync(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	res, err := h.svc.SyncWorkspace(id)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *BotHandler) syncAvatar(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	res, err := h.svc.SyncFeishuAvatar(id)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *BotHandler) syncAllAvatars(c *gin.Context) {
	response.OK(c, h.svc.SyncAllFeishuAvatars())
}

func (h *BotHandler) startFeishuQr(c *gin.Context) {
	var req struct {
		RoleKey string `json:"roleKey" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "roleKey 不能为空")
		return
	}
	response.OK(c, h.svc.StartFeishuQrOnboarding(req.RoleKey))
}

func (h *BotHandler) feishuQrStatus(c *gin.Context) {
	response.OK(c, h.svc.GetFeishuQrStatus(c.Param("taskId")))
}
