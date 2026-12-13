package service

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/crypto"
	"gorm.io/gorm"
)

var qrURLRe = regexp.MustCompile(`https?://[^\s"'<>]+`)

type BotService struct {
	db     *gorm.DB
	crypto *crypto.Service
	ccSvc  *CcConnectService
	http   *http.Client

	qrMu    sync.RWMutex
	qrTasks map[string]map[string]any
}

func NewBotService(db *gorm.DB, cryptoSvc *crypto.Service, ccSvc *CcConnectService) *BotService {
	return &BotService{
		db:      db,
		crypto:  cryptoSvc,
		ccSvc:   ccSvc,
		http:    &http.Client{Timeout: 10 * time.Second},
		qrTasks: make(map[string]map[string]any),
	}
}

type BotRoleInput struct {
	RoleKey         string   `json:"roleKey"`
	Name            string   `json:"name"`
	BotType         string   `json:"botType"`
	Description     string   `json:"description"`
	AppID           string   `json:"appId"`
	AppSecret       string   `json:"appSecret"`
	FeishuBotOpenID string   `json:"feishuBotOpenId"`
	AvatarURL       string   `json:"avatarUrl"`
	SystemPrompt    string   `json:"systemPrompt"`
	AgentType       string   `json:"agentType"`
	AgentModel      string   `json:"agentModel"`
	ModelProvider   string   `json:"modelProvider"`
	WorkDir         string   `json:"workDir"`
	Status          string   `json:"status"`
	McpIDs          []uint64 `json:"mcpIds"`
	McpServerIDs    []uint64 `json:"mcpServerIds"`
	SkillIDs        []uint64 `json:"skillIds"`
}

func (s *BotService) ListBots() ([]map[string]any, error) {
	var list []model.BotRole
	if err := s.db.Preload("McpServers").Preload("Skills").Order("id ASC").Find(&list).Error; err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(list))
	for i := range list {
		out = append(out, s.toView(&list[i]))
	}
	return out, nil
}

func (s *BotService) SaveBot(id *uint64, in BotRoleInput) (map[string]any, error) {
	var bot model.BotRole
	if id != nil && *id > 0 {
		if err := s.db.Preload("McpServers").Preload("Skills").First(&bot, *id).Error; err != nil {
			return nil, errors.New("机器人不存在")
		}
	} else {
		if strings.TrimSpace(in.RoleKey) == "" || strings.TrimSpace(in.Name) == "" {
			return nil, errors.New("roleKey 和名称不能为空")
		}
		bot.RoleKey = strings.TrimSpace(in.RoleKey)
	}
	if strings.TrimSpace(in.Name) != "" {
		bot.Name = strings.TrimSpace(in.Name)
	}
	if strings.TrimSpace(in.BotType) != "" {
		bot.BotType = strings.ToUpper(strings.TrimSpace(in.BotType))
	} else if bot.BotType == "" {
		bot.BotType = "WORKER"
	}
	bot.Description = strings.TrimSpace(in.Description)
	if in.AppID != "" {
		bot.AppID = strings.TrimSpace(in.AppID)
	}
	if strings.TrimSpace(in.AppSecret) != "" && !strings.Contains(in.AppSecret, "****") {
		enc, err := s.crypto.Encrypt(strings.TrimSpace(in.AppSecret))
		if err != nil {
			return nil, err
		}
		bot.AppSecretEnc = enc
	}
	if in.FeishuBotOpenID != "" {
		bot.FeishuBotOpenID = strings.TrimSpace(in.FeishuBotOpenID)
	}
	if in.AvatarURL != "" {
		bot.AvatarURL = strings.TrimSpace(in.AvatarURL)
	}
	bot.SystemPrompt = in.SystemPrompt
	at := strings.ToLower(strings.TrimSpace(in.AgentType))
	if at == "codex" {
		bot.AgentType = "codex"
	} else if at != "" || bot.AgentType == "" {
		bot.AgentType = "claudecode"
	}
	bot.AgentModel = strings.TrimSpace(in.AgentModel)
	bot.ModelProvider = strings.TrimSpace(in.ModelProvider)
	if strings.TrimSpace(in.WorkDir) != "" {
		bot.WorkDir = strings.TrimSpace(in.WorkDir)
	}
	if strings.TrimSpace(in.Status) != "" {
		bot.Status = strings.TrimSpace(in.Status)
	} else if bot.Status == "" {
		bot.Status = "CONFIGURED"
	}

	err := s.db.Transaction(func(tx *gorm.DB) error {
		if bot.ID == 0 {
			if err := tx.Create(&bot).Error; err != nil {
				return err
			}
		} else {
			if err := tx.Save(&bot).Error; err != nil {
				return err
			}
		}
		effectiveMcpIDs := in.McpIDs
		if effectiveMcpIDs == nil {
			effectiveMcpIDs = in.McpServerIDs
		}
		if effectiveMcpIDs != nil {
			tx.Where("bot_role_id = ?", bot.ID).Delete(&model.BotRoleMcp{})
			for _, mid := range effectiveMcpIDs {
				tx.Create(&model.BotRoleMcp{BotRoleID: bot.ID, McpServerID: mid})
			}
		}
		if in.SkillIDs != nil {
			tx.Where("bot_role_id = ?", bot.ID).Delete(&model.BotRoleSkill{})
			for _, sid := range in.SkillIDs {
				tx.Create(&model.BotRoleSkill{BotRoleID: bot.ID, SkillID: sid})
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	s.db.Preload("McpServers").Preload("Skills").First(&bot, bot.ID)
	if strings.EqualFold(bot.BotType, "WORKER") {
		_, _ = s.ccSvc.SyncRoleWorkspace(&bot)
	}
	return s.toView(&bot), nil
}

func (s *BotService) DeleteBot(id uint64) error {
	var bot model.BotRole
	hasBot := s.db.First(&bot, id).Error == nil
	err := s.db.Transaction(func(tx *gorm.DB) error {
		tx.Where("bot_role_id = ?", id).Delete(&model.BotRoleMcp{})
		tx.Where("bot_role_id = ?", id).Delete(&model.BotRoleSkill{})
		return tx.Delete(&model.BotRole{}, id).Error
	})
	if err == nil && hasBot && strings.EqualFold(bot.BotType, "WORKER") {
		if _, wErr := s.ccSvc.WriteConfigFile(); wErr == nil {
			s.ccSvc.ReloadOrRestart(true)
		}
	}
	return err
}

func (s *BotService) SyncWorkspace(id uint64) (map[string]any, error) {
	var bot model.BotRole
	if err := s.db.Preload("McpServers").Preload("Skills").First(&bot, id).Error; err != nil {
		return nil, errors.New("机器人不存在")
	}
	return s.ccSvc.SyncRoleWorkspace(&bot)
}

func (s *BotService) SyncAllWorkspacesDetailed(forceRestart bool) (map[string]any, error) {
	var bots []model.BotRole
	if err := s.db.Preload("McpServers").Preload("Skills").Order("id ASC").Find(&bots).Error; err != nil {
		return nil, err
	}
	cnt := 0
	for i := range bots {
		if strings.EqualFold(bots[i].BotType, "WORKER") {
			if _, _, err := s.ccSvc.WriteRoleWorkspaceFiles(&bots[i]); err == nil {
				cnt++
			}
		}
	}
	writeRes, err := s.ccSvc.WriteConfigFile()
	if err != nil {
		return nil, err
	}
	// cc-connect /api/v1/reload only updates settings of already-loaded projects and ignores
	// newly added/removed [[projects]], so bot sync must trigger /api/v1/restart.
	reloaded, reloadDetail := s.ccSvc.ReloadOrRestartWithDetail(true)
	_ = forceRestart
	return map[string]any{
		"syncedBots":        cnt,
		"syncedCount":       cnt,
		"writtenProjects":   writeRes["writtenProjects"],
		"skippedRoles":      writeRes["skippedRoles"],
		"configPath":        writeRes["configPath"],
		"ccConnectReloaded": reloaded,
		"reloadDetail":      reloadDetail,
	}, nil
}

func (s *BotService) SyncAllWorkspaces() (int, error) {
	res, err := s.SyncAllWorkspacesDetailed(false)
	if err != nil {
		return 0, err
	}
	cnt, _ := res["syncedCount"].(int)
	return cnt, nil
}

func (s *BotService) SyncFeishuAvatar(id uint64) (map[string]any, error) {
	var bot model.BotRole
	if err := s.db.First(&bot, id).Error; err != nil {
		return nil, errors.New("机器人不存在")
	}
	if bot.AppID == "" || bot.AppSecretEnc == "" {
		return nil, errors.New("未配置飞书 App ID / App Secret")
	}
	sec, err := s.crypto.Decrypt(bot.AppSecretEnc)
	if err != nil {
		return nil, err
	}
	tokBody, _ := json.Marshal(map[string]string{"app_id": bot.AppID, "app_secret": sec})
	resp, err := s.http.Post("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", "application/json", strings.NewReader(string(tokBody)))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var tok struct {
		Code              int    `json:"code"`
		TenantAccessToken string `json:"tenant_access_token"`
	}
	if json.NewDecoder(resp.Body).Decode(&tok) != nil || tok.Code != 0 {
		return nil, errors.New("获取飞书 tenant_access_token 失败")
	}
	req, _ := http.NewRequest(http.MethodGet, "https://open.feishu.cn/open-apis/bot/v3/info", nil)
	req.Header.Set("Authorization", "Bearer "+tok.TenantAccessToken)
	bResp, err := s.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer bResp.Body.Close()
	var info struct {
		Code int `json:"code"`
		Bot  struct {
			AvatarURL string `json:"avatar_url"`
			OpenID    string `json:"open_id"`
		} `json:"bot"`
	}
	if json.NewDecoder(bResp.Body).Decode(&info) != nil || info.Code != 0 {
		return nil, errors.New("拉取飞书机器人信息失败")
	}
	updates := map[string]any{}
	if info.Bot.AvatarURL != "" {
		updates["avatar_url"] = info.Bot.AvatarURL
	}
	if info.Bot.OpenID != "" {
		updates["feishu_bot_open_id"] = info.Bot.OpenID
	}
	if len(updates) > 0 {
		s.db.Model(&bot).Updates(updates)
	}
	s.db.Preload("McpServers").Preload("Skills").First(&bot, id)
	return s.toView(&bot), nil
}

func (s *BotService) SyncAllFeishuAvatars() map[string]any {
	var bots []model.BotRole
	s.db.Where("app_id <> ''").Find(&bots)
	synced := 0
	failed := 0
	for _, b := range bots {
		if _, err := s.SyncFeishuAvatar(b.ID); err == nil {
			synced++
		} else {
			failed++
		}
	}
	return map[string]any{"syncedCount": synced, "failedCount": failed, "total": len(bots)}
}

func (s *BotService) StartFeishuQrOnboarding(roleKey string) map[string]any {
	rk := strings.TrimSpace(roleKey)
	taskID := generatePrefixedToken("qr_", 8)
	state := map[string]any{
		"taskId":  taskID,
		"roleKey": rk,
		"status":  "STARTING",
		"qrUrl":   "",
		"output":  "",
	}
	s.qrMu.Lock()
	s.qrTasks[taskID] = state
	s.qrMu.Unlock()

	go func() {
		bin := nonEmpty(s.ccSvc.cfg.CcConnect.Binary, "cc-connect")
		cfgPath := s.ccSvc.cfg.CcConnect.ConfigPath
		cmd := exec.Command(bin, "feishu", "new", "--config", cfgPath, "--project", rk)
		stdout, err := cmd.StdoutPipe()
		cmd.Stderr = cmd.Stdout
		if err != nil {
			s.updateQrState(taskID, "FAILED", "", err.Error())
			return
		}
		if err := cmd.Start(); err != nil {
			s.updateQrState(taskID, "FAILED", "", "启动 cc-connect 失败: "+err.Error())
			return
		}
		s.updateQrState(taskID, "WAITING_SCAN", "", "")
		var buf strings.Builder
		qrURL := ""
		scanner := bufio.NewScanner(stdout)
		for scanner.Scan() {
			line := scanner.Text()
			buf.WriteString(line + "\n")
			if qrURL == "" {
				if m := qrURLRe.FindString(line); m != "" {
					qrURL = m
				}
			}
			s.updateQrState(taskID, "WAITING_SCAN", qrURL, buf.String())
		}
		if err := cmd.Wait(); err != nil {
			s.updateQrState(taskID, "FAILED", qrURL, buf.String())
			return
		}
		s.updateQrState(taskID, "COMPLETED", qrURL, buf.String())
	}()

	return s.GetFeishuQrStatus(taskID)
}

func (s *BotService) GetFeishuQrStatus(taskID string) map[string]any {
	s.qrMu.RLock()
	defer s.qrMu.RUnlock()
	if st, ok := s.qrTasks[taskID]; ok {
		cp := make(map[string]any, len(st))
		for k, v := range st {
			cp[k] = v
		}
		return cp
	}
	return map[string]any{"taskId": taskID, "status": "NOT_FOUND"}
}

func (s *BotService) updateQrState(taskID, status, qrURL, output string) {
	s.qrMu.Lock()
	defer s.qrMu.Unlock()
	if st, ok := s.qrTasks[taskID]; ok {
		st["status"] = status
		if qrURL != "" {
			st["qrUrl"] = qrURL
		}
		if output != "" {
			st["output"] = output
		}
	}
}

func (s *BotService) toView(b *model.BotRole) map[string]any {
	mcpIDs := make([]uint64, 0, len(b.McpServers))
	for _, m := range b.McpServers {
		mcpIDs = append(mcpIDs, m.ID)
	}
	skillIDs := make([]uint64, 0, len(b.Skills))
	for _, sk := range b.Skills {
		skillIDs = append(skillIDs, sk.ID)
	}
	mcpServers := b.McpServers
	if mcpServers == nil {
		mcpServers = []model.McpServer{}
	}
	skills := b.Skills
	if skills == nil {
		skills = []model.SkillDefinition{}
	}
	return map[string]any{
		"id":              b.ID,
		"roleKey":         b.RoleKey,
		"name":            b.Name,
		"botType":         b.BotType,
		"description":     b.Description,
		"appId":           b.AppID,
		"appSecretMasked": s.crypto.Mask(b.AppSecretEnc),
		"feishuBotOpenId": b.FeishuBotOpenID,
		"avatarUrl":       b.AvatarURL,
		"systemPrompt":    b.SystemPrompt,
		"agentType":       nonEmpty(b.AgentType, "claudecode"),
		"agentModel":      b.AgentModel,
		"modelProvider":   b.ModelProvider,
		"workDir":         b.WorkDir,
		"status":          b.Status,
		"mcpIds":          mcpIDs,
		"mcpServerIds":    mcpIDs,
		"skillIds":        skillIDs,
		"mcpServers":      mcpServers,
		"skills":          skills,
		"createdAt":       b.CreatedAt,
		"updatedAt":       b.UpdatedAt,
	}
}

func (s *BotService) HandleCcConnectHook(payload map[string]any) map[string]any {
	return map[string]any{
		"received": true,
		"event":    fmt.Sprint(payload["event"]),
	}
}
