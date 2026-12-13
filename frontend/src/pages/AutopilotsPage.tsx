import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bot,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Webhook,
  XCircle,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { MarkdownPreview } from '../components/MarkdownPreview';
import { ModalDialog } from '../components/ModalDialog';
import { useToast } from '../components/ToastProvider';

interface AutopilotJob {
  id: number;
  code: string;
  name: string;
  description?: string;
  runbook: string;
  botRoleId: number;
  botName: string;
  botAgentType?: string;
  projectId?: number | null;
  projectName?: string | null;
  templateId?: number | null;
  templateName?: string | null;
  executionMode: 'RUN_ONLY' | 'CREATE_REQUIREMENT';
  triggerType: 'CRON' | 'WEBHOOK' | 'MANUAL';
  cronExpr?: string;
  webhookSecret?: string;
  webhookUrl?: string;
  notifyFeishuChatId?: string;
  enabled: boolean;
  lastRunAt?: string | null;
  lastStatus?: string | null;
  nextRunAt?: string | null;
  createdBy?: string;
}

interface AutopilotRun {
  id: number;
  jobId: number;
  triggerSource: string;
  status: 'RUNNING' | 'SUCCESS' | 'FAILED';
  triggerPayload?: string;
  requirementRunCode?: string;
  outputSummary?: string;
  toolEventsJson?: string;
  errorMessage?: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  durationMs: number;
  startedAt?: string;
  finishedAt?: string;
  createdAt?: string;
}

interface BotOption { id: number; roleKey: string; name: string; botType: string; agentType?: string; }
interface ProjectOption { id: number; name: string; }
interface PipelineOption { id: number; name: string; }

const PRESETS = [
  {
    label: '每日研发进度播报',
    name: '每日研发进度播报',
    description: '每个工作日 09:30 自动汇总项目推进进度、待审批卡点与阻塞风险',
    triggerType: 'CRON' as const,
    cronExpr: '0 30 9 * * 1-5',
    executionMode: 'RUN_ONLY' as const,
    runbook: '请检查当前项目与需求进展，按以下结构输出简明日报：\n1. 昨日已完成的关键交付\n2. 今日进行中与卡点待审批清单\n3. 风险与阻塞项提醒（给出具体跟进建议）',
  },
  {
    label: '每周代码质量与安全巡检',
    name: '每周代码质量与依赖巡检',
    description: '每周一上午扫描仓库死代码、潜在安全漏洞与依赖升级建议',
    triggerType: 'CRON' as const,
    cronExpr: '0 0 10 * * 1',
    executionMode: 'RUN_ONLY' as const,
    runbook: '请扫描当前代码仓库：\n1. 排查高风险依赖漏洞或过期组件\n2. 识别明显的错误处理缺失、硬编码密钥或潜在 N+1 查询\n3. 按优先级 P0/P1/P2 输出可落地的改进建议清单',
  },
  {
    label: '线上告警 Webhook 自动建单',
    name: '线上告警自动建 Bug 修复需求',
    description: '接收监控/Sentry Webhook 告警载荷，自动创建研发需求走修复流程',
    triggerType: 'WEBHOOK' as const,
    cronExpr: '',
    executionMode: 'CREATE_REQUIREMENT' as const,
    runbook: '收到外部监控告警 Webhook 后，请立即分析告警堆栈与影响面：\n1. 定位根因代码位置\n2. 提出最小化修复方案并补充回归测试\n3. 输出验证结论准备发版',
  },
];

function formatRelative(iso?: string | null): string {
  if (!iso) return '-';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 0) {
    return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function formatDur(ms: number): string {
  if (!ms || ms <= 0) return '-';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

export function AutopilotsPage() {
  const navigate = useNavigate();
  const { notify } = useToast();

  const [jobs, setJobs] = useState<AutopilotJob[]>([]);
  const [bots, setBots] = useState<BotOption[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [pipelines, setPipelines] = useState<PipelineOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedJob, setSelectedJob] = useState<AutopilotJob | null>(null);
  const [runs, setRuns] = useState<AutopilotRun[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [triggeringId, setTriggeringId] = useState<number | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [runbook, setRunbook] = useState('');
  const [botRoleId, setBotRoleId] = useState<number>(0);
  const [projectId, setProjectId] = useState<number>(0);
  const [templateId, setTemplateId] = useState<number>(0);
  const [executionMode, setExecutionMode] = useState<'RUN_ONLY' | 'CREATE_REQUIREMENT'>('RUN_ONLY');
  const [triggerType, setTriggerType] = useState<'CRON' | 'WEBHOOK' | 'MANUAL'>('CRON');
  const [cronExpr, setCronExpr] = useState('0 30 9 * * 1-5');
  const [notifyFeishuChatId, setNotifyFeishuChatId] = useState('');

  const loadAll = async () => {
    setLoading(true);
    try {
      const [jList, bList, pList, tList] = await Promise.all([
        apiRequest<AutopilotJob[]>('/api/autopilots'),
        apiRequest<BotOption[]>('/api/bots'),
        apiRequest<ProjectOption[]>('/api/projects'),
        apiRequest<PipelineOption[]>('/api/pipelines'),
      ]);
      const workerBots = bList.filter((b) => b.botType !== 'ORCHESTRATOR');
      setJobs(jList);
      setBots(workerBots);
      setProjects(pList);
      setPipelines(tList);
      if (jList.length > 0 && (selectedId === null || !jList.some((x) => x.id === selectedId))) {
        setSelectedId(jList[0].id);
      } else if (jList.length === 0) {
        setSelectedId(null);
        setSelectedJob(null);
        setRuns([]);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载自动化任务失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (id: number) => {
    setLoadingDetail(true);
    try {
      const res = await apiRequest<{ job: AutopilotJob; runs: AutopilotRun[] }>(`/api/autopilots/${id}`);
      setSelectedJob(res.job);
      setRuns(res.runs || []);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载任务详情失败', 'error');
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => { loadAll(); }, []);
  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId || !runs.some((r) => r.status === 'RUNNING')) return;
    const timer = window.setInterval(() => loadDetail(selectedId), 3500);
    return () => window.clearInterval(timer);
  }, [selectedId, runs]);

  const openCreateModal = (preset?: typeof PRESETS[number]) => {
    setEditingId(null);
    setName(preset?.name ?? '');
    setDescription(preset?.description ?? '');
    setRunbook(preset?.runbook ?? '');
    setBotRoleId(bots[0]?.id ?? 0);
    setProjectId(projects[0]?.id ?? 0);
    setTemplateId(pipelines[0]?.id ?? 0);
    setExecutionMode(preset?.executionMode ?? 'RUN_ONLY');
    setTriggerType(preset?.triggerType ?? 'CRON');
    setCronExpr(preset?.cronExpr ?? '0 30 9 * * 1-5');
    setNotifyFeishuChatId('');
    setModalOpen(true);
  };

  const openEditModal = (job: AutopilotJob) => {
    setEditingId(job.id);
    setName(job.name);
    setDescription(job.description || '');
    setRunbook(job.runbook);
    setBotRoleId(job.botRoleId);
    setProjectId(job.projectId || 0);
    setTemplateId(job.templateId || 0);
    setExecutionMode(job.executionMode);
    setTriggerType(job.triggerType);
    setCronExpr(job.cronExpr || '');
    setNotifyFeishuChatId(job.notifyFeishuChatId || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !runbook.trim() || !botRoleId) {
      notify('请填写任务名称、执行机器人和 Runbook', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        runbook: runbook.trim(),
        botRoleId,
        projectId: projectId > 0 ? projectId : null,
        templateId: executionMode === 'CREATE_REQUIREMENT' && templateId > 0 ? templateId : null,
        executionMode,
        triggerType,
        cronExpr: triggerType === 'CRON' ? cronExpr.trim() : '',
        notifyFeishuChatId: notifyFeishuChatId.trim(),
      };
      const res = editingId
        ? await apiRequest<{ job: AutopilotJob }>(`/api/autopilots/${editingId}`, { method: 'PUT', body: JSON.stringify(payload) })
        : await apiRequest<{ job: AutopilotJob }>('/api/autopilots', { method: 'POST', body: JSON.stringify(payload) });
      notify(editingId ? '自动化任务已更新' : '自动化任务已创建', 'success');
      setModalOpen(false);
      await loadAll();
      if (res?.job?.id) {
        setSelectedId(res.job.id);
        await loadDetail(res.job.id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (job: AutopilotJob) => {
    try {
      await apiRequest(`/api/autopilots/${job.id}/enabled`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !job.enabled }),
      });
      notify(job.enabled ? '已暂停定时调度' : '已启用自动化任务', 'success');
      await loadAll();
      if (selectedId === job.id) await loadDetail(job.id);
    } catch (e) {
      notify(e instanceof Error ? e.message : '操作失败', 'error');
    }
  };

  const handleRunNow = async (job: AutopilotJob) => {
    setTriggeringId(job.id);
    try {
      await apiRequest(`/api/autopilots/${job.id}/run-now`, { method: 'POST', body: JSON.stringify({}) });
      notify(`已立即触发「${job.name}」，机器人正在后台执行`, 'success');
      setSelectedId(job.id);
      await loadDetail(job.id);
      await loadAll();
    } catch (e) {
      notify(e instanceof Error ? e.message : '触发失败', 'error');
    } finally {
      setTriggeringId(null);
    }
  };

  const handleDelete = async (job: AutopilotJob) => {
    if (!window.confirm(`确定删除自动化任务「${job.name}」及其运行历史吗？`)) return;
    try {
      await apiRequest(`/api/autopilots/${job.id}`, { method: 'DELETE' });
      notify('已删除', 'success');
      await loadAll();
    } catch (e) {
      notify(e instanceof Error ? e.message : '删除失败', 'error');
    }
  };

  const copyText = (txt: string, label: string) => {
    navigator.clipboard.writeText(txt).then(() => notify(`已复制${label}`, 'success')).catch(() => notify('复制失败', 'error'));
  };

  const successCount = runs.filter((r) => r.status === 'SUCCESS').length;
  const successRate = runs.length > 0 ? Math.round((successCount / runs.length) * 100) : null;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>自动化任务</h1>
          <p className="page-subtitle">按定时计划或 Webhook 事件自动调度机器人执行巡检、播报与建单</p>
        </div>
        <div className="actions-row">
          <button type="button" className="btn btn-sm" onClick={loadAll} disabled={loading}>
            <RefreshCw size={13} /> 刷新
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => openCreateModal()}>
            <Plus size={14} /> 新建任务
          </button>
        </div>
      </div>

      {!loading && jobs.length === 0 ? (
        <div className="multica-empty-stage">
          <div className="multica-empty-head">
            <div className="multica-empty-icon">
              <Zap size={18} />
            </div>
            <h2>还没有配置自动化任务</h2>
            <p>将例行巡检、日报汇总或线上告警响应托管给机器人按 Runbook 自动执行。选择一个场景模板快速创建：</p>
          </div>
          <div className="autopilot-preset-grid">
            {PRESETS.map((p) => (
              <div key={p.label} className="autopilot-preset-card" onClick={() => openCreateModal(p)} role="button" tabIndex={0}>
                <div className="autopilot-preset-top">
                  <span className="multica-meta-tag">
                    {p.triggerType === 'CRON' ? <CalendarClock size={12} /> : <Webhook size={12} />}
                    {p.triggerType === 'CRON' ? '定时 Cron' : 'Webhook 触发'}
                  </span>
                  <Sparkles size={13} color="var(--text-subtle)" />
                </div>
                <div className="autopilot-preset-title">{p.name}</div>
                <div className="autopilot-preset-desc">{p.description}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* Multica 3-Zone Workspace: Left Rail | Center Work Stream | Right Properties */
        <div className="multica-workspace-frame">
          <div className="multica-rail">
            <div className="multica-rail-head">
              <span>全部任务</span>
              <span className="mono">{jobs.length}</span>
            </div>
            <div className="multica-rail-list">
              {jobs.map((job) => {
                const active = job.id === selectedId;
                return (
                  <button
                    key={job.id}
                    type="button"
                    className={`multica-rail-item ${active ? 'active' : ''}`}
                    onClick={() => setSelectedId(job.id)}
                  >
                    <span className={`multica-rail-dot ${job.enabled ? (job.lastStatus === 'FAILED' ? 'is-danger' : 'is-online') : 'is-muted'}`} />
                    <div className="multica-rail-item-body">
                      <div className="multica-rail-item-title">{job.name}</div>
                      <div className="multica-rail-item-sub">
                        {job.botName} · {job.triggerType === 'CRON' ? (job.cronExpr || 'Cron') : job.triggerType === 'WEBHOOK' ? 'Webhook' : '手动'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {selectedJob ? (
            <>
              <div className="multica-center-pane">
                {/* Clean Top Breadcrumb + Title + Actions */}
                <div className="multica-detail-header">
                  <div style={{ minWidth: 0 }}>
                    <div className="multica-breadcrumb">
                      <span>自动化任务</span>
                      <span>/</span>
                      <span className="mono">{selectedJob.code}</span>
                    </div>
                    <h2 className="multica-detail-title">{selectedJob.name}</h2>
                    {selectedJob.description && (
                      <p className="multica-detail-desc">{selectedJob.description}</p>
                    )}
                  </div>
                  <div className="actions-row" style={{ flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={triggeringId === selectedJob.id}
                      onClick={() => handleRunNow(selectedJob)}
                    >
                      <Play size={12} /> {triggeringId === selectedJob.id ? '启动中...' : '立即运行'}
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => handleToggle(selectedJob)}>
                      {selectedJob.enabled ? <><Pause size={12} /> 暂停</> : <><Play size={12} /> 启用</>}
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => openEditModal(selectedJob)} title="编辑">
                      <Pencil size={12} />
                    </button>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDelete(selectedJob)} title="删除">
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {/* Runbook Section */}
                <div className="multica-section">
                  <div className="multica-section-head">
                    <span>执行指引（Runbook）</span>
                  </div>
                  <pre className="runbook-preview">{selectedJob.runbook}</pre>
                </div>

                {/* Recent Runs — Multica Hairline List */}
                <div className="multica-section">
                  <div className="multica-section-head">
                    <span>运行记录 <span className="multica-muted-count">{runs.length}</span></span>
                    <button type="button" className="btn-inline-link" onClick={() => loadDetail(selectedJob.id)} disabled={loadingDetail}>
                      <RefreshCw size={12} /> 刷新
                    </button>
                  </div>

                  {runs.length === 0 ? (
                    <div className="multica-hairline-empty">
                      暂无执行记录，点击右上角「立即运行」即可立刻验证效果
                    </div>
                  ) : (
                    <div className="multica-hairline-list">
                      {runs.map((r) => {
                        const isExp = expandedRunId === r.id;
                        const totalTok = (r.inputTokens || 0) + (r.outputTokens || 0);
                        return (
                          <div key={r.id} className="multica-run-group">
                            <div
                              className="multica-run-row"
                              onClick={() => setExpandedRunId(isExp ? null : r.id)}
                              role="button"
                              tabIndex={0}
                            >
                              <div className="multica-run-left">
                                {r.status === 'SUCCESS' ? (
                                  <CheckCircle2 size={15} color="var(--success)" style={{ flexShrink: 0 }} />
                                ) : r.status === 'FAILED' ? (
                                  <XCircle size={15} color="var(--danger)" style={{ flexShrink: 0 }} />
                                ) : (
                                  <Clock size={15} color="var(--primary)" style={{ flexShrink: 0 }} />
                                )}
                                <span className="mono multica-run-id">#{r.id}</span>
                                <span className="multica-run-summary">
                                  {r.errorMessage
                                    ? r.errorMessage
                                    : r.requirementRunCode
                                      ? `已自动创建需求 ${r.requirementRunCode}`
                                      : r.outputSummary
                                        ? r.outputSummary.replace(/[#*`>\n]/g, ' ').trim().slice(0, 90)
                                        : r.status === 'RUNNING' ? '正在后台执行中...' : '执行完成'}
                                </span>
                              </div>
                              <div className="multica-run-right">
                                {r.requirementRunCode && selectedJob.projectId && (
                                  <button
                                    type="button"
                                    className="btn-inline-link"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      navigate(`/projects/${selectedJob.projectId}/runs/${r.requirementRunCode}`);
                                    }}
                                  >
                                    {r.requirementRunCode} <ExternalLink size={11} />
                                  </button>
                                )}
                                <span className={`multica-status-text is-${r.status.toLowerCase()}`}>
                                  {r.status === 'SUCCESS' ? '成功' : r.status === 'FAILED' ? '失败' : '运行中'}
                                </span>
                                <span className="multica-run-meta">{formatRelative(r.startedAt || r.createdAt)}</span>
                                <span className="multica-run-meta mono">{formatDur(r.durationMs)}</span>
                                {totalTok > 0 && <span className="multica-run-meta mono">{totalTok.toLocaleString()} tok</span>}
                                {r.costUsd > 0 && <span className="multica-run-meta mono">${r.costUsd.toFixed(4)}</span>}
                                {isExp ? <ChevronDown size={13} color="var(--text-subtle)" /> : <ChevronRight size={13} color="var(--text-subtle)" />}
                              </div>
                            </div>

                            {isExp && (
                              <div className="multica-run-expand">
                                {r.errorMessage && (
                                  <div className="multica-error-banner">{r.errorMessage}</div>
                                )}
                                {r.outputSummary ? (
                                  <MarkdownPreview fileName={`autopilot-run-${r.id}.md`} content={r.outputSummary} maxHeight={380} />
                                ) : (
                                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                                    {r.status === 'RUNNING' ? '机器人正在后台执行中，稍后自动刷新...' : '无详细输出'}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Inspector Rail — Multica Properties */}
              <aside className="multica-props-rail">
                <div className="multica-props-title">属性</div>
                <dl className="multica-props-list">
                  <div className="multica-prop-row">
                    <dt>状态</dt>
                    <dd>
                      <span className={`multica-inline-dot ${selectedJob.enabled ? 'is-online' : 'is-muted'}`} />
                      {selectedJob.enabled ? '已启用' : '已暂停'}
                    </dd>
                  </div>
                  <div className="multica-prop-row">
                    <dt>执行机器人</dt>
                    <dd style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <Bot size={13} color="var(--text-muted)" /> {selectedJob.botName}
                    </dd>
                  </div>
                  <div className="multica-prop-row">
                    <dt>底层引擎</dt>
                    <dd>{selectedJob.botAgentType === 'codex' ? 'Codex' : 'Claude Code'}</dd>
                  </div>
                  <div className="multica-prop-row">
                    <dt>执行模式</dt>
                    <dd>{selectedJob.executionMode === 'CREATE_REQUIREMENT' ? '自动创建需求' : '仅后台巡检'}</dd>
                  </div>
                  <div className="multica-prop-row">
                    <dt>触发方式</dt>
                    <dd className="mono" style={{ fontSize: '0.76rem' }}>
                      {selectedJob.triggerType === 'CRON' ? selectedJob.cronExpr : selectedJob.triggerType}
                    </dd>
                  </div>
                  <div className="multica-prop-row">
                    <dt>下次计划</dt>
                    <dd>{selectedJob.enabled && selectedJob.nextRunAt ? formatRelative(selectedJob.nextRunAt) : '事件/手动'}</dd>
                  </div>
                  {selectedJob.projectName && (
                    <div className="multica-prop-row">
                      <dt>关联项目</dt>
                      <dd>{selectedJob.projectName}</dd>
                    </div>
                  )}
                  {successRate !== null && (
                    <div className="multica-prop-row">
                      <dt>近 {runs.length} 次</dt>
                      <dd>{successRate}% 成功率</dd>
                    </div>
                  )}
                </dl>

                {selectedJob.webhookUrl && (
                  <div className="multica-props-section">
                    <div className="multica-props-title" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <Webhook size={12} /> Webhook 触发
                    </div>
                    <div className="multica-webhook-box mono">
                      POST {selectedJob.webhookUrl}
                    </div>
                    <div className="actions-row" style={{ gap: 6, marginTop: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => copyText(`curl -X POST "${selectedJob.webhookUrl}" -H "X-Autopilot-Secret: ${selectedJob.webhookSecret}" -H "Content-Type: application/json" -d '{"event":"alert"}'`, ' curl 命令')}
                      >
                        <Copy size={12} /> 复制 curl
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="重置密钥"
                        onClick={async () => {
                          await apiRequest(`/api/autopilots/${selectedJob.id}/rotate-secret`, { method: 'POST' });
                          notify('已重置 Webhook 密钥', 'success');
                          loadDetail(selectedJob.id);
                        }}
                      >
                        <RotateCcw size={12} />
                      </button>
                    </div>
                  </div>
                )}
              </aside>
            </>
          ) : (
            <div className="multica-center-pane empty-state">请选择左侧任务查看详情</div>
          )}
        </div>
      )}

      {/* Create / Edit Modal */}
      <ModalDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? '编辑自动化任务' : '新建自动化任务'}
        size="xl"
      >
        <form onSubmit={handleSave} className="form-stack">
          {!editingId && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', alignSelf: 'center' }}>场景模板：</span>
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="filter-pill"
                  onClick={() => {
                    setName(p.name);
                    setDescription(p.description);
                    setRunbook(p.runbook);
                    setTriggerType(p.triggerType);
                    setCronExpr(p.cronExpr);
                    setExecutionMode(p.executionMode);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          <div className="form-grid-2">
            <div className="field">
              <label>任务名称 *</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：每日代码安全与依赖巡检" required />
            </div>
            <div className="field">
              <label>执行机器人 *</label>
              <select value={botRoleId} onChange={(e) => setBotRoleId(Number(e.target.value))} required>
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>{b.name} ({b.agentType === 'codex' ? 'Codex' : 'Claude Code'})</option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label>简短说明</label>
            <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="一句话说明该任务负责的巡检或自动化内容" />
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label>触发方式</label>
              <select value={triggerType} onChange={(e) => setTriggerType(e.target.value as 'CRON' | 'WEBHOOK' | 'MANUAL')}>
                <option value="CRON">Cron 定时调度</option>
                <option value="WEBHOOK">Webhook 事件触发</option>
                <option value="MANUAL">仅手动触发</option>
              </select>
            </div>
            <div className="field">
              <label>执行模式</label>
              <select value={executionMode} onChange={(e) => setExecutionMode(e.target.value as 'RUN_ONLY' | 'CREATE_REQUIREMENT')}>
                <option value="RUN_ONLY">后台巡检（留存执行报告）</option>
                <option value="CREATE_REQUIREMENT">自动创建需求（进入研发流水线）</option>
              </select>
            </div>
          </div>

          {triggerType === 'CRON' && (
            <div className="field">
              <label>Cron 表达式（北京时间，支持 5 位或 6 位） *</label>
              <input className="mono" value={cronExpr} onChange={(e) => setCronExpr(e.target.value)} placeholder="0 30 9 * * 1-5（工作日每天 09:30）" required />
              <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                {[
                  { label: '工作日 09:30', v: '0 30 9 * * 1-5' },
                  { label: '每天 22:00', v: '0 0 22 * * *' },
                  { label: '每周一 10:00', v: '0 0 10 * * 1' },
                  { label: '每 2 小时', v: '0 0 */2 * * *' },
                ].map((c) => (
                  <button key={c.v} type="button" className="filter-pill" style={{ fontSize: '0.72rem' }} onClick={() => setCronExpr(c.v)}>
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="form-grid-2">
            <div className="field">
              <label>关联研发项目 {executionMode === 'CREATE_REQUIREMENT' ? '*' : '（选填）'}</label>
              <select value={projectId} onChange={(e) => setProjectId(Number(e.target.value))} required={executionMode === 'CREATE_REQUIREMENT'}>
                <option value={0}>不限定项目</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            {executionMode === 'CREATE_REQUIREMENT' ? (
              <div className="field">
                <label>流程模板 *</label>
                <select value={templateId} onChange={(e) => setTemplateId(Number(e.target.value))} required>
                  {pipelines.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
            ) : (
              <div className="field">
                <label>飞书通知群 ID（选填）</label>
                <input className="mono" value={notifyFeishuChatId} onChange={(e) => setNotifyFeishuChatId(e.target.value)} placeholder="oc_xxxx，留空仅推送收件箱" />
              </div>
            )}
          </div>

          <div className="field">
            <label>执行指引（Runbook） *</label>
            <textarea
              rows={6}
              value={runbook}
              onChange={(e) => setRunbook(e.target.value)}
              placeholder="清晰描述机器人每次被唤醒后需要检查什么、遵循哪些约束、以及输出什么格式的结论..."
              required
            />
          </div>

          <div className="actions-row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>取消</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? '保存中...' : editingId ? '保存修改' : '创建并启用'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
