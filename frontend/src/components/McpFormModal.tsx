import React, { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import {
  DEFAULT_CUSTOM_GATEWAY_CONFIG,
  DEFAULT_MCP_CONFIG,
  isCustomGateway,
  type McpItem,
  type McpSourceType,
} from '../api/mcp';
import { ModalDialog } from './ModalDialog';
import { useToast } from './ToastProvider';

interface McpFormModalProps {
  open: boolean;
  editing: McpItem | null;
  onClose: () => void;
  onSaved: (saved: McpItem, created: boolean) => void;
}

interface DynamicTokenCfg {
  enabled: boolean;
  url: string;
  method: string;
  headersJson: string;
  body: string;
  tokenPath: string;
  expiresInPath: string;
  defaultTtlSeconds: number;
  injectHeader: string;
  injectPrefix: string;
}

interface ParsedGatewayCfg {
  baseUrl: string;
  headersJson: string;
  secretsJson: string;
  defaultTimeoutMs: number;
  maxResponseChars: number;
  dynamicToken: DynamicTokenCfg;
}

const DEFAULT_DYNAMIC_TOKEN: DynamicTokenCfg = {
  enabled: false,
  url: '',
  method: 'POST',
  headersJson: '{}',
  body: '{"client_id":"{{secret.client_id}}","client_secret":"{{secret.client_secret}}"}',
  tokenPath: 'data.access_token',
  expiresInPath: 'data.expires_in',
  defaultTtlSeconds: 3600,
  injectHeader: 'Authorization',
  injectPrefix: 'Bearer ',
};

function parseGatewayConfig(raw: string): ParsedGatewayCfg {
  try {
    const obj = JSON.parse(raw) as {
      baseUrl?: string;
      headers?: Record<string, unknown>;
      secrets?: Record<string, unknown>;
      defaultTimeoutMs?: number;
      maxResponseChars?: number;
      dynamicToken?: {
        enabled?: boolean;
        url?: string;
        method?: string;
        headers?: Record<string, unknown>;
        body?: string;
        tokenPath?: string;
        expiresInPath?: string;
        defaultTtlSeconds?: number;
        injectHeader?: string;
        injectPrefix?: string;
      };
    };
    const dt = obj.dynamicToken;
    return {
      baseUrl: obj.baseUrl ?? '',
      headersJson: JSON.stringify(obj.headers ?? {}, null, 2),
      secretsJson: JSON.stringify(obj.secrets ?? {}, null, 2),
      defaultTimeoutMs: obj.defaultTimeoutMs ?? 10000,
      maxResponseChars: obj.maxResponseChars ?? 12000,
      dynamicToken: dt
        ? {
            enabled: Boolean(dt.enabled),
            url: dt.url ?? '',
            method: dt.method ?? 'POST',
            headersJson: JSON.stringify(dt.headers ?? {}, null, 2),
            body: dt.body ?? '',
            tokenPath: dt.tokenPath ?? 'data.access_token',
            expiresInPath: dt.expiresInPath ?? 'data.expires_in',
            defaultTtlSeconds: dt.defaultTtlSeconds ?? 3600,
            injectHeader: dt.injectHeader ?? 'Authorization',
            injectPrefix: dt.injectPrefix ?? 'Bearer ',
          }
        : { ...DEFAULT_DYNAMIC_TOKEN },
    };
  } catch {
    return {
      baseUrl: '',
      headersJson: '{}',
      secretsJson: '{}',
      defaultTimeoutMs: 10000,
      maxResponseChars: 12000,
      dynamicToken: { ...DEFAULT_DYNAMIC_TOKEN },
    };
  }
}

export function McpFormModal({ open, editing, onClose, onSaved }: McpFormModalProps) {
  const { notify } = useToast();
  const [sourceType, setSourceType] = useState<McpSourceType>('EXTERNAL');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [transportType, setTransportType] = useState('stdio');
  const [configJson, setConfigJson] = useState(DEFAULT_MCP_CONFIG);

  // 自建 HTTP 网关友好表单字段
  const [baseUrl, setBaseUrl] = useState('https://api.example.com');
  const [headersJson, setHeadersJson] = useState('{\n  "Authorization": "Bearer your-token"\n}');
  const [secretsJson, setSecretsJson] = useState('{}');
  const [defaultTimeoutMs, setDefaultTimeoutMs] = useState(10000);
  const [maxResponseChars, setMaxResponseChars] = useState(12000);
  const [dtCfg, setDtCfg] = useState<DynamicTokenCfg>({ ...DEFAULT_DYNAMIC_TOKEN });
  const [testingToken, setTestingToken] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      const gateway = isCustomGateway(editing);
      setSourceType(gateway ? 'CUSTOM_GATEWAY' : 'EXTERNAL');
      setCode(editing.code);
      setName(editing.name);
      setDescription(editing.description || '');
      setTransportType(editing.transportType);
      setConfigJson(editing.configJson);
      if (gateway) {
        const parsed = parseGatewayConfig(editing.configJson);
        setBaseUrl(parsed.baseUrl);
        setHeadersJson(parsed.headersJson);
        setSecretsJson(parsed.secretsJson);
        setDefaultTimeoutMs(parsed.defaultTimeoutMs);
        setMaxResponseChars(parsed.maxResponseChars);
        setDtCfg(parsed.dynamicToken);
      }
    } else {
      setSourceType('EXTERNAL');
      setCode('');
      setName('');
      setDescription('');
      setTransportType('stdio');
      setConfigJson(DEFAULT_MCP_CONFIG);
      const parsed = parseGatewayConfig(DEFAULT_CUSTOM_GATEWAY_CONFIG);
      setBaseUrl(parsed.baseUrl);
      setHeadersJson(parsed.headersJson);
      setSecretsJson(parsed.secretsJson);
      setDefaultTimeoutMs(parsed.defaultTimeoutMs);
      setMaxResponseChars(parsed.maxResponseChars);
      setDtCfg(parsed.dynamicToken);
    }
  }, [open, editing]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      let finalConfigJson = configJson;
      let finalTransport = transportType;

      if (sourceType === 'CUSTOM_GATEWAY') {
        let parsedHeaders: Record<string, unknown> = {};
        if (headersJson.trim()) {
          const parsed = JSON.parse(headersJson);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('公共请求头必须是合法的 JSON 对象');
          }
          parsedHeaders = parsed as Record<string, unknown>;
        }
        let parsedSecrets: Record<string, unknown> = {};
        if (secretsJson.trim()) {
          const parsed = JSON.parse(secretsJson);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('业务密钥变量必须是合法的 JSON 对象');
          }
          parsedSecrets = parsed as Record<string, unknown>;
        }
        let parsedDtHeaders: Record<string, unknown> = {};
        if (dtCfg.enabled && dtCfg.headersJson.trim()) {
          const parsed = JSON.parse(dtCfg.headersJson);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('动态 Token 请求头必须是合法的 JSON 对象');
          }
          parsedDtHeaders = parsed as Record<string, unknown>;
        }
        finalConfigJson = JSON.stringify(
          {
            baseUrl: baseUrl.trim(),
            headers: parsedHeaders,
            secrets: parsedSecrets,
            defaultTimeoutMs: Number(defaultTimeoutMs) || 10000,
            maxResponseChars: Number(maxResponseChars) || 12000,
            dynamicToken: dtCfg.enabled
              ? {
                  enabled: true,
                  url: dtCfg.url.trim(),
                  method: dtCfg.method,
                  headers: parsedDtHeaders,
                  body: dtCfg.body,
                  tokenPath: dtCfg.tokenPath.trim() || 'access_token',
                  expiresInPath: dtCfg.expiresInPath.trim(),
                  defaultTtlSeconds: Number(dtCfg.defaultTtlSeconds) || 3600,
                  injectHeader: dtCfg.injectHeader.trim(),
                  injectPrefix: dtCfg.injectPrefix,
                }
              : { enabled: false },
          },
          null,
          2,
        );
        finalTransport = 'streamable_http';
      }

      const body = JSON.stringify({
        code,
        name,
        description,
        sourceType,
        transportType: finalTransport,
        configJson: finalConfigJson,
        enabled: editing ? editing.enabled : true,
      });
      const saved = editing
        ? await apiRequest<McpItem>(`/api/mcps/${editing.id}`, { method: 'PUT', body })
        : await apiRequest<McpItem>('/api/mcps', { method: 'POST', body });
      notify('MCP 配置已保存', 'success');
      onSaved(saved, !editing);
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error');
    }
  };

  return (
    <ModalDialog
      open={open}
      title={editing ? `修改服务连接与鉴权 · ${editing.name}` : '新增 MCP 服务'}
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={handleSave}>
        {!editing && (
          <div className="field">
            <label>创建模式</label>
            <div className="pill-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={sourceType === 'EXTERNAL'}
                className={`pill-tab ${sourceType === 'EXTERNAL' ? 'active' : ''}`}
                onClick={() => setSourceType('EXTERNAL')}
              >
                接入外部 MCP
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceType === 'CUSTOM_GATEWAY'}
                className={`pill-tab ${sourceType === 'CUSTOM_GATEWAY' ? 'active' : ''}`}
                onClick={() => setSourceType('CUSTOM_GATEWAY')}
              >
                自建 HTTP 网关 MCP（封装业务接口）
              </button>
            </div>
            <span className="field-hint">
              {sourceType === 'CUSTOM_GATEWAY'
                ? '将其他服务的普通 HTTP/REST 接口封装为标准 MCP，平台自动托管 /mcp/custom/{code} 端点并加密注入鉴权头。'
                : '接入已有的第三方 stdio / Streamable HTTP / SSE MCP Server。'}
            </span>
          </div>
        )}

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="mcp-code">MCP 编码（唯一标识）</label>
            <input
              id="mcp-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              disabled={!!editing}
              required
              placeholder={sourceType === 'CUSTOM_GATEWAY' ? '例如: order-service-mcp' : '例如: k8s-deploy'}
            />
          </div>
          <div className="field">
            <label htmlFor="mcp-name">显示名称</label>
            <input
              id="mcp-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              placeholder={sourceType === 'CUSTOM_GATEWAY' ? '例如: 订单中心接口 MCP' : '例如: K8s 部署工具'}
            />
          </div>
        </div>

        {sourceType === 'CUSTOM_GATEWAY' ? (
          <>
            <div className="field">
              <label htmlFor="mcp-desc">说明</label>
              <input
                id="mcp-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="简述该自建 MCP 封装的业务系统与能力范围"
              />
            </div>
            <div className="field">
              <label htmlFor="mcp-base-url">下游服务基础地址（Base URL）</label>
              <input
                id="mcp-base-url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                required
                placeholder="https://api.your-service.internal"
              />
              <span className="field-hint">
                创建后将自动暴露 <code>/mcp/custom/{code || '{code}'}</code> 端点，并可在详情页添加/试跑具体 HTTP 工具。
              </span>
            </div>
            <div className="field">
              <label htmlFor="mcp-headers">公共鉴权请求头 JSON（AES-GCM 加密存储，自动附带到每个下游请求）</label>
              <textarea
                id="mcp-headers"
                value={headersJson}
                onChange={(e) => setHeadersJson(e.target.value)}
                rows={3}
                className="mono"
                placeholder={'{\n  "Authorization": "Bearer xxx",\n  "X-Api-Key": "yyy"\n}'}
              />
            </div>
            <div className="field">
              <label htmlFor="mcp-secrets">业务密钥 / 固定变量 JSON（可选，AES-GCM 加密存储）</label>
              <span className="field-hint">
                供工具在 Path / Query / Header / Body 中通过 <code>{'{{secret.变量名}}'}</code> 注入（如 <code>{'{{secret.bizToken}}'}</code>），不会暴露给 AI，审计日志自动脱敏。
              </span>
              <textarea
                id="mcp-secrets"
                value={secretsJson}
                onChange={(e) => setSecretsJson(e.target.value)}
                rows={3}
                className="mono"
                placeholder={'{\n  "bizToken": "eyJhbGci...",\n  "tenantId": "t_001"\n}'}
              />
            </div>
            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="mcp-timeout">默认超时（ms）</label>
                <input
                  id="mcp-timeout"
                  type="number"
                  min={1000}
                  max={60000}
                  value={defaultTimeoutMs}
                  onChange={(e) => setDefaultTimeoutMs(Number(e.target.value))}
                />
              </div>
              <div className="field">
                <label htmlFor="mcp-max-chars">响应最大字符数（防撑爆上下文）</label>
                <input
                  id="mcp-max-chars"
                  type="number"
                  min={500}
                  max={100000}
                  value={maxResponseChars}
                  onChange={(e) => setMaxResponseChars(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="stage-card" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: '0.88rem', margin: 0 }}>
                  <input
                    type="checkbox"
                    style={{ width: 'auto' }}
                    checked={dtCfg.enabled}
                    onChange={(e) => setDtCfg((prev) => ({ ...prev, enabled: e.target.checked }))}
                  />
                  启用动态 Token 自动刷新（OAuth2 / 内部登录换 Token，401 自动重拉）
                </label>
                {editing && dtCfg.enabled && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={testingToken}
                    onClick={async () => {
                      setTestingToken(true);
                      try {
                        const res = await apiRequest<{ ok: boolean; tokenPreview?: string; ttlSeconds?: number; error?: string }>(
                          `/api/mcps/${editing.id}/dynamic-token/test`,
                          { method: 'POST' },
                        );
                        if (res.ok) {
                          notify(`动态 Token 获取成功（${res.tokenPreview}，缓存 ${res.ttlSeconds}s）`, 'success');
                        } else {
                          notify(res.error || '动态 Token 获取失败', 'error');
                        }
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '测试失败', 'error');
                      } finally {
                        setTestingToken(false);
                      }
                    }}
                  >
                    {testingToken ? '获取中...' : '测试获取 Token'}
                  </button>
                )}
              </div>

              {dtCfg.enabled && (
                <div className="form-stack" style={{ marginTop: 12 }}>
                  <div className="form-grid-2">
                    <div className="field">
                      <label>Token 获取地址（URL）</label>
                      <input
                        value={dtCfg.url}
                        onChange={(e) => setDtCfg((p) => ({ ...p, url: e.target.value }))}
                        placeholder="https://api.example.com/oauth/token"
                        required
                      />
                    </div>
                    <div className="field">
                      <label>请求方法</label>
                      <select value={dtCfg.method} onChange={(e) => setDtCfg((p) => ({ ...p, method: e.target.value }))}>
                        <option value="POST">POST</option>
                        <option value="GET">GET</option>
                        <option value="PUT">PUT</option>
                      </select>
                    </div>
                  </div>
                  <div className="field">
                    <label>请求体 Body（支持引用上方加密密钥 <code>{'{{secret.xxx}}'}</code>）</label>
                    <textarea
                      rows={2}
                      className="mono"
                      value={dtCfg.body}
                      onChange={(e) => setDtCfg((p) => ({ ...p, body: e.target.value }))}
                      placeholder='{"client_id":"{{secret.client_id}}","client_secret":"{{secret.client_secret}}"}'
                    />
                  </div>
                  <div className="form-grid-3">
                    <div className="field">
                      <label>Token 提取路径</label>
                      <input
                        value={dtCfg.tokenPath}
                        onChange={(e) => setDtCfg((p) => ({ ...p, tokenPath: e.target.value }))}
                        placeholder="data.access_token"
                      />
                    </div>
                    <div className="field">
                      <label>过期秒数路径（选填）</label>
                      <input
                        value={dtCfg.expiresInPath}
                        onChange={(e) => setDtCfg((p) => ({ ...p, expiresInPath: e.target.value }))}
                        placeholder="data.expires_in"
                      />
                    </div>
                    <div className="field">
                      <label>默认缓存秒数</label>
                      <input
                        type="number"
                        min={30}
                        max={86400}
                        value={dtCfg.defaultTtlSeconds}
                        onChange={(e) => setDtCfg((p) => ({ ...p, defaultTtlSeconds: Number(e.target.value) }))}
                      />
                    </div>
                  </div>
                  <div className="form-grid-2">
                    <div className="field">
                      <label>自动注入请求头名（也可在模板中用 <code>{'{{secret.dynamic_token}}'}</code>）</label>
                      <input
                        value={dtCfg.injectHeader}
                        onChange={(e) => setDtCfg((p) => ({ ...p, injectHeader: e.target.value }))}
                        placeholder="Authorization"
                      />
                    </div>
                    <div className="field">
                      <label>请求头值前缀</label>
                      <input
                        value={dtCfg.injectPrefix}
                        onChange={(e) => setDtCfg((p) => ({ ...p, injectPrefix: e.target.value }))}
                        placeholder="Bearer "
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="mcp-transport">传输协议</label>
                <select id="mcp-transport" value={transportType} onChange={(e) => setTransportType(e.target.value)}>
                  <option value="stdio">stdio（本地命令）</option>
                  <option value="streamable_http">streamable_http（HTTP MCP）</option>
                  <option value="sse">sse（SSE MCP）</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="mcp-desc">说明</label>
                <input
                  id="mcp-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="简述该 MCP 赋予机器人的能力"
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="mcp-json">配置 JSON（入库将自动 AES-GCM 加密）</label>
              <span className="field-hint">
                stdio 示例：{`{"command":"npx","args":["-y","..."],"env":{}}`}；HTTP 示例：{`{"url":"http://...","headers":{}}`}
              </span>
              <textarea id="mcp-json" value={configJson} onChange={(e) => setConfigJson(e.target.value)} required rows={7} />
            </div>
          </>
        )}

        <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="btn btn-primary">保存 MCP</button>
        </div>
      </form>
    </ModalDialog>
  );
}
