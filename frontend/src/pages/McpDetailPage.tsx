import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  FileUp,
  Globe,
  Lock,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Share2,
  Trash2,
  Wrench,
} from 'lucide-react';
import { apiRequest, isAdmin } from '../api/client';
import {
  describeTarget,
  isCustomGateway,
  prettyConfig,
  type CustomMcpTool,
  type CustomMcpToolTestResult,
  type McpCallLogItem,
  type McpItem,
  type McpTool,
  type McpToolsResult,
} from '../api/mcp';
import { CustomToolModal } from '../components/CustomToolModal';
import { McpFormModal } from '../components/McpFormModal';
import { ModalDialog } from '../components/ModalDialog';
import { OpenApiImportModal } from '../components/OpenApiImportModal';
import { useToast } from '../components/ToastProvider';

type ToolsState = 'loading' | 'success' | 'failure';
type DetailTab = 'core' | 'logs';
type ShareSnippetTab = 'cursor' | 'claude' | 'http';

interface GenericToolCallResult {
  ok: boolean;
  isError?: boolean;
  toolName: string;
  elapsedMs: number;
  content?: Array<{ type?: string; text?: string }>;
  raw?: unknown;
  error?: string | null;
}

function buildShareSnippets(
  item: McpItem,
  personalToken?: string
): { cursor: string; claude: string; http: string | null; endpoint: string | null; needsPlatformAuth: boolean } {
  const customGw = isCustomGateway(item);
  let parsed: { url?: string; command?: string; args?: unknown[] } = {};
  try {
    parsed = JSON.parse(item.configJson || '{}');
  } catch {
    parsed = {};
  }

  const httpUrl = item.gatewayEndpoint || (!customGw && item.transportType !== 'stdio' ? parsed.url || null : null);
  const needsPlatformAuth = Boolean(item.gatewayEndpoint);
  const bearerValue = `Bearer ${personalToken || '<你的个人MCP令牌>'}`;

  if (httpUrl) {
    const serverEntry: Record<string, unknown> = { url: httpUrl };
    if (needsPlatformAuth) {
      serverEntry.headers = { Authorization: bearerValue };
    }
    const cursor = JSON.stringify(
      {
        mcpServers: {
          [item.code]: serverEntry,
        },
      },
      null,
      2,
    );
    const claude = needsPlatformAuth
      ? `claude mcp add --transport http ${item.code} ${httpUrl} --header "Authorization: ${bearerValue}"`
      : `claude mcp add --transport http ${item.code} ${httpUrl}`;
    const http = needsPlatformAuth
      ? `curl -X POST "${httpUrl}" \\\n  -H "Authorization: ${bearerValue}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`
      : `curl -X POST "${httpUrl}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;
    return { cursor, claude, http, endpoint: httpUrl, needsPlatformAuth };
  }

  const cmd = parsed.command || 'npx';
  const args = Array.isArray(parsed.args) ? parsed.args.map(String) : [];
  const cursor = JSON.stringify(
    {
      mcpServers: {
        [item.code]: {
          command: cmd,
          args,
        },
      },
    },
    null,
    2,
  );
  const claude = `claude mcp add ${item.code} -- ${[cmd, ...args].join(' ')}`;
  return { cursor, claude, http: null, endpoint: null, needsPlatformAuth: false };
}

function parseSchemaParams(schemaInput: unknown): { paramNames: string[]; requiredSet: Set<string>; prettySchema: string } {
  let obj: { properties?: Record<string, unknown>; required?: string[] } = {};
  if (typeof schemaInput === 'string') {
    try {
      obj = JSON.parse(schemaInput || '{}');
    } catch {
      obj = {};
    }
  } else if (schemaInput && typeof schemaInput === 'object') {
    obj = schemaInput as { properties?: Record<string, unknown>; required?: string[] };
  }
  const paramNames = obj?.properties ? Object.keys(obj.properties) : [];
  const requiredSet = new Set(Array.isArray(obj?.required) ? obj.required : []);
  return {
    paramNames,
    requiredSet,
    prettySchema: JSON.stringify(obj ?? {}, null, 2),
  };
}

function buildSampleArgs(inputSchemaJson: string): string {
  try {
    const schema = JSON.parse(inputSchemaJson) as {
      properties?: Record<string, { type?: string }>;
    };
    const sample: Record<string, unknown> = {};
    if (schema.properties) {
      for (const [k, def] of Object.entries(schema.properties)) {
        if (def.type === 'integer' || def.type === 'number') sample[k] = 1;
        else if (def.type === 'boolean') sample[k] = true;
        else if (def.type === 'array') sample[k] = [];
        else if (def.type === 'object') sample[k] = {};
        else sample[k] = '';
      }
    }
    return JSON.stringify(sample, null, 2);
  } catch {
    return '{}';
  }
}

function callerSourceLabel(source: string): string {
  if (source === 'MCP_RPC') return '机器人调用';
  if (source === 'BOT_DRY_RUN') return '机器人试跑';
  if (source === 'ADMIN_DRY_RUN') return '页面试跑';
  return source;
}

function formatTransportLabel(transportType: string): string {
  if (transportType === 'streamable_http') return 'Streamable HTTP';
  if (transportType === 'stdio') return '本地进程 (stdio)';
  if (transportType === 'sse') return 'Server-Sent Events (SSE)';
  return transportType;
}

export function McpDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { notify, confirm } = useToast();
  const admin = isAdmin();

  const [item, setItem] = useState<McpItem | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toolsState, setToolsState] = useState<ToolsState>('loading');
  const [toolsResult, setToolsResult] = useState<McpToolsResult | null>(null);

  // Clean progressive toggles & modals (no clutter on main screen)
  const [activeTab, setActiveTab] = useState<DetailTab>('core');
  const [showRawConfig, setShowRawConfig] = useState(false);
  const [showSecrets, setShowSecrets] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareTab, setShareTab] = useState<ShareSnippetTab>('cursor');
  const [personalMcpToken, setPersonalMcpToken] = useState<string>('');
  const [editOpen, setEditOpen] = useState(false);
  const [expandedToolNames, setExpandedToolNames] = useState<Record<string, boolean>>({});

  // Custom HTTP Gateway tools & logs
  const [customTools, setCustomTools] = useState<CustomMcpTool[]>([]);
  const [callLogs, setCallLogs] = useState<McpCallLogItem[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [toolModalOpen, setToolModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [editingTool, setEditingTool] = useState<CustomMcpTool | null>(null);

  // Dry-run state (Custom HTTP Gateway tool)
  const [testingTool, setTestingTool] = useState<CustomMcpTool | null>(null);
  const [sampleArgsJson, setSampleArgsJson] = useState('{}');
  const [runningTest, setRunningTest] = useState(false);
  const [testResult, setTestResult] = useState<CustomMcpToolTestResult | null>(null);

  // Generic MCP tools/call test state (Built-in / External / non-admin)
  const [genericTestingTool, setGenericTestingTool] = useState<McpTool | null>(null);
  const [genericArgsJson, setGenericArgsJson] = useState('{}');
  const [genericRunning, setGenericRunning] = useState(false);
  const [genericResult, setGenericResult] = useState<GenericToolCallResult | null>(null);

  const loadCustomTools = async (serverId: number) => {
    try {
      const list = await apiRequest<CustomMcpTool[]>(`/api/mcps/${serverId}/custom-tools`);
      setCustomTools(list);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载工具列表失败', 'error');
    }
  };

  const loadCallLogs = async (serverId: number) => {
    setLogsLoading(true);
    try {
      const logs = await apiRequest<McpCallLogItem[]>(`/api/mcps/${serverId}/call-logs?limit=50`);
      setCallLogs(logs);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载调用日志失败', 'error');
    } finally {
      setLogsLoading(false);
    }
  };

  const loadItem = async () => {
    if (!id) return;
    try {
      const data = await apiRequest<McpItem>(`/api/mcps/${id}`);
      setItem(data);
      setLoadError(null);
      if (admin && isCustomGateway(data)) {
        await Promise.all([loadCustomTools(data.id), loadCallLogs(data.id)]);
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '加载 MCP 详情失败');
    }
  };

  const loadTools = async () => {
    if (!id) return;
    setToolsState('loading');
    setToolsResult(null);
    try {
      const data = await apiRequest<McpToolsResult>(`/api/mcps/${id}/tools`);
      setToolsResult(data);
      setToolsState(data.reachable ? 'success' : 'failure');
    } catch (e) {
      setToolsResult({ reachable: false, tools: [], detail: e instanceof Error ? e.message : '检测失败' });
      setToolsState('failure');
    }
  };

  useEffect(() => {
    setActiveTab('core');
    setShowRawConfig(false);
    setExpandedToolNames({});
    loadItem();
    loadTools();
    apiRequest<{ token: string }>('/api/profile/mcp-token')
      .then((res) => {
        if (res?.token) setPersonalMcpToken(res.token);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const toggleExpandTool = (key: string) => {
    setExpandedToolNames((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(label, 'success');
    } catch {
      notify('复制失败，请手动选择文本复制', 'error');
    }
  };

  const handleToggleVisibility = async () => {
    if (!item) return;
    const nextVisible = !(item.publicVisible ?? true);
    try {
      const updated = await apiRequest<McpItem>(`/api/mcps/${item.id}/visibility`, {
        method: 'PUT',
        body: JSON.stringify({ publicVisible: nextVisible }),
      });
      setItem(updated);
      notify(nextVisible ? '已设为公开共享' : '已设为仅内部可见', 'success');
    } catch (e) {
      notify(e instanceof Error ? e.message : '切换共享状态失败', 'error');
    }
  };

  const handleDelete = async () => {
    if (!item) return;
    const ok = await confirm({
      title: '删除 MCP 服务',
      message: `确认删除「${item.name} (${item.code})」及其关联配置吗？`,
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/mcps/${item.id}`, { method: 'DELETE' });
      notify('MCP 已删除', 'success');
      navigate('/mcps');
    } catch (e) {
      notify(e instanceof Error ? e.message : '删除失败', 'error');
    }
  };

  const handleDeleteTool = async (tool: CustomMcpTool) => {
    if (!item) return;
    const ok = await confirm({
      title: '删除工具',
      message: `确认删除工具「${tool.toolName}」吗？删除后机器人将无法再调用该工具。`,
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/mcps/${item.id}/custom-tools/${tool.id}`, { method: 'DELETE' });
      notify('工具已删除', 'success');
      await loadCustomTools(item.id);
      await loadTools();
    } catch (e) {
      notify(e instanceof Error ? e.message : '删除失败', 'error');
    }
  };

  const openDryRun = (tool: CustomMcpTool) => {
    setTestingTool(tool);
    setSampleArgsJson(buildSampleArgs(tool.inputSchemaJson));
    setTestResult(null);
  };

  const openGenericTest = (tool: McpTool) => {
    setGenericTestingTool(tool);
    setGenericArgsJson(buildSampleArgs(JSON.stringify(tool.inputSchema ?? {})));
    setGenericResult(null);
  };

  const runGenericTest = async () => {
    if (!item || !genericTestingTool) return;
    setGenericRunning(true);
    setGenericResult(null);
    try {
      const parsedArgs = genericArgsJson.trim() ? JSON.parse(genericArgsJson) : {};
      const res = await apiRequest<GenericToolCallResult>(`/api/mcps/${item.id}/tools/call`, {
        method: 'POST',
        body: JSON.stringify({ toolName: genericTestingTool.name, arguments: parsedArgs }),
      });
      setGenericResult(res);
    } catch (e) {
      notify(e instanceof Error ? e.message : '测试调用失败', 'error');
    } finally {
      setGenericRunning(false);
    }
  };

  const runDryRun = async () => {
    if (!item || !testingTool) return;
    setRunningTest(true);
    setTestResult(null);
    try {
      const parsedArgs = sampleArgsJson.trim() ? JSON.parse(sampleArgsJson) : {};
      const res = await apiRequest<CustomMcpToolTestResult>(
        `/api/mcps/${item.id}/custom-tools/${testingTool.id}/test`,
        {
          method: 'POST',
          body: JSON.stringify({ arguments: parsedArgs }),
        },
      );
      setTestResult(res);
      await loadCallLogs(item.id);
    } catch (e) {
      notify(e instanceof Error ? e.message : '试跑失败', 'error');
    } finally {
      setRunningTest(false);
    }
  };

  if (loadError) {
    return (
      <div>
        <div style={{ marginBottom: 12 }}>
          <Link to="/mcps" className="btn btn-sm" style={{ textDecoration: 'none' }}>
            <ArrowLeft size={14} /> 返回 MCP 能力集市
          </Link>
        </div>
        <div className="alert-error">{loadError}</div>
      </div>
    );
  }

  if (!item) {
    return (
      <div className="form-stack">
        <div className="skeleton" style={{ height: 80 }} />
        <div className="skeleton" style={{ height: 180 }} />
        <div className="skeleton" style={{ height: 260 }} />
      </div>
    );
  }

  const customGateway = isCustomGateway(item);
  const pub = item.publicVisible ?? true;
  const snippets = buildShareSnippets(item, personalMcpToken);
  const activeShareCode =
    shareTab === 'cursor'
      ? snippets.cursor
      : shareTab === 'claude'
        ? snippets.claude
        : snippets.http || snippets.cursor;

  const protocolTools = toolsResult?.tools ?? [];
  const totalToolsCount = admin && customGateway ? customTools.length : protocolTools.length;
  const targetDesc = describeTarget(item);

  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <Link to="/mcps" className="btn btn-sm" style={{ textDecoration: 'none' }}>
          <ArrowLeft size={14} /> 返回 MCP 能力集市
        </Link>
      </div>

      {/* Clean Header: Clear Identity & Secondary Global Actions */}
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0 }}>{item.name}</h1>
            {item.builtin && <span className="badge badge-blue">内置核心</span>}
            {!item.builtin && customGateway && <span className="badge badge-blue">自建 HTTP 网关</span>}
            {!item.builtin && !customGateway && <span className="badge">外部接入</span>}
            {!item.enabled && <span className="badge badge-orange">已停用</span>}
            {admin && (
              <span className={`badge ${pub ? 'badge-green' : ''}`}>
                {pub ? '公开共享' : '仅内部'}
              </span>
            )}
          </div>
          <p className="page-subtitle" style={{ marginTop: 6 }}>
            {item.description || '统一管理该 MCP 服务的连接鉴权配置与对外暴露的工具能力'}
          </p>
        </div>

        <div className="actions-row">
          <button type="button" className="btn" onClick={() => setShareModalOpen(true)}>
            <Share2 size={15} /> 接入外部 / IDE
          </button>
          {admin && (
            <>
              <button type="button" className="btn" onClick={handleToggleVisibility}>
                {pub ? (
                  <>
                    <Lock size={14} /> 设为仅内部
                  </>
                ) : (
                  <>
                    <Globe size={14} /> 设为公开
                  </>
                )}
              </button>
              {!item.builtin && (
                <button type="button" className="btn btn-danger" onClick={handleDelete}>
                  <Trash2 size={15} /> 删除服务
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Primary Tab First ("MCP 协议与工具"), Secondary Audit Logs Last */}
      {admin && customGateway && (
        <div className="pill-tabs" role="tablist" style={{ marginBottom: 18 }}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'core'}
            className={`pill-tab ${activeTab === 'core' ? 'active' : ''}`}
            onClick={() => setActiveTab('core')}
          >
            <Settings2 size={14} /> MCP 协议与工具 ({totalToolsCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'logs'}
            className={`pill-tab ${activeTab === 'logs' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('logs');
              loadCallLogs(item.id);
            }}
          >
            <Activity size={14} /> 调用日志 ({callLogs.length})
          </button>
        </div>
      )}

      {activeTab === 'core' ? (
        <div className="form-stack" style={{ gap: 18 }}>
          {/* LAYER 1 (TOP PRIORITY): MCP Protocol & Service Connection Config */}
          <section className="card">
            <div className="actions-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Settings2 size={17} color="var(--primary)" />
                <strong style={{ fontSize: '0.98rem' }}>MCP 协议与连接配置</strong>
                {toolsState === 'loading' ? (
                  <span className="badge badge-info">连通检测中…</span>
                ) : toolsState === 'failure' ? (
                  <span className="badge badge-red">
                    <span className="status-pill-dot" /> 连接异常
                  </span>
                ) : (
                  <span className="badge badge-green">
                    <span className="status-pill-dot" /> 已连通
                  </span>
                )}
              </div>

              <div className="actions-row">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={loadTools}
                  disabled={toolsState === 'loading'}
                >
                  <RefreshCw size={13} className={toolsState === 'loading' ? 'spin' : undefined} />
                  {toolsState === 'loading' ? '检测中…' : '检测连通性'}
                </button>
                {admin && !item.builtin && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => setEditOpen(true)}
                  >
                    <Pencil size={13} /> 修改连接与鉴权
                  </button>
                )}
              </div>
            </div>

            <p className="page-subtitle" style={{ marginTop: 6 }}>
              {item.builtin
                ? '平台内置核心 MCP 服务，由后端直接托管运行。'
                : customGateway
                  ? '配置目标业务系统（如 Jenkins）的基础地址与公共鉴权凭证，下方所有工具均复用此连接。'
                  : '配置外部 MCP Server 的传输方式、启动命令或远程地址。'}
            </p>

            {/* Crisp Structured Key-Value Summary */}
            <div className="mcp-kv-grid">
              <div className="mcp-kv-box">
                <span className="mcp-kv-label">服务编码 / 传输协议</span>
                <div className="mcp-kv-val">
                  <code>{item.code}</code>
                  <span className="badge" style={{ fontSize: '0.7rem' }}>{formatTransportLabel(item.transportType)}</span>
                </div>
              </div>

              <div className="mcp-kv-box">
                <span className="mcp-kv-label">{customGateway ? '下游服务地址 (Base URL)' : '连接目标'}</span>
                <div className="mcp-kv-val">
                  <code title={targetDesc}>{targetDesc}</code>
                </div>
              </div>

              {item.gatewayEndpoint && (
                <div className="mcp-kv-box">
                  <span className="mcp-kv-label">对外 MCP 协议端点</span>
                  <div className="mcp-kv-val">
                    <code title={item.gatewayEndpoint}>{item.gatewayEndpoint}</code>
                    <button
                      type="button"
                      className="btn-icon-ghost"
                      style={{ width: 24, height: 24, flexShrink: 0 }}
                      title="复制 MCP 端点地址"
                      onClick={() => copyText(item.gatewayEndpoint!, 'MCP 协议端点已复制')}
                    >
                      <Copy size={13} />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {toolsState === 'failure' && (
              <div className="alert-error" style={{ marginTop: 14 }}>
                <strong>无法连接或读取工具清单</strong>
                {toolsResult?.detail && (
                  <pre style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '0.78rem', fontFamily: 'var(--font-mono)' }}>
                    {toolsResult.detail}
                  </pre>
                )}
              </div>
            )}

            {/* Collapsible Raw Config JSON for Admins (No Default Visual Noise) */}
            {admin && (
              <div className="progressive-section" style={{ marginTop: 14 }}>
                <button
                  type="button"
                  className="progressive-toggle"
                  onClick={() => setShowRawConfig((v) => !v)}
                >
                  <span>
                    查看底层连接配置 JSON
                    <span className="progressive-toggle-sub">敏感凭证已 AES-GCM 加密存储并默认脱敏</span>
                  </span>
                  {showRawConfig ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>

                {showRawConfig && (
                  <div className="progressive-body">
                    <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                      {!item.builtin && (
                        <button type="button" className="btn btn-sm" onClick={() => setShowSecrets((v) => !v)}>
                          {showSecrets ? <EyeOff size={13} /> : <Eye size={13} />}
                          {showSecrets ? '隐藏敏感字段' : '显示敏感字段'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          copyText(
                            prettyConfig(item.configJson, showSecrets),
                            showSecrets ? '配置 JSON 已复制（含敏感字段）' : '配置 JSON 已复制（已脱敏）',
                          )
                        }
                      >
                        <Copy size={13} /> 复制 JSON
                      </button>
                    </div>
                    <pre className="code-viewer" style={{ margin: 0, maxHeight: 280 }}>
                      {prettyConfig(item.configJson, showSecrets)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* LAYER 2 (UNIFIED): Single Consolidated Tools List (Editable & Testable in One Place!) */}
          <section className="card">
            <div className="actions-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Wrench size={17} color="var(--primary)" />
                <strong style={{ fontSize: '0.98rem' }}>工具能力清单</strong>
                <span className="badge">{totalToolsCount} 个工具</span>
              </div>

              {admin && customGateway ? (
                <div className="actions-row">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setImportModalOpen(true)}
                  >
                    <FileUp size={14} /> 导入 OpenAPI
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      setEditingTool(null);
                      setToolModalOpen(true);
                    }}
                  >
                    <Plus size={14} /> 新增工具
                  </button>
                </div>
              ) : (
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  点击任意工具查看入参定义或直接在线测试
                </span>
              )}
            </div>

            {admin && customGateway ? (
              <>
                <p className="page-subtitle" style={{ margin: '6px 0 14px' }}>
                  每个工具对应下游服务的一个 HTTP 接口，可随时点击「编辑」调整请求路径与参数 Schema，或点击「试跑」在线验证。
                </p>

                {customTools.length === 0 ? (
                  <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
                    尚未添加任何工具，点击右上角「新增工具」或「导入 OpenAPI」开始配置。
                  </div>
                ) : (
                  <div className="form-stack" style={{ gap: 10 }}>
                    {customTools.map((ct) => {
                      const expanded = !!expandedToolNames[ct.toolName];
                      const { paramNames, requiredSet, prettySchema } = parseSchemaParams(ct.inputSchemaJson);
                      return (
                        <div key={ct.id} className="mcp-unified-tool">
                          <div
                            className="mcp-unified-tool-head"
                            role="button"
                            tabIndex={0}
                            onClick={() => toggleExpandTool(ct.toolName)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                toggleExpandTool(ct.toolName);
                              }
                            }}
                          >
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span className="badge badge-blue mono" style={{ fontSize: '0.7rem' }}>
                                  {ct.httpMethod}
                                </span>
                                <strong className="mono" style={{ fontSize: '0.88rem' }}>{ct.toolName}</strong>
                                <code style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                  {ct.pathTemplate}
                                </code>
                                {paramNames.length > 0 && (
                                  <span className="badge" style={{ fontSize: '0.7rem' }}>{paramNames.length} 参数</span>
                                )}
                                {!ct.enabled && <span className="badge badge-orange">已停用</span>}
                              </div>
                              <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: 5 }}>
                                {ct.description || '暂无工具描述'}
                              </div>
                            </div>

                            <div
                              className="actions-row"
                              style={{ flexShrink: 0 }}
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              <button type="button" className="btn btn-sm" onClick={() => openDryRun(ct)}>
                                <Play size={12} /> 试跑
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setEditingTool(ct);
                                  setToolModalOpen(true);
                                }}
                              >
                                <Pencil size={12} /> 编辑
                              </button>
                              <button
                                type="button"
                                className="btn-icon-ghost"
                                title="删除该工具"
                                aria-label={`删除 ${ct.toolName}`}
                                onClick={() => handleDeleteTool(ct)}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>

                          {expanded && (
                            <div className="mcp-unified-tool-body">
                              {paramNames.length > 0 && (
                                <div className="actions-row">
                                  <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>入参字段：</span>
                                  {paramNames.map((p) => (
                                    <span key={p} className={`badge mono ${requiredSet.has(p) ? 'badge-orange' : ''}`}>
                                      {p}{requiredSet.has(p) ? ' · 必填' : ''}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <pre className="code-viewer" style={{ margin: 0, maxHeight: 240 }}>
                                {prettySchema}
                              </pre>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <div style={{ marginTop: 14 }}>
                {toolsState === 'loading' && (
                  <div className="form-stack">
                    <div className="skeleton" style={{ height: 58 }} />
                    <div className="skeleton" style={{ height: 58 }} />
                  </div>
                )}

                {toolsState === 'success' && protocolTools.length === 0 && (
                  <p className="page-subtitle" style={{ textAlign: 'center', padding: '20px 0' }}>
                    该 MCP 服务当前未声明任何可用工具。
                  </p>
                )}

                {toolsState === 'success' && protocolTools.length > 0 && (
                  <div className="form-stack" style={{ gap: 10 }}>
                    {protocolTools.map((tool) => {
                      const expanded = !!expandedToolNames[tool.name];
                      const { paramNames, requiredSet, prettySchema } = parseSchemaParams(tool.inputSchema);
                      return (
                        <div key={tool.name} className="mcp-unified-tool">
                          <div
                            className="mcp-unified-tool-head"
                            role="button"
                            tabIndex={0}
                            onClick={() => toggleExpandTool(tool.name)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                toggleExpandTool(tool.name);
                              }
                            }}
                          >
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <strong className="mono" style={{ fontSize: '0.88rem' }}>{tool.name}</strong>
                                {paramNames.length > 0 && (
                                  <span className="badge" style={{ fontSize: '0.7rem' }}>{paramNames.length} 参数</span>
                                )}
                              </div>
                              <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: 5 }}>
                                {tool.description || '暂无工具描述'}
                              </div>
                            </div>

                            <div
                              className="actions-row"
                              style={{ flexShrink: 0 }}
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              <button type="button" className="btn btn-sm" onClick={() => openGenericTest(tool)}>
                                <Play size={12} /> 在线测试
                              </button>
                            </div>
                          </div>

                          {expanded && (
                            <div className="mcp-unified-tool-body">
                              {paramNames.length > 0 && (
                                <div className="actions-row">
                                  <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>入参字段：</span>
                                  {paramNames.map((p) => (
                                    <span key={p} className={`badge mono ${requiredSet.has(p) ? 'badge-orange' : ''}`}>
                                      {p}{requiredSet.has(p) ? ' · 必填' : ''}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <pre className="code-viewer" style={{ margin: 0, maxHeight: 240 }}>
                                {prettySchema}
                              </pre>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      ) : (
        /* SECONDARY TAB: Call Audit Logs */
        <section className="card">
          <div className="actions-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Activity size={16} color="var(--primary)" />
              <strong>调用日志（最近 50 条）</strong>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => loadCallLogs(item.id)}
              disabled={logsLoading}
            >
              <RefreshCw size={14} className={logsLoading ? 'spin' : undefined} />
              刷新日志
            </button>
          </div>

          {callLogs.length === 0 ? (
            <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
              暂无调用记录。机器人调用或在工具清单点击「试跑」后，这里会记录请求耗时、状态码与响应预览。
            </div>
          ) : (
            <div className="mcp-tool-list">
              {callLogs.map((log) => (
                <details key={log.id} className="mcp-tool">
                  <summary>
                    <span className={`badge ${log.success ? 'badge-green' : 'badge-red'}`}>
                      {log.success ? '成功' : '失败'} {log.statusCode || '-'}
                    </span>
                    <span className="badge badge-blue mono">{log.httpMethod || 'HTTP'}</span>
                    <span className="mono">{log.toolName}</span>
                    <span className="badge">{callerSourceLabel(log.callerSource)}</span>
                    <span className="badge">{log.elapsedMs} ms</span>
                    <span style={{ marginLeft: 'auto', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </summary>
                  {log.resolvedUrl && (
                    <p className="mono" style={{ fontSize: '0.78rem', wordBreak: 'break-all', marginTop: 8 }}>
                      {log.httpMethod} {log.resolvedUrl}
                    </p>
                  )}
                  {log.errorMessage && (
                    <div className="alert-error" style={{ marginTop: 8 }}>{log.errorMessage}</div>
                  )}
                  {log.requestArgsJson && (
                    <>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 8 }}>请求参数：</div>
                      <pre className="code-viewer" style={{ margin: '4px 0 0', maxHeight: 180 }}>
                        {log.requestArgsJson}
                      </pre>
                    </>
                  )}
                  {log.responsePreview && (
                    <>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 8 }}>
                        响应预览{log.truncated ? '（已截断）' : ''}：
                      </div>
                      <pre className="code-viewer" style={{ margin: '4px 0 0', maxHeight: 240 }}>
                        {log.responsePreview}
                      </pre>
                    </>
                  )}
                </details>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Clean Modal for One-Click External IDE / Business System Integration (No Main-Page Code Clutter!) */}
      <ModalDialog
        open={shareModalOpen}
        title={`一键接入 · ${item.name}`}
        onClose={() => setShareModalOpen(false)}
      >
        <div className="form-stack">
          <p className="page-subtitle" style={{ margin: 0 }}>
            {snippets.endpoint
              ? '复制以下配置到 Cursor、Windsurf、Claude Code 或外部业务系统，即可直接调用本服务的全部工具。'
              : '复制以下配置到本地 IDE 或 CLI 配置文件中即可挂载该 MCP 服务。'}
          </p>

          {snippets.needsPlatformAuth && (
            <div className="stage-card" style={{ padding: '9px 12px', fontSize: '0.78rem', color: 'var(--text-secondary)', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
              <span>
                已自动填入你的专属访问令牌（Bearer Token），复制后开箱即用。
              </span>
              <Link
                to="/profile?tab=mcp"
                style={{ color: 'var(--primary)', fontWeight: 600, textDecoration: 'none' }}
                onClick={() => setShareModalOpen(false)}
              >
                去个人中心管理 / 重置令牌 →
              </Link>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="pill-tabs">
              <button
                type="button"
                className={`pill-tab ${shareTab === 'cursor' ? 'active' : ''}`}
                onClick={() => setShareTab('cursor')}
              >
                Cursor / IDE (JSON)
              </button>
              <button
                type="button"
                className={`pill-tab ${shareTab === 'claude' ? 'active' : ''}`}
                onClick={() => setShareTab('claude')}
              >
                Claude Code CLI
              </button>
              {snippets.http && (
                <button
                  type="button"
                  className={`pill-tab ${shareTab === 'http' ? 'active' : ''}`}
                  onClick={() => setShareTab('http')}
                >
                  HTTP 调用示例
                </button>
              )}
            </div>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => copyText(activeShareCode, '接入配置已复制')}
            >
              <Copy size={13} /> 复制代码
            </button>
          </div>

          <pre className="code-viewer" style={{ margin: 0, maxHeight: 300 }}>
            {activeShareCode}
          </pre>
        </div>
      </ModalDialog>

      <McpFormModal
        open={editOpen}
        editing={item}
        onClose={() => setEditOpen(false)}
        onSaved={(saved) => {
          setItem(saved);
          setEditOpen(false);
          loadTools();
        }}
      />

      {customGateway && (
        <>
          <CustomToolModal
            open={toolModalOpen}
            serverId={item.id}
            baseUrl={targetDesc !== '-' ? targetDesc : undefined}
            editing={editingTool}
            onClose={() => setToolModalOpen(false)}
            onSaved={async () => {
              setToolModalOpen(false);
              await loadCustomTools(item.id);
              await loadTools();
            }}
          />
          <OpenApiImportModal
            open={importModalOpen}
            serverId={item.id}
            onClose={() => setImportModalOpen(false)}
            onImported={async () => {
              setImportModalOpen(false);
              await loadCustomTools(item.id);
              await loadTools();
            }}
          />
        </>
      )}

      {/* Dry-Run Modal for Custom HTTP Tools */}
      <ModalDialog
        open={!!testingTool}
        title={testingTool ? `在线试跑：${testingTool.toolName}` : '在线试跑'}
        onClose={() => setTestingTool(null)}
      >
        {testingTool && (
          <div className="form-stack">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="badge badge-blue mono">{testingTool.httpMethod}</span>
              <code className="mono">{testingTool.pathTemplate}</code>
            </div>
            <div className="field">
              <label htmlFor="dry-run-args">测试入参 JSON（模拟 AI 调用时传入的参数）</label>
              <textarea
                id="dry-run-args"
                className="mono"
                rows={6}
                value={sampleArgsJson}
                onChange={(e) => setSampleArgsJson(e.target.value)}
              />
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setTestingTool(null)}>
                关闭
              </button>
              <button type="button" className="btn btn-primary" onClick={runDryRun} disabled={runningTest}>
                <Play size={14} /> {runningTest ? '请求中…' : '立即试跑'}
              </button>
            </div>

            {testResult && (
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <div className="actions-row" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
                  <span className={`badge ${testResult.ok ? 'badge-green' : 'badge-red'}`}>
                    {testResult.ok ? '成功' : '失败'} · HTTP {testResult.statusCode || '-'}
                  </span>
                  <span className="badge">{testResult.elapsedMs} ms</span>
                  {testResult.truncated && <span className="badge badge-orange">已截断</span>}
                </div>
                {testResult.resolvedUrl && (
                  <p className="page-subtitle mono" style={{ margin: '0 0 8px', wordBreak: 'break-all' }}>
                    {testResult.method} {testResult.resolvedUrl}
                  </p>
                )}
                {testResult.error && (
                  <div className="alert-error" style={{ marginBottom: 8 }}>{testResult.error}</div>
                )}
                <pre className="code-viewer" style={{ margin: 0, maxHeight: 320 }}>
                  {typeof testResult.data === 'string'
                    ? testResult.data
                    : JSON.stringify(testResult.data ?? null, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </ModalDialog>

      {/* Generic MCP Tool Test Modal */}
      <ModalDialog
        open={!!genericTestingTool}
        title={genericTestingTool ? `在线测试工具：${genericTestingTool.name}` : '在线测试工具'}
        onClose={() => setGenericTestingTool(null)}
      >
        {genericTestingTool && (
          <div className="form-stack">
            {genericTestingTool.description && (
              <p className="page-subtitle" style={{ margin: 0 }}>{genericTestingTool.description}</p>
            )}
            <div className="field">
              <label htmlFor="generic-tool-args">调用参数 JSON</label>
              <textarea
                id="generic-tool-args"
                className="mono"
                rows={7}
                value={genericArgsJson}
                onChange={(e) => setGenericArgsJson(e.target.value)}
              />
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setGenericTestingTool(null)}>
                关闭
              </button>
              <button type="button" className="btn btn-primary" onClick={runGenericTest} disabled={genericRunning}>
                <Play size={14} /> {genericRunning ? '执行中…' : '立即执行'}
              </button>
            </div>

            {genericResult && (
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <div className="actions-row" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
                  <span className={`badge ${genericResult.ok ? 'badge-green' : 'badge-red'}`}>
                    {genericResult.ok ? '执行成功' : '执行失败'}
                  </span>
                  <span className="badge">{genericResult.elapsedMs} ms</span>
                </div>
                {genericResult.error && (
                  <div className="alert-error" style={{ marginBottom: 8 }}>{genericResult.error}</div>
                )}
                <pre className="code-viewer" style={{ margin: 0, maxHeight: 340 }}>
                  {(() => {
                    if (Array.isArray(genericResult.content) && genericResult.content.length > 0) {
                      const texts = genericResult.content
                        .map((c) => c?.text ?? JSON.stringify(c, null, 2))
                        .join('\n');
                      try {
                        return JSON.stringify(JSON.parse(texts), null, 2);
                      } catch {
                        return texts;
                      }
                    }
                    return JSON.stringify(genericResult.raw ?? genericResult, null, 2);
                  })()}
                </pre>
              </div>
            )}
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
