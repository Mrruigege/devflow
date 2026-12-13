package handler

import (
	"os"
	"path/filepath"
	"strings"

	"github.com/Mrruigege/devflow/backend/internal/middleware"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type RequirementHandler struct {
	orchSvc *service.OrchestratorService
	projSvc *service.ProjectPipelineService
	gitSvc  *service.GitWorktreeService
}

func NewRequirementHandler(orchSvc *service.OrchestratorService, projSvc *service.ProjectPipelineService, gitSvc *service.GitWorktreeService) *RequirementHandler {
	return &RequirementHandler{orchSvc: orchSvc, projSvc: projSvc, gitSvc: gitSvc}
}

func (h *RequirementHandler) RegisterAuthed(r *gin.RouterGroup) {
	g := r.Group("/requirements")
	g.GET("", h.list)
	g.POST("", h.create)
	g.GET("/:runCode", h.detail)
	g.GET("/:runCode/scm-status", h.scmStatus)
	g.GET("/:runCode/artifact", h.readArtifact)
	g.PUT("/:runCode/owner", h.updateOwner)
	g.PUT("/:runCode/stage-owners", h.updateStageOwners)
	g.POST("/:runCode/launch", h.launch)
	g.POST("/:runCode/start-first-stage", h.startFirstStage)
	g.POST("/:runCode/approve", h.approve)
	g.POST("/:runCode/reject", h.reject)
	g.POST("/:runCode/retry", h.retry)
	g.POST("/:runCode/prepare-worktree", h.prepareWorktree)
	g.POST("/:runCode/terminate", h.terminate)
	g.POST("/:runCode/deliver", h.deliver)
	g.POST("/:runCode/memories/distill", h.distillMemories)
	g.POST("/:runCode/memories/:candidateId/adopt", h.adoptMemory)
	g.GET("/:runCode/group-messages", h.listGroupMessages)
	g.POST("/:runCode/group-messages", h.sendGroupMessage)
}

func (h *RequirementHandler) list(c *gin.Context) {
	all, err := h.orchSvc.ListRuns()
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	if middleware.IsAdmin(c) {
		response.OK(c, all)
		return
	}
	allowed := h.projSvc.ListAccessibleProjectIDs(middleware.CurrentUsername(c), false)
	filtered := make([]model.RequirementRun, 0, len(all))
	for _, r := range all {
		if allowed[r.ProjectID] {
			filtered = append(filtered, r)
		}
	}
	response.OK(c, filtered)
}

func (h *RequirementHandler) create(c *gin.Context) {
	var req struct {
		ProjectID   uint64            `json:"projectId" binding:"required"`
		TemplateID  uint64            `json:"templateId" binding:"required"`
		Title       string            `json:"title" binding:"required"`
		Description string            `json:"description"`
		AutoLaunch  bool              `json:"autoLaunch"`
		OwnerUserID *uint64           `json:"ownerUserId"`
		StageOwners map[string]uint64 `json:"stageOwners"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请填写项目、流程模板和需求标题")
		return
	}
	creator := middleware.CurrentUsername(c)
	if err := h.projSvc.AssertProjectAccess(req.ProjectID, creator, middleware.IsAdmin(c)); err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	run, err := h.orchSvc.CreateRun(req.ProjectID, req.TemplateID, req.Title, req.Description, creator, req.AutoLaunch, req.OwnerUserID, req.StageOwners)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, run)
}

func (h *RequirementHandler) detail(c *gin.Context) {
	run, err := h.orchSvc.GetByRunCode(c.Param("runCode"))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	if err := h.projSvc.AssertProjectAccess(run.ProjectID, middleware.CurrentUsername(c), middleware.IsAdmin(c)); err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	response.OK(c, h.orchSvc.BuildDetailPayload(run))
}

func (h *RequirementHandler) scmStatus(c *gin.Context) {
	run, err := h.orchSvc.GetByRunCode(c.Param("runCode"))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	if err := h.projSvc.AssertProjectAccess(run.ProjectID, middleware.CurrentUsername(c), middleware.IsAdmin(c)); err != nil {
		response.Forbidden(c, err.Error())
		return
	}
	proj, err := h.projSvc.GetProject(run.ProjectID)
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	response.OK(c, h.gitSvc.FetchScmAndCIStatus(run, proj, middleware.CurrentUsername(c)))
}

func (h *RequirementHandler) readArtifact(c *gin.Context) {
	run, err := h.orchSvc.GetByRunCode(c.Param("runCode"))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	name := c.Query("name")
	if name == "" || strings.Contains(name, "..") || strings.ContainsAny(name, `/\`) {
		response.BadRequest(c, "非法的产物文件名")
		return
	}
	baseDir, _ := filepath.Abs(run.ArtifactsDir)
	target := filepath.Clean(filepath.Join(baseDir, name))
	if !strings.HasPrefix(target, baseDir) {
		response.BadRequest(c, "非法路径")
		return
	}
	raw, err := os.ReadFile(target)
	if err != nil {
		response.NotFound(c, "产物文件不存在: "+name)
		return
	}
	response.OK(c, map[string]any{"name": name, "content": string(raw)})
}

func (h *RequirementHandler) updateOwner(c *gin.Context) {
	var req struct {
		OwnerUserID *uint64 `json:"ownerUserId"`
	}
	_ = c.ShouldBindJSON(&req)
	run, err := h.orchSvc.UpdateRunOwner(c.Param("runCode"), req.OwnerUserID)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已更新需求负责人", run)
}

func (h *RequirementHandler) updateStageOwners(c *gin.Context) {
	var req struct {
		StageOwners map[string]uint64 `json:"stageOwners"`
	}
	_ = c.ShouldBindJSON(&req)
	run, err := h.orchSvc.UpdateStageOwners(c.Param("runCode"), req.StageOwners)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已更新各步骤负责人", run)
}

func (h *RequirementHandler) launch(c *gin.Context) {
	run, err := h.orchSvc.LaunchRun(c.Param("runCode"))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "飞书群已创建并展示需求说明，等待人工确认进入第 1 阶段", run)
}

func (h *RequirementHandler) startFirstStage(c *gin.Context) {
	res, err := h.orchSvc.StartFirstStage(c.Param("runCode"))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已正式进入第 1 阶段", res)
}

func (h *RequirementHandler) approve(c *gin.Context) {
	var req struct {
		Comment        string `json:"comment"`
		TargetStageKey string `json:"targetStageKey"`
	}
	_ = c.ShouldBindJSON(&req)
	res, err := h.orchSvc.ApproveAndJumpToStage(c.Param("runCode"), req.TargetStageKey, req.Comment)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *RequirementHandler) reject(c *gin.Context) {
	var req struct {
		Comment string `json:"comment"`
	}
	_ = c.ShouldBindJSON(&req)
	res, err := h.orchSvc.RejectCurrentStage(c.Param("runCode"), req.Comment)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *RequirementHandler) retry(c *gin.Context) {
	if err := h.orchSvc.RetryCurrentStage(c.Param("runCode")); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "Retried", nil)
}

func (h *RequirementHandler) prepareWorktree(c *gin.Context) {
	res, err := h.orchSvc.PrepareWorktree(c.Param("runCode"))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *RequirementHandler) terminate(c *gin.Context) {
	if err := h.orchSvc.TerminateRun(c.Param("runCode")); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "Terminated", nil)
}

func (h *RequirementHandler) deliver(c *gin.Context) {
	run, err := h.orchSvc.GetByRunCode(c.Param("runCode"))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	proj, err := h.projSvc.GetProject(run.ProjectID)
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	var req struct {
		GitAccountID  *uint64 `json:"gitAccountId"`
		CreatePr      *bool   `json:"createPr"`
		CreateTag     bool    `json:"createTag"`
		CustomTagName string  `json:"customTagName"`
	}
	_ = c.ShouldBindJSON(&req)
	createPr := req.CreatePr == nil || *req.CreatePr
	res, err := h.gitSvc.DeliverRun(run, proj, middleware.CurrentUsername(c), req.GitAccountID, createPr, req.CreateTag, req.CustomTagName)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *RequirementHandler) distillMemories(c *gin.Context) {
	res, err := h.orchSvc.DistillMemories(c.Param("runCode"))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *RequirementHandler) adoptMemory(c *gin.Context) {
	var req struct {
		Category string `json:"category"`
		Title    string `json:"title"`
		Content  string `json:"content"`
		Scope    string `json:"scope"`
	}
	_ = c.ShouldBindJSON(&req)
	res, err := h.orchSvc.AdoptMemory(c.Param("runCode"), c.Param("candidateId"), req.Category, req.Title, req.Content, req.Scope)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *RequirementHandler) listGroupMessages(c *gin.Context) {
	res, err := h.orchSvc.ListGroupMessages(c.Param("runCode"))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *RequirementHandler) sendGroupMessage(c *gin.Context) {
	var req struct {
		Content          string  `json:"content" binding:"required"`
		MentionBotRoleID *uint64 `json:"mentionBotRoleId"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "消息内容不能为空")
		return
	}
	msg, err := h.orchSvc.SendGroupMessageFromWeb(c.Param("runCode"), middleware.CurrentUsername(c), req.Content, req.MentionBotRoleID)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已发送到飞书群", msg)
}
