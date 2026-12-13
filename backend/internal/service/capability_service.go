package service

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/Mrruigege/devflow/backend/internal/config"
	"github.com/Mrruigege/devflow/backend/internal/model"
	"github.com/Mrruigege/devflow/backend/internal/pkg/crypto"
	"gorm.io/gorm"
)

var placeholderRe = regexp.MustCompile(`\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}`)

type CapabilityService struct {
	db          *gorm.DB
	cfg         *config.Config
	crypto      *crypto.Service
	projSvc     *ProjectPipelineService
	orchSvc     *OrchestratorService
	settingsSvc *SettingsService
	http        *http.Client
}

func NewCapabilityService(db *gorm.DB, cfg *config.Config, cryptoSvc *crypto.Service,
	projSvc *ProjectPipelineService, orchSvc *OrchestratorService, settingsSvc *SettingsService) *CapabilityService {
	return &CapabilityService{
		db:          db,
		cfg:         cfg,
		crypto:      cryptoSvc,
		projSvc:     projSvc,
		orchSvc:     orchSvc,
		settingsSvc: settingsSvc,
		http:        &http.Client{Timeout: 20 * time.Second},
	}
}

// --- MCP Servers ---

func (s *CapabilityService) ToMcpView(m *model.McpServer) map[string]any {
	var gw any = nil
	base := strings.TrimRight(s.cfg.Server.BaseURL, "/")
	if m.Builtin && m.Code == "devflow-platform" {
		gw = base + "/mcp"
	} else if strings.EqualFold(m.SourceType, "CUSTOM_GATEWAY") {
		gw = base + "/mcp/custom/" + m.Code
	}
	return map[string]any{
		"id":              m.ID,
		"code":            m.Code,
		"name":            m.Name,
		"description":     m.Description,
		"sourceType":      m.SourceType,
		"transportType":   m.TransportType,
		"configJson":      m.ConfigJSON,
		"gatewayEndpoint": gw,
		"builtin":         m.Builtin,
		"enabled":         m.Enabled,
		"publicVisible":   m.PublicVisible,
		"createdAt":       m.CreatedAt,
		"updatedAt":       m.UpdatedAt,
	}
}

func (s *CapabilityService) ListMcps(isAdmin bool) ([]map[string]any, error) {
	q := s.db.Order("is_builtin DESC, id ASC")
	if !isAdmin {
		q = q.Where("public_visible = ?", true)
	}
	list := make([]model.McpServer, 0)
	if err := q.Find(&list).Error; err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(list))
	for i := range list {
		out = append(out, s.ToMcpView(&list[i]))
	}
	return out, nil
}

func (s *CapabilityService) GetMcp(id uint64, isAdmin bool) (*model.McpServer, error) {
	var m model.McpServer
	if err := s.db.First(&m, id).Error; err != nil {
		return nil, errors.New("MCP 服务不存在")
	}
	if !isAdmin && !m.PublicVisible {
		return nil, errors.New("无权访问私有 MCP 服务")
	}
	return &m, nil
}

func (s *CapabilityService) SaveMcp(id *uint64, code, name, desc, sourceType, transportType, configJSON string, enabled, publicVisible *bool) (*model.McpServer, error) {
	var m model.McpServer
	if id != nil && *id > 0 {
		if err := s.db.First(&m, *id).Error; err != nil {
			return nil, errors.New("MCP 服务不存在")
		}
	} else {
		if strings.TrimSpace(code) == "" || strings.TrimSpace(name) == "" {
			return nil, errors.New("code 与名称不能为空")
		}
		m.Code = strings.TrimSpace(code)
		m.Enabled = true
		m.PublicVisible = true
	}
	if strings.TrimSpace(name) != "" {
		m.Name = strings.TrimSpace(name)
	}
	m.Description = strings.TrimSpace(desc)
	if strings.TrimSpace(sourceType) != "" {
		m.SourceType = strings.ToUpper(strings.TrimSpace(sourceType))
	} else if m.SourceType == "" {
		m.SourceType = "EXTERNAL"
	}
	if strings.TrimSpace(transportType) != "" {
		m.TransportType = strings.TrimSpace(transportType)
	} else if m.TransportType == "" {
		m.TransportType = "streamable_http"
	}
	if strings.TrimSpace(configJSON) != "" {
		m.ConfigJSON = configJSON
	} else if m.ConfigJSON == "" {
		m.ConfigJSON = "{}"
	}
	if enabled != nil {
		m.Enabled = *enabled
	}
	if publicVisible != nil {
		m.PublicVisible = *publicVisible
	}
	if m.ID == 0 {
		if err := s.db.Create(&m).Error; err != nil {
			return nil, err
		}
	} else {
		if err := s.db.Save(&m).Error; err != nil {
			return nil, err
		}
	}
	return &m, nil
}

func (s *CapabilityService) SetMcpVisibility(id uint64, visible bool) (*model.McpServer, error) {
	if err := s.db.Model(&model.McpServer{}).Where("id = ?", id).Update("public_visible", visible).Error; err != nil {
		return nil, err
	}
	return s.GetMcp(id, true)
}

func (s *CapabilityService) DeleteMcp(id uint64) error {
	var m model.McpServer
	if err := s.db.First(&m, id).Error; err != nil {
		return errors.New("MCP 服务不存在")
	}
	if m.Builtin {
		return errors.New("内置 MCP 服务不可删除")
	}
	s.db.Where("mcp_server_id = ?", id).Delete(&model.McpCustomTool{})
	s.db.Where("mcp_server_id = ?", id).Delete(&model.McpToolCallLog{})
	s.db.Where("mcp_server_id = ?", id).Delete(&model.BotRoleMcp{})
	return s.db.Delete(&m).Error
}

func (s *CapabilityService) TestMcp(id uint64) map[string]any {
	m, err := s.GetMcp(id, true)
	if err != nil {
		return map[string]any{"ok": false, "error": err.Error()}
	}
	tools := s.ListToolsForServer(m)
	return map[string]any{
		"ok":        true,
		"code":      m.Code,
		"toolCount": len(tools),
		"message":   fmt.Sprintf("连接正常，共发现 %d 个可用工具", len(tools)),
	}
}

// --- Custom Gateway Tools ---

func (s *CapabilityService) ListCustomTools(serverID uint64) ([]model.McpCustomTool, error) {
	list := make([]model.McpCustomTool, 0)
	err := s.db.Where("mcp_server_id = ?", serverID).Order("id ASC").Find(&list).Error
	return list, err
}

func (s *CapabilityService) SaveCustomTool(serverID uint64, toolID *uint64, in model.McpCustomTool) (*model.McpCustomTool, error) {
	var t model.McpCustomTool
	if toolID != nil && *toolID > 0 {
		if err := s.db.Where("id = ? AND mcp_server_id = ?", *toolID, serverID).First(&t).Error; err != nil {
			return nil, errors.New("自定义工具不存在")
		}
	} else {
		t.McpServerID = serverID
		t.Enabled = true
	}
	if strings.TrimSpace(in.ToolName) == "" {
		return nil, errors.New("toolName 不能为空")
	}
	t.ToolName = strings.TrimSpace(in.ToolName)
	t.Description = strings.TrimSpace(in.Description)
	t.InputSchemaJSON = nonEmpty(strings.TrimSpace(in.InputSchemaJSON), `{"type":"object","properties":{}}`)
	t.HTTPMethod = nonEmpty(strings.ToUpper(strings.TrimSpace(in.HTTPMethod)), "GET")
	t.PathTemplate = nonEmpty(strings.TrimSpace(in.PathTemplate), "/")
	t.QueryTemplateJSON = in.QueryTemplateJSON
	t.HeadersTemplateJSON = in.HeadersTemplateJSON
	t.BodyTemplate = in.BodyTemplate
	t.ResponseExtractPath = strings.TrimSpace(in.ResponseExtractPath)
	if in.TimeoutMs > 0 {
		t.TimeoutMs = in.TimeoutMs
	} else if t.TimeoutMs <= 0 {
		t.TimeoutMs = 10000
	}
	t.Enabled = in.Enabled
	if t.ID == 0 {
		t.Enabled = true
		if err := s.db.Create(&t).Error; err != nil {
			return nil, err
		}
	} else {
		if err := s.db.Save(&t).Error; err != nil {
			return nil, err
		}
	}
	return &t, nil
}

func (s *CapabilityService) DeleteCustomTool(serverID, toolID uint64) error {
	return s.db.Where("id = ? AND mcp_server_id = ?", toolID, serverID).Delete(&model.McpCustomTool{}).Error
}

func (s *CapabilityService) ListCallLogs(serverID uint64) ([]model.McpToolCallLog, error) {
	list := make([]model.McpToolCallLog, 0)
	err := s.db.Where("mcp_server_id = ?", serverID).Order("id DESC").Limit(50).Find(&list).Error
	return list, err
}

func (s *CapabilityService) InspectServerTools(srv *model.McpServer) map[string]any {
	if srv.Builtin && srv.Code == "devflow-platform" {
		return map[string]any{
			"reachable":       true,
			"protocolVersion": "2024-11-05",
			"serverInfo":      map[string]any{"name": srv.Code, "version": "1.0.0-go"},
			"tools":           s.builtinToolSpecs(),
		}
	}
	if strings.EqualFold(srv.SourceType, "CUSTOM_GATEWAY") {
		return map[string]any{
			"reachable":       true,
			"protocolVersion": "2024-11-05",
			"serverInfo":      map[string]any{"name": srv.Code, "version": "1.0.0-gateway"},
			"tools":           s.ListToolsForServer(srv),
		}
	}
	// External HTTP MCP: attempt live JSON-RPC tools/list probe
	var cfgMap map[string]any
	_ = json.Unmarshal([]byte(srv.ConfigJSON), &cfgMap)
	if u, ok := cfgMap["url"].(string); ok && strings.TrimSpace(u) != "" {
		rpcBody := `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`
		req, err := http.NewRequest(http.MethodPost, strings.TrimSpace(u), strings.NewReader(rpcBody))
		if err == nil {
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Accept", "application/json, text/event-stream")
			if hdrs, ok := cfgMap["headers"].(map[string]any); ok {
				for k, v := range hdrs {
					req.Header.Set(k, s.decryptIfEnc(fmt.Sprint(v)))
				}
			}
			probeClient := &http.Client{Timeout: 6 * time.Second}
			resp, err := probeClient.Do(req)
			if err != nil {
				return map[string]any{"reachable": false, "detail": err.Error(), "tools": []any{}}
			}
			defer resp.Body.Close()
			raw, _ := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				var rpcResp map[string]any
				if json.Unmarshal(raw, &rpcResp) == nil {
					if res, ok := rpcResp["result"].(map[string]any); ok {
						tools, _ := res["tools"].([]any)
						if tools == nil {
							tools = []any{}
						}
						return map[string]any{
							"reachable":  true,
							"statusCode": resp.StatusCode,
							"tools":      tools,
						}
					}
				}
				return map[string]any{"reachable": true, "statusCode": resp.StatusCode, "tools": []any{}}
			}
			return map[string]any{
				"reachable":  false,
				"statusCode": resp.StatusCode,
				"detail":     fmt.Sprintf("HTTP %d: %s", resp.StatusCode, truncateStr(string(raw), 400)),
				"tools":      []any{},
			}
		}
	}
	return map[string]any{
		"reachable": true,
		"detail":    "stdio 类型 MCP 由 Agent 本地进程拉起运行",
		"tools":     []any{},
	}
}

func (s *CapabilityService) CallServerToolForWeb(srv *model.McpServer, toolName string, args map[string]any, callerSource string) map[string]any {
	start := time.Now()
	res, err := s.CallServerTool(srv, toolName, args, callerSource)
	elapsed := time.Since(start).Milliseconds()
	if err != nil {
		return map[string]any{
			"ok":        false,
			"isError":   true,
			"toolName":  toolName,
			"elapsedMs": elapsed,
			"error":     err.Error(),
			"content":   []map[string]any{{"type": "text", "text": err.Error()}},
		}
	}
	txt := ""
	if rStr, ok := res["result"].(string); ok {
		txt = rStr
	} else {
		b, _ := json.MarshalIndent(res, "", "  ")
		txt = string(b)
	}
	okVal := true
	if b, ok := res["ok"].(bool); ok {
		okVal = b
	}
	return map[string]any{
		"ok":        okVal,
		"isError":   !okVal,
		"toolName":  toolName,
		"elapsedMs": elapsed,
		"content":   []map[string]any{{"type": "text", "text": txt}},
		"raw":       res,
		"error":     res["error"],
	}
}

func (s *CapabilityService) ListToolsForServer(srv *model.McpServer) []map[string]any {
	if srv.Builtin && srv.Code == "devflow-platform" {
		return s.builtinToolSpecs()
	}
	if strings.EqualFold(srv.SourceType, "CUSTOM_GATEWAY") {
		tools, _ := s.ListCustomTools(srv.ID)
		out := make([]map[string]any, 0, len(tools))
		for _, t := range tools {
			if !t.Enabled {
				continue
			}
			var schema any = map[string]any{"type": "object", "properties": map[string]any{}}
			_ = json.Unmarshal([]byte(t.InputSchemaJSON), &schema)
			out = append(out, map[string]any{
				"name":        t.ToolName,
				"description": t.Description,
				"inputSchema": schema,
			})
		}
		return out
	}
	return []map[string]any{}
}

func (s *CapabilityService) CallServerTool(srv *model.McpServer, toolName string, args map[string]any, callerSource string) (map[string]any, error) {
	if args == nil {
		args = map[string]any{}
	}
	if srv.Builtin && srv.Code == "devflow-platform" {
		return s.executeBuiltinTool(toolName, args)
	}
	if strings.EqualFold(srv.SourceType, "CUSTOM_GATEWAY") {
		var tool model.McpCustomTool
		if err := s.db.Where("mcp_server_id = ? AND tool_name = ?", srv.ID, toolName).First(&tool).Error; err != nil {
			return nil, fmt.Errorf("未找到工具: %s", toolName)
		}
		return s.executeCustomGatewayTool(srv, &tool, args, callerSource)
	}
	return nil, errors.New("当前 MCP 类型不支持直接在线调用")
}

func (s *CapabilityService) executeCustomGatewayTool(srv *model.McpServer, tool *model.McpCustomTool, args map[string]any, callerSource string) (map[string]any, error) {
	start := time.Now()
	var cfgMap map[string]any
	_ = json.Unmarshal([]byte(srv.ConfigJSON), &cfgMap)
	baseURL := strings.TrimRight(fmt.Sprint(cfgMap["baseUrl"]), "/")
	if baseURL == "" || baseURL == "<nil>" {
		return nil, errors.New("该自建网关 MCP 未配置 baseUrl")
	}

	// Merge args with secret.<key> variables from gateway config
	mergedArgs := make(map[string]any, len(args)+8)
	for k, v := range args {
		mergedArgs[k] = v
	}
	if secMap, ok := cfgMap["secrets"].(map[string]any); ok {
		for k, v := range secMap {
			mergedArgs["secret."+k] = s.decryptIfEnc(fmt.Sprint(v))
		}
	}

	resolvedPath := renderPlaceholders(tool.PathTemplate, mergedArgs, true)
	fullURL := baseURL + "/" + strings.TrimLeft(resolvedPath, "/")

	// Query params
	if strings.TrimSpace(tool.QueryTemplateJSON) != "" {
		var qMap map[string]string
		if json.Unmarshal([]byte(tool.QueryTemplateJSON), &qMap) == nil && len(qMap) > 0 {
			vals := url.Values{}
			for k, v := range qMap {
				rv := renderPlaceholders(v, mergedArgs, false)
				if rv != "" {
					vals.Set(k, rv)
				}
			}
			if encoded := vals.Encode(); encoded != "" {
				if strings.Contains(fullURL, "?") {
					fullURL += "&" + encoded
				} else {
					fullURL += "?" + encoded
				}
			}
		}
	}

	bodyStr := ""
	if strings.TrimSpace(tool.BodyTemplate) != "" {
		bodyStr = renderPlaceholders(tool.BodyTemplate, mergedArgs, false)
	}

	timeout := time.Duration(tool.TimeoutMs) * time.Millisecond
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	client := &http.Client{Timeout: timeout}
	req, err := http.NewRequest(tool.HTTPMethod, fullURL, strings.NewReader(bodyStr))
	if err != nil {
		return nil, err
	}
	if bodyStr != "" {
		req.Header.Set("Content-Type", "application/json")
	}

	// Gateway-level static headers (with {{secret.xxx}} substitution)
	if hdrs, ok := cfgMap["headers"].(map[string]any); ok {
		for k, v := range hdrs {
			val := renderPlaceholders(s.decryptIfEnc(fmt.Sprint(v)), mergedArgs, false)
			if val != "" && val != "<nil>" {
				req.Header.Set(k, val)
			}
		}
	}

	// Auth from server config
	authType := strings.ToUpper(fmt.Sprint(cfgMap["authType"]))
	switch authType {
	case "BEARER":
		if tok := s.decryptIfEnc(fmt.Sprint(cfgMap["bearerToken"])); tok != "" && tok != "<nil>" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
	case "BASIC":
		user := fmt.Sprint(cfgMap["basicUsername"])
		pwd := s.decryptIfEnc(fmt.Sprint(cfgMap["basicPassword"]))
		if user != "" && user != "<nil>" {
			req.Header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(user+":"+pwd)))
		}
	case "API_KEY":
		hdr := nonEmpty(fmt.Sprint(cfgMap["apiKeyHeader"]), "X-API-Key")
		val := s.decryptIfEnc(fmt.Sprint(cfgMap["apiKeyValue"]))
		if val != "" && val != "<nil>" {
			req.Header.Set(hdr, val)
		}
	}

	// Tool-level extra headers
	if strings.TrimSpace(tool.HeadersTemplateJSON) != "" {
		var hMap map[string]string
		if json.Unmarshal([]byte(tool.HeadersTemplateJSON), &hMap) == nil {
			for k, v := range hMap {
				req.Header.Set(k, renderPlaceholders(v, mergedArgs, false))
			}
		}
	}

	resp, err := client.Do(req)
	elapsed := time.Since(start).Milliseconds()
	argsBytes, _ := json.Marshal(args)
	logEntry := &model.McpToolCallLog{
		McpServerID:     srv.ID,
		McpServerCode:   srv.Code,
		ToolName:        tool.ToolName,
		CallerSource:    nonEmpty(callerSource, "MCP_RPC"),
		HTTPMethod:      tool.HTTPMethod,
		ResolvedURL:     fullURL,
		RequestArgsJSON: string(argsBytes),
		ElapsedMs:       elapsed,
	}
	if err != nil {
		logEntry.Success = false
		logEntry.ErrorMessage = truncateStr(err.Error(), 1000)
		s.db.Create(logEntry)
		return nil, err
	}
	defer resp.Body.Close()
	rawBody, _ := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	bodyText := string(rawBody)

	// Optional JSON path extraction
	extracted := bodyText
	if strings.TrimSpace(tool.ResponseExtractPath) != "" {
		var parsed any
		if json.Unmarshal(rawBody, &parsed) == nil {
			if sub, ok := extractJSONPath(parsed, tool.ResponseExtractPath); ok {
				if sb, err := json.MarshalIndent(sub, "", "  "); err == nil {
					extracted = string(sb)
				}
			}
		}
	}

	ok := resp.StatusCode >= 200 && resp.StatusCode < 300
	logEntry.StatusCode = resp.StatusCode
	logEntry.Success = ok
	logEntry.ResponsePreview = truncateStr(extracted, 2000)
	if !ok {
		logEntry.ErrorMessage = fmt.Sprintf("下游 HTTP %d", resp.StatusCode)
	}
	s.db.Create(logEntry)

	var parsedData any = extracted
	var jsonVal any
	if json.Unmarshal([]byte(extracted), &jsonVal) == nil {
		parsedData = jsonVal
	}
	var errOut any = nil
	if !ok {
		errOut = fmt.Sprintf("下游返回 HTTP %d", resp.StatusCode)
	}
	return map[string]any{
		"ok":          ok,
		"statusCode":  resp.StatusCode,
		"elapsedMs":   elapsed,
		"method":      tool.HTTPMethod,
		"resolvedUrl": fullURL,
		"data":        parsedData,
		"result":      extracted,
		"truncated":   len(rawBody) >= 512*1024,
		"error":       errOut,
	}, nil
}

// --- JSON-RPC 2.0 Streamable HTTP MCP Protocol Dispatcher ---

func (s *CapabilityService) ValidateMcpBearer(authHeader string, server *model.McpServer) (int, error) {
	if !strings.HasPrefix(authHeader, "Bearer ") {
		return http.StatusUnauthorized, errors.New("Missing Authorization Bearer token")
	}
	tok := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
	if tok != "" && tok == s.cfg.MCP.BearerToken {
		return http.StatusOK, nil
	}
	if strings.HasPrefix(tok, "df_mcp_") {
		var u model.SysUser
		if err := s.db.Where("mcp_access_token = ?", tok).First(&u).Error; err == nil && u.Enabled {
			if server != nil && !server.PublicVisible && !strings.EqualFold(u.Role, "ADMIN") {
				return http.StatusForbidden, errors.New("当前 MCP 服务仅管理员可见")
			}
			return http.StatusOK, nil
		}
	}
	return http.StatusUnauthorized, errors.New("Invalid MCP Bearer token")
}

func (s *CapabilityService) HandleJsonRPC(srv *model.McpServer, rpcReq map[string]any) map[string]any {
	id := rpcReq["id"]
	method := fmt.Sprint(rpcReq["method"])
	params, _ := rpcReq["params"].(map[string]any)

	switch method {
	case "initialize":
		return map[string]any{
			"jsonrpc": "2.0",
			"id":      id,
			"result": map[string]any{
				"protocolVersion": "2024-11-05",
				"capabilities":    map[string]any{"tools": map[string]any{}},
				"serverInfo":      map[string]any{"name": srv.Code, "version": "1.0.0-go"},
			},
		}
	case "notifications/initialized":
		return map[string]any{"jsonrpc": "2.0", "id": id, "result": map[string]any{}}
	case "tools/list":
		return map[string]any{
			"jsonrpc": "2.0",
			"id":      id,
			"result":  map[string]any{"tools": s.ListToolsForServer(srv)},
		}
	case "tools/call":
		toolName := fmt.Sprint(params["name"])
		args, _ := params["arguments"].(map[string]any)
		res, err := s.CallServerTool(srv, toolName, args, "MCP_RPC")
		if err != nil {
			return map[string]any{
				"jsonrpc": "2.0",
				"id":      id,
				"result": map[string]any{
					"isError": true,
					"content": []map[string]any{{"type": "text", "text": err.Error()}},
				},
			}
		}
		txt := ""
		if rStr, ok := res["result"].(string); ok {
			txt = rStr
		} else {
			b, _ := json.MarshalIndent(res, "", "  ")
			txt = string(b)
		}
		return map[string]any{
			"jsonrpc": "2.0",
			"id":      id,
			"result": map[string]any{
				"isError": false,
				"content": []map[string]any{{"type": "text", "text": txt}},
			},
		}
	default:
		return map[string]any{
			"jsonrpc": "2.0",
			"id":      id,
			"error":   map[string]any{"code": -32601, "message": "Method not found: " + method},
		}
	}
}

func (s *CapabilityService) GetMcpByCode(code string) (*model.McpServer, error) {
	var m model.McpServer
	if err := s.db.Where("code = ?", code).First(&m).Error; err != nil {
		return nil, fmt.Errorf("MCP 服务不存在: %s", code)
	}
	return &m, nil
}

// --- Built-in DevFlow Platform MCP Tools ---

func (s *CapabilityService) builtinToolSpecs() []map[string]any {
	objSchema := func(props map[string]any, req []string) map[string]any {
		m := map[string]any{"type": "object", "properties": props}
		if len(req) > 0 {
			m["required"] = req
		}
		return m
	}
	return []map[string]any{
		{"name": "list_projects_and_pipelines", "description": "列出所有研发项目与流程模板", "inputSchema": objSchema(map[string]any{}, nil)},
		{"name": "get_requirement_context", "description": "获取需求原文、worktree 路径、仓库配置与历史产物", "inputSchema": objSchema(map[string]any{"run_code": map[string]any{"type": "string"}}, []string{"run_code"})},
		{"name": "log_stage_progress", "description": "向需求看板写入阶段进度日志", "inputSchema": objSchema(map[string]any{"run_code": map[string]any{"type": "string"}, "message": map[string]any{"type": "string"}}, []string{"run_code", "message"})},
		{"name": "report_stage_result", "description": "上报阶段完成摘要与产物列表并触发卡点审批", "inputSchema": objSchema(map[string]any{"run_code": map[string]any{"type": "string"}, "summary": map[string]any{"type": "string"}, "stage_key": map[string]any{"type": "string"}}, []string{"run_code", "summary"})},
		{"name": "get_project_memory", "description": "读取项目级沉淀记忆库", "inputSchema": objSchema(map[string]any{"project_id": map[string]any{"type": "integer"}}, []string{"project_id"})},
		{"name": "save_project_memory", "description": "向项目记忆库沉淀规范或经验", "inputSchema": objSchema(map[string]any{"project_id": map[string]any{"type": "integer"}, "title": map[string]any{"type": "string"}, "content": map[string]any{"type": "string"}}, []string{"project_id", "title", "content"})},
		{"name": "get_global_memory", "description": "读取全局共享避坑与规范记忆库", "inputSchema": objSchema(map[string]any{}, nil)},
		{"name": "save_global_memory", "description": "向全局记忆库沉淀跨项目避坑经验", "inputSchema": objSchema(map[string]any{"title": map[string]any{"type": "string"}, "content": map[string]any{"type": "string"}}, []string{"title", "content"})},
	}
}

func (s *CapabilityService) executeBuiltinTool(name string, args map[string]any) (map[string]any, error) {
	switch name {
	case "list_projects_and_pipelines":
		projs, _ := s.projSvc.ListProjectsForUser("admin", true)
		tpls, _ := s.projSvc.ListTemplates()
		return map[string]any{"projects": projs, "pipelines": tpls}, nil
	case "get_requirement_context":
		run, err := s.orchSvc.GetByRunCode(fmt.Sprint(args["run_code"]))
		if err != nil {
			return nil, err
		}
		proj, _ := s.projSvc.GetProject(run.ProjectID)
		mems, _ := s.projSvc.ListProjectMemories(run.ProjectID)
		gmems, _ := s.settingsSvc.ListGlobalMemories()
		return map[string]any{
			"detail":         s.orchSvc.BuildDetailPayload(run),
			"project":        proj,
			"projectMemory":  mems,
			"globalMemory":   gmems,
		}, nil
	case "log_stage_progress":
		err := s.orchSvc.LogStageProgress(fmt.Sprint(args["run_code"]), fmt.Sprint(args["stage_key"]), fmt.Sprint(args["message"]))
		return map[string]any{"ok": err == nil}, err
	case "report_stage_result":
		var arts []string
		if arr, ok := args["artifacts"].([]any); ok {
			for _, a := range arr {
				arts = append(arts, fmt.Sprint(a))
			}
		}
		failed, _ := args["failed"].(bool)
		sk := ""
		if v, ok := args["stage_key"].(string); ok {
			sk = v
		}
		return s.orchSvc.ReportStageResult(fmt.Sprint(args["run_code"]), sk, fmt.Sprint(args["summary"]), arts, failed)
	case "get_project_memory":
		pid := uint64(toFloat(args["project_id"]))
		mems, err := s.projSvc.ListProjectMemories(pid)
		return map[string]any{"memories": mems}, err
	case "save_project_memory":
		pid := uint64(toFloat(args["project_id"]))
		m, err := s.projSvc.CreateProjectMemory(pid, fmt.Sprint(args["category"]), fmt.Sprint(args["title"]), fmt.Sprint(args["content"]), "AI", true)
		return map[string]any{"memory": m}, err
	case "get_global_memory":
		mems, err := s.settingsSvc.ListGlobalMemories()
		return map[string]any{"memories": mems}, err
	case "save_global_memory":
		m, err := s.settingsSvc.CreateGlobalMemory(fmt.Sprint(args["category"]), fmt.Sprint(args["title"]), fmt.Sprint(args["content"]), "AI", true)
		return map[string]any{"memory": m}, err
	default:
		return nil, fmt.Errorf("未知内置工具: %s", name)
	}
}

// --- Skills Center ---

func (s *CapabilityService) ListSkills(isAdmin bool) ([]model.SkillDefinition, error) {
	q := s.db.Order("is_builtin DESC, id ASC")
	if !isAdmin {
		q = q.Where("public_visible = ?", true)
	}
	list := make([]model.SkillDefinition, 0)
	err := q.Find(&list).Error
	return list, err
}

func (s *CapabilityService) GetSkill(id uint64, isAdmin bool) (*model.SkillDefinition, error) {
	var sk model.SkillDefinition
	if err := s.db.First(&sk, id).Error; err != nil {
		return nil, errors.New("Skill 不存在")
	}
	if !isAdmin && !sk.PublicVisible {
		return nil, errors.New("无权访问私有 Skill")
	}
	return &sk, nil
}

func (s *CapabilityService) SaveSkill(id *uint64, code, name, desc, contentMd, sourceType, sourcePath string, enabled, publicVisible *bool) (*model.SkillDefinition, error) {
	var sk model.SkillDefinition
	if id != nil && *id > 0 {
		if err := s.db.First(&sk, *id).Error; err != nil {
			return nil, errors.New("Skill 不存在")
		}
	} else {
		if strings.TrimSpace(code) == "" || strings.TrimSpace(name) == "" {
			return nil, errors.New("code 与名称不能为空")
		}
		sk.Code = strings.TrimSpace(code)
		sk.Enabled = true
		sk.PublicVisible = true
	}
	if strings.TrimSpace(name) != "" {
		sk.Name = strings.TrimSpace(name)
	}
	sk.Description = strings.TrimSpace(desc)
	sk.ContentMd = contentMd
	sk.SourceType = nonEmpty(sourceType, nonEmpty(sk.SourceType, "INLINE"))
	sk.SourcePath = sourcePath
	if enabled != nil {
		sk.Enabled = *enabled
	}
	if publicVisible != nil {
		sk.PublicVisible = *publicVisible
	}
	if sk.ID == 0 {
		if err := s.db.Create(&sk).Error; err != nil {
			return nil, err
		}
	} else {
		if err := s.db.Save(&sk).Error; err != nil {
			return nil, err
		}
	}
	return &sk, nil
}

func (s *CapabilityService) SetSkillVisibility(id uint64, visible bool) (*model.SkillDefinition, error) {
	if err := s.db.Model(&model.SkillDefinition{}).Where("id = ?", id).Update("public_visible", visible).Error; err != nil {
		return nil, err
	}
	return s.GetSkill(id, true)
}

func (s *CapabilityService) DeleteSkill(id uint64) error {
	var sk model.SkillDefinition
	if err := s.db.First(&sk, id).Error; err != nil {
		return errors.New("Skill 不存在")
	}
	if sk.Builtin {
		return errors.New("内置 Skill 不可删除")
	}
	s.db.Where("skill_id = ?", id).Delete(&model.BotRoleSkill{})
	return s.db.Delete(&sk).Error
}

func (s *CapabilityService) ImportLocalSkill(localPath, customCode, customName string) (*model.SkillDefinition, error) {
	p := strings.TrimSpace(localPath)
	if p == "" {
		return nil, errors.New("路径不能为空")
	}
	filePath := p
	if st, err := os.Stat(p); err == nil && st.IsDir() {
		filePath = filepath.Join(p, "SKILL.md")
	}
	raw, err := os.ReadFile(filePath)
	if err != nil {
		return nil, fmt.Errorf("读取文件失败: %w", err)
	}
	base := strings.TrimSuffix(filepath.Base(filePath), filepath.Ext(filePath))
	code := strings.TrimSpace(customCode)
	if code == "" {
		code = strings.ToLower(strings.ReplaceAll(base, " ", "-"))
		if code == "skill" {
			code = filepath.Base(filepath.Dir(filePath))
		}
	}
	name := nonEmpty(strings.TrimSpace(customName), code)
	return s.SaveSkill(nil, code, name, "从本地导入: "+filePath, string(raw), "LOCAL_IMPORT", filePath, nil, nil)
}

func (s *CapabilityService) TestDynamicToken(serverID uint64) map[string]any {
	srv, err := s.GetMcp(serverID, true)
	if err != nil {
		return map[string]any{"ok": false, "error": err.Error()}
	}
	var cfgMap map[string]any
	if err := json.Unmarshal([]byte(srv.ConfigJSON), &cfgMap); err != nil {
		return map[string]any{"ok": false, "error": "配置 JSON 解析失败"}
	}
	dt, ok := cfgMap["dynamicToken"].(map[string]any)
	if !ok || dt["enabled"] != true {
		return map[string]any{"ok": false, "error": "未启用动态 Token 换取配置"}
	}
	secArgs := map[string]any{}
	if secMap, ok := cfgMap["secrets"].(map[string]any); ok {
		for k, v := range secMap {
			secArgs["secret."+k] = s.decryptIfEnc(fmt.Sprint(v))
		}
	}
	u := renderPlaceholders(fmt.Sprint(dt["url"]), secArgs, false)
	method := nonEmpty(strings.ToUpper(fmt.Sprint(dt["method"])), http.MethodPost)
	body := renderPlaceholders(fmt.Sprint(dt["body"]), secArgs, false)
	if body == "<nil>" {
		body = ""
	}
	req, err := http.NewRequest(method, u, strings.NewReader(body))
	if err != nil {
		return map[string]any{"ok": false, "error": err.Error()}
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if hdrs, ok := dt["headers"].(map[string]any); ok {
		for k, v := range hdrs {
			req.Header.Set(k, renderPlaceholders(s.decryptIfEnc(fmt.Sprint(v)), secArgs, false))
		}
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return map[string]any{"ok": false, "error": err.Error()}
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 128*1024))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return map[string]any{"ok": false, "statusCode": resp.StatusCode, "error": fmt.Sprintf("HTTP %d: %s", resp.StatusCode, truncateStr(string(raw), 300))}
	}
	var parsed any
	_ = json.Unmarshal(raw, &parsed)
	tokPath := nonEmpty(fmt.Sprint(dt["tokenPath"]), "data.access_token")
	tokVal, found := extractJSONPath(parsed, tokPath)
	if !found {
		return map[string]any{"ok": false, "statusCode": resp.StatusCode, "error": "未在响应中找到路径 " + tokPath}
	}
	return map[string]any{
		"ok":          true,
		"statusCode":  resp.StatusCode,
		"maskedToken": maskPlainToken(fmt.Sprint(tokVal)),
	}
}

func (s *CapabilityService) PreviewOpenApiImport(specJSON, specURL string) (map[string]any, error) {
	raw := strings.TrimSpace(specJSON)
	if raw == "" && strings.TrimSpace(specURL) != "" {
		resp, err := s.http.Get(strings.TrimSpace(specURL))
		if err != nil {
			return nil, fmt.Errorf("拉取 OpenAPI Spec 失败: %w", err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
		raw = string(b)
	}
	if raw == "" {
		return nil, errors.New("请提供 OpenAPI JSON 或 Spec URL")
	}
	var doc map[string]any
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		return nil, fmt.Errorf("OpenAPI JSON 格式错误: %w", err)
	}
	title, version, suggestedBase := "OpenAPI", "", ""
	if info, ok := doc["info"].(map[string]any); ok {
		title = nonEmpty(fmt.Sprint(info["title"]), "OpenAPI")
		version = fmt.Sprint(info["version"])
		if version == "<nil>" {
			version = ""
		}
	}
	if servers, ok := doc["servers"].([]any); ok && len(servers) > 0 {
		if first, ok := servers[0].(map[string]any); ok {
			suggestedBase = fmt.Sprint(first["url"])
		}
	}
	tools := make([]map[string]any, 0)
	if paths, ok := doc["paths"].(map[string]any); ok {
		for pathStr, rawMethods := range paths {
			methods, ok := rawMethods.(map[string]any)
			if !ok {
				continue
			}
			for mKey, rawOp := range methods {
				method := strings.ToUpper(mKey)
				if method != "GET" && method != "POST" && method != "PUT" && method != "DELETE" && method != "PATCH" {
					continue
				}
				op, ok := rawOp.(map[string]any)
				if !ok {
					continue
				}
				opID := fmt.Sprint(op["operationId"])
				if opID == "" || opID == "<nil>" {
					slug := strings.Trim(regexp.MustCompile(`[^a-zA-Z0-9]+`).ReplaceAllString(pathStr, "_"), "_")
					opID = strings.ToLower(method) + "_" + slug
				}
				desc := nonEmpty(fmt.Sprint(op["summary"]), fmt.Sprint(op["description"]))
				if desc == "<nil>" {
					desc = method + " " + pathStr
				}
				tag := ""
				if tags, ok := op["tags"].([]any); ok && len(tags) > 0 {
					tag = fmt.Sprint(tags[0])
				}
				props := map[string]any{}
				reqFields := []string{}
				qMap := map[string]string{}
				if params, ok := op["parameters"].([]any); ok {
					for _, rp := range params {
						pm, ok := rp.(map[string]any)
						if !ok {
							continue
						}
						pn := fmt.Sprint(pm["name"])
						if pn == "" || pn == "<nil>" {
							continue
						}
						props[pn] = map[string]any{"type": "string", "description": fmt.Sprint(pm["description"])}
						if pm["required"] == true {
							reqFields = append(reqFields, pn)
						}
						if fmt.Sprint(pm["in"]) == "query" {
							qMap[pn] = "{{" + pn + "}}"
						}
					}
				}
				schemaObj := map[string]any{"type": "object", "properties": props}
				if len(reqFields) > 0 {
					schemaObj["required"] = reqFields
				}
				schemaBytes, _ := json.MarshalIndent(schemaObj, "", "  ")
				var qJSON any = nil
				if len(qMap) > 0 {
					qb, _ := json.Marshal(qMap)
					qJSON = string(qb)
				}
				tools = append(tools, map[string]any{
					"toolName":          opID,
					"description":       desc,
					"httpMethod":        method,
					"pathTemplate":      regexp.MustCompile(`\{([a-zA-Z0-9_]+)\}`).ReplaceAllString(pathStr, "{{$1}}"),
					"inputSchemaJson":   string(schemaBytes),
					"queryTemplateJson": qJSON,
					"tag":               tag,
				})
			}
		}
	}
	return map[string]any{
		"specTitle":        title,
		"specVersion":      version,
		"suggestedBaseUrl": suggestedBase,
		"tools":            tools,
	}, nil
}

func (s *CapabilityService) ApplyOpenApiImport(serverID uint64, overwrite bool, tools []model.McpCustomTool) map[string]any {
	imported, updated, skipped := 0, 0, 0
	errs := make([]string, 0)
	for _, t := range tools {
		var existing model.McpCustomTool
		found := s.db.Where("mcp_server_id = ? AND tool_name = ?", serverID, t.ToolName).First(&existing).Error == nil
		if found {
			if !overwrite {
				skipped++
				continue
			}
			if _, err := s.SaveCustomTool(serverID, &existing.ID, t); err != nil {
				errs = append(errs, t.ToolName+": "+err.Error())
			} else {
				updated++
			}
		} else {
			if _, err := s.SaveCustomTool(serverID, nil, t); err != nil {
				errs = append(errs, t.ToolName+": "+err.Error())
			} else {
				imported++
			}
		}
	}
	return map[string]any{
		"imported": imported,
		"updated":  updated,
		"skipped":  skipped,
		"errors":   errs,
	}
}

// --- Helpers ---

func (s *CapabilityService) decryptIfEnc(v string) string {
	if strings.HasPrefix(v, "ENC:") {
		if p, err := s.crypto.Decrypt(v); err == nil {
			return p
		}
	}
	return v
}

func renderPlaceholders(tpl string, args map[string]any, pathEscape bool) string {
	return placeholderRe.ReplaceAllStringFunc(tpl, func(match string) string {
		sub := placeholderRe.FindStringSubmatch(match)
		if len(sub) < 2 {
			return match
		}
		val, ok := args[sub[1]]
		if !ok || val == nil {
			return ""
		}
		str := fmt.Sprint(val)
		if pathEscape {
			return url.PathEscape(str)
		}
		return str
	})
}

func extractJSONPath(root any, path string) (any, bool) {
	cur := root
	for _, seg := range strings.Split(strings.TrimSpace(path), ".") {
		if seg == "" {
			continue
		}
		m, ok := cur.(map[string]any)
		if !ok {
			return nil, false
		}
		cur, ok = m[seg]
		if !ok {
			return nil, false
		}
	}
	return cur, true
}
