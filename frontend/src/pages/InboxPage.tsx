import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  Bell,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  MailOpen,
  RefreshCw,
  RotateCcw,
  Trash2,
  Zap,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { useToast } from '../components/ToastProvider';

interface InboxItem {
  id: number;
  category: string;
  severity: string;
  title: string;
  body: string;
  refType?: string;
  refCode?: string;
  projectId?: number;
  linkUrl?: string;
  status: 'UNREAD' | 'READ' | 'SNOOZED' | 'ARCHIVED';
  snoozedUntil?: string;
  createdAt: string;
  updatedAt: string;
}

interface InboxResponse {
  unreadCount: number;
  activeCount: number;
  snoozedCount: number;
  archivedCount: number;
  items: InboxItem[];
}

function formatRelative(iso?: string): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

function categoryMeta(category: string, severity: string) {
  if (category === 'STAGE_FAILED' || severity === 'DANGER') {
    return { label: '异常告警', icon: AlertTriangle, color: 'var(--danger)' };
  }
  if (category === 'AUTOPILOT') {
    return {
      label: '自动化任务',
      icon: Zap,
      color: severity === 'SUCCESS' ? 'var(--success)' : 'var(--text-secondary)',
    };
  }
  if (category === 'APPROVAL') {
    return {
      label: '卡点待办',
      icon: Bell,
      color: severity === 'WARNING' ? 'var(--warning)' : 'var(--primary)',
    };
  }
  return { label: '系统动态', icon: CheckCircle2, color: 'var(--text-secondary)' };
}

export function InboxPage() {
  const navigate = useNavigate();
  const { notify } = useToast();
  const [tab, setTab] = useState<'active' | 'unread' | 'snoozed' | 'archived'>('active');
  const [category, setCategory] = useState<string>('ALL');
  const [data, setData] = useState<InboxResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const reqSeqRef = useRef(0);

  const load = async (targetTab = tab, targetCat = category) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ tab: targetTab });
      if (targetCat !== 'ALL') qs.set('category', targetCat);
      const res = await apiRequest<InboxResponse>(`/api/inbox?${qs.toString()}`);
      if (seq !== reqSeqRef.current) return;
      setData({
        unreadCount: res.unreadCount ?? 0,
        activeCount: res.activeCount ?? 0,
        snoozedCount: res.snoozedCount ?? 0,
        archivedCount: res.archivedCount ?? 0,
        items: Array.isArray(res.items) ? res.items : [],
      });
      window.dispatchEvent(new CustomEvent('devflow-inbox-count', { detail: res.unreadCount ?? 0 }));
    } catch (e) {
      if (seq !== reqSeqRef.current) return;
      notify(e instanceof Error ? e.message : '加载收件箱失败', 'error');
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    load(tab, category);
  }, [tab, category]);

  const act = async (id: number, path: string, method = 'POST', body?: unknown, successMsg?: string) => {
    setBusyId(id);
    try {
      await apiRequest(`/api/inbox/${id}${path}`, {
        method,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (successMsg) notify(successMsg, 'success');
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : '操作失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenItem = async (item: InboxItem) => {
    if (item.status === 'UNREAD') {
      apiRequest(`/api/inbox/${item.id}/read`, { method: 'POST' })
        .then(() => window.dispatchEvent(new Event('devflow-inbox-refresh')))
        .catch(() => {});
    }
    if (item.linkUrl) {
      navigate(item.linkUrl);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/api/inbox/read-all', { method: 'POST' });
      notify('已全部标为已读', 'success');
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : '操作失败', 'error');
    }
  };

  const items = data?.items ?? [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>收件箱</h1>
          <p className="page-subtitle">集中处理待审批卡点、机器人执行异常与自动化任务巡检结果</p>
        </div>
        <div className="actions-row">
          {(data?.unreadCount ?? 0) > 0 && (
            <button type="button" className="btn btn-sm" onClick={handleMarkAllRead}>
              <CheckCheck size={13} /> 全部标为已读
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={() => load()} disabled={loading}>
            <RefreshCw size={13} /> 刷新
          </button>
        </div>
      </div>

      {/* Multica Clean Toolbar */}
      <div className="inbox-toolbar">
        <div className="tabs" style={{ marginBottom: 0 }}>
          <button type="button" className={`tab-btn ${tab === 'active' ? 'active' : ''}`} onClick={() => setTab('active')}>
            全部 {data ? <span className="multica-muted-count">{data.activeCount}</span> : null}
          </button>
          <button type="button" className={`tab-btn ${tab === 'unread' ? 'active' : ''}`} onClick={() => setTab('unread')}>
            未读 {data && data.unreadCount > 0 ? <span className="nav-badge" style={{ marginLeft: 3 }}>{data.unreadCount}</span> : null}
          </button>
          <button type="button" className={`tab-btn ${tab === 'snoozed' ? 'active' : ''}`} onClick={() => setTab('snoozed')}>
            稍后处理 {data && data.snoozedCount > 0 ? <span className="multica-muted-count">{data.snoozedCount}</span> : null}
          </button>
          <button type="button" className={`tab-btn ${tab === 'archived' ? 'active' : ''}`} onClick={() => setTab('archived')}>
            已归档 {data && data.archivedCount > 0 ? <span className="multica-muted-count">{data.archivedCount}</span> : null}
          </button>
        </div>

        <div className="filter-pill-group">
          {[
            { key: 'ALL', label: '全部分类' },
            { key: 'APPROVAL', label: '卡点审批' },
            { key: 'STAGE_FAILED', label: '异常告警' },
            { key: 'AUTOPILOT', label: '自动化任务' },
          ].map((c) => (
            <button
              key={c.key}
              type="button"
              className={`filter-pill ${category === c.key ? 'active' : ''}`}
              onClick={() => setCategory(c.key)}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Crisp Borderless Hairline List Container */}
      <div className="multica-surface-list">
        {loading && (!data || items.length === 0) ? (
          <div style={{ padding: 18 }} className="form-stack">
            <div className="skeleton" style={{ height: 52 }} />
            <div className="skeleton" style={{ height: 52 }} />
            <div className="skeleton" style={{ height: 52 }} />
          </div>
        ) : items.length === 0 ? (
          <div className="empty-state" style={{ padding: '64px 20px' }}>
            <CheckCircle2 size={26} color="var(--success)" style={{ marginBottom: 10, opacity: 0.85 }} />
            <div style={{ fontWeight: 600, fontSize: '0.92rem', color: 'var(--text)' }}>
              {tab === 'unread' ? '所有待办都已清空' : tab === 'snoozed' ? '暂无延后处理的事项' : tab === 'archived' ? '归档箱为空' : '收件箱清爽无积压'}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 4 }}>
              当出现卡点待审批、阶段异常或自动化任务完成时，会自动汇总在此
            </div>
          </div>
        ) : (
          <div className="inbox-list">
            {items.map((item) => {
              const meta = categoryMeta(item.category, item.severity);
              const Icon = meta.icon;
              const isUnread = item.status === 'UNREAD';
              return (
                <div
                  key={item.id}
                  className={`inbox-row ${isUnread ? 'unread' : ''}`}
                  onClick={() => handleOpenItem(item)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleOpenItem(item); }}
                >
                  <div className="inbox-row-left">
                    <span className={`inbox-unread-dot ${isUnread ? 'on' : ''}`} aria-hidden="true" />
                    <Icon size={15} color={meta.color} style={{ flexShrink: 0, marginTop: 3 }} />
                    <div className="inbox-row-main">
                      <div className="inbox-row-title-line">
                        {item.refCode && <span className="mono inbox-ref-code">{item.refCode}</span>}
                        <span className="inbox-row-title">{item.title}</span>
                        <span className="inbox-cat-label">{meta.label}</span>
                      </div>
                      {item.body && <div className="inbox-row-body">{item.body}</div>}
                      {item.status === 'SNOOZED' && item.snoozedUntil && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--warning)', marginTop: 3, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Clock size={11} /> 将于 {new Date(item.snoozedUntil).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })} 重新提醒
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="inbox-row-right" onClick={(e) => e.stopPropagation()}>
                    <div className="inbox-hover-actions">
                      {item.status === 'UNREAD' ? (
                        <button
                          type="button"
                          className="multica-ghost-icon"
                          title="标为已读"
                          disabled={busyId === item.id}
                          onClick={() => act(item.id, '/read')}
                        >
                          <MailOpen size={14} />
                        </button>
                      ) : item.status === 'READ' ? (
                        <button
                          type="button"
                          className="multica-ghost-icon"
                          title="标为未读"
                          disabled={busyId === item.id}
                          onClick={() => act(item.id, '/unread')}
                        >
                          <Bell size={14} />
                        </button>
                      ) : null}

                      {item.status !== 'SNOOZED' && item.status !== 'ARCHIVED' && (
                        <button
                          type="button"
                          className="multica-ghost-icon"
                          title="延后 2 小时提醒"
                          disabled={busyId === item.id}
                          onClick={() => act(item.id, '/snooze', 'POST', { minutes: 120 }, '已延后 2 小时重新提醒')}
                        >
                          <Clock size={14} />
                        </button>
                      )}

                      {item.status !== 'ARCHIVED' ? (
                        <button
                          type="button"
                          className="multica-ghost-icon"
                          title="归档"
                          disabled={busyId === item.id}
                          onClick={() => act(item.id, '/archive', 'POST', undefined, '已归档')}
                        >
                          <Archive size={14} />
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="multica-ghost-icon"
                            title="移回收件箱"
                            disabled={busyId === item.id}
                            onClick={() => act(item.id, '/unarchive', 'POST', undefined, '已恢复到收件箱')}
                          >
                            <RotateCcw size={14} />
                          </button>
                          <button
                            type="button"
                            className="multica-ghost-icon is-danger"
                            title="彻底删除"
                            disabled={busyId === item.id}
                            onClick={() => act(item.id, '', 'DELETE', undefined, '已删除')}
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </div>
                    <span className="inbox-row-time">{formatRelative(item.updatedAt || item.createdAt)}</span>
                    {item.linkUrl && <ChevronRight size={14} color="var(--text-subtle)" />}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
