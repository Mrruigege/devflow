package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/crypto"
	jwtpkg "github.com/Mrruigege/devflow/backend/internal/pkg/jwt"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

type feishuOAuthState struct {
	Mode        string
	Username    string
	RedirectURI string
	ExpiresAt   time.Time
}

type AuthService struct {
	db     *gorm.DB
	cfg    *config.Config
	crypto *crypto.Service
	jwt    *jwtpkg.Service
	http   *http.Client

	stateMu sync.Mutex
	states  map[string]feishuOAuthState
}

func NewAuthService(db *gorm.DB, cfg *config.Config, cryptoSvc *crypto.Service, jwtSvc *jwtpkg.Service) *AuthService {
	return &AuthService{
		db:     db,
		cfg:    cfg,
		crypto: cryptoSvc,
		jwt:    jwtSvc,
		http:   &http.Client{Timeout: 12 * time.Second},
		states: make(map[string]feishuOAuthState),
	}
}

func (s *AuthService) EnsureDefaultAdmin() error {
	username := strings.TrimSpace(s.cfg.Auth.DefaultAdminUsername)
	if username == "" {
		username = "admin"
	}
	var count int64
	if err := s.db.Model(&model.SysUser{}).Where("username = ?", username).Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	rawPwd := s.cfg.Auth.DefaultAdminPassword
	if rawPwd == "" {
		rawPwd = "admin123"
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(rawPwd), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	h := string(hash)
	dn := "系统管理员"
	u := &model.SysUser{
		Username:        username,
		DisplayName:     &dn,
		PasswordHash:    &h,
		Role:            "ADMIN",
		Enabled:         true,
		Status:          "ACTIVE",
		ThemePreference: "system",
	}
	return s.db.Create(u).Error
}

func (s *AuthService) Login(username, password string) (map[string]any, error) {
	var user model.SysUser
	if err := s.db.Where("username = ?", username).First(&user).Error; err != nil {
		return nil, errors.New("用户名或密码错误")
	}
	if strings.EqualFold(user.Status, "PENDING_APPROVAL") {
		return nil, errors.New("账号正在等待管理员审核激活，请联系管理员")
	}
	if !user.Enabled || strings.EqualFold(user.Status, "DISABLED") {
		return nil, errors.New("账号已被禁用，请联系管理员")
	}
	if user.PasswordHash == nil || strings.TrimSpace(*user.PasswordHash) == "" {
		return nil, errors.New("该账号为飞书快捷登录账号，请使用「飞书登录」")
	}
	if err := bcrypt.CompareHashAndPassword([]byte(*user.PasswordHash), []byte(password)); err != nil {
		return nil, errors.New("用户名或密码错误")
	}
	return s.issueLoginResponse(&user)
}

func (s *AuthService) issueLoginResponse(user *model.SysUser) (map[string]any, error) {
	token, err := s.jwt.Generate(user.Username, user.Role)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"token":             token,
		"id":                user.ID,
		"username":          user.Username,
		"displayName":       derefOr(user.DisplayName, user.Username),
		"avatarUrl":         derefOr(user.AvatarURL, ""),
		"email":             derefOr(user.Email, ""),
		"role":              user.Role,
		"status":            resolveUserStatus(user),
		"feishuOpenId":      derefOr(user.FeishuOpenID, ""),
		"themePreference":   nonEmpty(user.ThemePreference, "system"),
		"defaultTemplateId": user.DefaultTemplateID,
		"expiresIn":         s.cfg.Auth.JWTExpirationSeconds,
	}, nil
}

func (s *AuthService) Logout(ctx context.Context, authHeader string) {
	if !strings.HasPrefix(authHeader, "Bearer ") {
		return
	}
	claims, err := s.jwt.Parse(strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer ")))
	if err != nil || claims.ExpiresAt == nil {
		return
	}
	s.jwt.Blacklist(ctx, claims.ID, claims.ExpiresAt.Time)
}

func (s *AuthService) ChangePassword(username, oldPwd, newPwd string) error {
	var user model.SysUser
	if err := s.db.Where("username = ?", username).First(&user).Error; err != nil {
		return errors.New("用户不存在")
	}
	if user.PasswordHash != nil && *user.PasswordHash != "" {
		if err := bcrypt.CompareHashAndPassword([]byte(*user.PasswordHash), []byte(oldPwd)); err != nil {
			return errors.New("原密码不正确")
		}
	}
	if len(strings.TrimSpace(newPwd)) < 6 {
		return errors.New("新密码长度至少 6 位")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(newPwd), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	h := string(hash)
	return s.db.Model(&user).Update("password_hash", &h).Error
}

func (s *AuthService) GetProfile(username string) (map[string]any, error) {
	var user model.SysUser
	if err := s.db.Where("username = ?", username).First(&user).Error; err != nil {
		return nil, fmt.Errorf("user not found: %s", username)
	}
	m := userToMap(&user)
	var gitCnt int64
	s.db.Model(&model.UserGitAccount{}).Where("user_id = ?", user.ID).Count(&gitCnt)
	m["gitAccountCount"] = gitCnt
	return m, nil
}

func (s *AuthService) UpdateProfile(username string, displayName, feishuOpenID, themePref *string, defaultTplID *uint64, updateDefaultTpl bool) (map[string]any, error) {
	var user model.SysUser
	if err := s.db.Where("username = ?", username).First(&user).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	updates := map[string]any{}
	if displayName != nil && strings.TrimSpace(*displayName) != "" {
		updates["display_name"] = strings.TrimSpace(*displayName)
	}
	if feishuOpenID != nil {
		v := strings.TrimSpace(*feishuOpenID)
		if v == "" {
			updates["feishu_open_id"] = nil
		} else {
			updates["feishu_open_id"] = v
		}
	}
	if themePref != nil && strings.TrimSpace(*themePref) != "" {
		updates["theme_preference"] = strings.TrimSpace(*themePref)
	}
	if updateDefaultTpl {
		updates["default_template_id"] = defaultTplID
	}
	if len(updates) > 0 {
		if err := s.db.Model(&user).Updates(updates).Error; err != nil {
			return nil, err
		}
	}
	return s.GetProfile(username)
}

func (s *AuthService) ListAssignableUsers() ([]map[string]any, error) {
	var users []model.SysUser
	if err := s.db.Where("enabled = ?", true).Order("id ASC").Find(&users).Error; err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(users))
	for i := range users {
		u := &users[i]
		if strings.EqualFold(u.Status, "DISABLED") || strings.EqualFold(u.Status, "PENDING_APPROVAL") {
			continue
		}
		out = append(out, map[string]any{
			"id":           u.ID,
			"username":     u.Username,
			"displayName":  derefOr(u.DisplayName, u.Username),
			"avatarUrl":    derefOr(u.AvatarURL, ""),
			"role":         u.Role,
			"feishuBound":  u.FeishuOpenID != nil && strings.TrimSpace(*u.FeishuOpenID) != "",
			"feishuOpenId": derefOr(u.FeishuOpenID, ""),
		})
	}
	return out, nil
}

// --- User Admin ---

func (s *AuthService) ListAllUsers() ([]map[string]any, error) {
	var users []model.SysUser
	if err := s.db.Order("id ASC").Find(&users).Error; err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(users))
	for i := range users {
		out = append(out, userToMap(&users[i]))
	}
	return out, nil
}

func (s *AuthService) CreateUser(username, displayName, password, role, feishuOpenID string) (map[string]any, error) {
	username = strings.TrimSpace(username)
	if username == "" {
		return nil, errors.New("用户名不能为空")
	}
	var cnt int64
	s.db.Model(&model.SysUser{}).Where("username = ?", username).Count(&cnt)
	if cnt > 0 {
		return nil, errors.New("用户名已存在")
	}
	if len(strings.TrimSpace(password)) < 6 {
		return nil, errors.New("初始密码至少 6 位")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}
	h := string(hash)
	dn := strings.TrimSpace(displayName)
	if dn == "" {
		dn = username
	}
	if role == "" {
		role = "USER"
	}
	var foid *string
	if strings.TrimSpace(feishuOpenID) != "" {
		v := strings.TrimSpace(feishuOpenID)
		foid = &v
	}
	u := &model.SysUser{
		Username:        username,
		DisplayName:     &dn,
		PasswordHash:    &h,
		Role:            strings.ToUpper(role),
		Enabled:         true,
		Status:          "ACTIVE",
		FeishuOpenID:    foid,
		ThemePreference: "system",
	}
	if err := s.db.Create(u).Error; err != nil {
		return nil, err
	}
	return userToMap(u), nil
}

func (s *AuthService) UpdateUser(id uint64, displayName, role, feishuOpenID *string, enabled *bool) (map[string]any, error) {
	var u model.SysUser
	if err := s.db.First(&u, id).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	updates := map[string]any{}
	if displayName != nil {
		updates["display_name"] = strings.TrimSpace(*displayName)
	}
	if role != nil && strings.TrimSpace(*role) != "" {
		updates["role"] = strings.ToUpper(strings.TrimSpace(*role))
	}
	if feishuOpenID != nil {
		v := strings.TrimSpace(*feishuOpenID)
		if v == "" {
			updates["feishu_open_id"] = nil
		} else {
			updates["feishu_open_id"] = v
		}
	}
	if enabled != nil {
		updates["enabled"] = *enabled
		if *enabled {
			updates["status"] = "ACTIVE"
		} else {
			updates["status"] = "DISABLED"
		}
	}
	if len(updates) > 0 {
		if err := s.db.Model(&u).Updates(updates).Error; err != nil {
			return nil, err
		}
	}
	s.db.First(&u, id)
	return userToMap(&u), nil
}

func (s *AuthService) ResetUserPassword(id uint64, newPassword string) error {
	if len(strings.TrimSpace(newPassword)) < 6 {
		return errors.New("密码长度至少 6 位")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	h := string(hash)
	return s.db.Model(&model.SysUser{}).Where("id = ?", id).Update("password_hash", &h).Error
}

func (s *AuthService) ApproveUser(id uint64, role string) (map[string]any, error) {
	var u model.SysUser
	if err := s.db.First(&u, id).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	if role == "" {
		role = u.Role
		if role == "" {
			role = "USER"
		}
	}
	if err := s.db.Model(&u).Updates(map[string]any{
		"enabled": true,
		"status":  "ACTIVE",
		"role":    strings.ToUpper(role),
	}).Error; err != nil {
		return nil, err
	}
	s.db.First(&u, id)
	return userToMap(&u), nil
}

func (s *AuthService) DeleteUser(id uint64, currentUsername string) error {
	var u model.SysUser
	if err := s.db.First(&u, id).Error; err != nil {
		return errors.New("用户不存在")
	}
	if u.Username == currentUsername {
		return errors.New("不能删除当前登录账号")
	}
	return s.db.Delete(&u).Error
}

// --- Personal MCP Access Token ---

func (s *AuthService) GetOrCreateMcpToken(username string) (map[string]any, error) {
	var u model.SysUser
	if err := s.db.Where("username = ?", username).First(&u).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	if u.McpAccessToken == nil || strings.TrimSpace(*u.McpAccessToken) == "" {
		tok := generatePrefixedToken("df_mcp_", 18)
		u.McpAccessToken = &tok
		if err := s.db.Model(&u).Update("mcp_access_token", tok).Error; err != nil {
			return nil, err
		}
	}
	return s.buildMcpTokenResponse(*u.McpAccessToken), nil
}

func (s *AuthService) RotateMcpToken(username string) (map[string]any, error) {
	var u model.SysUser
	if err := s.db.Where("username = ?", username).First(&u).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	tok := generatePrefixedToken("df_mcp_", 18)
	if err := s.db.Model(&u).Update("mcp_access_token", tok).Error; err != nil {
		return nil, err
	}
	return s.buildMcpTokenResponse(tok), nil
}

func (s *AuthService) buildMcpTokenResponse(token string) map[string]any {
	return map[string]any{
		"token":              token,
		"maskedToken":        maskPlainToken(token),
		"serverBaseUrl":      s.cfg.Server.BaseURL,
		"builtinMcpEndpoint": s.cfg.Server.BaseURL + "/mcp",
		"customMcpPrefix":    s.cfg.Server.BaseURL + "/mcp/custom/",
	}
}

// --- Personal Git Accounts ---

func (s *AuthService) ListGitAccounts(username string) ([]map[string]any, error) {
	u, err := s.findUser(username)
	if err != nil {
		return nil, err
	}
	var list []model.UserGitAccount
	if err := s.db.Where("user_id = ?", u.ID).Order("is_default DESC, id DESC").Find(&list).Error; err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(list))
	for i := range list {
		out = append(out, s.gitAccountToMap(&list[i]))
	}
	return out, nil
}

func (s *AuthService) BindGitAccount(username, provider, serverURL, accountLabel, accessToken string, makeDefault bool) (map[string]any, error) {
	u, err := s.findUser(username)
	if err != nil {
		return nil, err
	}
	provider = strings.ToUpper(strings.TrimSpace(provider))
	if provider == "" {
		provider = "GITHUB"
	}
	serverURL = strings.TrimRight(strings.TrimSpace(serverURL), "/")
	if serverURL == "" {
		switch provider {
		case "GITEE":
			serverURL = "https://gitee.com"
		case "GITLAB":
			serverURL = "https://gitlab.com"
		default:
			serverURL = "https://github.com"
		}
	}
	gitUser, gitName, gitEmail, avatarURL, scopes, err := s.verifyGitTokenRemote(provider, serverURL, accessToken)
	if err != nil {
		return nil, err
	}
	enc, err := s.crypto.Encrypt(strings.TrimSpace(accessToken))
	if err != nil {
		return nil, err
	}
	var existingCnt int64
	s.db.Model(&model.UserGitAccount{}).Where("user_id = ?", u.ID).Count(&existingCnt)
	isDef := makeDefault || existingCnt == 0
	if isDef {
		s.db.Model(&model.UserGitAccount{}).Where("user_id = ?", u.ID).Update("is_default", false)
	}
	now := time.Now()
	label := strings.TrimSpace(accountLabel)
	if label == "" {
		label = provider + " · " + gitUser
	}
	acc := &model.UserGitAccount{
		UserID:         u.ID,
		Provider:       provider,
		ServerURL:      serverURL,
		AccountLabel:   strPtr(label),
		GitUsername:    strPtr(gitUser),
		GitName:        strPtr(gitName),
		GitEmail:       strPtr(gitEmail),
		AvatarURL:      strPtr(avatarURL),
		AccessTokenEnc: enc,
		Scopes:         strPtr(scopes),
		DefaultAccount: isDef,
		Verified:       true,
		LastVerifiedAt: &now,
	}
	if err := s.db.Create(acc).Error; err != nil {
		return nil, err
	}
	return s.gitAccountToMap(acc), nil
}

func (s *AuthService) VerifyGitAccount(username string, id uint64) (map[string]any, error) {
	u, err := s.findUser(username)
	if err != nil {
		return nil, err
	}
	var acc model.UserGitAccount
	if err := s.db.Where("id = ? AND user_id = ?", id, u.ID).First(&acc).Error; err != nil {
		return nil, errors.New("Git 账号不存在")
	}
	plain, err := s.crypto.Decrypt(acc.AccessTokenEnc)
	if err != nil {
		return nil, err
	}
	gitUser, gitName, gitEmail, avatarURL, scopes, err := s.verifyGitTokenRemote(acc.Provider, acc.ServerURL, plain)
	if err != nil {
		s.db.Model(&acc).Update("verified", false)
		return nil, err
	}
	now := time.Now()
	s.db.Model(&acc).Updates(map[string]any{
		"git_username":     gitUser,
		"git_name":         gitName,
		"git_email":        gitEmail,
		"avatar_url":       avatarURL,
		"scopes":           scopes,
		"verified":         true,
		"last_verified_at": now,
	})
	s.db.First(&acc, acc.ID)
	return s.gitAccountToMap(&acc), nil
}

func (s *AuthService) SetDefaultGitAccount(username string, id uint64) (map[string]any, error) {
	u, err := s.findUser(username)
	if err != nil {
		return nil, err
	}
	var acc model.UserGitAccount
	if err := s.db.Where("id = ? AND user_id = ?", id, u.ID).First(&acc).Error; err != nil {
		return nil, errors.New("Git 账号不存在")
	}
	s.db.Model(&model.UserGitAccount{}).Where("user_id = ?", u.ID).Update("is_default", false)
	s.db.Model(&acc).Update("is_default", true)
	acc.DefaultAccount = true
	return s.gitAccountToMap(&acc), nil
}

func (s *AuthService) DeleteGitAccount(username string, id uint64) error {
	u, err := s.findUser(username)
	if err != nil {
		return err
	}
	return s.db.Where("id = ? AND user_id = ?", id, u.ID).Delete(&model.UserGitAccount{}).Error
}

func (s *AuthService) verifyGitTokenRemote(provider, serverURL, token string) (gitUser, gitName, gitEmail, avatarURL, scopes string, err error) {
	var apiURL string
	var req *http.Request
	switch strings.ToUpper(provider) {
	case "GITHUB":
		if strings.EqualFold(serverURL, "https://github.com") {
			apiURL = "https://api.github.com/user"
		} else {
			apiURL = serverURL + "/api/v3/user"
		}
		req, _ = http.NewRequest(http.MethodGet, apiURL, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Accept", "application/vnd.github+json")
	case "GITEE":
		apiURL = serverURL + "/api/v5/user?access_token=" + url.QueryEscape(token)
		req, _ = http.NewRequest(http.MethodGet, apiURL, nil)
	default:
		apiURL = serverURL + "/api/v4/user"
		req, _ = http.NewRequest(http.MethodGet, apiURL, nil)
		req.Header.Set("PRIVATE-TOKEN", token)
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return "", "", "", "", "", fmt.Errorf("连接 %s 失败: %w", provider, err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", "", "", "", "", fmt.Errorf("%s Token 校验失败 (HTTP %d)", provider, resp.StatusCode)
	}
	var m map[string]any
	if err := json.Unmarshal(body, &m); err != nil {
		return "", "", "", "", "", err
	}
	gitUser = firstStr(m, "login", "username")
	gitName = firstStr(m, "name", "login", "username")
	gitEmail = firstStr(m, "email")
	avatarURL = firstStr(m, "avatar_url")
	scopes = resp.Header.Get("X-OAuth-Scopes")
	return gitUser, gitName, gitEmail, avatarURL, scopes, nil
}

// --- Personal Workbench ---

func (s *AuthService) GetWorkbench(username string) (map[string]any, error) {
	u, err := s.findUser(username)
	if err != nil {
		return nil, err
	}
	var runs []model.RequirementRun
	s.db.Order("id DESC").Find(&runs)

	var projects []model.DevProject
	s.db.Find(&projects)
	projNames := map[uint64]string{}
	projCodes := map[uint64]string{}
	for _, p := range projects {
		projNames[p.ID] = p.Name
		projCodes[p.ID] = p.Code
	}

	var templates []model.PipelineTemplate
	s.db.Preload("Stages").Find(&templates)
	stageNames := buildStageNameMap(templates)

	myCreated := make([]map[string]any, 0)
	myPending := make([]map[string]any, 0)
	var activeCount, doneCount int

	for _, r := range runs {
		isMine := r.CreatedBy == u.Username || (r.OwnerUserID != nil && *r.OwnerUserID == u.ID)
		row := map[string]any{
			"id":              r.ID,
			"runCode":         r.RunCode,
			"projectId":       r.ProjectID,
			"projectName":     projNames[r.ProjectID],
			"projectCode":     projCodes[r.ProjectID],
			"title":           r.Title,
			"status":          r.Status,
			"currentStageKey": r.CurrentStageKey,
			"stageName":       resolveStageDisplayName(&r, stageNames),
			"gitBranch":       r.GitBranch,
			"createdBy":       r.CreatedBy,
			"createdAt":       r.CreatedAt,
			"updatedAt":       r.UpdatedAt,
		}
		if isMine {
			myCreated = append(myCreated, row)
			if r.Status == "COMPLETED" {
				doneCount++
			} else if r.Status != "TERMINATED" {
				activeCount++
			}
		}
		if r.Status == "WAITING_APPROVAL" || r.Status == "PENDING_LAUNCH" || r.Status == "GROUP_READY" {
			if isMine || strings.EqualFold(u.Role, "ADMIN") {
				myPending = append(myPending, row)
			}
		}
	}

	var gitCount int64
	s.db.Model(&model.UserGitAccount{}).Where("user_id = ?", u.ID).Count(&gitCount)

	return map[string]any{
		"summary": map[string]any{
			"pendingApprovalCount": len(myPending),
			"myActiveRuns":         activeCount,
			"myCompletedRuns":      doneCount,
			"gitAccountCount":      gitCount,
		},
		"pendingApprovalRuns": myPending,
		"pendingRuns":         myPending,
		"myRuns":              myCreated,
	}, nil
}

// --- Feishu OAuth ---

func (s *AuthService) resolveFeishuApp() (appID, appSecret string) {
	var bot model.BotRole
	if err := s.db.Where("bot_type = ? AND app_id <> ''", "ORCHESTRATOR").First(&bot).Error; err == nil {
		sec, _ := s.crypto.Decrypt(bot.AppSecretEnc)
		return bot.AppID, sec
	}
	if err := s.db.Where("app_id <> ''").Order("id ASC").First(&bot).Error; err == nil {
		sec, _ := s.crypto.Decrypt(bot.AppSecretEnc)
		return bot.AppID, sec
	}
	return "", ""
}

func (s *AuthService) GetFeishuOAuthStatus() map[string]any {
	appID, appSecret := s.resolveFeishuApp()
	configured := appID != "" && appSecret != ""
	return map[string]any{
		"enabled":     configured,
		"configured":  configured,
		"appId":       appID,
		"callbackUrl": s.cfg.Server.BaseURL,
	}
}

func (s *AuthService) CreateFeishuAuthorizeURL(redirectURI, mode, username string) (map[string]any, error) {
	appID, appSecret := s.resolveFeishuApp()
	if appID == "" || appSecret == "" {
		return nil, errors.New("尚未在机器人中心配置飞书应用的 App ID / App Secret")
	}
	state := generatePrefixedToken("fs_", 12)
	s.stateMu.Lock()
	s.states[state] = feishuOAuthState{
		Mode:        mode,
		Username:    username,
		RedirectURI: redirectURI,
		ExpiresAt:   time.Now().Add(10 * time.Minute),
	}
	s.stateMu.Unlock()

	authURL := fmt.Sprintf("https://open.feishu.cn/open-apis/authen/v1/authorize?app_id=%s&redirect_uri=%s&state=%s",
		url.QueryEscape(appID), url.QueryEscape(redirectURI), url.QueryEscape(state))
	return map[string]any{
		"authorizeUrl": authURL,
		"state":        state,
	}, nil
}

func (s *AuthService) HandleFeishuLoginCallback(code, state string) (map[string]any, error) {
	if _, err := s.consumeState(state, "LOGIN"); err != nil {
		return nil, err
	}
	info, err := s.exchangeFeishuUserInfo(code)
	if err != nil {
		return nil, err
	}
	openID := info["open_id"]
	if openID == "" {
		return nil, errors.New("飞书未返回有效的 open_id")
	}
	var user model.SysUser
	if err := s.db.Where("feishu_open_id = ?", openID).First(&user).Error; err == nil {
		if strings.EqualFold(user.Status, "PENDING_APPROVAL") {
			return nil, errors.New("账号正在等待管理员审核激活")
		}
		if !user.Enabled {
			return nil, errors.New("账号已被禁用")
		}
		updates := map[string]any{}
		if info["name"] != "" {
			updates["display_name"] = info["name"]
		}
		if info["avatar_url"] != "" {
			updates["avatar_url"] = info["avatar_url"]
		}
		if len(updates) > 0 {
			s.db.Model(&user).Updates(updates)
			s.db.First(&user, user.ID)
		}
		return s.issueLoginResponse(&user)
	}

	// Auto-create user for Feishu SSO
	uname := "feishu_" + openID
	if len(uname) > 60 {
		uname = uname[:60]
	}
	dn := nonEmpty(info["name"], uname)
	u := &model.SysUser{
		Username:        uname,
		DisplayName:     &dn,
		AvatarURL:       strPtr(info["avatar_url"]),
		Email:           strPtr(info["email"]),
		Role:            "USER",
		Enabled:         true,
		Status:          "ACTIVE",
		FeishuOpenID:    &openID,
		FeishuUnionID:   strPtr(info["union_id"]),
		ThemePreference: "system",
	}
	if err := s.db.Create(u).Error; err != nil {
		return nil, err
	}
	return s.issueLoginResponse(u)
}

func (s *AuthService) HandleFeishuBindCallback(username, code, state string) (map[string]any, error) {
	if _, err := s.consumeState(state, "BIND"); err != nil {
		return nil, err
	}
	info, err := s.exchangeFeishuUserInfo(code)
	if err != nil {
		return nil, err
	}
	openID := info["open_id"]
	if openID == "" {
		return nil, errors.New("飞书未返回 open_id")
	}
	u, err := s.findUser(username)
	if err != nil {
		return nil, err
	}
	updates := map[string]any{
		"feishu_open_id": openID,
	}
	if info["union_id"] != "" {
		updates["feishu_union_id"] = info["union_id"]
	}
	if info["avatar_url"] != "" {
		updates["avatar_url"] = info["avatar_url"]
	}
	if err := s.db.Model(u).Updates(updates).Error; err != nil {
		return nil, err
	}
	return s.GetProfile(username)
}

func (s *AuthService) UnbindFeishu(username string) error {
	return s.db.Model(&model.SysUser{}).Where("username = ?", username).Updates(map[string]any{
		"feishu_open_id":  nil,
		"feishu_union_id": nil,
	}).Error
}

func (s *AuthService) consumeState(state, expectedMode string) (feishuOAuthState, error) {
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	st, ok := s.states[state]
	if !ok || time.Now().After(st.ExpiresAt) {
		return feishuOAuthState{}, errors.New("飞书授权 state 无效或已过期，请重新登录")
	}
	if expectedMode != "" && st.Mode != expectedMode {
		return feishuOAuthState{}, errors.New("飞书授权模式不匹配")
	}
	delete(s.states, state)
	return st, nil
}

func (s *AuthService) exchangeFeishuUserInfo(code string) (map[string]string, error) {
	appID, appSecret := s.resolveFeishuApp()
	if appID == "" || appSecret == "" {
		return nil, errors.New("未配置飞书应用凭证")
	}
	// 1. Get app_access_token
	tokBody, _ := json.Marshal(map[string]string{"app_id": appID, "app_secret": appSecret})
	tokResp, err := s.http.Post("https://open.feishu.cn/open-apis/auth/v3/app_access_token/internal", "application/json", strings.NewReader(string(tokBody)))
	if err != nil {
		return nil, err
	}
	defer tokResp.Body.Close()
	var tokJSON struct {
		Code           int    `json:"code"`
		Msg            string `json:"msg"`
		AppAccessToken string `json:"app_access_token"`
	}
	if err := json.NewDecoder(tokResp.Body).Decode(&tokJSON); err != nil || tokJSON.Code != 0 {
		return nil, fmt.Errorf("获取飞书 app_access_token 失败: %s", tokJSON.Msg)
	}

	// 2. Exchange code for user access token & profile
	exBody, _ := json.Marshal(map[string]string{"grant_type": "authorization_code", "code": code})
	req, _ := http.NewRequest(http.MethodPost, "https://open.feishu.cn/open-apis/authen/v1/oidc/access_token", strings.NewReader(string(exBody)))
	req.Header.Set("Authorization", "Bearer "+tokJSON.AppAccessToken)
	req.Header.Set("Content-Type", "application/json")
	exResp, err := s.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer exResp.Body.Close()
	var exJSON struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
		Data struct {
			AccessToken string `json:"access_token"`
		} `json:"data"`
	}
	if err := json.NewDecoder(exResp.Body).Decode(&exJSON); err != nil || exJSON.Code != 0 {
		return nil, fmt.Errorf("飞书换取用户凭证失败: %s", exJSON.Msg)
	}

	uReq, _ := http.NewRequest(http.MethodGet, "https://open.feishu.cn/open-apis/authen/v1/user_info", nil)
	uReq.Header.Set("Authorization", "Bearer "+exJSON.Data.AccessToken)
	uResp, err := s.http.Do(uReq)
	if err != nil {
		return nil, err
	}
	defer uResp.Body.Close()
	var uJSON struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
		Data struct {
			OpenID    string `json:"open_id"`
			UnionID   string `json:"union_id"`
			Name      string `json:"name"`
			AvatarURL string `json:"avatar_url"`
			Email     string `json:"email"`
		} `json:"data"`
	}
	if err := json.NewDecoder(uResp.Body).Decode(&uJSON); err != nil || uJSON.Code != 0 {
		return nil, fmt.Errorf("获取飞书用户信息失败: %s", uJSON.Msg)
	}
	return map[string]string{
		"open_id":    uJSON.Data.OpenID,
		"union_id":   uJSON.Data.UnionID,
		"name":       uJSON.Data.Name,
		"avatar_url": uJSON.Data.AvatarURL,
		"email":      uJSON.Data.Email,
	}, nil
}

// --- Helpers ---

func (s *AuthService) findUser(username string) (*model.SysUser, error) {
	var u model.SysUser
	if err := s.db.Where("username = ?", username).First(&u).Error; err != nil {
		return nil, errors.New("用户不存在")
	}
	return &u, nil
}

func (s *AuthService) gitAccountToMap(a *model.UserGitAccount) map[string]any {
	return map[string]any{
		"id":             a.ID,
		"provider":       a.Provider,
		"serverUrl":      a.ServerURL,
		"accountLabel":   derefOr(a.AccountLabel, ""),
		"gitUsername":    derefOr(a.GitUsername, ""),
		"gitName":        derefOr(a.GitName, ""),
		"gitEmail":       derefOr(a.GitEmail, ""),
		"avatarUrl":      derefOr(a.AvatarURL, ""),
		"maskedToken":    s.crypto.Mask(a.AccessTokenEnc),
		"scopes":         derefOr(a.Scopes, ""),
		"defaultAccount": a.DefaultAccount,
		"verified":       a.Verified,
		"lastVerifiedAt": a.LastVerifiedAt,
		"createdAt":      a.CreatedAt,
	}
}

func userToMap(u *model.SysUser) map[string]any {
	return map[string]any{
		"id":                u.ID,
		"username":          u.Username,
		"displayName":       derefOr(u.DisplayName, u.Username),
		"avatarUrl":         derefOr(u.AvatarURL, ""),
		"email":             derefOr(u.Email, ""),
		"role":              u.Role,
		"enabled":           u.Enabled,
		"status":            resolveUserStatus(u),
		"feishuOpenId":      derefOr(u.FeishuOpenID, ""),
		"feishuUnionId":     derefOr(u.FeishuUnionID, ""),
		"hasPassword":       u.PasswordHash != nil && strings.TrimSpace(*u.PasswordHash) != "",
		"themePreference":   nonEmpty(u.ThemePreference, "system"),
		"defaultTemplateId": u.DefaultTemplateID,
		"createdAt":         u.CreatedAt,
	}
}

func resolveUserStatus(u *model.SysUser) string {
	if strings.TrimSpace(u.Status) != "" {
		return u.Status
	}
	if u.Enabled {
		return "ACTIVE"
	}
	return "DISABLED"
}

func derefOr(p *string, fallback string) string {
	if p == nil || *p == "" {
		return fallback
	}
	return *p
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func nonEmpty(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return v
}

func firstStr(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok && v != nil {
			if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
				return strings.TrimSpace(s)
			}
		}
	}
	return ""
}

func generatePrefixedToken(prefix string, numBytes int) string {
	b := make([]byte, numBytes)
	_, _ = rand.Read(b)
	return prefix + hex.EncodeToString(b)
}

func maskPlainToken(tok string) string {
	if len(tok) <= 10 {
		return "******"
	}
	return tok[:10] + "****" + tok[len(tok)-4:]
}

func buildStageNameMap(templates []model.PipelineTemplate) map[string]string {
	m := make(map[string]string)
	for _, tpl := range templates {
		for _, st := range tpl.Stages {
			if st.StageKey != "" && st.Name != "" {
				m[fmt.Sprintf("%d:%s", tpl.ID, st.StageKey)] = st.Name
				if _, exists := m[st.StageKey]; !exists {
					m[st.StageKey] = st.Name
				}
			}
		}
	}
	return m
}

func resolveStageDisplayName(run *model.RequirementRun, stageMap map[string]string) string {
	switch run.Status {
	case "PENDING_LAUNCH":
		return "待拉群"
	case "GROUP_READY":
		return "已建群·待启动"
	case "COMPLETED":
		return "已完成"
	case "TERMINATED":
		return "已终止"
	}
	if run.CurrentStageKey == "" {
		return "-"
	}
	if v, ok := stageMap[fmt.Sprintf("%d:%s", run.TemplateID, run.CurrentStageKey)]; ok {
		return v
	}
	if v, ok := stageMap[run.CurrentStageKey]; ok {
		return v
	}
	return run.CurrentStageKey
}
