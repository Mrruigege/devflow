import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronRight,
  Coins,
  Cpu,
  RefreshCw,
  Wrench,
} from 'lucide-react';
import { apiRequest, getCached, setCached } from '../api/client';
import { useToast } from './ToastProvider';

interface AiAnalyticsData {
  summary: {
    days: number;
    totalRuns: number;
    failedRuns: number;
    successRate: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    avgLatencyMs: number;
    totalToolCalls: number;
  };
  sourceBreakdown: Record<string, number>;
  botLeaderboard: Array<{
    botRoleId: number;
    botName: string;
    roleKey: string;
    agentType: string;
    agentModel: string;
    totalRuns: number;
    failedRuns: number;
    successRate: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    costUsd: number;
    avgDurationMs: number;
    toolCalls: number;
  }>;
  dailyTrend: Array<{
    date: string;
    runs: number;
    failedRuns: number;
    tokens: number;
    costUsd: number;
  }>;
  errorCategories: Array<{
    category: string;
    count: number;
  }>;
  recentErrors: Array<{
    occurredAt: string;
    source: string;
    category: string;
    actor: string;
    target: string;
    message: string;
    linkUrl?: string;
  }>;
}

interface ProjectOption {
  id: number;
  name: string;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatDurationMs(ms: number): string {
  if (!ms || ms <= 0) return '-';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${(ms / 60000).toFixed(1)}m`;
}

function sourceLabel(src: string): string {
  switch (src) {
    case 'PIPELINE':
      return '流水线阶段';
    case 'CHAT':
      return 'AI 对话';
    case 'AUTOPILOT':
      return '自动化任务';
    case 'MCP_TOOL':
      return 'MCP 工具';
    default:
      return src;
  }
}

export function AiAnalyticsPanel() {
  const navigate = useNavigate();
  const { notify } = useToast();
  const [aiDays, setAiDays] = useState<number>(14);
  const [selectedProjectId, setSelectedProjectId] = useState<number>(0);
  const [projectOptions, setProjectOptions] = useState<ProjectOption[]>([]);
  const [aiStats, setAiStats] = useState<AiAnalyticsData | null>(() =>
    getCached<AiAnalyticsData>('analytics:ai:14')
  );
  const [loading, setLoading] = useState(() => !getCached<AiAnalyticsData>('analytics:ai:14'));

  const loadAi = async (pid: number, days: number) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ days: String(days) });
      if (pid > 0) qs.set('projectId', String(pid));
      const res = await apiRequest<AiAnalyticsData>(`/api/dashboard/analytics/ai?${qs.toString()}`);
      if (pid === 0 && days === 14) setCached('analytics:ai:14', res);
      setAiStats(res);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载 AI 消耗分析失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    apiRequest<Array<{ id: number; name: string }>>('/api/projects')
      .then((list) => {
        if (Array.isArray(list)) {
          setProjectOptions(list.map((p) => ({ id: p.id, name: p.name })));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadAi(selectedProjectId, aiDays);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProjectId, aiDays]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Filter Toolbar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
          汇总各 AI 机器人的调用量、Token 消耗、估算费用、响应延迟与异常归因
        </span>
        <div className="actions-row">
          <select
            aria-label="统计时间范围"
            className="toolbar-select"
            value={aiDays}
            onChange={(e) => setAiDays(Number(e.target.value))}
          >
            <option value={7}>近 7 天</option>
            <option value={14}>近 14 天</option>
            <option value={30}>近 30 天</option>
            <option value={90}>近 90 天</option>
          </select>
          {projectOptions.length > 0 && (
            <select
              aria-label="按项目筛选"
              className="toolbar-select"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(Number(e.target.value))}
            >
              <option value={0}>全部项目</option>
              {projectOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => loadAi(selectedProjectId, aiDays)}
            disabled={loading}
          >
            <RefreshCw size={13} /> {loading ? '刷新中...' : '刷新数据'}
          </button>
        </div>
      </div>

      {!aiStats ? (
        <div className="form-stack">
          <div className="skeleton" style={{ height: 110 }} />
          <div className="skeleton" style={{ height: 240 }} />
        </div>
      ) : (
        <div className="analytics-section" style={{ marginTop: 0 }}>
          <div className="analytics-kpi-strip">
            <div className="analytics-kpi-cell">
              <div className="analytics-kpi-head">
                <span>估算费用（USD）</span>
                <span className="analytics-kpi-badge" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
                  <Coins size={15} />
                </span>
              </div>
              <div className="analytics-kpi-num mono">${aiStats.summary.estimatedCostUsd.toFixed(4)}</div>
              <div className="analytics-kpi-sub">近 {aiStats.summary.days} 天对话 / 自动化任务 / 流水线汇总</div>
            </div>

            <div className="analytics-kpi-cell">
              <div className="analytics-kpi-head">
                <span>Token 总消耗</span>
                <span className="analytics-kpi-badge" style={{ background: 'var(--info-soft)', color: 'var(--info)' }}>
                  <Cpu size={15} />
                </span>
              </div>
              <div className="analytics-kpi-num mono">{formatTokens(aiStats.summary.totalTokens)}</div>
              <div className="analytics-kpi-sub">
                输入 {formatTokens(aiStats.summary.totalInputTokens)} · 输出 {formatTokens(aiStats.summary.totalOutputTokens)}
              </div>
            </div>

            <div className="analytics-kpi-cell">
              <div className="analytics-kpi-head">
                <span>AI 执行成功率</span>
                <span
                  className="analytics-kpi-badge"
                  style={{
                    background: aiStats.summary.successRate < 85 ? 'var(--danger-soft)' : 'var(--success-soft)',
                    color: aiStats.summary.successRate < 85 ? 'var(--danger)' : 'var(--success)',
                  }}
                >
                  <CheckCircle2 size={15} />
                </span>
              </div>
              <div className="analytics-kpi-num">{aiStats.summary.successRate}%</div>
              <div className="analytics-kpi-sub">
                共 {aiStats.summary.totalRuns} 次执行 · 异常/返工 {aiStats.summary.failedRuns} 次
              </div>
            </div>

            <div className="analytics-kpi-cell">
              <div className="analytics-kpi-head">
                <span>平均耗时 / 工具调用</span>
                <span className="analytics-kpi-badge" style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}>
                  <Wrench size={15} />
                </span>
              </div>
              <div className="analytics-kpi-num">{formatDurationMs(aiStats.summary.avgLatencyMs)}</div>
              <div className="analytics-kpi-sub">累计调用工具 {aiStats.summary.totalToolCalls} 次</div>
            </div>
          </div>

          {/* Trend + Source & Error Categories */}
          <div className="analytics-panels-grid">
            <div className="analytics-panel">
              <div className="analytics-panel-header">
                <div>
                  <h3 className="analytics-panel-title">近 {aiStats.summary.days} 天 AI 执行与异常趋势</h3>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 2 }}>
                    按日追踪机器人总执行次数与失败/返工数
                  </div>
                </div>
                <div className="analytics-legend">
                  <span className="analytics-legend-item">
                    <span className="analytics-dot" style={{ background: 'var(--primary)' }} /> 总执行
                  </span>
                  <span className="analytics-legend-item">
                    <span className="analytics-dot" style={{ background: 'var(--danger)' }} /> 异常/返工
                  </span>
                </div>
              </div>
              {(() => {
                const slice = aiStats.dailyTrend.slice(-14);
                const maxVal = Math.max(2, ...slice.map((d) => d.runs));
                const midVal = Math.ceil(maxVal / 2);
                return (
                  <div className="trend-chart-wrap">
                    <div className="trend-y-axis" aria-hidden="true">
                      <span>{maxVal}</span>
                      <span>{midVal}</span>
                      <span>0</span>
                    </div>
                    <div className="trend-plot-area">
                      <div className="trend-grid-lines" aria-hidden="true">
                        <div className="trend-grid-line" />
                        <div className="trend-grid-line" />
                        <div className="trend-grid-line" />
                      </div>
                      <div className="trend-bars-row">
                        {slice.map((d) => {
                          const runH = d.runs > 0 ? Math.max(12, Math.round((d.runs / maxVal) * 186)) : 4;
                          const failH = d.failedRuns > 0 ? Math.max(10, Math.round((d.failedRuns / maxVal) * 186)) : 4;
                          return (
                            <div
                              key={d.date}
                              className="trend-col"
                              title={`${d.date}：执行 ${d.runs} 次，异常 ${d.failedRuns} 次，Token ${formatTokens(d.tokens)}，费用 $${d.costUsd.toFixed(4)}`}
                            >
                              <div className="trend-bar-pair">
                                <div className={`trend-bar ${d.runs > 0 ? 'is-created' : 'is-empty'}`} style={{ height: `${runH}px` }} />
                                <div
                                  className={`trend-bar ${d.failedRuns > 0 ? '' : 'is-empty'}`}
                                  style={{ height: `${failH}px`, background: d.failedRuns > 0 ? 'var(--danger)' : undefined }}
                                />
                              </div>
                              <span className="trend-date-label">{d.date.slice(3)}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="analytics-panel">
              <div className="analytics-panel-header">
                <div>
                  <h3 className="analytics-panel-title">异常归因分布</h3>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 2 }}>
                    按失败类型聚合，快速定位超时、限流、鉴权或驳回问题
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                {Object.entries(aiStats.sourceBreakdown).map(([k, v]) => (
                  <span key={k} className="badge" style={{ fontSize: '0.73rem' }}>
                    {sourceLabel(k)}：{v}
                  </span>
                ))}
              </div>
              {aiStats.errorCategories.length === 0 ? (
                <div className="empty-state" style={{ padding: '28px 12px' }}>
                  <CheckCircle2 size={24} color="var(--success)" style={{ marginBottom: 6 }} />
                  <div>统计窗口内零异常记录</div>
                </div>
              ) : (
                <div className="stage-metric-list">
                  {aiStats.errorCategories.map((ec) => {
                    const totalErr = aiStats.errorCategories.reduce((sum, x) => sum + x.count, 0) || 1;
                    const pct = Math.round((ec.count / totalErr) * 100);
                    return (
                      <div key={ec.category} className="stage-metric-row">
                        <div className="stage-metric-top">
                          <span className="stage-metric-name">{ec.category}</span>
                          <span className="badge badge-red" style={{ fontSize: '0.7rem' }}>
                            {ec.count} 次 ({pct}%)
                          </span>
                        </div>
                        <div className="stage-progress-track">
                          <div className="stage-progress-fill" style={{ width: `${Math.max(8, pct)}%`, background: 'var(--danger)' }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Bot Leaderboard */}
          <div className="analytics-panel">
            <div className="analytics-panel-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Bot size={16} color="var(--primary)" />
                <h3 className="analytics-panel-title">机器人效能与消耗排行</h3>
              </div>
              <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                覆盖流水线阶段、AI 对话与自动化任务执行
              </span>
            </div>
            {aiStats.botLeaderboard.length === 0 ? (
              <div className="empty-state" style={{ padding: '24px 12px' }}>当前时间范围内暂无机器人执行记录</div>
            ) : (
              <div className="ai-table-wrap">
                <table className="ai-leader-table">
                  <thead>
                    <tr>
                      <th>机器人</th>
                      <th>底层引擎</th>
                      <th>执行次数</th>
                      <th>成功率</th>
                      <th>Token 消耗</th>
                      <th>估算费用</th>
                      <th>平均耗时</th>
                      <th>工具调用</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aiStats.botLeaderboard.map((b) => (
                      <tr key={b.botRoleId}>
                        <td>
                          <strong>{b.botName}</strong>
                        </td>
                        <td>
                          <span className="badge" style={{ fontSize: '0.7rem' }}>
                            {b.agentType === 'codex' ? 'Codex' : 'Claude Code'}
                          </span>
                        </td>
                        <td className="mono">{b.totalRuns}</td>
                        <td>
                          <span
                            className={`badge ${b.successRate < 80 ? 'badge-red' : b.successRate < 95 ? 'badge-orange' : 'badge-green'}`}
                            style={{ fontSize: '0.7rem' }}
                          >
                            {b.successRate}%
                          </span>
                        </td>
                        <td className="mono">{formatTokens(b.totalTokens)}</td>
                        <td className="mono">${b.costUsd.toFixed(4)}</td>
                        <td className="mono">{formatDurationMs(b.avgDurationMs)}</td>
                        <td className="mono">{b.toolCalls}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Recent Errors */}
          {aiStats.recentErrors.length > 0 && (
            <div className="analytics-panel">
              <div className="analytics-panel-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={16} color="var(--danger)" />
                  <h3 className="analytics-panel-title">近期异常与返工明细（最近 {aiStats.recentErrors.length} 条）</h3>
                </div>
              </div>
              <div className="dash-run-list">
                {aiStats.recentErrors.map((err, idx) => (
                  <div
                    key={`${err.occurredAt}-${idx}`}
                    className="dash-run-row"
                    role={err.linkUrl ? 'button' : undefined}
                    tabIndex={err.linkUrl ? 0 : undefined}
                    onClick={() => err.linkUrl && navigate(err.linkUrl)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="badge badge-red" style={{ fontSize: '0.68rem' }}>
                          {err.category}
                        </span>
                        <span className="badge" style={{ fontSize: '0.68rem' }}>
                          {sourceLabel(err.source)}
                        </span>
                        <strong style={{ fontSize: '0.84rem' }}>{err.actor}</strong>
                        <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>· {err.target}</span>
                      </div>
                      {err.message && (
                        <div
                          style={{
                            fontSize: '0.78rem',
                            color: 'var(--text-secondary)',
                            marginTop: 4,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {err.message}
                        </div>
                      )}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        flexShrink: 0,
                        fontSize: '0.74rem',
                        color: 'var(--text-subtle)',
                      }}
                    >
                      <span>
                        {err.occurredAt
                          ? new Date(err.occurredAt).toLocaleString('zh-CN', {
                              month: '2-digit',
                              day: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : ''}
                      </span>
                      {err.linkUrl && <ChevronRight size={14} />}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
