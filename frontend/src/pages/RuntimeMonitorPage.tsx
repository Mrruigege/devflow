import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  Bot,
  Coins,
  Copy,
  Cpu,
  Gauge,
  RefreshCw,
  Server,
  Sparkles,
} from 'lucide-react';
import { apiRequest, getCached, setCached } from '../api/client';
import { AiAnalyticsPanel } from '../components/AiAnalyticsPanel';
import { useToast } from '../components/ToastProvider';

interface RuntimeData {
  botCount: number;
  workerBotCount?: number;
  orchestrator?: {
    configured: boolean;
    name?: string | null;
    roleKey?: string | null;
    connected: boolean;
  };
  mcpCount: number;
  skillCount: number;
  ccConnect: {
    online: boolean;
    version?: string;
    uptimeSeconds?: number;
    projectsCount?: number;
    configPath?: string;
    managementUrl?: string;
    error?: string;
    loadedProjects: Array<{ name: string; agentType: string; sessionsCount: number }>;
  };
  mcpGateway: {
    totalCalls: number;
    successRate: number;
    avgLatencyMs: number;
  };
  platformMcp: {
    endpoint: string;
    bearerToken: string;
    tools: string[];
  };
}

export function RuntimeMonitorPage() {
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab: 'runtime' | 'ai' = searchParams.get('tab') === 'ai' ? 'ai' : 'runtime';

  const [data, setData] = useState<RuntimeData | null>(() => getCached<RuntimeData>('admin:runtime'));
  const [loading, setLoading] = useState(() => !getCached<RuntimeData>('admin:runtime'));
  const [syncing, setSyncing] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const switchTab = (tab: 'runtime' | 'ai') => {
    if (tab === 'runtime') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: 'ai' }, { replace: true });
    }
  };

  const load = async () => {
    try {
      const fresh = await apiRequest<RuntimeData>('/api/dashboard/runtime');
      setCached('admin:runtime', fresh);
      setData(fresh);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载运行监控失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 20000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const syncAll = async () => {
    setSyncing(true);
    try {
      const res = await apiRequest<{
        syncedCount: number;
        writtenProjects?: number;
        skippedRoles?: string[];
        configPath?: string;
        ccConnectReloaded?: boolean;
        reloadDetail?: string;
      }>('/api/dashboard/bots/sync-all', { method: 'POST' });
      const written = res.writtenProjects ?? 0;
      const skipped = res.skippedRoles ?? [];
      if (written === 0) {
        const reason = skipped.length > 0 ? `（${skipped.join('；')}）` : '（请先为执行角色配置飞书 App ID / App Secret）';
        notify(`已同步 ${res.syncedCount} 个机器人工作区，但写入 cc-connect 的有效项目为 0${reason}`, 'info');
      } else if (res.ccConnectReloaded) {
        const skipHint = skipped.length > 0 ? `；跳过：${skipped.join('；')}` : '';
        notify(`已写入 ${written} 个机器人到 config.toml 并触发 cc-connect 重启加载${skipHint}`, 'success');
      } else {
        const detail = res.reloadDetail ? `（${res.reloadDetail}）` : '';
        notify(
          `已写入 ${written} 个机器人到 ${res.configPath || 'config.toml'}，但未能通知 cc-connect 重启${detail}，请手动重启 cc-connect`,
          'info',
        );
      }
      window.setTimeout(load, 3000);
      window.setTimeout(load, 6000);
    } catch (e) {
      notify(e instanceof Error ? e.message : '同步失败', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const restartDaemon = async () => {
    setRestarting(true);
    try {
      await apiRequest('/api/dashboard/cc-connect/restart', { method: 'POST' });
      notify('已触发 cc-connect 平滑重启，正在重新加载所有机器人', 'success');
      window.setTimeout(load, 2500);
    } catch (e) {
      notify(e instanceof Error ? e.message : '重启失败', 'error');
    } finally {
      setRestarting(false);
    }
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    notify(`已复制 ${label}`, 'success');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Server size={22} color="var(--primary)" /> 运行监控与 AI 成本
          </h1>
          <p className="page-subtitle">管理员专属：监控 cc-connect 执行面、MCP 网关健康度，以及 AI 机器人调用量、Token 消耗与异常分布</p>
        </div>
        {activeTab === 'runtime' && (
          <div className="actions-row">
            <button type="button" className="btn" onClick={restartDaemon} disabled={restarting}>
              <RefreshCw size={15} /> {restarting ? '重启中...' : '平滑重启 cc-connect'}
            </button>
            <button type="button" className="btn btn-primary" onClick={syncAll} disabled={syncing}>
              <RefreshCw size={15} /> {syncing ? '同步中...' : '一键同步所有机器人'}
            </button>
          </div>
        )}
      </div>

      {/* Admin Monitor Tabs */}
      <div className="pill-tabs" style={{ marginBottom: 0 }}>
        <button
          type="button"
          className={`pill-tab ${activeTab === 'runtime' ? 'active' : ''}`}
          onClick={() => switchTab('runtime')}
        >
          <Server size={14} /> 执行面与节点
        </button>
        <button
          type="button"
          className={`pill-tab ${activeTab === 'ai' ? 'active' : ''}`}
          onClick={() => switchTab('ai')}
        >
          <Coins size={14} /> AI 消耗与错误分析
        </button>
      </div>

      {activeTab === 'runtime' ? (
        <>
          {/* Infrastructure KPI Grid */}
          <div className="kpi-grid" style={{ marginBottom: 0 }}>
            <div className="kpi-card">
              <div className="kpi-top">
                <span>cc-connect 执行面</span>
                <div
                  className="kpi-icon"
                  style={{
                    background: data?.ccConnect.online ? 'var(--success-soft)' : 'var(--danger-soft)',
                    color: data?.ccConnect.online ? 'var(--success)' : 'var(--danger)',
                  }}
                >
                  <Server size={18} />
                </div>
              </div>
              <div
                className="kpi-value"
                style={{ fontSize: '1.35rem', color: data?.ccConnect.online ? 'var(--success)' : 'var(--danger)' }}
              >
                {data ? (data.ccConnect.online ? '运行中' : '未连接') : '-'}
              </div>
              <div className="kpi-meta">
                {data?.ccConnect.online ? `版本 v${data.ccConnect.version || '-'}` : '请检查本地 127.0.0.1:9820 服务'}
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-top">
                <span>在线工作机器人</span>
                <div className="kpi-icon" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
                  <Bot size={18} />
                </div>
              </div>
              <div className="kpi-value">
                {data?.ccConnect.loadedProjects?.length ?? 0}
                <span style={{ fontSize: '1rem', fontWeight: 500, color: 'var(--text-muted)' }}>
                  {' '}
                  / {data?.workerBotCount ?? data?.botCount ?? 0}
                </span>
              </div>
              <div className="kpi-meta">
                {data?.orchestrator?.configured
                  ? `编排机器人（${data.orchestrator.name || data.orchestrator.roleKey || 'ORCHESTRATOR'}）由后端直连 · ${data.orchestrator.connected ? '在线' : '未连接'}`
                  : '已同步至 cc-connect 的活跃角色'}
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-top">
                <span>MCP 网关成功率</span>
                <div className="kpi-icon" style={{ background: 'var(--info-soft)', color: 'var(--info)' }}>
                  <Activity size={18} />
                </div>
              </div>
              <div className="kpi-value">{data ? `${data.mcpGateway.successRate}%` : '-'}</div>
              <div className="kpi-meta">
                共 {data?.mcpGateway.totalCalls ?? 0} 次调用 · 平均延迟 {data?.mcpGateway.avgLatencyMs ?? 0}ms
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-top">
                <span>已注册能力资产</span>
                <div className="kpi-icon" style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}>
                  <Sparkles size={18} />
                </div>
              </div>
              <div className="kpi-value">{data ? data.mcpCount + data.skillCount : '-'}</div>
              <div className="kpi-meta">
                {data?.mcpCount ?? 0} MCP Server · {data?.skillCount ?? 0} Skills
              </div>
            </div>
          </div>

          {/* Lower Split Grid */}
          <div className="form-grid-2" style={{ gap: 20 }}>
            {/* Live cc-connect Workers */}
            <section className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Bot size={18} color="var(--primary)" />
                  <strong>cc-connect 实时托管机器人</strong>
                </div>
                <Link to="/bots" className="btn btn-sm" style={{ textDecoration: 'none' }}>
                  管理机器人
                </Link>
              </div>

              {loading && !data ? (
                <div className="form-stack">
                  <div className="skeleton" style={{ height: 54 }} />
                  <div className="skeleton" style={{ height: 54 }} />
                </div>
              ) : !data?.ccConnect?.online ? (
                <div className="alert-error">
                  当前未检测到 cc-connect 服务（<code>{data?.ccConnect?.managementUrl || '127.0.0.1:9820'}</code>），请在终端运行{' '}
                  <code>cc-connect</code> 或 <code>cc-connect daemon start</code>。
                  {data?.ccConnect?.error ? <div style={{ marginTop: 6, fontSize: '0.78rem', opacity: 0.85 }}>错误详情：{data.ccConnect.error}</div> : null}
                </div>
              ) : (data.ccConnect?.loadedProjects ?? []).length === 0 ? (
                <p className="page-subtitle">尚未加载任何角色机器人，请前往「机器人中心」新建或同步。</p>
              ) : (
                <div className="form-stack">
                  {(data.ccConnect?.loadedProjects ?? []).map((p) => (
                    <div
                      key={p.name}
                      className="stage-card"
                      style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span className="status-dot online" />
                        <div>
                          <div style={{ fontWeight: 700 }}>{p.name}</div>
                          <small style={{ color: 'var(--text-secondary)' }}>cc-connect · Agent: {p.agentType}</small>
                        </div>
                      </div>
                      <span className="badge badge-green">活跃会话 {p.sessionsCount}</span>
                    </div>
                  ))}
                  {data.orchestrator?.configured && (
                    <div
                      className="stage-card"
                      style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span className={`status-dot ${data.orchestrator.connected ? 'online' : 'offline'}`} />
                        <div>
                          <div style={{ fontWeight: 700 }}>{data.orchestrator.name || data.orchestrator.roleKey}</div>
                          <small style={{ color: 'var(--text-secondary)' }}>编排机器人（后端飞书 WebSocket 直连）</small>
                        </div>
                      </div>
                      <span className={`badge ${data.orchestrator.connected ? 'badge-blue' : 'badge-orange'}`}>
                        {data.orchestrator.connected ? '长连接在线' : '未连接'}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Built-in DevFlow Platform MCP */}
            <section className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Cpu size={18} color="var(--primary)" />
                  <strong>平台内置 MCP（devflow-platform）</strong>
                </div>
                <span className="badge badge-blue">
                  <Gauge size={11} /> 自动注入机器人
                </span>
              </div>
              <p className="page-subtitle" style={{ marginBottom: 14 }}>
                每个角色机器人同步时都会自动注入此 MCP，机器人可在飞书里直接录需求、拉群、查上下文、读写记忆并上报阶段结果。
              </p>
              {data?.platformMcp && (
                <div className="form-stack">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <code style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {data.platformMcp.endpoint}
                    </code>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => copyText(data.platformMcp.endpoint, 'MCP Endpoint')}
                    >
                      <Copy size={13} /> 复制
                    </button>
                  </div>
                  <div className="actions-row" style={{ flexWrap: 'wrap' }}>
                    {data.platformMcp.tools.map((t) => (
                      <span key={t} className="badge mono" style={{ fontSize: '0.72rem' }}>
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        </>
      ) : (
        <AiAnalyticsPanel />
      )}
    </div>
  );
}
