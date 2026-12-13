package handler

import (
	"strconv"

	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type JenkinsHandler struct {
	svc *service.JenkinsService
}

func NewJenkinsHandler(svc *service.JenkinsService) *JenkinsHandler {
	return &JenkinsHandler{svc: svc}
}

func (h *JenkinsHandler) RegisterAuthed(r *gin.RouterGroup) {
	j := r.Group("/jenkins")
	j.GET("/test", h.test)
	j.GET("/jobs", h.listJobs)
	j.GET("/jobs/:jobName", h.jobInfo)
	j.POST("/jobs", h.createJob)
	j.POST("/jobs/:jobName/build", h.triggerBuild)
	j.GET("/jobs/:jobName/builds/log", h.buildLog)
	j.PUT("/repos/:repoId/bind", h.bindRepo)
}

func (h *JenkinsHandler) test(c *gin.Context) {
	response.OK(c, h.svc.TestConnection())
}

func (h *JenkinsHandler) listJobs(c *gin.Context) {
	jobs, err := h.svc.ListJobs()
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, jobs)
}

func (h *JenkinsHandler) jobInfo(c *gin.Context) {
	info, err := h.svc.GetJobInfo(c.Param("jobName"))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, info)
}

func (h *JenkinsHandler) createJob(c *gin.Context) {
	var req struct {
		JobName         string  `json:"jobName" binding:"required"`
		Description     string  `json:"description"`
		GitURL          string  `json:"gitUrl"`
		Branch          string  `json:"branch"`
		JenkinsfilePath string  `json:"jenkinsfilePath"`
		CredentialsID   string  `json:"credentialsId"`
		InlineScript    string  `json:"inlineScript"`
		RepoID          *uint64 `json:"repoId"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "jobName 不能为空")
		return
	}
	res, err := h.svc.CreatePipelineJob(req.JobName, req.Description, req.GitURL, req.Branch, req.JenkinsfilePath, req.CredentialsID, req.InlineScript, req.RepoID)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *JenkinsHandler) triggerBuild(c *gin.Context) {
	var req struct {
		Params map[string]string `json:"params"`
	}
	_ = c.ShouldBindJSON(&req)
	res, err := h.svc.TriggerBuild(c.Param("jobName"), req.Params)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *JenkinsHandler) buildLog(c *gin.Context) {
	var buildNum *int
	if raw := c.Query("buildNumber"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			buildNum = &n
		}
	}
	tail := 150
	if raw := c.Query("tailLines"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			tail = n
		}
	}
	res, err := h.svc.GetBuildLog(c.Param("jobName"), buildNum, tail)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *JenkinsHandler) bindRepo(c *gin.Context) {
	rid, err := strconv.ParseUint(c.Param("repoId"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效仓库 ID")
		return
	}
	var req struct {
		JenkinsJobName    string `json:"jenkinsJobName"`
		JenkinsParamsJSON string `json:"jenkinsParamsJson"`
		DeploySpec        string `json:"deploySpec"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	repo, err := h.svc.BindRepoJob(rid, req.JenkinsJobName, req.JenkinsParamsJSON, req.DeploySpec)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, repo)
}
