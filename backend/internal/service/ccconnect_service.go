package service

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/crypto"
	"gorm.io/gorm"
)

type CcConnectService struct {
	db          *gorm.DB
	cfg         *config.Config
	crypto      *crypto.Service
	settingsSvc *SettingsService
	http        *http.Client
}

func NewCcConnectService(db *gorm.DB, cfg *config.Config, cryptoSvc *crypto.Service, settingsSvc *SettingsService) *CcConnectService {
	return &CcConnectService{
		db:          db,
		cfg:         cfg,
		crypto:      cryptoSvc,
		settingsSvc: settingsSvc,
		http:        &http.Client{Timeout: 8 * time.Second},
	}
}

func (s *CcConnectService) FetchLiveStatus() map[string]any {
	mgmt := strings.TrimRight(s.cfg.CcConnect.ManagementURL, "/")
	loadedProjects := make([]map[string]any, 0)
	res := map[string]any{
		"online":         false,
		"managementUrl":  mgmt,
		"configPath":     s.cfg.CcConnect.ConfigPath,
		"projectsCount":  0,
		"loadedProjects": loadedProjects,
	}
	if mgmt == "" {
		return res
	}
	statusReq, _ := http.NewRequest(http.MethodGet, mgmt+"/api/v1/status", nil)
	projReq, _ := http.NewRequest(http.MethodGet, mgmt+"/api/v1/projects", nil)
	if s.cfg.CcConnect.ManagementToken != "" {
		statusReq.Header.Set("Authorization", "Bearer "+s.cfg.CcConnect.ManagementToken)
		projReq.Header.Set("Authorization", "Bearer "+s.cfg.CcConnect.ManagementToken)
	}
	statusClient := &http.Client{Timeout: 3 * time.Second}
	resp, err := statusClient.Do(statusReq)
	if err != nil {
		res["error"] = err.Error()
		return res
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		var m map[string]any
		if json.Unmarshal(body, &m) == nil {
			res["online"] = true
			data, ok := m["data"].(map[string]any)
			if !ok {
				data = m
			}
			if v, ok := data["version"]; ok {
				res["version"] = fmt.Sprint(v)
			}
			if v, ok := data["uptime_seconds"]; ok {
				res["uptimeSeconds"] = int64(toFloat(v))
			} else if v, ok := data["uptimeSeconds"]; ok {
				res["uptimeSeconds"] = int64(toFloat(v))
			}
			if v, ok := data["projects_count"]; ok {
				res["projectsCount"] = int(toFloat(v))
			} else if v, ok := data["projectsCount"]; ok {
				res["projectsCount"] = int(toFloat(v))
			}
		}
	}

	if pResp, pErr := statusClient.Do(projReq); pErr == nil {
		defer pResp.Body.Close()
		if pResp.StatusCode >= 200 && pResp.StatusCode < 300 {
			pBody, _ := io.ReadAll(pResp.Body)
			var pm map[string]any
			if json.Unmarshal(pBody, &pm) == nil {
				var rawProjects []any
				if data, ok := pm["data"].(map[string]any); ok {
					rawProjects, _ = data["projects"].([]any)
				} else {
					rawProjects, _ = pm["projects"].([]any)
				}
				for _, item := range rawProjects {
					if p, ok := item.(map[string]any); ok {
						loadedProjects = append(loadedProjects, map[string]any{
							"name":          fmt.Sprint(p["name"]),
							"agentType":     nonEmpty(fmt.Sprint(p["agent_type"]), nonEmpty(fmt.Sprint(p["agentType"]), "")),
							"sessionsCount": int(toFloat(p["sessions_count"])),
						})
					}
				}
				res["loadedProjects"] = loadedProjects
				if len(loadedProjects) > 0 && toFloat(res["projectsCount"]) == 0 {
					res["projectsCount"] = len(loadedProjects)
				}
			}
		}
	}
	return res
}

func (s *CcConnectService) ReloadOrRestart(force bool) bool {
	mgmt := strings.TrimRight(s.cfg.CcConnect.ManagementURL, "/")
	if mgmt != "" {
		endpoint := mgmt + "/api/v1/reload"
		if force {
			endpoint = mgmt + "/api/v1/restart"
		}
		req, _ := http.NewRequest(http.MethodPost, endpoint, nil)
		req.Header.Set("Content-Type", "application/json")
		if s.cfg.CcConnect.ManagementToken != "" {
			req.Header.Set("Authorization", "Bearer "+s.cfg.CcConnect.ManagementToken)
		}
		if resp, err := s.http.Do(req); err == nil {
			resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				return true
			}
		}
	}
	if exec.Command("pkill", "-HUP", "cc-connect").Run() == nil {
		return true
	}
	return false
}

func (s *CcConnectService) DispatchPrompt(roleKey, chatID, prompt string) error {
	hookURL := strings.TrimSpace(s.cfg.CcConnect.WebhookURL)
	if hookURL == "" {
		return nil
	}
	sessionKey := "devflow:" + roleKey
	if strings.TrimSpace(chatID) != "" {
		sessionKey = "feishu:" + strings.TrimSpace(chatID)
	}
	payload, _ := json.Marshal(map[string]any{
		"project":     roleKey,
		"session_key": sessionKey,
		"prompt":      prompt,
		"silent":      true,
	})
	req, _ := http.NewRequest(http.MethodPost, hookURL, strings.NewReader(string(payload)))
	req.Header.Set("Content-Type", "application/json")
	if s.cfg.CcConnect.ManagementToken != "" {
		req.Header.Set("Authorization", "Bearer "+s.cfg.CcConnect.ManagementToken)
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		b, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("cc-connect webhook HTTP %d: %s", resp.StatusCode, string(b))
	}
	return nil
}

func (s *CcConnectService) ReadConfigPreview() (string, string) {
	p := s.cfg.CcConnect.ConfigPath
	raw, err := os.ReadFile(p)
	if err != nil {
		return "# 配置文件尚未生成: " + p, p
	}
	return string(raw), p
}

// SyncRoleWorkspace generates CLAUDE.md, AGENTS.md, .mcp.json, .codex/config.toml and updates ~/.cc-connect/config.toml.
func (s *CcConnectService) SyncRoleWorkspace(role *model.BotRole) (map[string]any, error) {
	workDir := strings.TrimSpace(role.WorkDir)
	if workDir == "" {
		workDir = filepath.Join(s.cfg.Workspace.BaseDir, "roles", role.RoleKey)
	}
	if err := os.MkdirAll(workDir, 0o755); err != nil {
		return nil, err
	}

	// Build prompt markdown (shared across CLAUDE.md and AGENTS.md)
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("# %s (%s)\n\n", role.Name, role.RoleKey))
	if role.SystemPrompt != "" {
		sb.WriteString(role.SystemPrompt + "\n\n")
	}
	if len(role.Skills) > 0 {
		sb.WriteString("## 挂载技能规范 (Skills)\n\n")
		for _, sk := range role.Skills {
			if !sk.Enabled {
				continue
			}
			sb.WriteString(fmt.Sprintf("### %s (`%s`)\n%s\n\n", sk.Name, sk.Code, sk.ContentMd))
		}
	}
	var globalMems []model.GlobalMemory
	s.db.Where("pinned = ?", true).Order("updated_at DESC").Find(&globalMems)
	if len(globalMems) > 0 {
		sb.WriteString("## 全局规范与避坑记忆\n\n")
		for _, gm := range globalMems {
			sb.WriteString(fmt.Sprintf("- **%s**: %s\n", gm.Title, gm.Content))
		}
	}

	mdContent := sb.String()
	_ = os.WriteFile(filepath.Join(workDir, "CLAUDE.md"), []byte(mdContent), 0o644)
	_ = os.WriteFile(filepath.Join(workDir, "AGENTS.md"), []byte(mdContent), 0o644)

	// Build .mcp.json for Claude Code
	mcpServersMap := map[string]any{
		"devflow-platform": map[string]any{
			"type": "http",
			"url":  s.cfg.Server.BaseURL + "/mcp",
			"headers": map[string]string{
				"Authorization": "Bearer " + s.cfg.MCP.BearerToken,
			},
		},
	}
	for _, srv := range role.McpServers {
		if !srv.Enabled || srv.Code == "devflow-platform" {
			continue
		}
		if strings.EqualFold(srv.SourceType, "CUSTOM_GATEWAY") {
			mcpServersMap[srv.Code] = map[string]any{
				"type": "http",
				"url":  s.cfg.Server.BaseURL + "/mcp/custom/" + srv.Code,
				"headers": map[string]string{
					"Authorization": "Bearer " + s.cfg.MCP.BearerToken,
				},
			}
		} else {
			var parsed map[string]any
			if json.Unmarshal([]byte(srv.ConfigJSON), &parsed) == nil {
				mcpServersMap[srv.Code] = parsed
			}
		}
	}
	mcpBytes, _ := json.MarshalIndent(map[string]any{"mcpServers": mcpServersMap}, "", "  ")
	_ = os.WriteFile(filepath.Join(workDir, ".mcp.json"), mcpBytes, 0o644)

	// Build .codex/config.toml for Codex CLI
	_ = os.MkdirAll(filepath.Join(workDir, ".codex"), 0o755)
	var codexCfg strings.Builder
	codexCfg.WriteString("# Auto-generated by DevFlow\n")
	if strings.TrimSpace(role.AgentModel) != "" {
		codexCfg.WriteString(fmt.Sprintf("model = %q\n", strings.TrimSpace(role.AgentModel)))
	}
	for name, val := range mcpServersMap {
		if m, ok := val.(map[string]any); ok {
			if u, ok := m["url"].(string); ok && u != "" {
				codexCfg.WriteString(fmt.Sprintf("\n[mcp_servers.%s]\nurl = %q\n", name, u))
				if hdrs, ok := m["headers"].(map[string]string); ok && hdrs["Authorization"] != "" {
					codexCfg.WriteString(fmt.Sprintf("http_headers = { Authorization = %q }\n", hdrs["Authorization"]))
				}
			}
		}
	}
	_ = os.WriteFile(filepath.Join(workDir, ".codex", "config.toml"), []byte(codexCfg.String()), 0o644)

	reloaded := s.ReloadOrRestart(false)
	syncedSkillsCount := 0
	for _, sk := range role.Skills {
		if sk.Enabled {
			syncedSkillsCount++
		}
	}
	return map[string]any{
		"roleKey":           role.RoleKey,
		"workDir":           workDir,
		"agentType":         nonEmpty(role.AgentType, "claudecode"),
		"synced":            true,
		"syncedSkills":      syncedSkillsCount,
		"ccConnectReloaded": reloaded,
	}, nil
}
