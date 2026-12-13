import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Clock,
  FolderGit2,
  Layers,
  LayoutDashboard,
  Plus,
  Workflow,
} from 'lucide-react';
import { apiRequest, getCached, setCached } from '../api/client';
import { CreateRequirementModal } from '../components/CreateRequirementModal';
import { DeliveryAnalyticsPanel } from '../components/DeliveryAnalyticsPanel';
import { useToast } from '../components/ToastProvider';

interface RunRow {
  id: number;
  projectId: number;
  projectName: string;
  runCode: string;
  title: string;
  status: string;
  currentStageKey: string;
  stageName: string;
}

interface OverviewData {
  metrics: {
    projectCount: number;
    repoCount: number;
    totalRuns: number;
    runningRuns: number;
    waitingApprovalRuns: number;
    pendingLaunchRuns: number;
    completedRuns: number;
    mcpCount: number;
    skillCount: number;
    pipelineCount: number;
  };
  pendingItems: RunRow[];
  stageDistribution: Array<{ stageName: string; count: number }>;
  recentRuns: RunRow[];
}

function statusLabel(status: string): string {
  switch (status) {
    case 'PENDING_LAUNCH':
      return '待拉群';
    case 'GROUP_READY':
      return '待启动';
    case 'RUNNING':
      return '进行中';
    case 'WAITING_APPROVAL':
      return '待审批';
    case 'COMPLETED':
      return '已完成';
    case 'TERMINATED':
      return '已终止';
    case 'FAILED':
      return '执行失败';
    default:
      return status;
  }
}

function statusBadgeClass(status: string): string {
  if (status === 'COMPLETED') return 'badge-green';
  if (status === 'WAITING_APPROVAL' || status === 'PENDING_LAUNCH') return 'badge-orange';
  if (status === 'TERMINATED' || status === 'FAILED') return 'badge-red';
  return 'badge-blue';
}

function renderRowActionOrStatus(status: string) {
  if (status === 'PENDING_LAUNCH') {
    return (
      <span className="action-cue-pill is-urgent">
        去拉群 <ArrowRight size={12} />
      </span>
    );
  }
  if (status === 'GROUP_READY') {
    return (
      <span className="action-cue-pill">
        启动首阶段 <ArrowRight size={12} />
      </span>
    );
  }
  if (status === 'WAITING_APPROVAL') {
    return (
      <span className="action-cue-pill is-urgent">
        立即审批 <ArrowRight size={12} />
      </span>
    );
  }
  return (
    <span className={`badge ${statusBadgeClass(status)}`} style={{ fontSize: '0.73rem' }}>
      <span className="status-pill-dot" />
      {statusLabel(status)}
    </span>
  );
}

function stageBarColor(stageName: string): string {
  const s = stageName.toLowerCase();
  if (s.includes('已完成')) return 'var(--success)';
  if (s.includes('部署') || s.includes('jenkins') || s.includes('发布')) return 'var(--accent-violet)';
  if (s.includes('开发') || s.includes('实现') || s.includes('coding')) return 'var(--warning)';
  if (s.includes('测试') || s.includes('qa') || s.includes('验收')) return 'var(--accent-cyan)';
  if (s.includes('终止') || s.includes('失败')) return 'var(--danger)';
  return 'var(--primary)';
}

export function DashboardPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useToast();

  const viewMode: 'workbench' | 'delivery' = searchParams.get('tab') === 'delivery' ? 'delivery' : 'workbench';

  const [data, setData] = useState<OverviewData | null>(() => getCached<OverviewData>('dashboard:overview'));
  const [loading, setLoading] = useState(() => !getCached<OverviewData>('dashboard:overview'));
  const [activeTab, setActiveTab] = useState<'pending' | 'recent'>('pending');
  const [createReqOpen, setCreateReqOpen] = useState(false);

  const switchView = (mode: 'workbench' | 'delivery') => {
    if (mode === 'workbench') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: 'delivery' }, { replace: true });
    }
  };

  const load = async () => {
    try {
      const fresh = await apiRequest<OverviewData>('/api/dashboard/overview');
      setCached('dashboard:overview', fresh);
      setData(fresh);
      if ((fresh.pendingItems?.length ?? 0) === 0 && (fresh.recentRuns?.length ?? 0) > 0) {
        setActiveTab('recent');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载研发总览失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const m = data?.metrics;
  const stageDist = data?.stageDistribution || [];
  const totalStageRuns = stageDist.reduce((acc, item) => acc + item.count, 0);
  const pendingItems = data?.pendingItems || [];
  const recentRuns = data?.recentRuns || [];
  const visibleRows = activeTab === 'pending' ? pendingItems : recentRuns;
  const totalAttention = (m?.waitingApprovalRuns ?? 0) + (m?.pendingLaunchRuns ?? 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>研发总览</h1>
          <p className="page-subtitle">处理待办审批卡点、推进活跃需求，或切换查看交付效能复盘</p>
        </div>
        <div className="actions-row">
          <Link to="/projects" className="btn" style={{ textDecoration: 'none' }}>
            <FolderGit2 size={15} /> 查看项目
          </Link>
          <button type="button" className="btn btn-primary" onClick={() => setCreateReqOpen(true)}>
            <Plus size={16} /> 发起新需求
          </button>
        </div>
      </div>

      {/* Unified Top-Level View Tabs */}
      <div className="pill-tabs" style={{ marginBottom: 0 }}>
        <button
          type="button"
          className={`pill-tab ${viewMode === 'workbench' ? 'active' : ''}`}
          onClick={() => switchView('workbench')}
        >
          <LayoutDashboard size={14} /> 今日工作台
          {totalAttention > 0 && (
            <span className="badge badge-orange" style={{ fontSize: '0.68rem', padding: '1px 6px', marginLeft: 2 }}>
              {totalAttention}
            </span>
          )}
        </button>
        <button
          type="button"
          className={`pill-tab ${viewMode === 'delivery' ? 'active' : ''}`}
          onClick={() => switchView('delivery')}
        >
          <BarChart3 size={14} /> 交付效能
        </button>
      </div>

      {viewMode === 'workbench' ? (
        <>
          {/* 1. Focused 3-column Actionable KPI Grid */}
          <div className="kpi-grid" style={{ marginBottom: 0 }}>
            <div
              className="kpi-card"
              role="button"
              tabIndex={0}
              style={{ cursor: 'pointer' }}
              onClick={() => setActiveTab('pending')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab('pending');
                }
              }}
            >
              <div className="kpi-top">
                <span>待人工确认</span>
                <div
                  className="kpi-icon"
                  style={{
                    background: totalAttention > 0 ? 'var(--warning-soft)' : 'var(--surface-muted)',
                    color: totalAttention > 0 ? 'var(--warning)' : 'var(--text-secondary)',
                  }}
                >
                  <Clock size={17} />
                </div>
              </div>
              <div className="kpi-value" style={{ color: totalAttention > 0 ? 'var(--warning)' : undefined }}>
                {m ? totalAttention : '-'}
              </div>
              <div className="kpi-meta">
                {totalAttention > 0
                  ? `${m?.waitingApprovalRuns ?? 0} 待审批 · ${m?.pendingLaunchRuns ?? 0} 待拉群/启动`
                  : '当前无阻塞卡点'}
              </div>
            </div>

            <div
              className="kpi-card"
              role="button"
              tabIndex={0}
              style={{ cursor: 'pointer' }}
              onClick={() => setActiveTab('recent')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab('recent');
                }
              }}
            >
              <div className="kpi-top">
                <span>进行中需求</span>
                <div className="kpi-icon" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
                  <Activity size={17} />
                </div>
              </div>
              <div className="kpi-value">{m?.runningRuns ?? '-'}</div>
              <div className="kpi-meta">累计 {m?.totalRuns ?? 0} · 已交付 {m?.completedRuns ?? 0}</div>
            </div>

            <div
              className="kpi-card"
              role="button"
              tabIndex={0}
              style={{ cursor: 'pointer' }}
              onClick={() => navigate('/projects')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  navigate('/projects');
                }
              }}
            >
              <div className="kpi-top">
                <span>参与研发项目</span>
                <div className="kpi-icon" style={{ background: 'var(--surface-muted)', color: 'var(--text-secondary)' }}>
                  <FolderGit2 size={17} />
                </div>
              </div>
              <div className="kpi-value">{m?.projectCount ?? '-'}</div>
              <div className="kpi-meta">关联 {m?.repoCount ?? 0} 个代码仓库 · 点击进入</div>
            </div>
          </div>

          {/* 2. Primary Action List: Pending Approvals & Recent Requirements */}
          <section className="card" style={{ padding: '18px 20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 12, flexWrap: 'wrap' }}>
              <div className="pill-tabs" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className={`pill-tab ${activeTab === 'pending' ? 'active' : ''}`}
                  onClick={() => setActiveTab('pending')}
                >
                  {pendingItems.length > 0 && (
                    <span className="status-pill-dot" style={{ color: 'var(--warning)' }} />
                  )}
                  待我处理 ({pendingItems.length})
                </button>
                <button
                  type="button"
                  className={`pill-tab ${activeTab === 'recent' ? 'active' : ''}`}
                  onClick={() => setActiveTab('recent')}
                >
                  <Workflow size={14} /> 最近需求 ({recentRuns.length})
                </button>
              </div>
              <Link to="/projects" className="btn btn-sm" style={{ textDecoration: 'none' }}>
                全部项目
              </Link>
            </div>

            {loading && !data ? (
              <div className="form-stack">
                <div className="skeleton" style={{ height: 54 }} />
                <div className="skeleton" style={{ height: 54 }} />
                <div className="skeleton" style={{ height: 54 }} />
              </div>
            ) : visibleRows.length === 0 ? (
              <div style={{ padding: '30px 12px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
                <CheckCircle2 size={24} color="var(--success)" style={{ marginBottom: 8 }} />
                <div style={{ marginBottom: activeTab === 'recent' ? 14 : 0 }}>
                  {activeTab === 'pending'
                    ? '所有卡点均已处理完毕，流水线顺畅运行中'
                    : '还没有任何研发需求记录'}
                </div>
                {activeTab === 'recent' && (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => setCreateReqOpen(true)}>
                    <Plus size={14} /> 发起第一条需求
                  </button>
                )}
              </div>
            ) : (
              <div className="dash-run-list">
                {visibleRows.map((r) => (
                  <div
                    key={r.id}
                    role="button"
                    tabIndex={0}
                    className="dash-run-row"
                    onClick={() => navigate(`/projects/${r.projectId}/runs/${r.runCode}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(`/projects/${r.projectId}/runs/${r.runCode}`);
                      }
                    }}
                  >
                    <div className="dash-run-main">
                      <span className="badge" style={{ fontSize: '0.72rem', padding: '2px 8px', flexShrink: 0 }}>
                        {r.projectName}
                      </span>
                      <span className="mono" style={{ fontSize: '0.74rem', color: 'var(--text-muted)', flexShrink: 0 }}>
                        {r.runCode}
                      </span>
                      <span className="dash-run-title" title={r.title}>
                        {r.title}
                      </span>
                    </div>
                    <div className="dash-run-meta">
                      <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{r.stageName}</span>
                      {renderRowActionOrStatus(r.status)}
                      <ChevronRight size={15} color="var(--text-muted)" aria-hidden="true" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 3. Compact Pipeline Stage Distribution Strip with Direct Tab Switch */}
          <section className="card" style={{ padding: '16px 20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Layers size={15} color="var(--primary)" />
                <strong style={{ fontSize: '0.9rem' }}>需求流水线分布</strong>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>共 {totalStageRuns} 个需求</span>
              </div>
              <button
                type="button"
                className="btn-inline-link"
                style={{ fontSize: '0.78rem', fontWeight: 600 }}
                onClick={() => switchView('delivery')}
              >
                查看交付效能 →
              </button>
            </div>

            {stageDist.length === 0 ? (
              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>暂无运行中的需求数据</div>
            ) : (
              <>
                <div className="stage-segmented-bar" role="img" aria-label="各流水线阶段需求占比">
                  {stageDist.map((item) => (
                    <div
                      key={item.stageName}
                      className="stage-segmented-slice"
                      style={{
                        width: `${(item.count / Math.max(1, totalStageRuns)) * 100}%`,
                        background: stageBarColor(item.stageName),
                      }}
                      title={`${item.stageName}：${item.count} 个需求`}
                    />
                  ))}
                </div>
                <div className="stage-segmented-legend">
                  {stageDist.map((item) => (
                    <span key={item.stageName} className="stage-segmented-item">
                      <span className="analytics-dot" style={{ background: stageBarColor(item.stageName) }} />
                      <span>{item.stageName}</span>
                      <strong>{item.count}</strong>
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>
        </>
      ) : (
        <DeliveryAnalyticsPanel />
      )}

      <CreateRequirementModal
        open={createReqOpen}
        onClose={() => setCreateReqOpen(false)}
        onCreated={() => load()}
      />
    </div>
  );
}
