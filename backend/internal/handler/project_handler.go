package handler

import (
	"strconv"

	"github.com/Mrruigege/devflow/backend/internal/middleware"
	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type ProjectHandler struct {
	svc *service.ProjectPipelineService
}

func NewProjectHandler(svc *service.ProjectPipelineService) *ProjectHandler {
	return &ProjectHandler{svc: svc}
}

func (h *ProjectHandler) RegisterAuthed(r *gin.RouterGroup) {
	p := r.Group("/projects")
	p.GET("", h.listProjects)
	p.GET("/:id", h.getProject)
	p.GET("/:id/repositories", h.listRepos)
	p.GET("/:id/memories", h.listMemories)
	p.POST("/:id/memories", h.createMemory)
	p.PUT("/:id/memories/:memoryId", h.updateMemory)

	pl := r.Group("/pipelines")
	pl.GET("", h.listTemplates)
	pl.GET("/:id", h.getTemplate)
}

func (h *ProjectHandler) RegisterAdmin(r *gin.RouterGroup) {
	p := r.Group("/projects")
	p.POST("", h.createProject)
	p.PUT("/:id", h.updateProject)
	p.PUT("/:id/owners", h.updateOwners)
	p.DELETE("/:id", h.deleteProject)
	p.POST("/:id/repositories", h.addRepo)
	p.PUT("/:id/repositories/:repoId", h.updateRepo)
	p.DELETE("/:id/repositories/:repoId", h.deleteRepo)
	p.DELETE("/:id/memories/:memoryId", h.deleteMemory)

	pl := r.Group("/pipelines")
	pl.POST("", h.createTemplate)
	pl.PUT("/:id", h.updateTemplate)
	pl.DELETE("/:id", h.deleteTemplate)
}

func (h *ProjectHandler) listProjects(c *gin.Context) {
	list, err := h.svc.ListProjectsForUser(middleware.CurrentUsername(c), middleware.IsAdmin(c))
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *ProjectHandler) getProject(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效项目 ID")
		return
	}
	if err := h.svc.AssertProjectAccess(id, middleware.CurrentUsername(c), middleware.IsAdmin(c)); err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	p, err := h.svc.GetProject(id)
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	response.OK(c, p)
}

func (h *ProjectHandler) createProject(c *gin.Context) {
	var in service.ProjectSaveInput
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	p, err := h.svc.SaveProject(nil, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, p)
}

func (h *ProjectHandler) updateProject(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效项目 ID")
		return
	}
	var in service.ProjectSaveInput
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	p, err := h.svc.SaveProject(&id, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, p)
}

func (h *ProjectHandler) updateOwners(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效项目 ID")
		return
	}
	var req struct {
		OwnerUserIDs []uint64 `json:"ownerUserIds"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	p, err := h.svc.UpdateProjectOwners(id, req.OwnerUserIDs)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, p)
}

func (h *ProjectHandler) deleteProject(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效项目 ID")
		return
	}
	if err := h.svc.DeleteProject(id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "项目已删除", nil)
}

func (h *ProjectHandler) listRepos(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效项目 ID")
		return
	}
	list, err := h.svc.ListProjectRepos(id)
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *ProjectHandler) addRepo(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效项目 ID")
		return
	}
	var in service.RepoInput
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	r, err := h.svc.AddProjectRepo(id, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, r)
}

func (h *ProjectHandler) updateRepo(c *gin.Context) {
	pid, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效项目 ID")
		return
	}
	rid, err := strconv.ParseUint(c.Param("repoId"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效仓库 ID")
		return
	}
	var in service.RepoInput
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	r, err := h.svc.UpdateProjectRepo(pid, rid, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, r)
}

func (h *ProjectHandler) deleteRepo(c *gin.Context) {
	pid, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	rid, _ := strconv.ParseUint(c.Param("repoId"), 10, 64)
	if err := h.svc.DeleteProjectRepo(pid, rid); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已移除仓库", nil)
}

func (h *ProjectHandler) listMemories(c *gin.Context) {
	pid, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	list, err := h.svc.ListProjectMemories(pid)
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *ProjectHandler) createMemory(c *gin.Context) {
	pid, _ := strconv.ParseUint(c.Param("id"), 10, 64)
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
	m, err := h.svc.CreateProjectMemory(pid, req.Category, req.Title, req.Content, req.Source, pinned)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, m)
}

func (h *ProjectHandler) updateMemory(c *gin.Context) {
	pid, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	mid, _ := strconv.ParseUint(c.Param("memoryId"), 10, 64)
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
	m, err := h.svc.UpdateProjectMemory(pid, mid, req.Category, req.Title, req.Content, req.Pinned)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, m)
}

func (h *ProjectHandler) deleteMemory(c *gin.Context) {
	pid, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	mid, _ := strconv.ParseUint(c.Param("memoryId"), 10, 64)
	if err := h.svc.DeleteProjectMemory(pid, mid); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除记忆", nil)
}

func (h *ProjectHandler) listTemplates(c *gin.Context) {
	list, err := h.svc.ListTemplates()
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *ProjectHandler) getTemplate(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	t, err := h.svc.GetTemplate(id)
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	response.OK(c, t)
}

func (h *ProjectHandler) createTemplate(c *gin.Context) {
	var in service.PipelineSaveInput
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	t, err := h.svc.SaveTemplate(nil, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, t)
}

func (h *ProjectHandler) updateTemplate(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	var in service.PipelineSaveInput
	if err := c.ShouldBindJSON(&in); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	t, err := h.svc.SaveTemplate(&id, in)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, t)
}

func (h *ProjectHandler) deleteTemplate(c *gin.Context) {
	id, _ := strconv.ParseUint(c.Param("id"), 10, 64)
	if err := h.svc.DeleteTemplate(id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已删除模板", nil)
}
