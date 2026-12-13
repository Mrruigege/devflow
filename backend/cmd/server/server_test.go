package main

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/crypto"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func setupTestRouter(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	cfg := config.Default()
	tmpDir := t.TempDir()
	cfg.Database.Driver = "sqlite"
	cfg.Database.DSN = ":memory:"
	cfg.Workspace.BaseDir = filepath.Join(tmpDir, "workspace")
	cfg.CcConnect.ConfigPath = filepath.Join(tmpDir, "cc-connect", "config.toml")
	cfg.CcConnect.ManagementURL = ""
	cfg.Auth.DefaultAdminPassword = "admin123"
	cfg.Feishu.Enabled = false

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatalf("open sqlite failed: %v", err)
	}
	if err := model.AutoMigrate(db); err != nil {
		t.Fatalf("automigrate failed: %v", err)
	}
	router, _ := BuildApp(cfg, db, nil)
	return router
}

func doJSON(t *testing.T, r *gin.Engine, method, path, token string, body any) (int, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	var out map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func TestCryptoRoundTripAndPrefix(t *testing.T) {
	svc, err := crypto.New("devflow-aes-256-secret-key-2026!")
	if err != nil {
		t.Fatal(err)
	}
	enc, err := svc.Encrypt("secret-token-value-123")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(enc, "ENC:") {
		t.Fatalf("expected ENC: prefix, got %s", enc)
	}
	dec, err := svc.Decrypt(enc)
	if err != nil || dec != "secret-token-value-123" {
		t.Fatalf("decrypt mismatch: %q err=%v", dec, err)
	}
}

func TestFullAPIPipelineParity(t *testing.T) {
	r := setupTestRouter(t)

	// 1. Health
	code, resp := doJSON(t, r, "GET", "/api/health", "", nil)
	if code != 200 || resp["success"] != true {
		t.Fatalf("health failed: %d %v", code, resp)
	}

	// 2. Login as default admin
	code, loginResp := doJSON(t, r, "POST", "/api/auth/login", "", map[string]string{
		"username": "admin",
		"password": "admin123",
	})
	if code != 200 || loginResp["success"] != true {
		t.Fatalf("login failed: %d %v", code, loginResp)
	}
	data := loginResp["data"].(map[string]any)
	jwtToken := data["token"].(string)
	if jwtToken == "" {
		t.Fatal("empty jwt token")
	}

	// 3. Personal MCP token + JSON-RPC /mcp
	code, tokResp := doJSON(t, r, "GET", "/api/profile/mcp-token", jwtToken, nil)
	if code != 200 {
		t.Fatalf("mcp-token failed: %d %v", code, tokResp)
	}
	personalMcpToken := tokResp["data"].(map[string]any)["token"].(string)
	if !strings.HasPrefix(personalMcpToken, "df_mcp_") {
		t.Fatalf("expected df_mcp_ prefix, got %s", personalMcpToken)
	}

	code, rpcResp := doJSON(t, r, "POST", "/mcp", personalMcpToken, map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "tools/list",
	})
	if code != 200 {
		t.Fatalf("/mcp tools/list failed: %d %v", code, rpcResp)
	}

	// 4. Create Bot -> Pipeline -> Project -> Requirement -> Detail & SCM status
	code, botResp := doJSON(t, r, "POST", "/api/bots", jwtToken, map[string]any{
		"roleKey":   "dev",
		"name":      "开发机器人",
		"botType":   "WORKER",
		"agentType": "claudecode",
	})
	if code != 200 {
		t.Fatalf("create bot failed: %d %v", code, botResp)
	}
	botID := uint64(botResp["data"].(map[string]any)["id"].(float64))

	code, pipeResp := doJSON(t, r, "POST", "/api/pipelines", jwtToken, map[string]any{
		"name": "标准研发流",
		"stages": []map[string]any{
			{"stageOrder": 1, "stageKey": "dev", "name": "开发实现", "botRoleId": botID, "promptTemplate": "do dev", "requireApproval": true},
		},
	})
	if code != 200 {
		t.Fatalf("create pipeline failed: %d %v", code, pipeResp)
	}
	pipeID := uint64(pipeResp["data"].(map[string]any)["id"].(float64))

	code, projResp := doJSON(t, r, "POST", "/api/projects", jwtToken, map[string]any{
		"name":       "DevFlow Go 项目",
		"baseBranch": "main",
	})
	if code != 200 {
		t.Fatalf("create project failed: %d %v", code, projResp)
	}
	projID := uint64(projResp["data"].(map[string]any)["id"].(float64))

	code, reqResp := doJSON(t, r, "POST", "/api/requirements", jwtToken, map[string]any{
		"projectId":  projID,
		"templateId": pipeID,
		"title":      "验证 Go 后端全链路接口",
	})
	if code != 200 {
		t.Fatalf("create requirement failed: %d %v", code, reqResp)
	}
	runCode := reqResp["data"].(map[string]any)["runCode"].(string)

	code, scmResp := doJSON(t, r, "GET", "/api/requirements/"+runCode+"/scm-status", jwtToken, nil)
	if code != 200 || scmResp["success"] != true {
		t.Fatalf("scm-status failed: %d %v", code, scmResp)
	}

	// 5. Inbox sync should automatically detect the PENDING_LAUNCH requirement
	code, inboxResp := doJSON(t, r, "GET", "/api/inbox?tab=active", jwtToken, nil)
	if code != 200 {
		t.Fatalf("inbox failed: %d %v", code, inboxResp)
	}
	if int(inboxResp["data"].(map[string]any)["unreadCount"].(float64)) < 1 {
		t.Fatalf("expected >=1 inbox unread item, got %v", inboxResp["data"])
	}

	// 6. Autopilots CRUD
	code, apResp := doJSON(t, r, "POST", "/api/autopilots", jwtToken, map[string]any{
		"name":          "每日巡检",
		"runbook":       "检查错误日志",
		"botRoleId":     botID,
		"executionMode": "RUN_ONLY",
		"triggerType":   "CRON",
		"cronExpr":      "30 9 * * 1-5",
	})
	if code != 200 {
		t.Fatalf("create autopilot failed: %d %v", code, apResp)
	}

	// 7. Dashboard Overview, Runtime (with ccConnect.loadedProjects), & AI Analytics
	for _, ep := range []string{"/api/dashboard/overview", "/api/dashboard/runtime", "/api/dashboard/analytics", "/api/dashboard/analytics/ai?days=14"} {
		code, resp = doJSON(t, r, "GET", ep, jwtToken, nil)
		if code != 200 || resp["success"] != true {
			t.Fatalf("%s failed: %d %v", ep, code, resp)
		}
		if ep == "/api/dashboard/runtime" {
			cc := resp["data"].(map[string]any)["ccConnect"].(map[string]any)
			if _, ok := cc["loadedProjects"].([]any); !ok {
				t.Fatalf("expected ccConnect.loadedProjects array, got %#v", cc["loadedProjects"])
			}
		}
	}

	// 8. Bots list must expose mcpIds & skillIds as non-nil arrays
	code, botsResp := doJSON(t, r, "GET", "/api/bots", jwtToken, nil)
	if code != 200 {
		t.Fatalf("list bots failed: %d %v", code, botsResp)
	}
	botsArr := botsResp["data"].([]any)
	firstBot := botsArr[0].(map[string]any)
	if _, ok := firstBot["mcpIds"].([]any); !ok {
		t.Fatalf("expected bot.mcpIds array, got %#v", firstBot["mcpIds"])
	}
	if _, ok := firstBot["skillIds"].([]any); !ok {
		t.Fatalf("expected bot.skillIds array, got %#v", firstBot["skillIds"])
	}

	// 9. Admin Settings must return { values: {} } and preview must return { configPath, toml }
	code, stResp := doJSON(t, r, "GET", "/api/admin/settings", jwtToken, nil)
	if code != 200 {
		t.Fatalf("settings failed: %d %v", code, stResp)
	}
	if _, ok := stResp["data"].(map[string]any)["values"].(map[string]any); !ok {
		t.Fatalf("expected settings.values map, got %#v", stResp["data"])
	}
	code, prevResp := doJSON(t, r, "GET", "/api/admin/settings/cc-connect-preview", jwtToken, nil)
	if code != 200 {
		t.Fatalf("cc-connect-preview failed: %d %v", code, prevResp)
	}
	prevData := prevResp["data"].(map[string]any)
	if _, ok := prevData["configPath"].(string); !ok {
		t.Fatalf("expected configPath string, got %#v", prevData)
	}
	if _, ok := prevData["toml"].(string); !ok {
		t.Fatalf("expected toml string, got %#v", prevData)
	}

	// 10. Profile workbench must return pendingApprovalRuns + myRuns
	code, wbResp := doJSON(t, r, "GET", "/api/profile/workbench", jwtToken, nil)
	if code != 200 {
		t.Fatalf("workbench failed: %d %v", code, wbResp)
	}
	wbData := wbResp["data"].(map[string]any)
	if _, ok := wbData["pendingApprovalRuns"].([]any); !ok {
		t.Fatalf("expected workbench.pendingApprovalRuns array, got %#v", wbData)
	}

	// 11. Group messages must include hasGroup + messages array
	code, gmResp := doJSON(t, r, "GET", "/api/requirements/"+runCode+"/group-messages", jwtToken, nil)
	if code != 200 {
		t.Fatalf("group-messages failed: %d %v", code, gmResp)
	}
	gmData := gmResp["data"].(map[string]any)
	if _, ok := gmData["hasGroup"].(bool); !ok {
		t.Fatalf("expected group-messages.hasGroup bool, got %#v", gmData)
	}
	if _, ok := gmData["messages"].([]any); !ok {
		t.Fatalf("expected group-messages.messages array, got %#v", gmData)
	}

	// 12. MCP creation + /tools contract (reachable + tools array + gatewayEndpoint)
	code, mcpResp := doJSON(t, r, "POST", "/api/mcps", jwtToken, map[string]any{
		"code":          "demo-gw",
		"name":          "Demo Gateway",
		"sourceType":    "CUSTOM_GATEWAY",
		"transportType": "streamable_http",
		"configJson":    `{"baseUrl":"https://example.com"}`,
	})
	if code != 200 {
		t.Fatalf("create mcp failed: %d %v", code, mcpResp)
	}
	mcpData := mcpResp["data"].(map[string]any)
	if _, ok := mcpData["gatewayEndpoint"].(string); !ok {
		t.Fatalf("expected gatewayEndpoint string, got %#v", mcpData)
	}
	mcpID := int(mcpData["id"].(float64))
	code, toolsResp := doJSON(t, r, "GET", "/api/mcps/"+strings.TrimSpace(string(rune('0'+mcpID)))+"/tools", jwtToken, nil)
	if code != 200 {
		t.Fatalf("mcp tools failed: %d %v", code, toolsResp)
	}
	toolsData := toolsResp["data"].(map[string]any)
	if toolsData["reachable"] != true {
		t.Fatalf("expected tools.reachable=true, got %#v", toolsData)
	}
	if _, ok := toolsData["tools"].([]any); !ok {
		t.Fatalf("expected tools.tools array, got %#v", toolsData)
	}

	// 13. Inbox tab switches (unread, snoozed, archived) all return non-nil items array
	for _, tb := range []string{"active", "unread", "snoozed", "archived"} {
		code, ib := doJSON(t, r, "GET", "/api/inbox?tab="+tb, jwtToken, nil)
		if code != 200 {
			t.Fatalf("inbox tab=%s failed: %d %v", tb, code, ib)
		}
		if _, ok := ib["data"].(map[string]any)["items"].([]any); !ok {
			t.Fatalf("inbox tab=%s expected items array, got %#v", tb, ib["data"])
		}
	}
}
