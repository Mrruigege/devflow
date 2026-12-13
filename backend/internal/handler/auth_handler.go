package handler

import (
	"strconv"

	"github.com/Mrruigege/devflow/backend/internal/middleware"
	"github.com/Mrruigege/devflow/backend/internal/pkg/response"
	"github.com/Mrruigege/devflow/backend/internal/service"
	"github.com/gin-gonic/gin"
)

type AuthHandler struct {
	authSvc *service.AuthService
}

func NewAuthHandler(authSvc *service.AuthService) *AuthHandler {
	return &AuthHandler{authSvc: authSvc}
}

func (h *AuthHandler) RegisterPublic(r *gin.RouterGroup) {
	r.POST("/auth/login", h.login)
	r.GET("/auth/feishu/status", h.feishuStatus)
	r.POST("/auth/feishu/authorize-url", h.feishuAuthorizeURL)
	r.POST("/auth/feishu/callback", h.feishuCallback)
}

func (h *AuthHandler) RegisterAuthed(r *gin.RouterGroup) {
	r.GET("/auth/users/options", h.userOptions)
	r.GET("/auth/me", h.me)
	r.POST("/auth/logout", h.logout)
	r.PUT("/auth/password", h.changePassword)

	p := r.Group("/profile")
	p.GET("", h.getProfile)
	p.PUT("", h.updateProfile)
	p.GET("/git-accounts", h.listGitAccounts)
	p.POST("/git-accounts", h.bindGitAccount)
	p.POST("/git-accounts/:id/verify", h.verifyGitAccount)
	p.PUT("/git-accounts/:id/default", h.setDefaultGitAccount)
	p.DELETE("/git-accounts/:id", h.deleteGitAccount)
	p.GET("/workbench", h.workbench)
	p.GET("/mcp-token", h.getMcpToken)
	p.POST("/mcp-token/rotate", h.rotateMcpToken)
	p.POST("/feishu/authorize-url", h.feishuBindAuthorizeURL)
	p.POST("/feishu/bind", h.feishuBindCallback)
	p.DELETE("/feishu/bind", h.unbindFeishu)
}

func (h *AuthHandler) RegisterAdmin(r *gin.RouterGroup) {
	u := r.Group("/admin/users")
	u.GET("", h.listUsers)
	u.POST("", h.createUser)
	u.PUT("/:id", h.updateUser)
	u.PUT("/:id/password", h.resetUserPassword)
	u.POST("/:id/approve", h.approveUser)
	u.DELETE("/:id", h.deleteUser)
}

func (h *AuthHandler) login(c *gin.Context) {
	var req struct {
		Username string `json:"username" binding:"required"`
		Password string `json:"password" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请输入用户名和密码")
		return
	}
	res, err := h.authSvc.Login(req.Username, req.Password)
	if err != nil {
		response.Unauthorized(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) feishuStatus(c *gin.Context) {
	response.OK(c, h.authSvc.GetFeishuOAuthStatus())
}

func (h *AuthHandler) feishuAuthorizeURL(c *gin.Context) {
	var req struct {
		RedirectURI string `json:"redirectUri" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "缺少 redirectUri")
		return
	}
	res, err := h.authSvc.CreateFeishuAuthorizeURL(req.RedirectURI, "LOGIN", "")
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) feishuCallback(c *gin.Context) {
	var req struct {
		Code  string `json:"code" binding:"required"`
		State string `json:"state" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "缺少飞书授权参数")
		return
	}
	res, err := h.authSvc.HandleFeishuLoginCallback(req.Code, req.State)
	if err != nil {
		response.Unauthorized(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) userOptions(c *gin.Context) {
	list, err := h.authSvc.ListAssignableUsers()
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, list)
}

func (h *AuthHandler) me(c *gin.Context) {
	res, err := h.authSvc.GetProfile(middleware.CurrentUsername(c))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) logout(c *gin.Context) {
	h.authSvc.Logout(c.Request.Context(), c.GetHeader("Authorization"))
	response.OKMsg(c, "Logged out", nil)
}

func (h *AuthHandler) changePassword(c *gin.Context) {
	var req struct {
		OldPassword string `json:"oldPassword"`
		NewPassword string `json:"newPassword" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请输入新密码")
		return
	}
	if err := h.authSvc.ChangePassword(middleware.CurrentUsername(c), req.OldPassword, req.NewPassword); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "Password updated", nil)
}

func (h *AuthHandler) getProfile(c *gin.Context) {
	res, err := h.authSvc.GetProfile(middleware.CurrentUsername(c))
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) updateProfile(c *gin.Context) {
	var req struct {
		DisplayName           *string `json:"displayName"`
		FeishuOpenID          *string `json:"feishuOpenId"`
		ThemePreference       *string `json:"themePreference"`
		DefaultTemplateID     *uint64 `json:"defaultTemplateId"`
		UpdateDefaultTemplate bool    `json:"updateDefaultTemplate"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	res, err := h.authSvc.UpdateProfile(middleware.CurrentUsername(c), req.DisplayName, req.FeishuOpenID, req.ThemePreference, req.DefaultTemplateID, req.UpdateDefaultTemplate)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) listGitAccounts(c *gin.Context) {
	res, err := h.authSvc.ListGitAccounts(middleware.CurrentUsername(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) bindGitAccount(c *gin.Context) {
	var req struct {
		Provider     string `json:"provider" binding:"required"`
		ServerURL    string `json:"serverUrl"`
		AccountLabel string `json:"accountLabel"`
		AccessToken  string `json:"accessToken" binding:"required"`
		MakeDefault  bool   `json:"makeDefault"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请填写平台类型与访问令牌")
		return
	}
	res, err := h.authSvc.BindGitAccount(middleware.CurrentUsername(c), req.Provider, req.ServerURL, req.AccountLabel, req.AccessToken, req.MakeDefault)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) verifyGitAccount(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效 ID")
		return
	}
	res, err := h.authSvc.VerifyGitAccount(middleware.CurrentUsername(c), id)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) setDefaultGitAccount(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效 ID")
		return
	}
	res, err := h.authSvc.SetDefaultGitAccount(middleware.CurrentUsername(c), id)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) deleteGitAccount(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效 ID")
		return
	}
	if err := h.authSvc.DeleteGitAccount(middleware.CurrentUsername(c), id); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已解绑 Git 账号", nil)
}

func (h *AuthHandler) workbench(c *gin.Context) {
	res, err := h.authSvc.GetWorkbench(middleware.CurrentUsername(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) getMcpToken(c *gin.Context) {
	res, err := h.authSvc.GetOrCreateMcpToken(middleware.CurrentUsername(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) rotateMcpToken(c *gin.Context) {
	res, err := h.authSvc.RotateMcpToken(middleware.CurrentUsername(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "个人 MCP 访问令牌已重置，旧令牌立即失效", res)
}

func (h *AuthHandler) feishuBindAuthorizeURL(c *gin.Context) {
	var req struct {
		RedirectURI string `json:"redirectUri" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "缺少 redirectUri")
		return
	}
	res, err := h.authSvc.CreateFeishuAuthorizeURL(req.RedirectURI, "BIND", middleware.CurrentUsername(c))
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) feishuBindCallback(c *gin.Context) {
	var req struct {
		Code  string `json:"code" binding:"required"`
		State string `json:"state" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "缺少授权参数")
		return
	}
	res, err := h.authSvc.HandleFeishuBindCallback(middleware.CurrentUsername(c), req.Code, req.State)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) unbindFeishu(c *gin.Context) {
	if err := h.authSvc.UnbindFeishu(middleware.CurrentUsername(c)); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "已解绑飞书账号", nil)
}

func (h *AuthHandler) listUsers(c *gin.Context) {
	res, err := h.authSvc.ListAllUsers()
	if err != nil {
		response.InternalError(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) createUser(c *gin.Context) {
	var req struct {
		Username     string `json:"username" binding:"required"`
		DisplayName  string `json:"displayName"`
		Password     string `json:"password" binding:"required"`
		Role         string `json:"role"`
		FeishuOpenID string `json:"feishuOpenId"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请填写用户名和密码")
		return
	}
	res, err := h.authSvc.CreateUser(req.Username, req.DisplayName, req.Password, req.Role, req.FeishuOpenID)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) updateUser(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效 ID")
		return
	}
	var req struct {
		DisplayName  *string `json:"displayName"`
		Role         *string `json:"role"`
		FeishuOpenID *string `json:"feishuOpenId"`
		Enabled      *bool   `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "参数格式错误")
		return
	}
	res, err := h.authSvc.UpdateUser(id, req.DisplayName, req.Role, req.FeishuOpenID, req.Enabled)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, res)
}

func (h *AuthHandler) resetUserPassword(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效 ID")
		return
	}
	var req struct {
		NewPassword string `json:"newPassword" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请输入新密码")
		return
	}
	if err := h.authSvc.ResetUserPassword(id, req.NewPassword); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "密码已重置", nil)
}

func (h *AuthHandler) approveUser(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效 ID")
		return
	}
	var req struct {
		Role string `json:"role"`
	}
	_ = c.ShouldBindJSON(&req)
	res, err := h.authSvc.ApproveUser(id, req.Role)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "账号已审批激活", res)
}

func (h *AuthHandler) deleteUser(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		response.BadRequest(c, "无效 ID")
		return
	}
	if err := h.authSvc.DeleteUser(id, middleware.CurrentUsername(c)); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OKMsg(c, "用户已删除", nil)
}
