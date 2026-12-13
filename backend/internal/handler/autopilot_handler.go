package handler

import (
	"io"
	"strconv"
	"strings"

	"github.com/Mrruigege/devflow/backend/internal/middleware"
	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type AutopilotHandler struct {
	svc *service.AutopilotService
}

func NewAutopilotHandler(svc *service.AutopilotService) *AutopilotHandler {
	return &AutopilotHandler{svc: svc}
}

func (h *AutopilotHandler) RegisterPublic(r *gin.RouterGroup) {
	r.POST("/hooks/autopilot/:code", h.webhookTrigger)
}

func (h *AutopilotHandler) RegisterAuthed(r *gin.RouterGroup) {
	g := r.Group("/autopilots")
	g.GET("", h.list)
	g.GET("/:id", h.detail)
	g.POST("", h.create)
	g.PUT("/:id", h.update)
	g.PATCH("/:id/enabled", h.toggle)
	g.POST("/:id/rotate-secret", h.rotateSecret)
	g.DELETE("/:id", h.delete)
	g.GET("/:id/runs", h.runs)
	g.POST("/:id/run-now", h.runNow)
}

func (h *AutopilotHandler) list(c *gin.Context) {
	list, err := h.svc.ListJobs()
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *AutopilotHandler) detail(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	res, err := h.svc.GetJobDetail(id)
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AutopilotHandler) create(c *gin.Context) {
	var in service.AutopilotJobInput
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	res, err := h.svc.CreateJob(in, middleware.CurrentUsername(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已创建自动化任务", res)
}

func (h *AutopilotHandler) update(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var in service.AutopilotJobInput
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	res, err := h.svc.UpdateJob(id, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已更新自动化任务", res)
}

func (h *AutopilotHandler) toggle(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	res, err := h.svc.ToggleEnabled(id, req.Enabled)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	msg := "已暂停自动化任务"
	if req.Enabled {
		msg = "已启用自动化任务"
	}
	response.OKMsg(c, msg, res)
}

func (h *AutopilotHandler) rotateSecret(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	res, err := h.svc.RotateSecret(id)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已重新生成 Webhook 密钥", res)
}

func (h *AutopilotHandler) delete(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	if err := h.svc.DeleteJob(id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除自动化任务", map[string]any{"id": id})
}

func (h *AutopilotHandler) runs(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	list, err := h.svc.ListRuns(id)
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *AutopilotHandler) runNow(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req struct {
		Payload string `json:"payload"`
	}
	_ = c.ShouldBindJSON(&req)
	run, err := h.svc.TriggerManual(id, middleware.CurrentUsername(c), req.Payload)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已触发立即执行，正在后台运行", run)
}

func (h *AutopilotHandler) webhookTrigger(c *gin.Context) {
	secret := strings.TrimSpace(c.GetHeader("X-Autopilot-Secret"))
	if secret == "" {
		secret = strings.TrimSpace(c.Query("secret"))
	}
	raw, _ := io.ReadAll(c.Request.Body)
	run, err := h.svc.TriggerWebhook(c.Param("code"), secret, string(raw))
	if err != nil {
		if strings.Contains(err.Error(), "Secret") {
			response.Forbidden(c, err.Error())
			return
		}
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "Webhook 已接收并启动执行", run)
}
