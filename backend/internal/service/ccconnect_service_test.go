package service

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/crypto"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func setupCcConnectTest(t *testing.T, mgmtURL string) (*gorm.DB, *config.Config, *crypto.Service, *SettingsService, *CcConnectService, *BotService) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := model.AutoMigrate(db); err != nil {
		t.Fatalf("automigrate: %v", err)
	}

	tmpDir := t.TempDir()
	cfg := config.Default()
	cfg.Workspace.BaseDir = filepath.Join(tmpDir, "workspace")
	cfg.CcConnect.ConfigPath = filepath.Join(tmpDir, "cc-connect", "config.toml")
	cfg.CcConnect.ManagementURL = mgmtURL
	cfg.CcConnect.ManagementToken = "test-mgmt-token"
	cfg.CcConnect.WebhookURL = "http://127.0.0.1:9111/hook"
	cfg.CcConnect.HookSecret = "test-hook-secret"

	cryptoSvc, err := crypto.New(cfg.Crypto.SecretKey)
	if err != nil {
		t.Fatalf("crypto: %v", err)
	}
	settingsSvc := NewSettingsService(db)
	ccSvc := NewCcConnectService(db, cfg, cryptoSvc, settingsSvc)
	botSvc := NewBotService(db, cryptoSvc, ccSvc)
	return db, cfg, cryptoSvc, settingsSvc, ccSvc, botSvc
}

func TestCcConnectSyncWritesConfigTomlAndReloadsOnce(t *testing.T) {
	var restartCalls atomic.Int32
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/restart" && r.Method == http.MethodPost {
			restartCalls.Add(1)
			gotAuth = r.Header.Get("Authorization")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	_, cfg, _, settingsSvc, ccSvc, botSvc := setupCcConnectTest(t, srv.URL)
	cfg.CcConnect.WorkspaceBaseDir = "/host/devflow/workspace"

	// Customize some global settings
	_, _ = settingsSvc.UpsertSetting("output_language", "zh", "GENERAL", "", "admin")
	_, _ = settingsSvc.UpsertSetting("cc_display_card_mode", "rich", "CC_CONNECT", "", "admin")
	_, _ = settingsSvc.UpsertSetting("cc_agent_disallowed_tools", "WebSearch, WebFetch", "CC_CONNECT", "", "admin")
	_, _ = settingsSvc.UpsertSetting("cc_outgoing_feishu_max_per_second", "5", "CC_CONNECT", "", "admin")
	_, _ = settingsSvc.UpsertSetting("global_bot_rules", "- 禁止强制推送", "GENERAL", "", "admin")

	// Create: 1 Claude WORKER with Feishu, 1 Codex WORKER with Feishu, 1 WORKER without Feishu, 1 ORCHESTRATOR
	if _, err := botSvc.SaveBot(nil, BotRoleInput{
		RoleKey:      "dev",
		Name:         "开发工程师",
		BotType:      "WORKER",
		AppID:        "cli_dev_001",
		AppSecret:    "sec_dev_secret_123",
		AgentType:    "claudecode",
		AgentModel:   "claude-sonnet-4-6",
		SystemPrompt: "你是高级后端开发",
	}); err != nil {
		t.Fatalf("save dev bot: %v", err)
	}
	if _, err := botSvc.SaveBot(nil, BotRoleInput{
		RoleKey:   "qa",
		Name:      "测试工程师",
		BotType:   "WORKER",
		AppID:     "cli_qa_002",
		AppSecret: "sec_qa_secret_456",
		AgentType: "codex",
	}); err != nil {
		t.Fatalf("save qa bot: %v", err)
	}
	if _, err := botSvc.SaveBot(nil, BotRoleInput{
		RoleKey: "unbound",
		Name:    "未绑定飞书",
		BotType: "WORKER",
	}); err != nil {
		t.Fatalf("save unbound bot: %v", err)
	}
	if _, err := botSvc.SaveBot(nil, BotRoleInput{
		RoleKey:   "pmo",
		Name:      "流程管家",
		BotType:   "ORCHESTRATOR",
		AppID:     "cli_pmo_003",
		AppSecret: "sec_pmo_secret_789",
	}); err != nil {
		t.Fatalf("save pmo bot: %v", err)
	}

	restartCalls.Store(0)
	res, err := botSvc.SyncAllWorkspacesDetailed(false)
	if err != nil {
		t.Fatalf("SyncAllWorkspacesDetailed failed: %v", err)
	}
	if res["syncedCount"] != 3 {
		t.Fatalf("expected syncedCount=3, got %v", res["syncedCount"])
	}
	if res["writtenProjects"] != 2 {
		t.Fatalf("expected writtenProjects=2, got %v", res["writtenProjects"])
	}
	if res["ccConnectReloaded"] != true {
		t.Fatalf("expected ccConnectReloaded=true, got %v", res["ccConnectReloaded"])
	}
	if res["reloadDetail"] != "restarted" {
		t.Fatalf("expected reloadDetail=restarted, got %v", res["reloadDetail"])
	}
	if restartCalls.Load() != 1 {
		t.Fatalf("expected exactly 1 /api/v1/restart call during SyncAll, got %d", restartCalls.Load())
	}
	if gotAuth != "Bearer test-mgmt-token" {
		t.Fatalf("expected Bearer test-mgmt-token, got %q", gotAuth)
	}

	rawBytes, err := os.ReadFile(cfg.CcConnect.ConfigPath)
	if err != nil {
		t.Fatalf("expected config.toml to be written at %s: %v", cfg.CcConnect.ConfigPath, err)
	}
	toml := string(rawBytes)

	// Verify key sections & project entries
	for _, want := range []string{
		`language = "zh"`,
		`[display]`,
		`card_mode = "rich"`,
		`[outgoing_rate_limit.platforms.feishu]`,
		`max_per_second = 5`,
		`[webhook]`,
		`token = "test-hook-secret"`,
		`[management]`,
		`token = "test-mgmt-token"`,
		`name = "dev"`,
		`type = "claudecode"`,
		`work_dir = "/host/devflow/workspace/roles/dev"`,
		`model = "claude-sonnet-4-6"`,
		`disallowed_tools = ["WebSearch", "WebFetch"]`,
		`app_id = "cli_dev_001"`,
		`app_secret = "sec_dev_secret_123"`,
		`name = "qa"`,
		`type = "codex"`,
		`work_dir = "/host/devflow/workspace/roles/qa"`,
		`mode = "yolo"`,
		`app_id = "cli_qa_002"`,
		`app_secret = "sec_qa_secret_456"`,
	} {
		if !strings.Contains(toml, want) {
			t.Errorf("generated config.toml missing %q\n--- config.toml ---\n%s", want, toml)
		}
	}
	// ORCHESTRATOR & unbound bot must NOT be emitted as [[projects]]
	if strings.Contains(toml, `name = "pmo"`) {
		t.Errorf("ORCHESTRATOR bot should not be emitted in cc-connect config.toml")
	}
	if strings.Contains(toml, `name = "unbound"`) {
		t.Errorf("bot without Feishu credentials should not be emitted as project in cc-connect config.toml")
	}

	// Verify CLAUDE.md includes global_bot_rules
	claudeMd, err := os.ReadFile(filepath.Join(cfg.Workspace.BaseDir, "roles", "dev", "CLAUDE.md"))
	if err != nil {
		t.Fatalf("read CLAUDE.md: %v", err)
	}
	if !strings.Contains(string(claudeMd), "禁止强制推送") {
		t.Errorf("expected CLAUDE.md to contain global_bot_rules, got:\n%s", string(claudeMd))
	}

	// Verify ReadConfigPreview masks secrets
	preview, previewPath := ccSvc.ReadConfigPreview()
	if previewPath != cfg.CcConnect.ConfigPath {
		t.Fatalf("preview path mismatch: %q vs %q", previewPath, cfg.CcConnect.ConfigPath)
	}
	if strings.Contains(preview, "sec_dev_secret_123") || strings.Contains(preview, "test-mgmt-token") {
		t.Errorf("preview must mask secrets, got:\n%s", preview)
	}
	if !strings.Contains(preview, `name = "dev"`) {
		t.Errorf("preview should contain project dev, got:\n%s", preview)
	}
}

func TestCcConnectPreservesExistingManagementToken(t *testing.T) {
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	_, cfg, _, _, ccSvc, _ := setupCcConnectTest(t, srv.URL)
	cfg.CcConnect.ManagementToken = ""

	if err := os.MkdirAll(filepath.Dir(cfg.CcConnect.ConfigPath), 0o755); err != nil {
		t.Fatal(err)
	}
	existing := "[management]\nenabled = true\nport = 9820\ntoken = \"existing-disk-token\"\n"
	if err := os.WriteFile(cfg.CcConnect.ConfigPath, []byte(existing), 0o644); err != nil {
		t.Fatal(err)
	}

	if _, err := ccSvc.WriteConfigFile(); err != nil {
		t.Fatalf("WriteConfigFile: %v", err)
	}
	raw, _ := os.ReadFile(cfg.CcConnect.ConfigPath)
	if !strings.Contains(string(raw), `token = "existing-disk-token"`) {
		t.Fatalf("expected existing management token to be preserved, got:\n%s", string(raw))
	}
	if !ccSvc.ReloadOrRestart(false) {
		t.Fatalf("expected ReloadOrRestart to succeed")
	}
	if gotAuth != "Bearer existing-disk-token" {
		t.Fatalf("expected preserved disk token in Authorization header, got %q", gotAuth)
	}
}
