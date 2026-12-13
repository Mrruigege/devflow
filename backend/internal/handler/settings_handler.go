package handler

import (
	"strconv"

	"github.com/Mrruigege/devflow/backend/internal/middleware"
	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type SettingsHandler struct {
	settingsSvc *service.SettingsService
	botSvc      *service.BotService
	ccSvc       *service.CcConnectService
}

func NewSettingsHandler(settingsSvc *service.SettingsService, botSvc *service.BotService, ccSvc *service.CcConnectService) *SettingsHandler {
	return &SettingsHandler{settingsSvc: settingsSvc, botSvc: botSvc, ccSvc: ccSvc}
}

func (h *SettingsHandler) RegisterAuthed(r *gin.RouterGroup) {
	gm := r.Group("/global-memories")
	gm.GET("", h.listMemories)
	gm.POST("", h.createMemory)
	gm.PUT("/:id", h.updateMemory)
}

func (h *SettingsHandler) RegisterAdmin(r *gin.RouterGroup) {
	r.DELETE("/global-memories/:id", h.deleteMemory)

	st := r.Group("/admin/settings")
	st.GET("", h.listSettings)
	st.PUT("", h.updateSettings)
	st.POST("/sync-bots", h.syncAllBots)
	st.GET("/cc-connect-preview", h.ccConnectPreview)
}

func (h *SettingsHandler) listSettings(c *gin.Context) {
	list, err := h.settingsSvc.ListSettings()
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	values := make(map[string]string, len(list))
	for _, st := range list {
		values[st.SettingKey] = st.SettingValue
	}
	response.OK(c, map[string]any{
		"values": values,
		"items":  list,
	})
}

func (h *SettingsHandler) updateSettings(c *gin.Context) {
	var raw any
	if err := c.ShouldBindJSON(&raw); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	items := make([]map[string]string, 0)
	switch v := raw.(type) {
	case map[string]any:
		if arr, ok := v["items"].([]any); ok {
			for _, elem := range arr {
				if m, ok := elem.(map[string]any); ok {
					items = append(items, toStringMap(m))
				}
			}
		} else if k, ok := v["settingKey"].(string); ok && k != "" {
			items = append(items, toStringMap(v))
		} else {
			// key -> value map
			for k, val := range v {
				if s, ok := val.(string); ok {
					items = append(items, map[string]string{"settingKey": k, "settingValue": s})
				}
			}
		}
	case []any:
		for _, elem := range v {
			if m, ok := elem.(map[string]any); ok {
				items = append(items, toStringMap(m))
			}
		}
	}
	list, err := h.settingsSvc.BatchUpsert(items, middleware.CurrentUsername(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	values := make(map[string]string, len(list))
	for _, st := range list {
		values[st.SettingKey] = st.SettingValue
	}
	resp := map[string]any{
		"values": values,
		"items":  list,
	}
	if c.Query("autoApply") == "true" {
		syncRes, syncErr := h.botSvc.SyncAllWorkspacesDetailed(false)
		cnt, _ := syncRes["syncedCount"].(int)
		reloaded, _ := syncRes["ccConnectReloaded"].(bool)
		msg := "配置已保存并立即生效"
		if syncErr != nil {
			msg = "配置已保存，但写入 cc-connect 配置失败: " + syncErr.Error()
		} else if reloaded {
			msg = "配置已保存，已更新 config.toml 并热重载 cc-connect"
		} else if cnt > 0 {
			msg = "配置已保存并已更新 config.toml（cc-connect 未在线或需手动重启以生效）"
		}
		resp["applyResult"] = map[string]any{
			"action":            "APPLIED",
			"syncedBots":        cnt,
			"writtenProjects":   syncRes["writtenProjects"],
			"ccConnectReloaded": reloaded,
			"message":           msg,
		}
	}
	response.OK(c, resp)
}

func (h *SettingsHandler) syncAllBots(c *gin.Context) {
	res, err := h.botSvc.SyncAllWorkspacesDetailed(c.Query("restart") == "true")
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *SettingsHandler) ccConnectPreview(c *gin.Context) {
	content, path := h.ccSvc.ReadConfigPreview()
	response.OK(c, map[string]any{
		"configPath": path,
		"toml":       content,
		"path":       path,
		"content":    content,
	})
}

func (h *SettingsHandler) listMemories(c *gin.Context) {
	list, err := h.settingsSvc.ListGlobalMemories()
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *SettingsHandler) createMemory(c *gin.Context) {
	var req struct {
		Category string `json:"category"`
		Title    string `json:"title" binding:"required"`
		Content  string `json:"content" binding:"required"`
		Source   string `json:"source"`
		Pinned   *bool  `json:"pinned"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "标题与内容不能为空")
		return
	}
	pinned := true
	if req.Pinned != nil {
		pinned = *req.Pinned
	}
	m, err := h.settingsSvc.CreateGlobalMemory(req.Category, req.Title, req.Content, req.Source, pinned)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, m)
}

func (h *SettingsHandler) updateMemory(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效 ID")
		return
	}
	var req struct {
		Category *string `json:"category"`
		Title    *string `json:"title"`
		Content  *string `json:"content"`
		Pinned   *bool   `json:"pinned"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	m, err := h.settingsSvc.UpdateGlobalMemory(id, req.Category, req.Title, req.Content, req.Pinned)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, m)
}

func (h *SettingsHandler) deleteMemory(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效 ID")
		return
	}
	if err := h.settingsSvc.DeleteGlobalMemory(id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除全局记忆", nil)
}

func toStringMap(m map[string]any) map[string]string {
	out := make(map[string]string, len(m))
	for k, v := range m {
		if s, ok := v.(string); ok {
			out[k] = s
		}
	}
	return out
}
