package handler

import (
	"net/http"
	"strconv"

	"github.com/Mrruigege/devflow/backend/internal/middleware"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type CapabilityHandler struct {
	svc *service.CapabilityService
}

func NewCapabilityHandler(svc *service.CapabilityService) *CapabilityHandler {
	return &CapabilityHandler{svc: svc}
}

func (h *CapabilityHandler) RegisterMCPProtocol(r *gin.Engine) {
	r.POST("/mcp", h.mcpBuiltinRPC)
	r.POST("/mcp/custom/:serverCode", h.mcpCustomRPC)
}

func (h *CapabilityHandler) RegisterAuthed(r *gin.RouterGroup) {
	m := r.Group("/mcps")
	m.GET("", h.listMcps)
	m.GET("/:id", h.getMcp)
	m.GET("/:id/tools", h.listTools)
	m.GET("/:id/custom-tools", h.listCustomTools)
	m.POST("/:id/tools/call", h.callTool)

	sk := r.Group("/skills")
	sk.GET("", h.listSkills)
	sk.GET("/:id", h.getSkill)
}

func (h *CapabilityHandler) RegisterAdmin(r *gin.RouterGroup) {
	m := r.Group("/mcps")
	m.POST("", h.createMcp)
	m.PUT("/:id", h.updateMcp)
	m.PUT("/:id/visibility", h.setMcpVisibility)
	m.DELETE("/:id", h.deleteMcp)
	m.POST("/:id/test", h.testMcp)
	m.POST("/:id/dynamic-token/test", h.testDynamicToken)
	m.POST("/:id/custom-tools", h.createCustomTool)
	m.PUT("/:id/custom-tools/:toolId", h.updateCustomTool)
	m.DELETE("/:id/custom-tools/:toolId", h.deleteCustomTool)
	m.POST("/:id/custom-tools/:toolId/test", h.testCustomTool)
	m.POST("/:id/custom-tools/import-openapi/preview", h.previewOpenApi)
	m.POST("/:id/custom-tools/import-openapi/apply", h.applyOpenApi)
	m.GET("/:id/call-logs", h.callLogs)

	sk := r.Group("/skills")
	sk.POST("", h.createSkill)
	sk.PUT("/:id", h.updateSkill)
	sk.PUT("/:id/visibility", h.setSkillVisibility)
	sk.DELETE("/:id", h.deleteSkill)
	sk.POST("/import-local", h.importLocalSkill)
}

// --- JSON-RPC 2.0 MCP Protocol ---

func (h *CapabilityHandler) mcpBuiltinRPC(c *gin.Context) {
	srv, err := h.svc.GetMcpByCode("devflow-platform")
	if err != nil {
		srv = &model.McpServer{Code: "devflow-platform", Builtin: true, PublicVisible: true}
	}
	if code, err := h.svc.ValidateMcpBearer(c.GetHeader("Authorization"), srv); err != nil {
		c.JSON(code, gin.H{"error": err.Error()})
		return
	}
	var req map[string]any
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON-RPC payload"})
		return
	}
	c.JSON(http.StatusOK, h.svc.HandleJsonRPC(srv, req))
}

func (h *CapabilityHandler) mcpCustomRPC(c *gin.Context) {
	srv, err := h.svc.GetMcpByCode(c.Param("serverCode"))
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
		return
	}
	if code, err := h.svc.ValidateMcpBearer(c.GetHeader("Authorization"), srv); err != nil {
		c.JSON(code, gin.H{"error": err.Error()})
		return
	}
	var req map[string]any
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON-RPC payload"})
		return
	}
	c.JSON(http.StatusOK, h.svc.HandleJsonRPC(srv, req))
}

// --- MCP Center ---

func (h *CapabilityHandler) listMcps(c *gin.Context) {
	list, err := h.svc.ListMcps(middleware.IsAdmin(c))
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *CapabilityHandler) getMcp(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	m, err := h.svc.GetMcp(id, middleware.IsAdmin(c))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	response.OK(c, h.svc.ToMcpView(m))
}

func (h *CapabilityHandler) listTools(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	m, err := h.svc.GetMcp(id, middleware.IsAdmin(c))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	response.OK(c, h.svc.InspectServerTools(m))
}

func (h *CapabilityHandler) callTool(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	m, err := h.svc.GetMcp(id, middleware.IsAdmin(c))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	var req struct {
		ToolName  string         `json:"toolName"`
		Name      string         `json:"name"`
		Arguments map[string]any `json:"arguments"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	tn := req.ToolName
	if tn == "" {
		tn = req.Name
	}
	response.OK(c, h.svc.CallServerToolForWeb(m, tn, req.Arguments, "ADMIN_DRY_RUN"))
}

func (h *CapabilityHandler) createMcp(c *gin.Context) {
	var req struct {
		Code          string `json:"code"`
		Name          string `json:"name"`
		Description   string `json:"description"`
		SourceType    string `json:"sourceType"`
		TransportType string `json:"transportType"`
		ConfigJSON    string `json:"configJson"`
		Enabled       *bool  `json:"enabled"`
		PublicVisible *bool  `json:"publicVisible"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	m, err := h.svc.SaveMcp(nil, req.Code, req.Name, req.Description, req.SourceType, req.TransportType, req.ConfigJSON, req.Enabled, req.PublicVisible)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, h.svc.ToMcpView(m))
}

func (h *CapabilityHandler) updateMcp(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req struct {
		Code          string `json:"code"`
		Name          string `json:"name"`
		Description   string `json:"description"`
		SourceType    string `json:"sourceType"`
		TransportType string `json:"transportType"`
		ConfigJSON    string `json:"configJson"`
		Enabled       *bool  `json:"enabled"`
		PublicVisible *bool  `json:"publicVisible"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	m, err := h.svc.SaveMcp(&id, req.Code, req.Name, req.Description, req.SourceType, req.TransportType, req.ConfigJSON, req.Enabled, req.PublicVisible)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, h.svc.ToMcpView(m))
}

func (h *CapabilityHandler) setMcpVisibility(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req struct {
		PublicVisible bool `json:"publicVisible"`
	}
	_ = c.ShouldBindJSON(&req)
	m, err := h.svc.SetMcpVisibility(id, req.PublicVisible)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, h.svc.ToMcpView(m))
}

func (h *CapabilityHandler) deleteMcp(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	if err := h.svc.DeleteMcp(id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除 MCP 服务", nil)
}

func (h *CapabilityHandler) testMcp(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	response.OK(c, h.svc.TestMcp(id))
}

func (h *CapabilityHandler) testDynamicToken(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	response.OK(c, h.svc.TestDynamicToken(id))
}

func (h *CapabilityHandler) previewOpenApi(c *gin.Context) {
	var req struct {
		SpecJSON string `json:"specJson"`
		SpecURL  string `json:"specUrl"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	res, err := h.svc.PreviewOpenApiImport(req.SpecJSON, req.SpecURL)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *CapabilityHandler) applyOpenApi(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req struct {
		OverwriteExisting bool                  `json:"overwriteExisting"`
		Tools             []model.McpCustomTool `json:"tools"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	response.OK(c, h.svc.ApplyOpenApiImport(id, req.OverwriteExisting, req.Tools))
}

func (h *CapabilityHandler) listCustomTools(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	list, err := h.svc.ListCustomTools(id)
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *CapabilityHandler) createCustomTool(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var in model.McpCustomTool
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	t, err := h.svc.SaveCustomTool(id, nil, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, t)
}

func (h *CapabilityHandler) updateCustomTool(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	tid, _ := strconv.ParseUint(c.Param("toolId"), 10, 64)
	var in model.McpCustomTool
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	t, err := h.svc.SaveCustomTool(id, &tid, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, t)
}

func (h *CapabilityHandler) deleteCustomTool(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	tid, _ := strconv.ParseUint(c.Param("toolId"), 10, 64)
	if err := h.svc.DeleteCustomTool(id, tid); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除工具", nil)
}

func (h *CapabilityHandler) testCustomTool(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	tid, _ := strconv.ParseUint(c.Param("toolId"), 10, 64)
	srv, err := h.svc.GetMcp(id, true)
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	tools, _ := h.svc.ListCustomTools(id)
	toolName := ""
	for _, t := range tools {
		if t.ID == tid {
			toolName = t.ToolName
			break
		}
	}
	if toolName == "" {
		response.NotFound(c, "工具不存在")
		return
	}
	var req struct {
		Arguments map[string]any `json:"arguments"`
	}
	_ = c.ShouldBindJSON(&req)
	res, err := h.svc.CallServerTool(srv, toolName, req.Arguments, "WEB_TEST")
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *CapabilityHandler) callLogs(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	logs, err := h.svc.ListCallLogs(id)
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, logs)
}

// --- Skills Center ---

func (h *CapabilityHandler) listSkills(c *gin.Context) {
	list, err := h.svc.ListSkills(middleware.IsAdmin(c))
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *CapabilityHandler) getSkill(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	sk, err := h.svc.GetSkill(id, middleware.IsAdmin(c))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	response.OK(c, sk)
}

func (h *CapabilityHandler) createSkill(c *gin.Context) {
	var req struct {
		Code          string `json:"code"`
		Name          string `json:"name"`
		Description   string `json:"description"`
		ContentMd     string `json:"contentMd"`
		SourceType    string `json:"sourceType"`
		SourcePath    string `json:"sourcePath"`
		Enabled       *bool  `json:"enabled"`
		PublicVisible *bool  `json:"publicVisible"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	sk, err := h.svc.SaveSkill(nil, req.Code, req.Name, req.Description, req.ContentMd, req.SourceType, req.SourcePath, req.Enabled, req.PublicVisible)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, sk)
}

func (h *CapabilityHandler) updateSkill(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req struct {
		Code          string `json:"code"`
		Name          string `json:"name"`
		Description   string `json:"description"`
		ContentMd     string `json:"contentMd"`
		SourceType    string `json:"sourceType"`
		SourcePath    string `json:"sourcePath"`
		Enabled       *bool  `json:"enabled"`
		PublicVisible *bool  `json:"publicVisible"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	sk, err := h.svc.SaveSkill(&id, req.Code, req.Name, req.Description, req.ContentMd, req.SourceType, req.SourcePath, req.Enabled, req.PublicVisible)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, sk)
}

func (h *CapabilityHandler) setSkillVisibility(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var req struct {
		PublicVisible bool `json:"publicVisible"`
	}
	_ = c.ShouldBindJSON(&req)
	sk, err := h.svc.SetSkillVisibility(id, req.PublicVisible)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, sk)
}

func (h *CapabilityHandler) deleteSkill(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	if err := h.svc.DeleteSkill(id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除 Skill", nil)
}

func (h *CapabilityHandler) importLocalSkill(c *gin.Context) {
	var req struct {
		LocalPath  string `json:"localPath"`
		Path       string `json:"path"`
		SourcePath string `json:"sourcePath"`
		Code       string `json:"code"`
		Name       string `json:"name"`
	}
	_ = c.ShouldBindJSON(&req)
	p := req.LocalPath
	if p == "" {
		p = req.Path
	}
	if p == "" {
		p = req.SourcePath
	}
	sk, err := h.svc.ImportLocalSkill(p, req.Code, req.Name)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, sk)
}
