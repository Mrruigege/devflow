package handler

import (
	"strconv"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/middleware"
	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type DashboardHandler struct {
	analyticsSvc *service.AnalyticsService
	ccSvc        *service.CcConnectService
	botSvc       *service.BotService
}

func NewDashboardHandler(analyticsSvc *service.AnalyticsService, ccSvc *service.CcConnectService, botSvc *service.BotService) *DashboardHandler {
	return &DashboardHandler{analyticsSvc: analyticsSvc, ccSvc: ccSvc, botSvc: botSvc}
}

func (h *DashboardHandler) RegisterPublic(r *gin.RouterGroup) {
	r.GET("/health", func(c *gin.Context) {
		response.OK(c, map[string]any{
			"status":    "UP",
			"runtime":   "go",
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		})
	})
}

func (h *DashboardHandler) RegisterAuthed(r *gin.RouterGroup) {
	d := r.Group("/dashboard")
	d.GET("/overview", h.overview)
	d.GET("/analytics", h.analytics)
}

func (h *DashboardHandler) RegisterAdmin(r *gin.RouterGroup) {
	d := r.Group("/dashboard")
	d.GET("/runtime", h.runtime)
	d.GET("/analytics/ai", h.aiAnalytics)
	d.POST("/cc-connect/restart", h.restartCcConnect)
	d.POST("/bots/sync-all", h.syncAllBots)
}

func (h *DashboardHandler) overview(c *gin.Context) {
	response.OK(c, h.analyticsSvc.Overview(middleware.CurrentUsername(c), middleware.IsAdmin(c)))
}

func (h *DashboardHandler) runtime(c *gin.Context) {
	response.OK(c, h.analyticsSvc.RuntimeMonitor())
}

func (h *DashboardHandler) analytics(c *gin.Context) {
	var pid *uint64
	if raw := c.Query("projectId"); raw != "" {
		if n, err := strconv.ParseUint(raw, 10, 64); err == nil && n > 0 {
			pid = &n
		}
	}
	res, err := h.analyticsSvc.DeliveryAnalytics(middleware.CurrentUsername(c), middleware.IsAdmin(c), pid)
	if err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *DashboardHandler) aiAnalytics(c *gin.Context) {
	days := 14
	if raw := c.Query("days"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			days = n
		}
	}
	var pid *uint64
	if raw := c.Query("projectId"); raw != "" {
		if n, err := strconv.ParseUint(raw, 10, 64); err == nil && n > 0 {
			pid = &n
		}
	}
	response.OK(c, h.analyticsSvc.AIAnalytics(middleware.CurrentUsername(c), middleware.IsAdmin(c), days, pid))
}

func (h *DashboardHandler) restartCcConnect(c *gin.Context) {
	ok := h.ccSvc.ReloadOrRestart(true)
	response.OK(c, map[string]any{"restarted": ok})
}

func (h *DashboardHandler) syncAllBots(c *gin.Context) {
	res, err := h.botSvc.SyncAllWorkspacesDetailed(c.Query("restart") == "true")
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, res)
}
