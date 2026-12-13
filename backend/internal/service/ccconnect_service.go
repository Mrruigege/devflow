package service

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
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

func (s *CcConnectService) effectiveManagementToken() string {
	if tok := strings.TrimSpace(s.cfg.CcConnect.ManagementToken); tok != "" {
		return tok
	}
	if tok := readTomlSectionString(s.cfg.CcConnect.ConfigPath, "management", "token"); tok != "" {
		return tok
	}
	return nonEmpty(strings.TrimSpace(s.cfg.CcConnect.HookSecret), "devflow-cc-connect-mgmt-token")
}

func (s *CcConnectService) effectiveWebhookToken() string {
	if tok := strings.TrimSpace(s.cfg.CcConnect.HookSecret); tok != "" {
		return tok
	}
	if tok := readTomlSectionString(s.cfg.CcConnect.ConfigPath, "webhook", "token"); tok != "" {
		return tok
	}
	return ""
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
	if tok := s.effectiveManagementToken(); tok != "" {
		statusReq.Header.Set("Authorization", "Bearer "+tok)
		projReq.Header.Set("Authorization", "Bearer "+tok)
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
	} else {
		res["error"] = fmt.Sprintf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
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
	ok, _ := s.ReloadOrRestartWithDetail(force)
	return ok
}

// ReloadOrRestartWithDetail triggers cc-connect restart (required for adding/removing [[projects]] or changing credentials)
// or hot reload, returning whether it succeeded and a diagnostic detail string.
func (s *CcConnectService) ReloadOrRestartWithDetail(force bool) (bool, string) {
	mgmt := strings.TrimRight(s.cfg.CcConnect.ManagementURL, "/")
	var lastErr string
	if mgmt != "" {
		endpoints := []string{mgmt + "/api/v1/reload", mgmt + "/api/v1/restart"}
		if force {
			endpoints = []string{mgmt + "/api/v1/restart", mgmt + "/api/v1/reload"}
		}
		tok := s.effectiveManagementToken()
		for _, endpoint := range endpoints {
			req, _ := http.NewRequest(http.MethodPost, endpoint, strings.NewReader("{}"))
			req.Header.Set("Content-Type", "application/json")
			if tok != "" {
				req.Header.Set("Authorization", "Bearer "+tok)
			}
			resp, err := s.http.Do(req)
			if err != nil {
				lastErr = fmt.Sprintf("%s: %v", endpoint, err)
				continue
			}
			body, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				action := "reloaded"
				if strings.HasSuffix(endpoint, "/restart") {
					action = "restarted"
				}
				log.Printf("[cc-connect] %s via %s", action, endpoint)
				return true, action
			}
			lastErr = fmt.Sprintf("%s HTTP %d: %s", endpoint, resp.StatusCode, strings.TrimSpace(string(body)))
		}
	}
	if exec.Command("pkill", "-HUP", "cc-connect").Run() == nil {
		log.Printf("[cc-connect] sent SIGHUP via pkill")
		return true, "sighup"
	}
	if lastErr != "" {
		log.Printf("[cc-connect] reload/restart failed: %s", lastErr)
	}
	return false, lastErr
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
	if tok := s.effectiveWebhookToken(); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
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

// ReadConfigPreview returns the generated config.toml preview (with secrets masked) and target path.
func (s *CcConnectService) ReadConfigPreview() (string, string) {
	p := s.cfg.CcConnect.ConfigPath
	content, _, _, err := s.BuildConfigTOML(true)
	if err != nil {
		if raw, rErr := os.ReadFile(p); rErr == nil {
			return string(raw), p
		}
		return "# 生成配置预览失败: " + err.Error(), p
	}
	return content, p
}

// resolveRoleWorkDir returns (localDir written by DevFlow backend, ccConnectDir written into config.toml).
func (s *CcConnectService) resolveRoleWorkDir(role *model.BotRole) (string, string) {
	explicit := strings.TrimSpace(role.WorkDir)
	// Ignore stale macOS/Windows paths migrated via DB onto a Linux server.
	if explicit != "" && isStaleCrossOSPath(explicit) {
		log.Printf("[cc-connect] ignoring stale cross-OS work_dir %q for role=%s; using workspace base_dir", explicit, role.RoleKey)
		explicit = ""
	}
	localDir := explicit
	if localDir == "" {
		localDir = filepath.Join(s.cfg.Workspace.BaseDir, "roles", role.RoleKey)
	}
	hostBase := strings.TrimSpace(s.cfg.CcConnect.WorkspaceBaseDir)
	if hostBase == "" {
		return localDir, localDir
	}
	if explicit == "" {
		return localDir, filepath.Join(hostBase, "roles", role.RoleKey)
	}
	localBase := filepath.Clean(s.cfg.Workspace.BaseDir)
	cleanExplicit := filepath.Clean(explicit)
	if rel, err := filepath.Rel(localBase, cleanExplicit); err == nil && !strings.HasPrefix(rel, "..") {
		return localDir, filepath.Join(hostBase, rel)
	}
	return localDir, localDir
}

func isStaleCrossOSPath(p string) bool {
	if runtime.GOOS == "linux" && strings.HasPrefix(p, "/Users/") {
		return true
	}
	if runtime.GOOS != "windows" && len(p) >= 3 && p[1] == ':' && (p[2] == '\\' || p[2] == '/') {
		return true
	}
	return false
}

// BuildConfigTOML renders the full cc-connect config.toml from global settings and WORKER bots in DB.
func (s *CcConnectService) BuildConfigTOML(maskSecrets bool) (string, int, []string, error) {
	settings := map[string]string{}
	if s.settingsSvc != nil {
		if m, err := s.settingsSvc.GetSettingsMap(); err == nil {
			settings = m
		}
	}
	getStr := func(key, fallback string) string {
		if v, ok := settings[key]; ok {
			return strings.TrimSpace(v)
		}
		return fallback
	}
	getNonEmpty := func(key, fallback string) string {
		if v := getStr(key, ""); v != "" {
			return v
		}
		return fallback
	}
	getBool := func(key string, fallback bool) bool {
		v := strings.ToLower(getStr(key, ""))
		if v == "" {
			return fallback
		}
		return v == "true" || v == "1" || v == "yes"
	}
	getInt := func(key string, fallback int) int {
		v := getStr(key, "")
		if v == "" {
			return fallback
		}
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			return n
		}
		return fallback
	}
	getFloat := func(key string, fallback float64) float64 {
		v := getStr(key, "")
		if v == "" {
			return fallback
		}
		if f, err := strconv.ParseFloat(v, 64); err == nil && f >= 0 {
			return f
		}
		return fallback
	}
	maskVal := func(v string) string {
		if !maskSecrets || v == "" {
			return v
		}
		if len(v) <= 6 {
			return "******"
		}
		return v[:3] + "****" + v[len(v)-3:]
	}

	var sb strings.Builder
	sb.WriteString("# Auto-generated by DevFlow — managed via DevFlow Web Console\n")
	sb.WriteString("# Do not edit manually; changes will be overwritten on next bot sync.\n\n")

	lang := strings.ToLower(getNonEmpty("output_language", "zh"))
	if lang != "en" {
		lang = "zh"
	}
	sb.WriteString(fmt.Sprintf("language = %s\n", strconv.Quote(lang)))
	if sh := getStr("cc_shell", ""); sh != "" {
		sb.WriteString(fmt.Sprintf("shell = %s\n", strconv.Quote(sh)))
	}
	if shp := getStr("cc_shell_profile", ""); shp != "" {
		sb.WriteString(fmt.Sprintf("shell_profile = %s\n", strconv.Quote(shp)))
	}
	sb.WriteString(fmt.Sprintf("attachment_send = %s\n", strconv.Quote(getNonEmpty("cc_attachment_send", "on"))))
	sb.WriteString(fmt.Sprintf("max_attachment_size_mb = %d\n", getInt("cc_max_attachment_size_mb", 50)))
	sb.WriteString(fmt.Sprintf("idle_timeout_mins = %d\n", getInt("cc_idle_timeout_mins", 120)))
	sb.WriteString(fmt.Sprintf("max_turn_time_mins = %d\n", getInt("cc_max_turn_time_mins", 0)))
	sb.WriteString(fmt.Sprintf("busy_timeout_mins = %d\n", getInt("cc_busy_timeout_mins", 2)))

	sb.WriteString("\n[log]\n")
	sb.WriteString(fmt.Sprintf("level = %s\n", strconv.Quote(getNonEmpty("cc_log_level", "info"))))

	sb.WriteString("\n[display]\n")
	sb.WriteString(fmt.Sprintf("mode = %s\n", strconv.Quote(getNonEmpty("cc_display_mode", "full"))))
	sb.WriteString(fmt.Sprintf("card_mode = %s\n", strconv.Quote(getNonEmpty("cc_display_card_mode", "legacy"))))
	sb.WriteString(fmt.Sprintf("thinking_messages = %t\n", getBool("cc_display_thinking_messages", true)))
	sb.WriteString(fmt.Sprintf("thinking_max_len = %d\n", getInt("cc_display_thinking_max_len", 500)))
	sb.WriteString(fmt.Sprintf("tool_messages = %t\n", getBool("cc_display_tool_messages", false)))
	sb.WriteString(fmt.Sprintf("tool_max_len = %d\n", getInt("cc_display_tool_max_len", 500)))
	sb.WriteString(fmt.Sprintf("hide_agent_footer = %t\n", getBool("cc_display_hide_agent_footer", true)))
	sb.WriteString(fmt.Sprintf("reply_footer = %t\n", getBool("cc_display_reply_footer", true)))
	sb.WriteString(fmt.Sprintf("show_context_indicator = %t\n", getBool("cc_display_show_context_indicator", false)))
	sb.WriteString(fmt.Sprintf("history_max_len = %d\n", getInt("cc_display_history_max_len", 1000)))

	sb.WriteString("\n[stream_preview]\n")
	sb.WriteString(fmt.Sprintf("enabled = %t\n", getBool("cc_stream_preview_enabled", true)))
	sb.WriteString(fmt.Sprintf("interval_ms = %d\n", getInt("cc_stream_preview_interval_ms", 1500)))
	sb.WriteString(fmt.Sprintf("min_delta_chars = %d\n", getInt("cc_stream_preview_min_delta_chars", 30)))
	sb.WriteString(fmt.Sprintf("max_chars = %d\n", getInt("cc_stream_preview_max_chars", 2000)))

	sb.WriteString("\n[instant_reply]\n")
	sb.WriteString(fmt.Sprintf("enabled = %t\n", getBool("cc_instant_reply_enabled", false)))
	if irc := getStr("cc_instant_reply_content", ""); irc != "" {
		sb.WriteString(fmt.Sprintf("content = %s\n", strconv.Quote(irc)))
	}

	sb.WriteString("\n[rate_limit]\n")
	sb.WriteString(fmt.Sprintf("max_messages = %d\n", getInt("cc_rate_limit_max_messages", 20)))
	sb.WriteString(fmt.Sprintf("window_secs = %d\n", getInt("cc_rate_limit_window_secs", 60)))

	if outFeishu := getFloat("cc_outgoing_feishu_max_per_second", 0); outFeishu > 0 {
		sb.WriteString("\n[outgoing_rate_limit.platforms.feishu]\n")
		sb.WriteString(fmt.Sprintf("max_per_second = %s\n", strconv.FormatFloat(outFeishu, 'f', -1, 64)))
	}

	if hookURL := strings.TrimSpace(s.cfg.CcConnect.WebhookURL); hookURL != "" {
		port, hookPath := parseURLPortAndPath(hookURL, 9111, "/hook")
		sb.WriteString("\n[webhook]\n")
		sb.WriteString("enabled = true\n")
		sb.WriteString(fmt.Sprintf("port = %d\n", port))
		sb.WriteString(fmt.Sprintf("path = %s\n", strconv.Quote(hookPath)))
		if tok := s.effectiveWebhookToken(); tok != "" {
			sb.WriteString(fmt.Sprintf("token = %s\n", strconv.Quote(maskVal(tok))))
		}
	}

	if mgmtURL := strings.TrimSpace(s.cfg.CcConnect.ManagementURL); mgmtURL != "" {
		port, _ := parseURLPortAndPath(mgmtURL, 9820, "")
		sb.WriteString("\n[management]\n")
		sb.WriteString("enabled = true\n")
		sb.WriteString(fmt.Sprintf("port = %d\n", port))
		sb.WriteString(fmt.Sprintf("token = %s\n", strconv.Quote(maskVal(s.effectiveManagementToken()))))
	}

	var bots []model.BotRole
	if err := s.db.Order("id ASC").Find(&bots).Error; err != nil {
		return "", 0, nil, err
	}

	resetOnIdle := getInt("cc_reset_on_idle_mins", 30)
	sessionIdleReap := getInt("cc_agent_session_idle_timeout_mins", 0)
	defaultAgentMode := getNonEmpty("cc_agent_mode", "bypassPermissions")
	defaultAgentModel := getStr("cc_agent_model", "")
	reasoningEffort := getStr("cc_agent_reasoning_effort", "")
	disallowedTools := parseCSVList(getStr("cc_agent_disallowed_tools", ""))

	feishuEnableCard := getBool("cc_feishu_enable_card", true)
	feishuProgressStyle := getNonEmpty("cc_feishu_progress_style", "legacy")
	feishuReplyToTrigger := getBool("cc_feishu_reply_to_trigger", true)
	feishuShareSession := getBool("cc_feishu_share_session_in_channel", false)
	feishuThreadIsolation := getBool("cc_feishu_thread_isolation", false)
	feishuGroupHistory := getBool("cc_feishu_group_chat_history_share", false)
	feishuGroupReplyAll := getBool("cc_feishu_group_reply_all", false)
	feishuAckEmoji := getStr("cc_feishu_ack_emoji", "")
	feishuReactionEmoji := getNonEmpty("cc_feishu_reaction_emoji", "OnIt")
	feishuDoneEmoji := getNonEmpty("cc_feishu_done_emoji", "none")
	feishuResolveMentions := getBool("cc_feishu_resolve_mentions", false)

	writtenProjects := 0
	skippedRoles := make([]string, 0)

	for i := range bots {
		bot := &bots[i]
		if !strings.EqualFold(bot.BotType, "WORKER") {
			continue
		}
		appID := strings.TrimSpace(bot.AppID)
		appSecret := ""
		decryptFailed := false
		if strings.TrimSpace(bot.AppSecretEnc) != "" && s.crypto != nil {
			if dec, err := s.crypto.Decrypt(bot.AppSecretEnc); err == nil {
				appSecret = strings.TrimSpace(dec)
			} else {
				decryptFailed = true
				log.Printf("[cc-connect] decrypt app_secret failed for role=%s: %v", bot.RoleKey, err)
			}
		}
		if appID == "" || appSecret == "" {
			reason := "尚未配置飞书 App ID / App Secret"
			if decryptFailed {
				reason = "App Secret 解密失败（请检查 DEVFLOW_CRYPTO_KEY 或重新保存飞书密钥）"
			}
			skippedRoles = append(skippedRoles, bot.RoleKey+": "+reason)
			sb.WriteString(fmt.Sprintf("\n# [Skipped] %s (%s): %s\n", bot.RoleKey, bot.Name, reason))
			continue
		}

		localWorkDir, ccWorkDir := s.resolveRoleWorkDir(bot)
		if !maskSecrets && strings.TrimSpace(s.cfg.CcConnect.WorkspaceBaseDir) == "" {
			_ = os.MkdirAll(localWorkDir, 0o755)
		}
		agentType := strings.ToLower(strings.TrimSpace(bot.AgentType))
		if agentType != "codex" {
			agentType = "claudecode"
		}

		writtenProjects++
		sb.WriteString("\n[[projects]]\n")
		sb.WriteString(fmt.Sprintf("name = %s\n", strconv.Quote(bot.RoleKey)))
		sb.WriteString(fmt.Sprintf("reset_on_idle_mins = %d\n", resetOnIdle))
		if sessionIdleReap > 0 {
			sb.WriteString(fmt.Sprintf("agent_session_idle_timeout_mins = %d\n", sessionIdleReap))
		}

		sb.WriteString("\n[projects.agent]\n")
		sb.WriteString(fmt.Sprintf("type = %s\n", strconv.Quote(agentType)))

		sb.WriteString("\n[projects.agent.options]\n")
		sb.WriteString(fmt.Sprintf("work_dir = %s\n", strconv.Quote(ccWorkDir)))
		if agentType == "codex" {
			sb.WriteString(fmt.Sprintf("mode = %s\n", strconv.Quote(mapCodexMode(defaultAgentMode))))
			if m := strings.TrimSpace(bot.AgentModel); m != "" {
				sb.WriteString(fmt.Sprintf("model = %s\n", strconv.Quote(m)))
			}
			if reasoningEffort != "" {
				sb.WriteString(fmt.Sprintf("reasoning_effort = %s\n", strconv.Quote(reasoningEffort)))
			}
		} else {
			sb.WriteString(fmt.Sprintf("mode = %s\n", strconv.Quote(defaultAgentMode)))
			effectiveModel := nonEmpty(strings.TrimSpace(bot.AgentModel), defaultAgentModel)
			if effectiveModel != "" {
				sb.WriteString(fmt.Sprintf("model = %s\n", strconv.Quote(effectiveModel)))
			}
			if reasoningEffort != "" {
				sb.WriteString(fmt.Sprintf("reasoning_effort = %s\n", strconv.Quote(reasoningEffort)))
			}
			if len(disallowedTools) > 0 {
				quoted := make([]string, 0, len(disallowedTools))
				for _, t := range disallowedTools {
					quoted = append(quoted, strconv.Quote(t))
				}
				sb.WriteString(fmt.Sprintf("disallowed_tools = [%s]\n", strings.Join(quoted, ", ")))
			}
		}

		sb.WriteString("\n[[projects.platforms]]\n")
		sb.WriteString("type = \"feishu\"\n")

		sb.WriteString("\n[projects.platforms.options]\n")
		sb.WriteString(fmt.Sprintf("app_id = %s\n", strconv.Quote(appID)))
		sb.WriteString(fmt.Sprintf("app_secret = %s\n", strconv.Quote(maskVal(appSecret))))
		sb.WriteString(fmt.Sprintf("enable_feishu_card = %t\n", feishuEnableCard))
		sb.WriteString(fmt.Sprintf("progress_style = %s\n", strconv.Quote(feishuProgressStyle)))
		sb.WriteString(fmt.Sprintf("reply_to_trigger = %t\n", feishuReplyToTrigger))
		sb.WriteString(fmt.Sprintf("share_session_in_channel = %t\n", feishuShareSession))
		sb.WriteString(fmt.Sprintf("thread_isolation = %t\n", feishuThreadIsolation))
		sb.WriteString(fmt.Sprintf("group_chat_history_share = %t\n", feishuGroupHistory))
		sb.WriteString(fmt.Sprintf("group_reply_all = %t\n", feishuGroupReplyAll))
		if feishuAckEmoji != "" {
			sb.WriteString(fmt.Sprintf("ack_emoji = %s\n", strconv.Quote(feishuAckEmoji)))
		}
		sb.WriteString(fmt.Sprintf("reaction_emoji = %s\n", strconv.Quote(feishuReactionEmoji)))
		sb.WriteString(fmt.Sprintf("done_emoji = %s\n", strconv.Quote(feishuDoneEmoji)))
		sb.WriteString(fmt.Sprintf("resolve_mentions = %t\n", feishuResolveMentions))
	}

	return sb.String(), writtenProjects, skippedRoles, nil
}

// WriteConfigFile generates and writes cc-connect's config.toml to s.cfg.CcConnect.ConfigPath.
func (s *CcConnectService) WriteConfigFile() (map[string]any, error) {
	cfgPath := strings.TrimSpace(s.cfg.CcConnect.ConfigPath)
	if cfgPath == "" {
		return nil, fmt.Errorf("cc_connect.config_path 未配置")
	}
	content, writtenProjects, skippedRoles, err := s.BuildConfigTOML(false)
	if err != nil {
		return nil, err
	}
	dir := filepath.Dir(cfgPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("创建 cc-connect 配置目录失败 (%s): %w", dir, err)
	}
	perm := os.FileMode(0o644)
	if info, statErr := os.Stat(cfgPath); statErr == nil {
		perm = info.Mode().Perm()
	}
	// Atomic write via temp file in same directory; fall back to direct write for single-file Docker bind mounts.
	tmpFile, tmpErr := os.CreateTemp(dir, ".config.toml.*.tmp")
	if tmpErr == nil {
		tmpPath := tmpFile.Name()
		_, wErr := tmpFile.WriteString(content)
		cErr := tmpFile.Close()
		if wErr == nil && cErr == nil {
			_ = os.Chmod(tmpPath, perm)
			if rErr := os.Rename(tmpPath, cfgPath); rErr != nil {
				_ = os.Remove(tmpPath)
				if err := os.WriteFile(cfgPath, []byte(content), perm); err != nil {
					return nil, fmt.Errorf("写入 cc-connect 配置文件失败 (%s): %w", cfgPath, err)
				}
			}
		} else {
			_ = os.Remove(tmpPath)
			if err := os.WriteFile(cfgPath, []byte(content), perm); err != nil {
				return nil, fmt.Errorf("写入 cc-connect 配置文件失败 (%s): %w", cfgPath, err)
			}
		}
	} else {
		if err := os.WriteFile(cfgPath, []byte(content), perm); err != nil {
			return nil, fmt.Errorf("写入 cc-connect 配置文件失败 (%s): %w", cfgPath, err)
		}
	}
	log.Printf("[cc-connect] wrote config.toml to %s (writtenProjects=%d, skipped=%d)", cfgPath, writtenProjects, len(skippedRoles))
	return map[string]any{
		"configPath":      cfgPath,
		"writtenProjects": writtenProjects,
		"skippedRoles":    skippedRoles,
	}, nil
}

// WriteRoleWorkspaceFiles generates CLAUDE.md, AGENTS.md, .mcp.json, and .codex/config.toml for one role.
func (s *CcConnectService) WriteRoleWorkspaceFiles(role *model.BotRole) (string, int, error) {
	workDir, _ := s.resolveRoleWorkDir(role)
	if err := os.MkdirAll(workDir, 0o755); err != nil {
		return "", 0, err
	}

	// Build prompt markdown (shared across CLAUDE.md and AGENTS.md)
	var sb strings.Builder
	sb.WriteString(fmt.Sprintf("# %s (%s)\n\n", role.Name, role.RoleKey))
	if s.settingsSvc != nil {
		if langInst := s.settingsSvc.GetSettingValue("language_instruction", ""); langInst != "" {
			sb.WriteString("## 全局语言要求\n\n" + langInst + "\n\n")
		}
		if rules := s.settingsSvc.GetSettingValue("global_bot_rules", ""); rules != "" {
			sb.WriteString("## 全局行为规范\n\n" + rules + "\n\n")
		}
	}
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

	syncedSkillsCount := 0
	for _, sk := range role.Skills {
		if sk.Enabled {
			syncedSkillsCount++
		}
	}
	return workDir, syncedSkillsCount, nil
}

// SyncRoleWorkspace generates CLAUDE.md, AGENTS.md, .mcp.json, .codex/config.toml, updates config.toml, and restarts cc-connect
// (cc-connect /api/v1/reload does not load newly added/removed [[projects]], so /api/v1/restart is required).
func (s *CcConnectService) SyncRoleWorkspace(role *model.BotRole) (map[string]any, error) {
	workDir, syncedSkillsCount, err := s.WriteRoleWorkspaceFiles(role)
	if err != nil {
		return nil, err
	}
	writeRes, writeErr := s.WriteConfigFile()
	reloaded := false
	reloadDetail := ""
	if writeErr == nil {
		reloaded, reloadDetail = s.ReloadOrRestartWithDetail(true)
	}
	out := map[string]any{
		"roleKey":           role.RoleKey,
		"workDir":           workDir,
		"agentType":         nonEmpty(role.AgentType, "claudecode"),
		"synced":            true,
		"syncedSkills":      syncedSkillsCount,
		"configPath":        s.cfg.CcConnect.ConfigPath,
		"ccConnectReloaded": reloaded,
		"reloadDetail":      reloadDetail,
	}
	if writeRes != nil {
		out["writtenProjects"] = writeRes["writtenProjects"]
		out["skippedRoles"] = writeRes["skippedRoles"]
	}
	if writeErr != nil {
		return out, writeErr
	}
	return out, nil
}

func mapCodexMode(claudeMode string) string {
	switch strings.TrimSpace(claudeMode) {
	case "bypassPermissions", "yolo":
		return "yolo"
	case "acceptEdits", "full-auto", "auto":
		return "full-auto"
	case "auto-edit":
		return "auto-edit"
	default:
		return "suggest"
	}
}

func parseCSVList(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if t := strings.TrimSpace(p); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func parseURLPortAndPath(rawURL string, defaultPort int, defaultPath string) (int, string) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return defaultPort, defaultPath
	}
	port := defaultPort
	if pStr := u.Port(); pStr != "" {
		if p, err := strconv.Atoi(pStr); err == nil && p > 0 {
			port = p
		}
	}
	path := strings.TrimSpace(u.Path)
	if path == "" || path == "/" {
		path = defaultPath
	}
	return port, path
}

// readTomlSectionString reads a simple `key = "value"` entry from `[section]` in a TOML file.
func readTomlSectionString(path, section, key string) string {
	if strings.TrimSpace(path) == "" {
		return ""
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	curSection := ""
	for _, line := range strings.Split(string(raw), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		if strings.HasPrefix(trimmed, "[") {
			if idx := strings.Index(trimmed, "]"); idx > 1 {
				hdr := strings.TrimSpace(trimmed[1:idx])
				hdr = strings.Trim(hdr, "[] ")
				curSection = hdr
			}
			continue
		}
		if curSection != section {
			continue
		}
		eq := strings.Index(trimmed, "=")
		if eq <= 0 {
			continue
		}
		k := strings.TrimSpace(trimmed[:eq])
		if k != key {
			continue
		}
		v := strings.TrimSpace(trimmed[eq+1:])
		if unq, err := strconv.Unquote(v); err == nil {
			return strings.TrimSpace(unq)
		}
		// Strip inline comments after quotes if any
		if strings.HasPrefix(v, "\"") {
			if end := strings.Index(v[1:], "\""); end >= 0 {
				return strings.TrimSpace(v[1 : 1+end])
			}
		}
		if strings.HasPrefix(v, "'") {
			if end := strings.Index(v[1:], "'"); end >= 0 {
				return strings.TrimSpace(v[1 : 1+end])
			}
		}
		return strings.TrimSpace(v)
	}
	return ""
}
