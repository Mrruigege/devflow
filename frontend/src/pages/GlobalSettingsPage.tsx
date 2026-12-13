import React, { useEffect, useState } from 'react';
import {
  Bot,
  Brain,
  Clock,
  Eye,
  GitBranch,
  Globe,
  MessageSquareText,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { GlobalMemoryPanel } from '../components/GlobalMemoryPanel';
import { useToast } from '../components/ToastProvider';

const RULE_SNIPPETS = [
  '所有分析、评审报告、提交信息与飞书回复必须使用简体中文。',
  '严禁在未确认的情况下执行 git push --force、DROP TABLE 或清空生产数据。',
  '所有代码改动必须附带自测验证步骤与测试结果摘要。',
  'Markdown 产物必须包含清晰目录、结论前置、风险与回滚方案章节。',
];

type SettingsTab = 'rules' | 'cc-connect' | 'git' | 'memories';

const DEFAULTS: Record<string, string> = {
  output_language: 'zh',
  language_instruction: '',
  global_bot_rules: '',
  default_base_branch: 'unstable',
  default_merge_strategy: 'CREATE_MR',
  auto_init_new_git_repo: 'true',
  git_repos_root: '~/projects',
  worktree_root: '/tmp/dev-flow-worktrees',
  feishu_auto_activate_new_user: 'true',
  jenkins_url: 'http://127.0.0.1:8090',
  jenkins_username: '',
  jenkins_default_credentials_id: '',

  // Group 1: [display]
  cc_display_mode: 'full',
  cc_display_card_mode: 'legacy',
  cc_display_thinking_messages: 'true',
  cc_display_thinking_max_len: '500',
  cc_display_tool_messages: 'false',
  cc_display_tool_max_len: '500',
  cc_display_hide_agent_footer: 'true',
  cc_display_reply_footer: 'true',
  cc_display_show_context_indicator: 'false',
  cc_display_history_max_len: '1000',

  // Group 2: [stream_preview] & [instant_reply]
  cc_stream_preview_enabled: 'true',
  cc_stream_preview_interval_ms: '1500',
  cc_stream_preview_min_delta_chars: '30',
  cc_stream_preview_max_chars: '2000',
  cc_instant_reply_enabled: 'false',
  cc_instant_reply_content: '',

  // Group 3: Timeouts & session lifecycle
  cc_idle_timeout_mins: '120',
  cc_max_turn_time_mins: '0',
  cc_busy_timeout_mins: '2',
  cc_reset_on_idle_mins: '30',
  cc_agent_session_idle_timeout_mins: '0',

  // Group 4: Claude Code agent defaults
  cc_agent_mode: 'bypassPermissions',
  cc_agent_model: '',
  cc_agent_reasoning_effort: '',
  cc_agent_disallowed_tools: '',

  // Group 5: Feishu platform options
  cc_feishu_enable_card: 'true',
  cc_feishu_progress_style: 'legacy',
  cc_feishu_reply_to_trigger: 'true',
  cc_feishu_share_session_in_channel: 'false',
  cc_feishu_thread_isolation: 'false',
  cc_feishu_group_chat_history_share: 'false',
  cc_feishu_group_reply_all: 'false',
  cc_feishu_ack_emoji: '',
  cc_feishu_reaction_emoji: 'OnIt',
  cc_feishu_done_emoji: 'none',
  cc_feishu_resolve_mentions: 'false',

  // Group 6: Runtime, rate limit, log & attachments
  cc_log_level: 'info',
  cc_rate_limit_max_messages: '20',
  cc_rate_limit_window_secs: '60',
  cc_outgoing_feishu_max_per_second: '0',
  cc_attachment_send: 'on',
  cc_max_attachment_size_mb: '50',
  cc_shell: '',
  cc_shell_profile: '',
};

const CHECKBOX_ROW_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  fontSize: '0.88rem',
  fontWeight: 600,
  cursor: 'pointer',
};

export function GlobalSettingsPage() {
  const { notify } = useToast();
  const [activeTab, setActiveTab] = useState<SettingsTab>('rules');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [forceSyncing, setForceSyncing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(DEFAULTS);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [testingJenkins, setTestingJenkins] = useState(false);
  const [previewData, setPreviewData] = useState<{ configPath: string; toml: string } | null>(null);

  const val = (key: string) => values[key] ?? DEFAULTS[key] ?? '';
  const setVal = (key: string, next: string) => {
    setValues((prev) => ({ ...prev, [key]: next }));
  };
  const isChecked = (key: string) => val(key) === 'true';
  const toggleBool = (key: string, checked: boolean) => setVal(key, checked ? 'true' : 'false');

  const load = async () => {
    try {
      const res = await apiRequest<{ values: Record<string, string> }>('/api/admin/settings');
      setValues({ ...DEFAULTS, ...(res.values || {}) });
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载全局配置失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const fetchPreview = async () => {
    setPreviewLoading(true);
    try {
      const res = await apiRequest<{ configPath: string; toml: string }>('/api/admin/settings/cc-connect-preview');
      setPreviewData(res);
      setPreviewOpen(true);
    } catch (e) {
      notify(e instanceof Error ? e.message : '获取 config.toml 预览失败', 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload: Record<string, string> = {};
      for (const key of Object.keys(DEFAULTS)) {
        payload[key] = values[key] ?? DEFAULTS[key];
      }
      payload.default_base_branch = (payload.default_base_branch || '').trim() || 'unstable';
      payload.git_repos_root = (payload.git_repos_root || '').trim() || '~/projects';
      payload.worktree_root = (payload.worktree_root || '').trim() || '/tmp/dev-flow-worktrees';

      const res = await apiRequest<{
        values: Record<string, string>;
        applyResult?: { action: string; message: string };
      }>('/api/admin/settings?autoApply=true', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });

      if (res.values) {
        setValues({ ...DEFAULTS, ...res.values });
      }
      notify(res.applyResult?.message || '配置已保存并生效', 'success');

      if (previewOpen) {
        fetchPreview();
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleForceSync = async () => {
    setForceSyncing(true);
    try {
      const syncRes = await apiRequest<{ syncedBots: number; ccConnectReloaded: boolean }>(
        '/api/admin/settings/sync-bots?restart=true',
        { method: 'POST' },
      );
      const status = syncRes.ccConnectReloaded
        ? '并已重启 cc-connect'
        : '（cc-connect 未在线，启动后将自动加载）';
      notify(`已强制全量同步至 ${syncRes.syncedBots} 个机器人${status}`, 'success');
      if (previewOpen) {
        fetchPreview();
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '全量同步失败', 'error');
    } finally {
      setForceSyncing(false);
    }
  };

  const busy = saving || forceSyncing || loading;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>全局规范配置</h1>
          <p className="page-subtitle">
            仅管理员可配置。点击「保存并生效」后，系统会根据修改项自动处理：立即入库生效、同步机器人规范，或自动热重载 / 重启 <code>cc-connect</code>。
          </p>
        </div>
        <div className="actions-row">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={handleSave}>
            <Save size={15} /> {saving ? '保存并生效中...' : '保存并生效'}
          </button>
        </div>
      </div>

      <div className="pill-tabs" style={{ marginBottom: 16 }}>
        <button
          type="button"
          className={`pill-tab${activeTab === 'rules' ? ' active' : ''}`}
          onClick={() => setActiveTab('rules')}
        >
          <ShieldCheck size={15} /> 语言与行为规范
        </button>
        <button
          type="button"
          className={`pill-tab${activeTab === 'cc-connect' ? ' active' : ''}`}
          onClick={() => setActiveTab('cc-connect')}
        >
          <Sliders size={15} /> cc-connect 引擎配置
        </button>
        <button
          type="button"
          className={`pill-tab${activeTab === 'git' ? ' active' : ''}`}
          onClick={() => setActiveTab('git')}
        >
          <GitBranch size={15} /> Git 与工作区
        </button>
        <button
          type="button"
          className={`pill-tab${activeTab === 'memories' ? ' active' : ''}`}
          onClick={() => setActiveTab('memories')}
        >
          <Brain size={15} /> 全局记忆库
        </button>
      </div>

      {loading ? (
        <div className="card" style={{ padding: 24 }}>
          <div className="skeleton" style={{ height: 220 }} />
        </div>
      ) : (
        <div className="form-stack">
          {activeTab === 'rules' && (
            <>
              <section className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                  <Globe size={18} color="var(--primary)" />
                  <strong style={{ fontSize: '1.02rem' }}>全局输出语言与表达规范</strong>
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label htmlFor="gs-lang">默认输出语言（同步写入 cc-connect 顶层 language）</label>
                    <select id="gs-lang" value={val('output_language')} onChange={(e) => setVal('output_language', e.target.value)}>
                      <option value="zh">简体中文（推荐）</option>
                      <option value="en">English</option>
                      <option value="bilingual">中英双语</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>生效范围</label>
                    <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', paddingTop: 8 }}>
                      覆盖所有角色的思考过程、飞书群回复、进度日志、完成摘要及 Markdown 产物文档。
                    </div>
                  </div>
                </div>
                <div className="field" style={{ marginTop: 12 }}>
                  <label htmlFor="gs-lang-inst">全局语言硬性指令</label>
                  <textarea
                    id="gs-lang-inst"
                    rows={4}
                    value={val('language_instruction')}
                    onChange={(e) => setVal('language_instruction', e.target.value)}
                  />
                </div>
              </section>

              <section className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <ShieldCheck size={18} color="var(--primary)" />
                  <strong style={{ fontSize: '1.02rem' }}>全局机器人行为红线与通用规范</strong>
                </div>
                <p className="page-subtitle" style={{ marginBottom: 10 }}>
                  规则优先级：管理员全局规范 → 项目级记忆库 → 角色专属提示词。点击下方快捷标签可一键追加：
                </p>
                <div className="actions-row" style={{ marginBottom: 10 }}>
                  {RULE_SNIPPETS.map((snippet, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="preset-chip"
                      onClick={() =>
                        setVal(
                          'global_bot_rules',
                          val('global_bot_rules').trim() ? `${val('global_bot_rules').trim()}\n- ${snippet}` : `- ${snippet}`,
                        )
                      }
                    >
                      + {snippet.slice(0, 22)}...
                    </button>
                  ))}
                </div>
                <div className="field">
                  <textarea
                    id="gs-bot-rules"
                    rows={7}
                    value={val('global_bot_rules')}
                    onChange={(e) => setVal('global_bot_rules', e.target.value)}
                    placeholder="输入所有 AI 角色必须共同遵守的全局红线、文档格式、代码与安全规范..."
                  />
                </div>
              </section>

              <section className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                  <ShieldCheck size={18} color="var(--primary)" />
                  <strong style={{ fontSize: '1.02rem' }}>飞书登录与新用户接入策略</strong>
                </div>
                <label style={CHECKBOX_ROW_STYLE}>
                  <input
                    type="checkbox"
                    style={{ width: 'auto' }}
                    checked={isChecked('feishu_auto_activate_new_user')}
                    onChange={(e) => toggleBool('feishu_auto_activate_new_user', e.target.checked)}
                  />
                  飞书首次扫码登录自动激活新用户（推荐企业内部开启）
                </label>
                <div className="field-hint" style={{ marginTop: 6 }}>
                  关闭后，新成员首次通过飞书登录时账号将进入「待审核」状态，需管理员在「用户与权限」页面点击「通过审核」后方可进入工作台。
                </div>
              </section>
            </>
          )}

          {activeTab === 'cc-connect' && (
            <>
              {/* Group 1: [display] */}
              <section className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <MessageSquareText size={18} color="var(--primary)" />
                  <strong style={{ fontSize: '1.02rem' }}>1. 消息显示与降噪（[display]）</strong>
                </div>
                <p className="page-subtitle" style={{ marginBottom: 14 }}>
                  控制机器人在飞书群中展示的思考过程、工具调用消息与卡片渲染风格。
                </p>
                <div className="form-grid-2">
                  <div className="field">
                    <label htmlFor="cc-display-mode">展示模式（mode）</label>
                    <select id="cc-display-mode" value={val('cc_display_mode')} onChange={(e) => setVal('cc_display_mode', e.target.value)}>
                      <option value="full">full — 完整模式（思考/工具按下方开关独立发送）</option>
                      <option value="compact">compact — 紧凑模式（隐藏思考与工具，文本分段发送）</option>
                      <option value="quiet">quiet — 静默模式（隐藏思考与工具，全部文本合并到单张卡片）</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-card-mode">飞书卡片版本（card_mode）</label>
                    <select id="cc-card-mode" value={val('cc_display_card_mode')} onChange={(e) => setVal('cc_display_card_mode', e.target.value)}>
                      <option value="legacy">legacy — 经典卡片（默认）</option>
                      <option value="rich">rich — 飞书卡片 2.0（富文本排版更佳）</option>
                    </select>
                  </div>
                </div>
                <div className="form-grid-2" style={{ marginTop: 14 }}>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_display_thinking_messages')} onChange={(e) => toggleBool('cc_display_thinking_messages', e.target.checked)} style={{ width: 'auto' }} />
                    展示机器人思考过程（thinking_messages）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_display_tool_messages')} onChange={(e) => toggleBool('cc_display_tool_messages', e.target.checked)} style={{ width: 'auto' }} />
                    展示工具 / MCP 调用详情（tool_messages，建议关闭）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_display_hide_agent_footer')} onChange={(e) => toggleBool('cc_display_hide_agent_footer', e.target.checked)} style={{ width: 'auto' }} />
                    过滤 Agent 正文中的模型/Token 尾行（hide_agent_footer）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_display_reply_footer')} onChange={(e) => toggleBool('cc_display_reply_footer', e.target.checked)} style={{ width: 'auto' }} />
                    显示回复底部状态行（reply_footer）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_display_show_context_indicator')} onChange={(e) => toggleBool('cc_display_show_context_indicator', e.target.checked)} style={{ width: 'auto' }} />
                    在回复末尾显示上下文占比 [ctx: ~N%]
                  </label>
                </div>
                <div className="form-grid-3" style={{ marginTop: 14 }}>
                  <div className="field">
                    <label htmlFor="cc-think-len">思考过程最大字符数（0 不截断）</label>
                    <input id="cc-think-len" type="number" min={0} max={8000} value={val('cc_display_thinking_max_len')} onChange={(e) => setVal('cc_display_thinking_max_len', e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="cc-tool-len">工具调用最大字符数（0 不截断）</label>
                    <input id="cc-tool-len" type="number" min={0} max={8000} value={val('cc_display_tool_max_len')} onChange={(e) => setVal('cc_display_tool_max_len', e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="cc-hist-len">/history 单条最大字符数（0 不截断）</label>
                    <input id="cc-hist-len" type="number" min={0} max={8000} value={val('cc_display_history_max_len')} onChange={(e) => setVal('cc_display_history_max_len', e.target.value)} />
                  </div>
                </div>
              </section>

              {/* Group 2: [stream_preview] & [instant_reply] */}
              <section className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <Sparkles size={18} color="var(--primary)" />
                  <strong style={{ fontSize: '1.02rem' }}>2. 流式预览与即时反馈（[stream_preview] &amp; [instant_reply]）</strong>
                </div>
                <p className="page-subtitle" style={{ marginBottom: 14 }}>
                  配置飞书流式打字机刷新节奏，以及收到用户消息后是否立即回复确认文案。
                </p>
                <div className="form-grid-2">
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_stream_preview_enabled')} onChange={(e) => toggleBool('cc_stream_preview_enabled', e.target.checked)} style={{ width: 'auto' }} />
                    启用飞书实时流式预览（stream_preview.enabled）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_instant_reply_enabled')} onChange={(e) => toggleBool('cc_instant_reply_enabled', e.target.checked)} style={{ width: 'auto' }} />
                    启用收到消息即时确认回复（instant_reply.enabled）
                  </label>
                </div>
                <div className="form-grid-3" style={{ marginTop: 14 }}>
                  <div className="field">
                    <label htmlFor="cc-sp-int">刷新最小间隔（interval_ms）</label>
                    <input id="cc-sp-int" type="number" min={200} max={10000} value={val('cc_stream_preview_interval_ms')} onChange={(e) => setVal('cc_stream_preview_interval_ms', e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="cc-sp-delta">最少新增字符数（min_delta_chars）</label>
                    <input id="cc-sp-delta" type="number" min={1} max={500} value={val('cc_stream_preview_min_delta_chars')} onChange={(e) => setVal('cc_stream_preview_min_delta_chars', e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="cc-sp-max">预览最大字符数（max_chars）</label>
                    <input id="cc-sp-max" type="number" min={100} max={20000} value={val('cc_stream_preview_max_chars')} onChange={(e) => setVal('cc_stream_preview_max_chars', e.target.value)} />
                  </div>
                </div>
                <div className="field" style={{ marginTop: 12 }}>
                  <label htmlFor="cc-ir-content">即时确认回复文案（instant_reply.content，留空使用默认「处理中...」）</label>
                  <input
                    id="cc-ir-content"
                    value={val('cc_instant_reply_content')}
                    onChange={(e) => setVal('cc_instant_reply_content', e.target.value)}
                    placeholder="例如：正在分析中，请稍候..."
                  />
                </div>
              </section>

              {/* Group 3: Timeouts & Session Lifecycle */}
              <section className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <Clock size={18} color="var(--primary)" />
                  <strong style={{ fontSize: '1.02rem' }}>3. 会话超时、自愈与上下文管理</strong>
                </div>
                <p className="page-subtitle" style={{ marginBottom: 14 }}>
                  防止长任务卡死、僵尸锁占用会话，以及长时间未互动导致的上下文漂移（单位均为分钟，<code>0</code> 表示禁用）。
                </p>
                <div className="form-grid-3">
                  <div className="field">
                    <label htmlFor="cc-idle">Agent 空闲超时（idle_timeout_mins）</label>
                    <input id="cc-idle" type="number" min={0} max={1440} value={val('cc_idle_timeout_mins')} onChange={(e) => setVal('cc_idle_timeout_mins', e.target.value)} />
                    <span className="field-hint">两次事件最大间隔，默认 120 分钟。</span>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-max-turn">单轮绝对上限（max_turn_time_mins）</label>
                    <input id="cc-max-turn" type="number" min={0} max={1440} value={val('cc_max_turn_time_mins')} onChange={(e) => setVal('cc_max_turn_time_mins', e.target.value)} />
                    <span className="field-hint">不随工具事件重置，建议 30~60，默认 0。</span>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-busy">忙锁自愈阈值（busy_timeout_mins）</label>
                    <input id="cc-busy" type="number" min={0} max={120} value={val('cc_busy_timeout_mins')} onChange={(e) => setVal('cc_busy_timeout_mins', e.target.value)} />
                    <span className="field-hint">进程死亡且持锁超时自动破锁，默认 2。</span>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-reset-idle">空闲自动开新会话（reset_on_idle_mins）</label>
                    <input id="cc-reset-idle" type="number" min={0} max={1440} value={val('cc_reset_on_idle_mins')} onChange={(e) => setVal('cc_reset_on_idle_mins', e.target.value)} />
                    <span className="field-hint">写入各角色配置，防旧上下文漂移，默认 30。</span>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-sess-reap">空闲回收 Agent 进程（agent_session_idle_timeout_mins）</label>
                    <input id="cc-sess-reap" type="number" min={0} max={1440} value={val('cc_agent_session_idle_timeout_mins')} onChange={(e) => setVal('cc_agent_session_idle_timeout_mins', e.target.value)} />
                    <span className="field-hint">释放闲置内存，下次发消息自动续接，默认 0。</span>
                  </div>
                </div>
              </section>

              {/* Group 4: Claude Code Agent Defaults */}
              <section className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <Bot size={18} color="var(--primary)" />
                  <strong style={{ fontSize: '1.02rem' }}>4. Claude Code 全局默认执行参数（[projects.agent.options]）</strong>
                </div>
                <p className="page-subtitle" style={{ marginBottom: 14 }}>
                  同步写入所有执行角色机器人的 Claude Code 启动参数。留空项不写入，沿用本机 Claude Code CLI 默认配置。
                </p>
                <div className="form-grid-2">
                  <div className="field">
                    <label htmlFor="cc-agent-mode">权限模式（mode）</label>
                    <select id="cc-agent-mode" value={val('cc_agent_mode')} onChange={(e) => setVal('cc_agent_mode', e.target.value)}>
                      <option value="bypassPermissions">bypassPermissions — 全部自动通过（无人值守推荐）</option>
                      <option value="acceptEdits">acceptEdits — 仅文件编辑自动通过，其他需确认</option>
                      <option value="auto">auto — 由 Claude 自动判断是否需要确认</option>
                      <option value="plan">plan — 仅规划不执行，审批后再执行</option>
                      <option value="default">default — 每次工具调用都需在飞书确认</option>
                      <option value="dontAsk">dontAsk — 未预授权工具自动拒绝</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-agent-effort">推理强度（reasoning_effort）</label>
                    <select id="cc-agent-effort" value={val('cc_agent_reasoning_effort')} onChange={(e) => setVal('cc_agent_reasoning_effort', e.target.value)}>
                      <option value="">跟随默认（不传 --effort）</option>
                      <option value="low">low — 低（更快更省）</option>
                      <option value="medium">medium — 中</option>
                      <option value="high">high — 高（复杂研发任务推荐）</option>
                      <option value="max">max — 最高</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-agent-model">默认模型（model，可选）</label>
                    <input
                      id="cc-agent-model"
                      value={val('cc_agent_model')}
                      onChange={(e) => setVal('cc_agent_model', e.target.value)}
                      placeholder="留空跟随 CLI 默认，例如 claude-sonnet-4-20250514"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="cc-agent-disallowed">全局禁用工具（disallowed_tools，逗号分隔）</label>
                    <input
                      id="cc-agent-disallowed"
                      value={val('cc_agent_disallowed_tools')}
                      onChange={(e) => setVal('cc_agent_disallowed_tools', e.target.value)}
                      placeholder="例如：WebSearch, WebFetch"
                    />
                  </div>
                </div>
              </section>

              {/* Group 5: Feishu Platform Options */}
              <section className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <Send size={18} color="var(--primary)" />
                  <strong style={{ fontSize: '1.02rem' }}>5. 飞书平台交互体验（[projects.platforms.options]）</strong>
                </div>
                <p className="page-subtitle" style={{ marginBottom: 14 }}>
                  控制所有执行机器人在飞书群聊/私聊中的卡片形态、会话隔离策略、引用回复与状态表情。
                </p>
                <div className="form-grid-2">
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_feishu_enable_card')} onChange={(e) => toggleBool('cc_feishu_enable_card', e.target.checked)} style={{ width: 'auto' }} />
                    启用飞书交互卡片（enable_feishu_card）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_feishu_reply_to_trigger')} onChange={(e) => toggleBool('cc_feishu_reply_to_trigger', e.target.checked)} style={{ width: 'auto' }} />
                    引用回复触发消息（reply_to_trigger）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_feishu_share_session_in_channel')} onChange={(e) => toggleBool('cc_feishu_share_session_in_channel', e.target.checked)} style={{ width: 'auto' }} />
                    群内所有成员共享同一会话（share_session_in_channel）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_feishu_thread_isolation')} onChange={(e) => toggleBool('cc_feishu_thread_isolation', e.target.checked)} style={{ width: 'auto' }} />
                    按飞书话题/回复串隔离会话（thread_isolation）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_feishu_group_chat_history_share')} onChange={(e) => toggleBool('cc_feishu_group_chat_history_share', e.target.checked)} style={{ width: 'auto' }} />
                    共享未 @ 机器人的群聊历史给下次触发（group_chat_history_share）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_feishu_group_reply_all')} onChange={(e) => toggleBool('cc_feishu_group_reply_all', e.target.checked)} style={{ width: 'auto' }} />
                    群聊免 @ 响应所有消息（group_reply_all，谨慎开启）
                  </label>
                  <label style={CHECKBOX_ROW_STYLE}>
                    <input type="checkbox" checked={isChecked('cc_feishu_resolve_mentions')} onChange={(e) => toggleBool('cc_feishu_resolve_mentions', e.target.checked)} style={{ width: 'auto' }} />
                    自动将发出消息中的 @显示名 转为飞书 at 标签（resolve_mentions）
                  </label>
                </div>
                <div className="form-grid-2" style={{ marginTop: 14 }}>
                  <div className="field">
                    <label htmlFor="cc-fs-progress">进度消息展示风格（progress_style）</label>
                    <select id="cc-fs-progress" value={val('cc_feishu_progress_style')} onChange={(e) => setVal('cc_feishu_progress_style', e.target.value)}>
                      <option value="legacy">legacy — 逐条消息发送</option>
                      <option value="compact">compact — 单条消息持续更新</option>
                      <option value="card">card — 结构化进度卡片</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-fs-ack">受理确认表情（ack_emoji，留空禁用）</label>
                    <input id="cc-fs-ack" value={val('cc_feishu_ack_emoji')} onChange={(e) => setVal('cc_feishu_ack_emoji', e.target.value)} placeholder="如 Get，留空不添加" />
                  </div>
                  <div className="field">
                    <label htmlFor="cc-fs-react">处理中临时表情（reaction_emoji，none 禁用）</label>
                    <input id="cc-fs-react" value={val('cc_feishu_reaction_emoji')} onChange={(e) => setVal('cc_feishu_reaction_emoji', e.target.value)} placeholder="默认 OnIt" />
                  </div>
                  <div className="field">
                    <label htmlFor="cc-fs-done">完成后状态表情（done_emoji，none 禁用）</label>
                    <input id="cc-fs-done" value={val('cc_feishu_done_emoji')} onChange={(e) => setVal('cc_feishu_done_emoji', e.target.value)} placeholder="如 Done 或 none" />
                  </div>
                </div>
              </section>

              {/* Group 6: Runtime, Rate Limit, Log & Attachments */}
              <section className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <Terminal size={18} color="var(--primary)" />
                  <strong style={{ fontSize: '1.02rem' }}>6. 限流、日志、附件与 Shell 运行环境</strong>
                </div>
                <p className="page-subtitle" style={{ marginBottom: 14 }}>
                  控制 <code>[log]</code>、<code>[rate_limit]</code>、飞书出站限速、附件回传与 Shell 环境。保存后系统会自动同步并重启 <code>cc-connect</code> 使之生效。
                </p>
                <div className="form-grid-3">
                  <div className="field">
                    <label htmlFor="cc-log-level">日志级别（log.level）</label>
                    <select id="cc-log-level" value={val('cc_log_level')} onChange={(e) => setVal('cc_log_level', e.target.value)}>
                      <option value="debug">debug</option>
                      <option value="info">info（默认）</option>
                      <option value="warn">warn</option>
                      <option value="error">error</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-rl-max">入站限流最大消息数（0 禁用）</label>
                    <input id="cc-rl-max" type="number" min={0} max={1000} value={val('cc_rate_limit_max_messages')} onChange={(e) => setVal('cc_rate_limit_max_messages', e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="cc-rl-win">入站限流窗口（秒）</label>
                    <input id="cc-rl-win" type="number" min={1} max={3600} value={val('cc_rate_limit_window_secs')} onChange={(e) => setVal('cc_rate_limit_window_secs', e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="cc-out-feishu">飞书出站限速（条/秒，0 不限）</label>
                    <input id="cc-out-feishu" type="number" min={0} max={100} step="0.5" value={val('cc_outgoing_feishu_max_per_second')} onChange={(e) => setVal('cc_outgoing_feishu_max_per_second', e.target.value)} />
                    <span className="field-hint">防触发飞书频率限制，如填 5。</span>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-att-send">附件回传开关（attachment_send）</label>
                    <select id="cc-att-send" value={val('cc_attachment_send')} onChange={(e) => setVal('cc_attachment_send', e.target.value)}>
                      <option value="on">on — 允许通过 IM 回传图片/文件</option>
                      <option value="off">off — 禁止回传附件</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="cc-att-size">单附件大小上限（MiB）</label>
                    <input id="cc-att-size" type="number" min={0} max={500} value={val('cc_max_attachment_size_mb')} onChange={(e) => setVal('cc_max_attachment_size_mb', e.target.value)} />
                  </div>
                </div>
                <div className="form-grid-2" style={{ marginTop: 12 }}>
                  <div className="field">
                    <label htmlFor="cc-shell">Shell 路径（shell，留空使用系统默认）</label>
                    <input id="cc-shell" value={val('cc_shell')} onChange={(e) => setVal('cc_shell', e.target.value)} placeholder="例如：/bin/zsh" />
                  </div>
                  <div className="field">
                    <label htmlFor="cc-shell-prof">Shell 初始化命令（shell_profile，可选）</label>
                    <input id="cc-shell-prof" value={val('cc_shell_profile')} onChange={(e) => setVal('cc_shell_profile', e.target.value)} placeholder="例如：source ~/.zshrc" />
                  </div>
                </div>
              </section>

              {/* Config TOML Preview */}
              <section className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <div>
                    <strong style={{ fontSize: '0.98rem' }}>config.toml 生成预览</strong>
                    <p className="page-subtitle" style={{ margin: '4px 0 0' }}>
                      查看当前已保存配置将写入 <code>{previewData?.configPath || '~/.cc-connect/config.toml'}</code> 的完整内容。如曾在外部手动改过配置文件，可点「强制全量同步」覆盖修复。
                    </p>
                  </div>
                  <div className="actions-row">
                    <button type="button" className="btn" disabled={busy} onClick={handleForceSync}>
                      <RefreshCw size={15} /> {forceSyncing ? '同步中...' : '强制全量同步'}
                    </button>
                    <button type="button" className="btn" disabled={previewLoading} onClick={fetchPreview}>
                      <Eye size={15} /> {previewLoading ? '加载中...' : previewOpen ? '刷新预览' : '查看 config.toml 预览'}
                    </button>
                  </div>
                </div>
                {previewOpen && previewData && (
                  <pre
                    style={{
                      marginTop: 14,
                      padding: 14,
                      borderRadius: 10,
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border)',
                      fontSize: '0.8rem',
                      lineHeight: 1.55,
                      overflowX: 'auto',
                      maxHeight: 420,
                    }}
                  >
                    {previewData.toml}
                  </pre>
                )}
              </section>
            </>
          )}

          {activeTab === 'git' && (
            <section className="card" style={{ padding: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                <GitBranch size={18} color="var(--primary)" />
                <strong style={{ fontSize: '1.02rem' }}>全局 Git 仓库路径与默认交付策略</strong>
              </div>
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="gs-repos-root">本地 Git 仓库根目录（全局生效）</label>
                  <input
                    id="gs-repos-root"
                    value={val('git_repos_root')}
                    onChange={(e) => setVal('git_repos_root', e.target.value)}
                    placeholder="~/projects"
                  />
                  <span className="field-hint">
                    管理员统一配置。新建项目与代码仓库时，自动按 <code>{'<根目录>/<项目编码>/<仓库名>'}</code> 分配本地路径，无需用户手填。
                  </span>
                </div>
                <div className="field">
                  <label htmlFor="gs-wt-root">Worktree 隔离根目录（全局生效）</label>
                  <input
                    id="gs-wt-root"
                    value={val('worktree_root')}
                    onChange={(e) => setVal('worktree_root', e.target.value)}
                    placeholder="/tmp/dev-flow-worktrees"
                  />
                  <span className="field-hint">
                    所有需求的隔离开发分支工作区均统一创建在此目录下。
                  </span>
                </div>
                <div className="field">
                  <label htmlFor="gs-branch">新建仓库默认基线分支</label>
                  <input
                    id="gs-branch"
                    value={val('default_base_branch')}
                    onChange={(e) => setVal('default_base_branch', e.target.value)}
                    placeholder="unstable"
                  />
                </div>
                <div className="field">
                  <label htmlFor="gs-merge">新建仓库默认合并策略</label>
                  <select id="gs-merge" value={val('default_merge_strategy')} onChange={(e) => setVal('default_merge_strategy', e.target.value)}>
                    <option value="CREATE_MR">从基线拉分支 → 开发推送并提 MR/PR</option>
                    <option value="DIRECT_COMMIT">直接在基线分支修改并提交</option>
                    <option value="MERGE_LOCAL">特性分支开发 → 本地合并回基线分支推送</option>
                  </select>
                </div>
              </div>
              <label style={{ ...CHECKBOX_ROW_STYLE, marginTop: 12 }}>
                <input
                  type="checkbox"
                  checked={isChecked('auto_init_new_git_repo')}
                  onChange={(e) => toggleBool('auto_init_new_git_repo', e.target.checked)}
                  style={{ width: 'auto' }}
                />
                允许全新项目（未填远程仓库地址时）自动初始化本地 Git 仓库与隔离工作区
              </label>
            </section>
            )}

          {activeTab === 'git' && (
            <section className="card" style={{ padding: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Terminal size={18} color="var(--primary)" />
                  <strong style={{ fontSize: '1.02rem' }}>CI/CD（Jenkins）集成配置</strong>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={testingJenkins}
                  onClick={async () => {
                    setTestingJenkins(true);
                    try {
                      const res = await apiRequest<{ ok: boolean; version?: string; jobCount?: number; error?: string }>('/api/jenkins/test');
                      if (res.ok) {
                        notify(`Jenkins 连接成功！版本 ${res.version || '-'}，现有 ${res.jobCount ?? 0} 个 Job`, 'success');
                      } else {
                        notify(res.error || 'Jenkins 连接失败', 'error');
                      }
                    } catch (err) {
                      notify(err instanceof Error ? err.message : '测试失败', 'error');
                    } finally {
                      setTestingJenkins(false);
                    }
                  }}
                >
                  {testingJenkins ? '测试中...' : '测试 Jenkins 连通性'}
                </button>
              </div>
              <div className="form-grid-3">
                <div className="field">
                  <label htmlFor="gs-jenkins-url">Jenkins 服务地址</label>
                  <input
                    id="gs-jenkins-url"
                    value={val('jenkins_url')}
                    onChange={(e) => setVal('jenkins_url', e.target.value)}
                    placeholder="http://127.0.0.1:8090"
                  />
                </div>
                <div className="field">
                  <label htmlFor="gs-jenkins-user">Jenkins 用户名（可选）</label>
                  <input
                    id="gs-jenkins-user"
                    value={val('jenkins_username')}
                    onChange={(e) => setVal('jenkins_username', e.target.value)}
                    placeholder="留空则读取 application-local.yml"
                  />
                </div>
                <div className="field">
                  <label htmlFor="gs-jenkins-cred">默认 Git 凭证 ID（选填）</label>
                  <input
                    id="gs-jenkins-cred"
                    value={val('jenkins_default_credentials_id')}
                    onChange={(e) => setVal('jenkins_default_credentials_id', e.target.value)}
                    placeholder="例如: gitlab-pat-cred"
                  />
                </div>
              </div>
              <div className="field-hint" style={{ marginTop: 8 }}>
                安全提示：Jenkins 用户名与 API Token 推荐配置在后端 <code>application-local.yml</code> 的 <code>devflow.jenkins.username</code> 和 <code>devflow.jenkins.api-token</code> 中，不会暴露给 AI 模型；机器人通过内置 MCP 工具安全触发构建与创建 Pipeline Job。
              </div>
            </section>
          )}

          {activeTab === 'memories' && <GlobalMemoryPanel />}
        </div>
      )}
    </div>
  );
}
