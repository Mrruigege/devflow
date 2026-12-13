import React, { useEffect, useMemo, useState } from 'react';
import { Bot, Check, Cpu, Pencil, Plus, QrCode, RefreshCw, Search, Settings2, Sparkles, Trash2, Wrench, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { apiRequest } from '../api/client';
import { ModalDialog } from '../components/ModalDialog';
import { useToast } from '../components/ToastProvider';
import { ROLE_PROMPT_PRESETS, RolePromptPreset } from '../data/presets';

interface BotRoleItem {
  id: number;
  roleKey: string;
  name: string;
  botType: string;
  description: string;
  appId: string;
  appSecretMasked: string;
  feishuBotOpenId?: string;
  avatarUrl?: string;
  systemPrompt: string;
  agentType?: string;
  agentModel?: string;
  modelProvider: string;
  workDir: string;
  status: string;
  mcpIds: number[];
  skillIds: number[];
}

interface McpOption {
  id: number;
  code: string;
  name: string;
  description?: string;
  sourceType?: string;
  transportType?: string;
  builtin?: boolean;
  enabled?: boolean;
}
interface SkillOption {
  id: number;
  code: string;
  name: string;
  description?: string;
  builtin?: boolean;
  enabled?: boolean;
}
interface LiveProject { name: string; agentType: string; sessionsCount: number; }

export function BotsPage() {
  const { notify, confirm } = useToast();
  const [bots, setBots] = useState<BotRoleItem[]>([]);
  const [mcps, setMcps] = useState<McpOption[]>([]);
  const [skills, setSkills] = useState<SkillOption[]>([]);
  const [liveMap, setLiveMap] = useState<Record<string, LiveProject>>({});
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'basic' | 'prompt' | 'capabilities'>('basic');
  const [mcpQuery, setMcpQuery] = useState('');
  const [mcpFilter, setMcpFilter] = useState<'ALL' | 'EXTERNAL' | 'CUSTOM_GATEWAY' | 'SELECTED'>('ALL');
  const [skillQuery, setSkillQuery] = useState('');
  const [skillFilter, setSkillFilter] = useState<'ALL' | 'SELECTED'>('ALL');
  const [qrOpen, setQrOpen] = useState(false);
  const [editing, setEditing] = useState<BotRoleItem | null>(null);

  const [roleKey, setRoleKey] = useState('');
  const [name, setName] = useState('');
  const [botType, setBotType] = useState('WORKER');
  const [description, setDescription] = useState('');
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [agentType, setAgentType] = useState('claudecode');
  const [agentModel, setAgentModel] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [mcpIds, setMcpIds] = useState<number[]>([]);
  const [skillIds, setSkillIds] = useState<number[]>([]);

  const [qrRoleKey, setQrRoleKey] = useState('');
  const [qrTaskId, setQrTaskId] = useState<string | null>(null);
  const [qrState, setQrState] = useState<{ status: string; qrUrl?: string; output?: string; appId?: string } | null>(null);
  const [syncingAvatars, setSyncingAvatars] = useState(false);

  const load = async () => {
    try {
      const [b, m, s, ov] = await Promise.all([
        apiRequest<BotRoleItem[]>('/api/bots'),
        apiRequest<McpOption[]>('/api/mcps'),
        apiRequest<SkillOption[]>('/api/skills'),
        apiRequest<{ ccConnect: { loadedProjects: LiveProject[] } }>('/api/dashboard/runtime').catch(() => null),
      ]);
      setBots(b);
      setMcps(m);
      setSkills(s);
      const map: Record<string, LiveProject> = {};
      ov?.ccConnect?.loadedProjects?.forEach((p) => { map[p.name] = p; });
      setLiveMap(map);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载机器人列表失败', 'error');
    }
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!qrTaskId || !qrOpen) return;
    const timer = window.setInterval(async () => {
      try {
        const st = await apiRequest<{ status: string; qrUrl?: string; output?: string; appId?: string }>(`/api/bots/feishu-qr/${qrTaskId}`);
        setQrState(st);
        if (st.status === 'COMPLETED' || st.status === 'FAILED') {
          window.clearInterval(timer);
          if (st.status === 'COMPLETED') {
            notify(st.appId ? `扫码建机器人成功并已入库 (${st.appId})` : '扫码建机器人成功', 'success');
            load();
          }
        }
      } catch {
        window.clearInterval(timer);
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [qrTaskId, qrOpen]);

  const applyPreset = (preset: RolePromptPreset) => {
    if (!editing) {
      setRoleKey(preset.roleKey);
    }
    setName(preset.name);
    setBotType(preset.botType);
    setDescription(preset.description);
    setSystemPrompt(preset.systemPrompt);
    notify(`已填充「${preset.name}」内置提示词模板`, 'info');
  };

  const selectableMcps = useMemo(() => mcps.filter((m) => !m.builtin), [mcps]);
  const selectableSkills = useMemo(() => skills.filter((s) => !s.builtin), [skills]);

  const filteredMcps = useMemo(() => {
    const q = mcpQuery.trim().toLowerCase();
    return selectableMcps.filter((m) => {
      if (mcpFilter === 'SELECTED' && !mcpIds.includes(m.id)) return false;
      if (mcpFilter === 'EXTERNAL' && m.sourceType === 'CUSTOM_GATEWAY') return false;
      if (mcpFilter === 'CUSTOM_GATEWAY' && m.sourceType !== 'CUSTOM_GATEWAY') return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.code.toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
      );
    });
  }, [selectableMcps, mcpQuery, mcpFilter, mcpIds]);

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    return selectableSkills.filter((s) => {
      if (skillFilter === 'SELECTED' && !skillIds.includes(s.id)) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        (s.description || '').toLowerCase().includes(q)
      );
    });
  }, [selectableSkills, skillQuery, skillFilter, skillIds]);

  const openCreate = () => {
    setEditing(null);
    setRoleKey('');
    setName('');
    setBotType('WORKER');
    setDescription('');
    setAppId('');
    setAppSecret('');
    setAgentType('claudecode');
    setAgentModel('');
    setSystemPrompt('');
    setMcpIds([]);
    setSkillIds([]);
    setModalTab('basic');
    setMcpQuery('');
    setMcpFilter('ALL');
    setSkillQuery('');
    setSkillFilter('ALL');
    setModalOpen(true);
  };

  const openEdit = (b: BotRoleItem) => {
    setEditing(b);
    setRoleKey(b.roleKey);
    setName(b.name);
    setBotType(b.botType);
    setDescription(b.description || '');
    setAppId(b.appId || '');
    setAppSecret('');
    setAgentType(b.agentType === 'codex' ? 'codex' : 'claudecode');
    setAgentModel(b.agentModel || '');
    setSystemPrompt(b.systemPrompt || '');
    setMcpIds(b.mcpIds || []);
    setSkillIds(b.skillIds || []);
    setModalTab('basic');
    setMcpQuery('');
    setMcpFilter('ALL');
    setSkillQuery('');
    setSkillFilter('ALL');
    setModalOpen(true);
  };

  const toggleId = (list: number[], id: number, setter: (v: number[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = { roleKey, name, botType, description, appId, appSecret, agentType, agentModel, systemPrompt, mcpIds, skillIds };
      if (editing) {
        await apiRequest(`/api/bots/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiRequest('/api/bots', { method: 'POST', body: JSON.stringify(payload) });
      }
      setModalOpen(false);
      notify('角色机器人已保存并同步工作区与 cc-connect', 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error');
    }
  };

  const handleSync = async (b: BotRoleItem) => {
    try {
      const res = await apiRequest<{
        workDir: string;
        syncedSkills: number;
        ccConnectReloaded?: boolean;
        configPath?: string;
        writtenProjects?: number;
        skippedRoles?: string[];
        reloadDetail?: string;
      }>(`/api/bots/${b.id}/sync`, { method: 'POST' });
      const skipped = res.skippedRoles ?? [];
      if (res.ccConnectReloaded) {
        const skipHint = skipped.length > 0 ? `；跳过：${skipped.join('；')}` : '';
        notify(`已同步「${b.name}」工作区（${res.syncedSkills} Skills），已更新 config.toml 并触发 cc-connect 重启加载${skipHint}`, 'success');
      } else {
        const detail = res.reloadDetail ? `（${res.reloadDetail}）` : '';
        notify(`已同步「${b.name}」工作区并写入 ${res.configPath || 'config.toml'}，未能通知 cc-connect 重启${detail}`, 'info');
      }
      window.setTimeout(load, 3000);
      window.setTimeout(load, 6000);
    } catch (err) {
      notify(err instanceof Error ? err.message : '同步失败', 'error');
    }
  };

  const handleSyncAllAvatars = async () => {
    if (syncingAvatars) return;
    setSyncingAvatars(true);
    try {
      const res = await apiRequest<{ syncedCount: number; failedCount: number }>('/api/bots/sync-feishu-avatars', { method: 'POST' });
      notify(
        res.syncedCount > 0
          ? `已从飞书同步 ${res.syncedCount} 个机器人头像${res.failedCount > 0 ? `（${res.failedCount} 个失败）` : ''}`
          : '飞书机器人头像已是最新',
        'success'
      );
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '同步飞书头像失败', 'error');
    } finally {
      setSyncingAvatars(false);
    }
  };

  const handleDelete = async (b: BotRoleItem) => {
    const ok = await confirm({
      title: '删除角色机器人',
      message: `确认删除「${b.name} (${b.roleKey})」吗？若已有流水线模板引用该角色，请先调整模板绑定。`,
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/bots/${b.id}`, { method: 'DELETE' });
      notify(`已删除角色 ${b.name}`, 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const startQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setQrState({ status: 'STARTING' });
    try {
      const res = await apiRequest<{ taskId: string; status: string }>('/api/bots/feishu-qr/start', {
        method: 'POST',
        body: JSON.stringify({ roleKey: qrRoleKey }),
      });
      setQrTaskId(res.taskId);
    } catch (err) {
      notify(err instanceof Error ? err.message : '启动扫码任务失败', 'error');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>机器人中心</h1>
          <p className="page-subtitle">内置 PMO / 架构师 / 开发 / Review / QA / DevOps 角色提示词模板，支持扫码免后台一键建飞书机器人</p>
        </div>
        <div className="actions-row">
          <button type="button" className="btn" disabled={syncingAvatars} onClick={handleSyncAllAvatars}>
            <RefreshCw size={15} className={syncingAvatars ? 'spin' : ''} /> {syncingAvatars ? '同步头像中…' : '同步飞书头像'}
          </button>
          <button type="button" className="btn" onClick={() => { setQrOpen(true); setQrState(null); setQrTaskId(null); }}>
            <QrCode size={16} /> 扫码一键新建飞书机器人
          </button>
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} /> 新增 / 绑定角色
          </button>
        </div>
      </div>

      {bots.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 48 }}>
          <Bot size={40} color="var(--primary)" style={{ marginBottom: 12 }} />
          <h3 style={{ margin: '0 0 8px' }}>还没有配置角色机器人</h3>
          <p className="page-subtitle" style={{ marginBottom: 18 }}>点击上方按钮，使用内置角色模板快速组建你的 AI 研发团队。</p>
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} /> 创建第一个角色机器人
          </button>
        </div>
      ) : (
        <div className="card-grid">
          {bots.map((b) => {
            const live = liveMap[b.roleKey];
            const isOnline = !!live;
            const isCodex = b.agentType === 'codex';
            const agentLabel = b.botType === 'ORCHESTRATOR' ? 'Java 直连' : isCodex ? 'Codex' : 'Claude Code';
            return (
              <article key={b.id} className="bot-card">
                <div className="bot-card-head">
                  {b.avatarUrl ? (
                    <img src={b.avatarUrl} alt={b.name} className="bot-card-avatar" />
                  ) : (
                    <div className="bot-card-avatar-fallback">
                      <Bot size={18} />
                    </div>
                  )}
                  <div className="bot-card-identity">
                    <strong className="bot-card-name" title={b.name}>{b.name}</strong>
                    <span className="bot-card-rolekey mono">{b.roleKey}</span>
                  </div>
                  <span
                    className={`bot-agent-pill ${b.botType === 'ORCHESTRATOR' ? 'is-orch' : isCodex ? 'is-codex' : 'is-claude'}`}
                    title={b.agentModel ? `底层 Agent：${agentLabel} · 模型：${b.agentModel}` : `底层 Agent：${agentLabel}`}
                  >
                    <Cpu size={11} />
                    {agentLabel}
                  </span>
                </div>

                <div className="bot-card-badges">
                  <span className={`badge ${b.botType === 'ORCHESTRATOR' ? 'badge-blue' : 'badge-info'}`}>
                    {b.botType === 'ORCHESTRATOR' ? '流程管家' : '执行角色'}
                  </span>
                  {b.botType === 'WORKER' && (
                    <span className={`badge ${isOnline ? 'badge-green' : ''}`}>
                      <span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />
                      {isOnline ? `在线 · ${live.sessionsCount} 会话` : '未加载'}
                    </span>
                  )}
                </div>

                <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)', minHeight: 38 }}>
                  {b.description || (b.systemPrompt ? `${b.systemPrompt.slice(0, 72)}...` : '暂无角色说明，建议点击编辑套用内置提示词模板')}
                </p>

                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {b.botType === 'WORKER' && (
                    <div>
                      底层引擎: <code>{agentLabel}{b.agentModel ? ` · ${b.agentModel}` : '（默认模型）'}</code>
                    </div>
                  )}
                  <div>App ID: <code>{b.appId || '未绑定'}</code></div>
                  <div>已绑能力: MCP {(b.mcpIds ?? []).length} (+内置) · Skills {(b.skillIds ?? []).length} (+内置)</div>
                  {(b.mcpIds ?? []).length > 0 && (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {(b.mcpIds ?? []).slice(0, 3).map((mid) => {
                        const found = mcps.find((m) => m.id === mid);
                        return found ? (
                          <span key={mid} className="badge" style={{ fontSize: '0.7rem', padding: '1px 6px' }}>{found.name}</span>
                        ) : null;
                      })}
                      {(b.mcpIds ?? []).length > 3 && (
                        <span className="badge" style={{ fontSize: '0.7rem', padding: '1px 6px' }}>+{(b.mcpIds ?? []).length - 3}</span>
                      )}
                    </div>
                  )}
                </div>

                <div className="actions-row" style={{ marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                  <button type="button" className="btn btn-sm" onClick={() => handleSync(b)}>
                    <RefreshCw size={13} /> 同步热生效
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => openEdit(b)}>
                    <Pencil size={13} /> 编辑
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" style={{ marginLeft: 'auto' }} onClick={() => handleDelete(b)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ModalDialog open={modalOpen} title={editing ? `编辑角色：${editing.name}` : '新增角色机器人'} size="xl" onClose={() => setModalOpen(false)}>
        <form className="form-stack" onSubmit={handleSave}>
          <div className="pill-tabs" style={{ marginBottom: 4 }}>
            <button
              type="button"
              className={`pill-tab ${modalTab === 'basic' ? 'active' : ''}`}
              onClick={() => setModalTab('basic')}
            >
              <Settings2 size={14} /> 基础信息
            </button>
            <button
              type="button"
              className={`pill-tab ${modalTab === 'prompt' ? 'active' : ''}`}
              onClick={() => setModalTab('prompt')}
            >
              <Sparkles size={14} /> 人设与指令
            </button>
            <button
              type="button"
              className={`pill-tab ${modalTab === 'capabilities' ? 'active' : ''}`}
              onClick={() => setModalTab('capabilities')}
            >
              <Cpu size={14} /> 挂载能力（MCP {mcpIds.length} · Skills {skillIds.length}）
            </button>
          </div>

          {modalTab === 'basic' && (
            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="bot-key">角色标识 (roleKey)</label>
                <input id="bot-key" value={roleKey} onChange={(e) => setRoleKey(e.target.value)} disabled={!!editing} required placeholder="例如: PMO / Developer / QA" />
              </div>
              <div className="field">
                <label htmlFor="bot-name">角色名称</label>
                <input id="bot-name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="例如: 高级开发工程师" />
              </div>
              <div className="field">
                <label htmlFor="bot-type">机器人类型</label>
                <select id="bot-type" value={botType} onChange={(e) => setBotType(e.target.value)}>
                  <option value="WORKER">执行角色机器人（由 cc-connect 托管）</option>
                  <option value="ORCHESTRATOR">流程管家机器人（由 Java 长连接直连，全平台只需 1 个）</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="bot-desc">职责简介</label>
                <input id="bot-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="简述该角色在研发流程中的定位" />
              </div>
              <div className="field">
                <label htmlFor="bot-appid">飞书 App ID</label>
                <input id="bot-appid" value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="cli_xxxxxxxx" />
              </div>
              <div className="field">
                <label htmlFor="bot-secret">飞书 App Secret（留空则不修改）</label>
                <input id="bot-secret" type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder={editing?.appSecretMasked || '输入 App Secret'} />
              </div>
              {botType === 'WORKER' && (
                <>
                  <div className="field">
                    <label htmlFor="bot-agent-type">底层 Agent 引擎</label>
                    <select
                      id="bot-agent-type"
                      value={agentType}
                      onChange={(e) => {
                        const next = e.target.value;
                        setAgentType(next);
                        if (next !== agentType) setAgentModel('');
                      }}
                    >
                      <option value="claudecode">Claude Code (claudecode)</option>
                      <option value="codex">Codex CLI (codex)</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="bot-agent-model">专属模型覆盖（选填）</label>
                    <input
                      id="bot-agent-model"
                      value={agentModel}
                      onChange={(e) => setAgentModel(e.target.value)}
                      placeholder={agentType === 'codex' ? '如 gpt-5.4 / o3，留空使用 Codex 默认模型' : '如 claude-sonnet-4-6，留空沿用全局模型'}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {modalTab === 'prompt' && (
            <div className="form-stack">
              <div className="card" style={{ padding: 14, background: 'var(--surface-muted)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10, fontSize: '0.84rem', fontWeight: 700 }}>
                  <Sparkles size={15} color="var(--primary)" />
                  一键套用内置角色提示词模板（无需自己从零编写）：
                </div>
                <div className="preset-grid">
                  {ROLE_PROMPT_PRESETS.map((p) => (
                    <button key={p.id} type="button" className="preset-chip" onClick={() => applyPreset(p)}>
                      <span>{p.name}</span>
                      <small style={{ opacity: 0.7 }}>· {p.badge}</small>
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label htmlFor="bot-prompt">角色人设与指令 System Prompt（自动写入角色目录 CLAUDE.md）</label>
                <textarea id="bot-prompt" value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} rows={13} placeholder="可点击上方内置模板一键填充，再按你的习惯微调..." />
              </div>
            </div>
          )}

          {modalTab === 'capabilities' && (
            <div className="form-grid-2" style={{ alignItems: 'start' }}>
              {/* MCP Selector Panel */}
              <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: '0.9rem' }}>
                    <Cpu size={15} color="var(--primary)" />
                    挂载外部 / 网关 MCP
                    <span className="badge badge-blue">{mcpIds.length} / {selectableMcps.length}</span>
                  </div>
                  {mcpIds.length > 0 && (
                    <button type="button" className="btn btn-sm" onClick={() => setMcpIds([])}>清空</button>
                  )}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  平台内置 <code>devflow-platform</code> 默认自动挂载，此处按需勾选外部接入或自建网关 MCP。
                </div>

                {mcpIds.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '6px 8px', background: 'var(--surface-muted)', borderRadius: 8 }}>
                    {mcpIds.map((id) => {
                      const item = selectableMcps.find((m) => m.id === id);
                      if (!item) return null;
                      return (
                        <span key={id} className="badge badge-blue" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {item.name}
                          <button
                            type="button"
                            onClick={() => toggleId(mcpIds, id, setMcpIds)}
                            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit', display: 'inline-flex' }}
                            title="移除"
                          >
                            <X size={11} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                  <input
                    type="search"
                    value={mcpQuery}
                    onChange={(e) => setMcpQuery(e.target.value)}
                    placeholder="搜索 MCP 名称、编码或说明..."
                    style={{ paddingLeft: 30, fontSize: '0.84rem' }}
                  />
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {([
                    ['ALL', '全部'],
                    ['EXTERNAL', '外部接入'],
                    ['CUSTOM_GATEWAY', '自建网关'],
                    ['SELECTED', `已选 (${mcpIds.length})`],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`btn btn-sm ${mcpFilter === key ? 'btn-primary' : ''}`}
                      onClick={() => setMcpFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div style={{ maxHeight: 270, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, paddingRight: 2 }}>
                  {filteredMcps.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: 24, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                      没有匹配的 MCP
                    </div>
                  ) : (
                    filteredMcps.map((m) => {
                      const checked = mcpIds.includes(m.id);
                      const isGateway = m.sourceType === 'CUSTOM_GATEWAY';
                      return (
                        <div
                          key={m.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => toggleId(mcpIds, m.id, setMcpIds)}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleId(mcpIds, m.id, setMcpIds); } }}
                          style={{
                            padding: '9px 11px',
                            borderRadius: 8,
                            border: `1px solid ${checked ? 'var(--primary)' : 'var(--border)'}`,
                            background: checked ? 'color-mix(in srgb, var(--primary) 8%, var(--surface))' : 'var(--surface)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 10,
                            opacity: m.enabled === false ? 0.55 : 1,
                          }}
                        >
                          <div style={{
                            width: 18, height: 18, borderRadius: 5, marginTop: 2, flexShrink: 0,
                            border: `1.5px solid ${checked ? 'var(--primary)' : 'var(--border)'}`,
                            background: checked ? 'var(--primary)' : 'transparent',
                            color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}>
                            {checked && <Check size={12} />}
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: '0.85rem' }}>{m.name}</strong>
                              <span className={`badge ${isGateway ? 'badge-green' : ''}`} style={{ fontSize: '0.68rem', padding: '1px 6px' }}>
                                {isGateway ? '自建网关' : '外部接入'}
                              </span>
                              {m.enabled === false && <span className="badge badge-orange" style={{ fontSize: '0.68rem' }}>已停用</span>}
                            </div>
                            <div className="mono" style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: 2 }}>{m.code}</div>
                            {m.description && (
                              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {m.description}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Skills Selector Panel */}
              <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: '0.9rem' }}>
                    <Wrench size={15} color="var(--primary)" />
                    挂载 Skills 规范
                    <span className="badge badge-blue">{skillIds.length} / {selectableSkills.length}</span>
                  </div>
                  {skillIds.length > 0 && (
                    <button type="button" className="btn btn-sm" onClick={() => setSkillIds([])}>清空</button>
                  )}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  平台内置 <code>devflow-protocol</code> 默认自动挂载，此处按需勾选角色专属技能规范。
                </div>

                {skillIds.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '6px 8px', background: 'var(--surface-muted)', borderRadius: 8 }}>
                    {skillIds.map((id) => {
                      const item = selectableSkills.find((s) => s.id === id);
                      if (!item) return null;
                      return (
                        <span key={id} className="badge badge-blue" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {item.name}
                          <button
                            type="button"
                            onClick={() => toggleId(skillIds, id, setSkillIds)}
                            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit', display: 'inline-flex' }}
                            title="移除"
                          >
                            <X size={11} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                  <input
                    type="search"
                    value={skillQuery}
                    onChange={(e) => setSkillQuery(e.target.value)}
                    placeholder="搜索 Skill 名称、编码或说明..."
                    style={{ paddingLeft: 30, fontSize: '0.84rem' }}
                  />
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {([
                    ['ALL', '全部'],
                    ['SELECTED', `已选 (${skillIds.length})`],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`btn btn-sm ${skillFilter === key ? 'btn-primary' : ''}`}
                      onClick={() => setSkillFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div style={{ maxHeight: 270, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, paddingRight: 2 }}>
                  {filteredSkills.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: 24, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                      没有匹配的 Skill
                    </div>
                  ) : (
                    filteredSkills.map((s) => {
                      const checked = skillIds.includes(s.id);
                      return (
                        <div
                          key={s.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => toggleId(skillIds, s.id, setSkillIds)}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleId(skillIds, s.id, setSkillIds); } }}
                          style={{
                            padding: '9px 11px',
                            borderRadius: 8,
                            border: `1px solid ${checked ? 'var(--primary)' : 'var(--border)'}`,
                            background: checked ? 'color-mix(in srgb, var(--primary) 8%, var(--surface))' : 'var(--surface)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 10,
                            opacity: s.enabled === false ? 0.55 : 1,
                          }}
                        >
                          <div style={{
                            width: 18, height: 18, borderRadius: 5, marginTop: 2, flexShrink: 0,
                            border: `1.5px solid ${checked ? 'var(--primary)' : 'var(--border)'}`,
                            background: checked ? 'var(--primary)' : 'transparent',
                            color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}>
                            {checked && <Check size={12} />}
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: '0.85rem' }}>{s.name}</strong>
                              {s.enabled === false && <span className="badge badge-orange" style={{ fontSize: '0.68rem' }}>已停用</span>}
                            </div>
                            <div className="mono" style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: 2 }}>{s.code}</div>
                            {s.description && (
                              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {s.description}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="actions-row" style={{ justifyContent: 'flex-end', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>取消</button>
            <button type="submit" className="btn btn-primary">保存并同步工作区</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={qrOpen} title="扫码一键创建飞书机器人 (cc-connect feishu new)" onClose={() => setQrOpen(false)}>
        <form className="form-stack" onSubmit={startQr}>
          <div className="field">
            <label htmlFor="qr-role">输入角色标识 (roleKey)</label>
            <span className="field-hint">常用标识：PMO / Architect / Developer / Reviewer / QA / DevOps</span>
            <input id="qr-role" value={qrRoleKey} onChange={(e) => setQrRoleKey(e.target.value)} required placeholder="例如: Reviewer" />
          </div>
          <button type="submit" className="btn btn-primary">生成飞书授权二维码</button>
        </form>

        {qrState && (
          <div style={{ marginTop: 18, textAlign: 'center' }}>
            <div className="badge badge-blue" style={{ marginBottom: 12 }}>状态：{qrState.status}</div>
            {qrState.qrUrl ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                <div style={{ padding: 14, background: '#fff', borderRadius: 12 }}>
                  <QRCodeSVG value={qrState.qrUrl} size={200} />
                </div>
                <a href={qrState.qrUrl} target="_blank" rel="noreferrer" style={{ fontSize: '0.85rem', color: 'var(--primary)' }}>
                  在浏览器中打开飞书授权链接
                </a>
              </div>
            ) : (
              <p className="page-subtitle">正在等待 cc-connect 输出授权二维码...</p>
            )}
            {qrState.output && (
              <pre className="code-viewer" style={{ textAlign: 'left', marginTop: 14, maxHeight: 160 }}>
                {qrState.output}
              </pre>
            )}
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
