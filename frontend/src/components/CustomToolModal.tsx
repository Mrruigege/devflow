import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, Code2, Copy, Globe, Plus, Sparkles, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client';
import { type CustomMcpTool } from '../api/mcp';
import { ModalDialog } from './ModalDialog';
import { useToast } from './ToastProvider';

interface CustomToolModalProps {
  open: boolean;
  serverId: number;
  baseUrl?: string;
  editing: CustomMcpTool | null;
  onClose: () => void;
  onSaved: () => void;
}

interface VisualParamRow {
  id: string;
  name: string;
  type: 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array';
  required: boolean;
  description: string;
}

interface KeyValueRow {
  id: string;
  key: string;
  value: string;
}

type DownstreamTab = 'query' | 'body' | 'headers' | 'response';

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

const PARAM_TYPES: Array<{ value: VisualParamRow['type']; label: string }> = [
  { value: 'string', label: '文本 (string)' },
  { value: 'integer', label: '整数 (integer)' },
  { value: 'number', label: '数字 (number)' },
  { value: 'boolean', label: '布尔 (boolean)' },
  { value: 'object', label: '对象 (object)' },
  { value: 'array', label: '数组 (array)' },
];

function uid(): string {
  return Math.random().toString(36).slice(2, 9);
}

/** Parse standard JSON Schema object into visual parameter rows; returns null if complex/non-standard */
function tryParseSchemaToRows(rawJson: string): VisualParamRow[] | null {
  if (!rawJson.trim()) return [];
  try {
    const obj = JSON.parse(rawJson) as {
      type?: string;
      required?: unknown[];
      properties?: Record<string, { type?: string; description?: string; [k: string]: unknown }>;
    };
    if (!obj || typeof obj !== 'object') return null;
    const reqSet = new Set(Array.isArray(obj.required) ? obj.required.map(String) : []);
    const props = obj.properties ?? {};
    const allowedTypes = new Set(['string', 'integer', 'number', 'boolean', 'object', 'array']);
    const rows: VisualParamRow[] = [];
    for (const [name, def] of Object.entries(props)) {
      if (!def || typeof def !== 'object') return null;
      // If property has nested sub-schemas like properties/items/enum/oneOf, keep visual if simple, else allow raw mode
      const extraKeys = Object.keys(def).filter((k) => k !== 'type' && k !== 'description');
      if (extraKeys.length > 0) return null;
      const t = (def.type && allowedTypes.has(def.type) ? def.type : 'string') as VisualParamRow['type'];
      rows.push({
        id: uid(),
        name,
        type: t,
        required: reqSet.has(name),
        description: typeof def.description === 'string' ? def.description : '',
      });
    }
    return rows;
  } catch {
    return null;
  }
}

function serializeRowsToSchema(rows: VisualParamRow[]): string {
  const properties: Record<string, { type: string; description?: string }> = {};
  const required: string[] = [];
  for (const r of rows) {
    const cleanName = r.name.trim();
    if (!cleanName) continue;
    const prop: { type: string; description?: string } = { type: r.type };
    if (r.description.trim()) {
      prop.description = r.description.trim();
    }
    properties[cleanName] = prop;
    if (r.required) {
      required.push(cleanName);
    }
  }
  const schema: Record<string, unknown> = {
    type: 'object',
    properties,
  };
  if (required.length > 0) {
    schema.required = required;
  }
  return JSON.stringify(schema, null, 2);
}

function parseKvJson(rawJson?: string | null): KeyValueRow[] {
  if (!rawJson || !rawJson.trim()) return [];
  try {
    const obj = JSON.parse(rawJson) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
    return Object.entries(obj).map(([key, val]) => ({
      id: uid(),
      key,
      value: typeof val === 'string' ? val : JSON.stringify(val),
    }));
  } catch {
    return [];
  }
}

function serializeKvRows(rows: KeyValueRow[]): string {
  const valid = rows.filter((r) => r.key.trim());
  if (valid.length === 0) return '';
  const obj: Record<string, string> = {};
  for (const r of valid) {
    obj[r.key.trim()] = r.value;
  }
  return JSON.stringify(obj, null, 2);
}

export function CustomToolModal({
  open,
  serverId,
  baseUrl,
  editing,
  onClose,
  onSaved,
}: CustomToolModalProps) {
  const { notify } = useToast();

  // Zone 1: MCP Tool Definition (for AI / MCP Clients)
  const [toolName, setToolName] = useState('');
  const [description, setDescription] = useState('');
  const [paramMode, setParamMode] = useState<'visual' | 'json'>('visual');
  const [paramRows, setParamRows] = useState<VisualParamRow[]>([]);
  const [inputSchemaJson, setInputSchemaJson] = useState('{\n  "type": "object",\n  "properties": {}\n}');

  // Zone 2: Downstream HTTP Endpoint Mapping
  const [httpMethod, setHttpMethod] = useState('GET');
  const [pathTemplate, setPathTemplate] = useState('/api/orders/{{order_id}}');
  const [downstreamTab, setDownstreamTab] = useState<DownstreamTab>('query');
  const [queryRows, setQueryRows] = useState<KeyValueRow[]>([]);
  const [headerRows, setHeaderRows] = useState<KeyValueRow[]>([]);
  const [bodyTemplate, setBodyTemplate] = useState('');
  const [responseExtractPath, setResponseExtractPath] = useState('');
  const [timeoutMs, setTimeoutMs] = useState(10000);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setToolName(editing.toolName);
      setDescription(editing.description);
      const rawSchema = editing.inputSchemaJson || '{\n  "type": "object",\n  "properties": {}\n}';
      setInputSchemaJson(rawSchema);
      const parsedRows = tryParseSchemaToRows(rawSchema);
      if (parsedRows !== null) {
        setParamRows(parsedRows);
        setParamMode('visual');
      } else {
        setParamRows([]);
        setParamMode('json');
      }

      const method = editing.httpMethod || 'GET';
      setHttpMethod(method);
      setPathTemplate(editing.pathTemplate);
      const qRows = parseKvJson(editing.queryTemplateJson);
      const hRows = parseKvJson(editing.headersTemplateJson);
      setQueryRows(qRows);
      setHeaderRows(hRows);
      setBodyTemplate(editing.bodyTemplate || '');
      setResponseExtractPath(editing.responseExtractPath || '');
      setTimeoutMs(editing.timeoutMs || 10000);
      setEnabled(editing.enabled);

      if (editing.bodyTemplate?.trim() || (method !== 'GET' && qRows.length === 0)) {
        setDownstreamTab('body');
      } else if (qRows.length > 0) {
        setDownstreamTab('query');
      } else if (hRows.length > 0) {
        setDownstreamTab('headers');
      } else if (editing.responseExtractPath?.trim()) {
        setDownstreamTab('response');
      } else {
        setDownstreamTab(method === 'GET' ? 'query' : 'body');
      }
    } else {
      setToolName('');
      setDescription('');
      const initialRows: VisualParamRow[] = [
        { id: uid(), name: 'id', type: 'string', required: true, description: '业务主键或资源标识' },
      ];
      setParamRows(initialRows);
      setInputSchemaJson(serializeRowsToSchema(initialRows));
      setParamMode('visual');

      setHttpMethod('GET');
      setPathTemplate('/api/resource/{{id}}');
      setQueryRows([]);
      setHeaderRows([]);
      setBodyTemplate('');
      setResponseExtractPath('');
      setTimeoutMs(10000);
      setEnabled(true);
      setDownstreamTab('query');
    }
  }, [open, editing]);

  const syncRowsToSchema = (nextRows: VisualParamRow[]) => {
    setParamRows(nextRows);
    setInputSchemaJson(serializeRowsToSchema(nextRows));
  };

  const handleToggleParamMode = () => {
    if (paramMode === 'visual') {
      setInputSchemaJson(serializeRowsToSchema(paramRows));
      setParamMode('json');
    } else {
      const parsed = tryParseSchemaToRows(inputSchemaJson);
      if (parsed === null) {
        notify('当前 JSON Schema 含复杂嵌套属性，请保持在 JSON 源码模式下编辑，或简化后再切回表格模式', 'info');
        return;
      }
      setParamRows(parsed);
      setParamMode('visual');
    }
  };

  const availableParamNames = useMemo(() => {
    if (paramMode === 'visual') {
      return paramRows.map((r) => r.name.trim()).filter(Boolean);
    }
    try {
      const obj = JSON.parse(inputSchemaJson) as { properties?: Record<string, unknown> };
      return obj?.properties ? Object.keys(obj.properties) : [];
    } catch {
      return [];
    }
  }, [paramMode, paramRows, inputSchemaJson]);

  const resolvedPreviewUrl = useMemo(() => {
    const cleanBase = (baseUrl || 'https://下游服务BaseURL').replace(/\/+$/, '');
    const cleanPath = pathTemplate.trim().startsWith('/') ? pathTemplate.trim() : `/${pathTemplate.trim()}`;
    const validQueries = queryRows.filter((q) => q.key.trim());
    const qs =
      validQueries.length > 0
        ? `?${validQueries.map((q) => `${q.key.trim()}=${q.value}`).join('&')}`
        : '';
    return `${cleanBase}${cleanPath}${qs}`;
  }, [baseUrl, pathTemplate, queryRows]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalSchema = paramMode === 'visual' ? serializeRowsToSchema(paramRows) : inputSchemaJson.trim();
    try {
      JSON.parse(finalSchema);
    } catch {
      notify('入参 JSON Schema 格式不合法，请检查', 'error');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        toolName: toolName.trim(),
        description: description.trim(),
        httpMethod,
        pathTemplate: pathTemplate.trim(),
        inputSchemaJson: finalSchema,
        queryTemplateJson: serializeKvRows(queryRows) || null,
        headersTemplateJson: serializeKvRows(headerRows) || null,
        bodyTemplate: bodyTemplate.trim() || null,
        responseExtractPath: responseExtractPath.trim() || null,
        timeoutMs: Number(timeoutMs) || 10000,
        enabled,
      };
      if (editing) {
        await apiRequest(`/api/mcps/${serverId}/custom-tools/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest(`/api/mcps/${serverId}/custom-tools`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      notify(editing ? '工具配置已保存' : '工具已创建', 'success');
      onSaved();
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const validQueryCount = queryRows.filter((r) => r.key.trim()).length;
  const validHeaderCount = headerRows.filter((r) => r.key.trim()).length;
  const hasBody = Boolean(bodyTemplate.trim());
  const hasResponseExtract = Boolean(responseExtractPath.trim());

  return (
    <ModalDialog
      open={open}
      size="xl"
      title={editing ? `编辑工具：${editing.toolName}` : '新增 MCP 工具（HTTP 接口封装）'}
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={handleSave} style={{ gap: 16 }}>
        {/* ZONE 1: MCP Tool Definition (Exposed to AI / External MCP Clients) */}
        <section className="tool-zone-card">
          <div className="tool-zone-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <span className="tool-zone-step">1</span>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.93rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={15} color="var(--primary)" />
                  MCP 工具定义（对外暴露给 AI / 调用方）
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 1 }}>
                  定义 AI 看到的工具名、功能说明以及需要 AI 传入哪些参数
                </div>
              </div>
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: '0.8rem', fontWeight: 500 }}>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                style={{ width: 'auto' }}
              />
              启用工具
            </label>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="ct-name">工具英文标识（Tool Name）</label>
              <input
                id="ct-name"
                value={toolName}
                onChange={(e) => setToolName(e.target.value)}
                required
                placeholder="例如: jenkins_trigger_build"
                className="mono"
              />
            </div>
            <div className="field">
              <label htmlFor="ct-desc">工具用途描述（告诉 AI 何时调用它）</label>
              <input
                id="ct-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
                placeholder="例如: 指定分支触发 Jenkins Job 构建并返回队列信息"
              />
            </div>
          </div>

          {/* Visual Input Parameters Builder (with 1-click JSON Schema toggle) */}
          <div className="field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <label>工具入参列表（AI 调用时传入的参数）</label>
              <div className="actions-row" style={{ gap: 6 }}>
                {paramMode === 'visual' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      syncRowsToSchema([
                        ...paramRows,
                        { id: uid(), name: '', type: 'string', required: true, description: '' },
                      ])
                    }
                  >
                    <Plus size={13} /> 添加入参
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleToggleParamMode}
                  title="在可视化表格与原始 JSON Schema 之间切换"
                >
                  <Code2 size={13} /> {paramMode === 'visual' ? 'JSON Schema 源码' : '切换可视化表格'}
                </button>
              </div>
            </div>

            {paramMode === 'visual' ? (
              paramRows.length === 0 ? (
                <div
                  style={{
                    padding: '14px 16px',
                    borderRadius: 9,
                    border: '1px dashed var(--border-strong)',
                    background: 'var(--surface-muted)',
                    fontSize: '0.8rem',
                    color: 'var(--text-secondary)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <span>当前为无参工具（AI 调用时无需传参，例如查询全部列表）。</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      syncRowsToSchema([{ id: uid(), name: '', type: 'string', required: true, description: '' }])
                    }
                  >
                    <Plus size={13} /> 添加第一个入参
                  </button>
                </div>
              ) : (
                <div className="param-table-wrap">
                  <div className="param-table-head">
                    <span>参数名 (英文)</span>
                    <span>参数类型</span>
                    <span>必填</span>
                    <span>参数说明 (给 AI 的提示)</span>
                    <span />
                  </div>
                  {paramRows.map((row, idx) => (
                    <div key={row.id} className="param-table-row">
                      <input
                        value={row.name}
                        onChange={(e) => {
                          const next = [...paramRows];
                          next[idx] = { ...row, name: e.target.value };
                          syncRowsToSchema(next);
                        }}
                        placeholder="如 job_name"
                        className="mono"
                        style={{ padding: '6px 9px', fontSize: '0.82rem' }}
                      />
                      <select
                        value={row.type}
                        onChange={(e) => {
                          const next = [...paramRows];
                          next[idx] = { ...row, type: e.target.value as VisualParamRow['type'] };
                          syncRowsToSchema(next);
                        }}
                        style={{ padding: '6px 8px', fontSize: '0.8rem' }}
                      >
                        {PARAM_TYPES.map((pt) => (
                          <option key={pt.value} value={pt.value}>
                            {pt.label}
                          </option>
                        ))}
                      </select>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.78rem', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={row.required}
                          onChange={(e) => {
                            const next = [...paramRows];
                            next[idx] = { ...row, required: e.target.checked };
                            syncRowsToSchema(next);
                          }}
                          style={{ width: 'auto' }}
                        />
                        必填
                      </label>
                      <input
                        value={row.description}
                        onChange={(e) => {
                          const next = [...paramRows];
                          next[idx] = { ...row, description: e.target.value };
                          syncRowsToSchema(next);
                        }}
                        placeholder="如：Jenkins 任务名称"
                        style={{ padding: '6px 9px', fontSize: '0.82rem' }}
                      />
                      <button
                        type="button"
                        className="btn-icon-ghost"
                        title="移除该入参"
                        onClick={() => syncRowsToSchema(paramRows.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <textarea
                value={inputSchemaJson}
                onChange={(e) => setInputSchemaJson(e.target.value)}
                rows={6}
                className="mono"
                required
              />
            )}
          </div>
        </section>

        {/* Visual Flow Connector Arrow */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--text-muted)', fontSize: '0.75rem' }}>
          <ArrowDown size={14} color="var(--primary)" />
          <span>平台收到上方 MCP 工具调用后，自动将入参填入下方模板并转发至下游接口</span>
        </div>

        {/* ZONE 2: Downstream HTTP Request Configuration */}
        <section className="tool-zone-card is-downstream">
          <div className="tool-zone-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <span className="tool-zone-step">2</span>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.93rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Globe size={15} color="var(--primary)" />
                  下游 HTTP 接口映射（平台调用真实业务接口的配置）
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 1 }}>
                  配置目标接口的请求方法、URL 路径、Query / Body 传参与返回裁剪；公共鉴权头将自动附带
                </div>
              </div>
            </div>
          </div>

          {/* Clickable Variable Placeholder Chips from Zone 1 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
            <span>可引用的占位符（点击复制）：</span>
            {availableParamNames.length > 0 ? (
              availableParamNames.map((pName) => {
                const token = `{{${pName}}}`;
                return (
                  <button
                    key={pName}
                    type="button"
                    className="template-quick-pill mono"
                    onClick={() => {
                      navigator.clipboard.writeText(token);
                      notify(`已复制占位符 ${token}，可粘贴到下方路径、Query 或 Body 中`, 'info');
                    }}
                    title="点击复制占位符"
                  >
                    <Copy size={10} /> {token}
                  </button>
                );
              })
            ) : (
              <span style={{ color: 'var(--text-muted)' }}>（上方暂未定义入参）</span>
            )}
            <span style={{ color: 'var(--text-muted)', marginLeft: 4 }}>
              · 也可引用网关加密变量 <code>{'{{secret.变量名}}'}</code>
            </span>
          </div>

          {/* Postman-style Method + Path Bar + Full URL Live Preview */}
          <div className="field">
            <label htmlFor="ct-path">下游请求方式与接口相对路径</label>
            <div className="url-combo-bar">
              <select
                aria-label="HTTP 请求方法"
                value={httpMethod}
                onChange={(e) => {
                  const m = e.target.value;
                  setHttpMethod(m);
                  if (m !== 'GET' && downstreamTab === 'query' && validQueryCount === 0) {
                    setDownstreamTab('body');
                  }
                }}
                className="mono"
                style={{ fontWeight: 700 }}
              >
                {HTTP_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <input
                id="ct-path"
                value={pathTemplate}
                onChange={(e) => setPathTemplate(e.target.value)}
                required
                className="mono"
                placeholder="/job/{{job_name}}/build"
              />
            </div>
            <span className="field-hint mono" style={{ fontSize: '0.75rem', wordBreak: 'break-all' }}>
              实际转发请求预览：{httpMethod} {resolvedPreviewUrl}
            </span>
          </div>

          {/* Always-Visible Downstream HTTP Config Tabs (Query / Body / Headers / Response & Timeout) */}
          <div>
            <div className="pill-tabs" style={{ marginBottom: 12 }}>
              <button
                type="button"
                className={`pill-tab ${downstreamTab === 'query' ? 'active' : ''}`}
                onClick={() => setDownstreamTab('query')}
              >
                Query URL 参数 {validQueryCount > 0 ? `(${validQueryCount})` : ''}
              </button>
              <button
                type="button"
                className={`pill-tab ${downstreamTab === 'body' ? 'active' : ''}`}
                onClick={() => setDownstreamTab('body')}
              >
                请求体 Body {hasBody && <span className="status-pill-dot" style={{ color: 'var(--primary)' }} />}
              </button>
              <button
                type="button"
                className={`pill-tab ${downstreamTab === 'headers' ? 'active' : ''}`}
                onClick={() => setDownstreamTab('headers')}
              >
                额外请求头 Headers {validHeaderCount > 0 ? `(${validHeaderCount})` : ''}
              </button>
              <button
                type="button"
                className={`pill-tab ${downstreamTab === 'response' ? 'active' : ''}`}
                onClick={() => setDownstreamTab('response')}
              >
                响应裁剪与超时 {hasResponseExtract && <span className="status-pill-dot" style={{ color: 'var(--primary)' }} />}
              </button>
            </div>

            {downstreamTab === 'query' && (
              <div className="form-stack" style={{ gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                    自动拼接到 URL <code>?key=value</code> 后的查询参数（支持固定值或 <code>{'{{参数名}}'}</code>）
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setQueryRows([...queryRows, { id: uid(), key: '', value: '' }])}
                  >
                    <Plus size={13} /> 添加 Query 参数
                  </button>
                </div>
                {queryRows.length === 0 ? (
                  <div style={{ padding: '12px 14px', borderRadius: 8, border: '1px dashed var(--border)', fontSize: '0.79rem', color: 'var(--text-muted)' }}>
                    无额外 Query 参数
                  </div>
                ) : (
                  <div className="param-table-wrap">
                    {queryRows.map((q, idx) => (
                      <div key={q.id} className="kv-table-row">
                        <input
                          value={q.key}
                          onChange={(e) => {
                            const next = [...queryRows];
                            next[idx] = { ...q, key: e.target.value };
                            setQueryRows(next);
                          }}
                          placeholder="Query 参数名，如 BRANCH"
                          className="mono"
                          style={{ padding: '6px 9px', fontSize: '0.82rem' }}
                        />
                        <input
                          value={q.value}
                          onChange={(e) => {
                            const next = [...queryRows];
                            next[idx] = { ...q, value: e.target.value };
                            setQueryRows(next);
                          }}
                          placeholder="值或占位符，如 {{branch}}"
                          className="mono"
                          style={{ padding: '6px 9px', fontSize: '0.82rem' }}
                        />
                        <button
                          type="button"
                          className="btn-icon-ghost"
                          onClick={() => setQueryRows(queryRows.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {downstreamTab === 'body' && (
              <div className="field">
                <span className="field-hint">
                  {httpMethod === 'GET'
                    ? '当前为 GET 请求，通常无需填写 Body（如需传参请使用「Query URL 参数」或路径占位符）。'
                    : '填写发往下游接口的 JSON / 表单请求体模板；字符串参数请加双引号（如 "{{name}}"），布尔或数字无需加引号（如 {{count}}）。'}
                </span>
                <textarea
                  value={bodyTemplate}
                  onChange={(e) => setBodyTemplate(e.target.value)}
                  rows={4}
                  className="mono"
                  placeholder={'{\n  "jobName": "{{job_name}}",\n  "branch": "{{branch}}"\n}'}
                />
              </div>
            )}

            {downstreamTab === 'headers' && (
              <div className="form-stack" style={{ gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                    外层网关配置的公共鉴权 Header 已自动附带，此处仅需配置该接口独有的额外 Header
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setHeaderRows([...headerRows, { id: uid(), key: '', value: '' }])}
                  >
                    <Plus size={13} /> 添加请求头
                  </button>
                </div>
                {headerRows.length === 0 ? (
                  <div style={{ padding: '12px 14px', borderRadius: 8, border: '1px dashed var(--border)', fontSize: '0.79rem', color: 'var(--text-muted)' }}>
                    无额外接口级 Header（沿用外层服务公共鉴权头）
                  </div>
                ) : (
                  <div className="param-table-wrap">
                    {headerRows.map((h, idx) => (
                      <div key={h.id} className="kv-table-row">
                        <input
                          value={h.key}
                          onChange={(e) => {
                            const next = [...headerRows];
                            next[idx] = { ...h, key: e.target.value };
                            setHeaderRows(next);
                          }}
                          placeholder="Header 名，如 Content-Type"
                          className="mono"
                          style={{ padding: '6px 9px', fontSize: '0.82rem' }}
                        />
                        <input
                          value={h.value}
                          onChange={(e) => {
                            const next = [...headerRows];
                            next[idx] = { ...h, value: e.target.value };
                            setHeaderRows(next);
                          }}
                          placeholder="Header 值，如 application/json"
                          className="mono"
                          style={{ padding: '6px 9px', fontSize: '0.82rem' }}
                        />
                        <button
                          type="button"
                          className="btn-icon-ghost"
                          onClick={() => setHeaderRows(headerRows.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {downstreamTab === 'response' && (
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="ct-extract">响应 JSON 提取路径（选填）</label>
                  <input
                    id="ct-extract"
                    value={responseExtractPath}
                    onChange={(e) => setResponseExtractPath(e.target.value)}
                    className="mono"
                    placeholder="例如: jobs 或 data.items"
                  />
                  <span className="field-hint">仅截取下游响应中的核心字段返回给 AI，节省上下文并提升准确度。</span>
                </div>
                <div className="field">
                  <label htmlFor="ct-timeout">下游接口超时阈值（毫秒）</label>
                  <input
                    id="ct-timeout"
                    type="number"
                    min={1000}
                    max={60000}
                    value={timeoutMs}
                    onChange={(e) => setTimeoutMs(Number(e.target.value))}
                  />
                  <span className="field-hint">默认 10000 ms（10 秒）。</span>
                </div>
              </div>
            )}
          </div>
        </section>

        <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || !toolName.trim()}>
            {saving ? '保存中…' : '保存工具配置'}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
