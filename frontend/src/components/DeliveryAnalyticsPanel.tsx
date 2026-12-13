import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  CheckCircle2,
  ChevronRight,
  Clock,
  FolderGit2,
  RefreshCw,
  RotateCcw,
  TrendingUp,
} from 'lucide-react';
import { apiRequest, getCached, setCached } from '../api/client';
import { useToast } from './ToastProvider';

export interface DeliveryAnalyticsData {
  summary: {
    totalRuns: number;
    completedRuns: number;
    terminatedRuns: number;
    completionRate: number;
    avgRunDurationMinutes: number;
    totalStageExecutions: number;
    reworkExecutions: number;
    reworkRate: number;
    recent14Created: number;
    recent14Completed: number;
  };
  stageStats: Array<{
    stageKey: string;
    stageName?: string;
    totalCount: number;
    approvedCount: number;
    rejectedCount: number;
    reworkCount: number;
    reworkRate: number;
    avgDurationMinutes: number;
  }>;
  projectStats: Array<{
    projectId: number;
    projectCode: string;
    projectName: string;
    totalRuns: number;
    completedRuns: number;
    activeRuns: number;
    reworkCount: number;
  }>;
  projectOptions: Array<{
    id: number;
    name: string;
  }>;
  dailyTrend: Array<{
    date: string;
    created: number;
    completed: number;
  }>;
}

export function DeliveryAnalyticsPanel() {
  const navigate = useNavigate();
  const { notify } = useToast();
  const [selectedProjectId, setSelectedProjectId] = useState<number>(0);
  const [analytics, setAnalytics] = useState<DeliveryAnalyticsData | null>(() =>
    getCached<DeliveryAnalyticsData>('analytics:all')
  );
  const [loading, setLoading] = useState(() => !getCached<DeliveryAnalyticsData>('analytics:all'));

  const loadDelivery = async (pid: number) => {
    setLoading(true);
    try {
      const url = pid > 0 ? `/api/dashboard/analytics?projectId=${pid}` : '/api/dashboard/analytics';
      const stats = await apiRequest<DeliveryAnalyticsData>(url);
      if (pid === 0) setCached('analytics:all', stats);
      setAnalytics(stats);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载交付效能数据失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDelivery(selectedProjectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProjectId]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Filter Toolbar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
          按历史周期复盘交付完成率、端到端耗时、阶段返工瓶颈与各项目推进进度
        </span>
        <div className="actions-row">
          {analytics && analytics.projectOptions.length > 0 && (
            <select
              aria-label="按项目筛选"
              className="toolbar-select"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(Number(e.target.value))}
            >
              <option value={0}>全部可见项目</option>
              {analytics.projectOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => loadDelivery(selectedProjectId)}
            disabled={loading}
          >
            <RefreshCw size={13} /> {loading ? '刷新中...' : '刷新数据'}
          </button>
        </div>
      </div>

      {!analytics ? (
        <div className="form-stack">
          <div className="skeleton" style={{ height: 110 }} />
          <div className="skeleton" style={{ height: 240 }} />
        </div>
      ) : (
        <div className="analytics-section" style={{ marginTop: 0 }}>
          <div className="analytics-kpi-strip">
            <div className="analytics-kpi-cell">
              <div className="analytics-kpi-head">
                <span>需求交付完成率</span>
                <span className="analytics-kpi-badge" style={{ background: 'var(--success-soft)', color: 'var(--success)' }}>
                  <TrendingUp size={15} />
                </span>
              </div>
              <div className="analytics-kpi-num">{analytics.summary.completionRate}%</div>
              <div className="analytics-kpi-sub">
                已完成 {analytics.summary.completedRuns} / 总计 {analytics.summary.totalRuns} 个需求
              </div>
            </div>

            <div className="analytics-kpi-cell">
              <div className="analytics-kpi-head">
                <span>平均端到端耗时</span>
                <span className="analytics-kpi-badge" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
                  <Clock size={15} />
                </span>
              </div>
              <div className="analytics-kpi-num">
                {analytics.summary.avgRunDurationMinutes > 0 ? (
                  <>
                    {analytics.summary.avgRunDurationMinutes}
                    <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-muted)', marginLeft: 4 }}>
                      分钟
                    </span>
                  </>
                ) : (
                  '-'
                )}
              </div>
              <div className="analytics-kpi-sub">已完成需求从创建到结项均值</div>
            </div>

            <div className="analytics-kpi-cell">
              <div className="analytics-kpi-head">
                <span>阶段返工率（驳回/重试）</span>
                <span
                  className="analytics-kpi-badge"
                  style={{
                    background: analytics.summary.reworkRate > 25 ? 'var(--danger-soft)' : 'var(--warning-soft)',
                    color: analytics.summary.reworkRate > 25 ? 'var(--danger)' : 'var(--warning)',
                  }}
                >
                  <RotateCcw size={15} />
                </span>
              </div>
              <div
                className="analytics-kpi-num"
                style={{ color: analytics.summary.reworkRate > 25 ? 'var(--danger)' : undefined }}
              >
                {analytics.summary.reworkRate}%
              </div>
              <div className="analytics-kpi-sub">
                返工 {analytics.summary.reworkExecutions} / 共执行 {analytics.summary.totalStageExecutions} 次
              </div>
            </div>

            <div className="analytics-kpi-cell">
              <div className="analytics-kpi-head">
                <span>近 14 天交付吞吐</span>
                <span className="analytics-kpi-badge" style={{ background: 'var(--info-soft)', color: 'var(--info)' }}>
                  <Activity size={15} />
                </span>
              </div>
              <div className="analytics-kpi-num">
                {analytics.summary.recent14Completed}
                <span style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-muted)', marginLeft: 4 }}>
                  / {analytics.summary.recent14Created}
                </span>
              </div>
              <div className="analytics-kpi-sub">
                近 14 天完成 {analytics.summary.recent14Completed} · 新建 {analytics.summary.recent14Created}
              </div>
            </div>
          </div>

          <div className="analytics-panels-grid">
            <div className="analytics-panel">
              <div className="analytics-panel-header">
                <div>
                  <h3 className="analytics-panel-title">近 14 天需求吞吐趋势</h3>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 2 }}>
                    对比每日新增需求与交付完成数，观察需求是否积压
                  </div>
                </div>
                <div className="analytics-legend">
                  <span className="analytics-legend-item">
                    <span className="analytics-dot" style={{ background: 'var(--primary)' }} /> 新建
                  </span>
                  <span className="analytics-legend-item">
                    <span className="analytics-dot" style={{ background: 'var(--success)' }} /> 完成
                  </span>
                </div>
              </div>
              {(() => {
                const maxVal = Math.max(2, ...analytics.dailyTrend.map((d) => Math.max(d.created, d.completed)));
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
                        {analytics.dailyTrend.map((d) => {
                          const createdH = d.created > 0 ? Math.max(12, Math.round((d.created / maxVal) * 186)) : 4;
                          const completedH = d.completed > 0 ? Math.max(12, Math.round((d.completed / maxVal) * 186)) : 4;
                          return (
                            <div key={d.date} className="trend-col" title={`${d.date}：新建 ${d.created}，完成 ${d.completed}`}>
                              <div className="trend-bar-pair">
                                <div className={`trend-bar ${d.created > 0 ? 'is-created' : 'is-empty'}`} style={{ height: `${createdH}px` }} />
                                <div className={`trend-bar ${d.completed > 0 ? 'is-completed' : 'is-empty'}`} style={{ height: `${completedH}px` }} />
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
                  <h3 className="analytics-panel-title">各阶段质量与耗时</h3>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 2 }}>
                    统计各流水线步骤的驳回返工率与平均执行耗时，识别瓶颈环节
                  </div>
                </div>
              </div>
              {analytics.stageStats.length === 0 ? (
                <p className="page-subtitle" style={{ margin: '24px 0', textAlign: 'center' }}>
                  暂无阶段执行记录，完成需求阶段后将自动统计。
                </p>
              ) : (
                <div className="stage-metric-list">
                  {analytics.stageStats.map((s) => {
                    const hasRework = s.reworkCount > 0;
                    const tone = s.reworkRate > 30 ? 'var(--danger)' : s.reworkRate > 10 ? 'var(--warning)' : 'var(--success)';
                    const badgeCls = s.reworkRate > 30 ? 'badge-red' : s.reworkRate > 10 ? 'badge-orange' : 'badge-green';
                    return (
                      <div key={s.stageKey} className="stage-metric-row">
                        <div className="stage-metric-top">
                          <span className="stage-metric-name" title={s.stageKey}>
                            {s.stageName || s.stageKey}
                          </span>
                          <div className="stage-metric-right">
                            <span className={`badge ${badgeCls}`} style={{ fontSize: '0.7rem', padding: '2px 8px' }}>
                              {hasRework ? `返工 ${s.reworkRate}%` : '一次通过'}
                            </span>
                            <span>均 {s.avgDurationMinutes} 分钟</span>
                          </div>
                        </div>
                        {hasRework && (
                          <div className="stage-progress-track">
                            <div
                              className="stage-progress-fill"
                              style={{ width: `${Math.min(100, Math.max(8, s.reworkRate))}%`, background: tone }}
                            />
                          </div>
                        )}
                        <div className="stage-metric-foot">
                          <span>执行 {s.totalCount} 次 · 通过 {s.approvedCount} 次</span>
                          <span>{hasRework ? `驳回/重试 ${s.reworkCount} 次` : '无返工'}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {analytics.projectStats.length > 0 && (
            <div className="analytics-panel">
              <div className="analytics-panel-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FolderGit2 size={16} color="var(--primary)" />
                  <h3 className="analytics-panel-title">各项目交付进度</h3>
                </div>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  共 {analytics.projectStats.length} 个项目 · 点击进入项目查看需求
                </span>
              </div>
              <div className="dash-run-list">
                {analytics.projectStats.map((p) => {
                  const pct = p.totalRuns > 0 ? Math.round((p.completedRuns / p.totalRuns) * 100) : 0;
                  return (
                    <div
                      key={p.projectId}
                      role="button"
                      tabIndex={0}
                      className="dash-run-row"
                      onClick={() => navigate(`/projects/${p.projectId}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate(`/projects/${p.projectId}`);
                        }
                      }}
                    >
                      <div className="dash-run-main" style={{ gap: 14 }}>
                        <strong style={{ fontSize: '0.88rem', minWidth: 120, flexShrink: 0 }}>{p.projectName}</strong>
                        <div style={{ flex: 1, maxWidth: 260, display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div className="stage-progress-track" style={{ flex: 1 }}>
                            <div
                              className="stage-progress-fill"
                              style={{ width: `${pct}%`, background: pct === 100 ? 'var(--success)' : 'var(--primary)' }}
                            />
                          </div>
                          <span
                            style={{
                              fontSize: '0.78rem',
                              fontWeight: 700,
                              minWidth: 36,
                              textAlign: 'right',
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {pct}%
                          </span>
                        </div>
                      </div>
                      <div className="dash-run-meta">
                        <span className="badge" style={{ fontSize: '0.72rem' }}>
                          已完成 {p.completedRuns} / {p.totalRuns}
                        </span>
                        {p.activeRuns > 0 && (
                          <span className="badge badge-blue" style={{ fontSize: '0.72rem' }}>
                            进行中 {p.activeRuns}
                          </span>
                        )}
                        {p.reworkCount > 0 ? (
                          <span className="badge badge-orange" style={{ fontSize: '0.72rem' }}>
                            返工 {p.reworkCount}
                          </span>
                        ) : (
                          <span className="badge badge-green" style={{ fontSize: '0.72rem' }}>
                            <CheckCircle2 size={11} /> 零返工
                          </span>
                        )}
                        <ChevronRight size={15} color="var(--text-muted)" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
