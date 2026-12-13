import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Cpu,
  Globe,
  Lock,
  Plug,
  Plus,
  Search,
  Server,
  Trash2,
} from 'lucide-react';
import { apiRequest, isAdmin } from '../api/client';
import { isCustomGateway, type McpItem } from '../api/mcp';
import { McpFormModal } from '../components/McpFormModal';
import { useToast } from '../components/ToastProvider';

type McpCategory = 'ALL' | 'BUILTIN' | 'GATEWAY' | 'EXTERNAL';

function getMcpCategoryLabel(item: McpItem): string {
  if (item.builtin) return '内置核心';
  if (isCustomGateway(item)) return '自建网关';
  return '外部接入';
}

function getMcpIcon(item: McpItem) {
  if (item.builtin) return <Cpu size={18} />;
  if (isCustomGateway(item)) return <Server size={18} />;
  return <Plug size={18} />;
}

export function McpCenterPage() {
  const navigate = useNavigate();
  const { notify, confirm } = useToast();
  const admin = isAdmin();
  const [items, setItems] = useState<McpItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<McpCategory>('ALL');

  const load = async () => {
    try {
      setItems(await apiRequest<McpItem[]>('/api/mcps'));
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const counts = useMemo(() => {
    let builtin = 0;
    let gateway = 0;
    let external = 0;
    for (const r of items) {
      if (r.builtin) builtin += 1;
      else if (isCustomGateway(r)) gateway += 1;
      else external += 1;
    }
    return { all: items.length, builtin, gateway, external };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((r) => {
      if (category === 'BUILTIN' && !r.builtin) return false;
      if (category === 'GATEWAY' && (r.builtin || !isCustomGateway(r))) return false;
      if (category === 'EXTERNAL' && (r.builtin || isCustomGateway(r))) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q)
      );
    });
  }, [items, category, query]);

  const handleToggleVisibility = async (e: React.MouseEvent, item: McpItem) => {
    e.stopPropagation();
    const nextVisible = !(item.publicVisible ?? true);
    try {
      await apiRequest(`/api/mcps/${item.id}/visibility`, {
        method: 'PUT',
        body: JSON.stringify({ publicVisible: nextVisible }),
      });
      notify(
        nextVisible
          ? `已将「${item.name}」设为公开共享`
          : `已将「${item.name}」设为仅内部可见`,
        'success'
      );
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '切换共享状态失败', 'error');
    }
  };

  const handleDelete = async (e: React.MouseEvent, item: McpItem) => {
    e.stopPropagation();
    const ok = await confirm({
      title: '删除 MCP Server',
      message: `确认删除「${item.name} (${item.code})」吗？`,
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/mcps/${item.id}`, { method: 'DELETE' });
      notify('MCP 已删除', 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>MCP 能力集市</h1>
          <p className="page-subtitle">
            {admin
              ? '管理团队 MCP 服务；设为「公开共享」后所有成员可在线调试并一键接入本地 IDE 或业务系统'
              : '点击任意 MCP 卡片即可查看工具清单、在线试跑并一键复制 Cursor / Claude Code 接入配置'}
          </p>
        </div>
        <div className="actions-row">
          <Link to="/mcps/guide" className="btn" style={{ textDecoration: 'none' }}>
            <BookOpen size={15} /> 接入指南
          </Link>
          {admin && (
            <button type="button" className="btn btn-primary" onClick={() => setModalOpen(true)}>
              <Plus size={16} /> 新增 MCP
            </button>
          )}
        </div>
      </div>

      {/* Store Search & Category Filter Toolbar */}
      <div className="catalog-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative' }}>
            <Search
              size={15}
              style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
            />
            <input
              type="search"
              className="search-input"
              placeholder="搜索 MCP 名称、编码或能力说明..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="pill-tabs">
            <button
              type="button"
              className={`pill-tab ${category === 'ALL' ? 'active' : ''}`}
              onClick={() => setCategory('ALL')}
            >
              全部 ({counts.all})
            </button>
            <button
              type="button"
              className={`pill-tab ${category === 'BUILTIN' ? 'active' : ''}`}
              onClick={() => setCategory('BUILTIN')}
            >
              内置核心 ({counts.builtin})
            </button>
            <button
              type="button"
              className={`pill-tab ${category === 'GATEWAY' ? 'active' : ''}`}
              onClick={() => setCategory('GATEWAY')}
            >
              自建网关 ({counts.gateway})
            </button>
            <button
              type="button"
              className={`pill-tab ${category === 'EXTERNAL' ? 'active' : ''}`}
              onClick={() => setCategory('EXTERNAL')}
            >
              外部接入 ({counts.external})
            </button>
          </div>
        </div>
      </div>

      {loading && items.length === 0 ? (
        <div className="catalog-grid">
          <div className="skeleton" style={{ height: 176 }} />
          <div className="skeleton" style={{ height: 176 }} />
          <div className="skeleton" style={{ height: 176 }} />
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 48 }}>
          <Cpu size={36} color="var(--text-muted)" style={{ marginBottom: 10 }} />
          <h3 style={{ margin: '0 0 6px', fontSize: '1rem' }}>
            {items.length === 0 ? '暂无可用的 MCP 服务' : '没有匹配的 MCP 服务'}
          </h3>
          <p className="page-subtitle" style={{ margin: 0 }}>
            {items.length === 0 && admin
              ? '点击右上角「新增 MCP」接入外部工具或将内部 HTTP 接口零代码包装为 MCP'
              : '请尝试更换搜索关键词或切换上方分类筛选'}
          </p>
        </div>
      ) : (
        <div className="catalog-grid">
          {filteredItems.map((r) => {
            const pub = r.publicVisible ?? true;
            return (
              <article
                key={r.id}
                className="catalog-card"
                role="button"
                tabIndex={0}
                onClick={() => navigate(`/mcps/${r.id}`)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(`/mcps/${r.id}`);
                  }
                }}
              >
                <div className="catalog-card-top">
                  <div className="catalog-card-identity">
                    <div className="catalog-icon-box">{getMcpIcon(r)}</div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="catalog-card-title" title={r.name}>
                        {r.name}
                      </div>
                      <div className="catalog-card-code">{r.code}</div>
                    </div>
                  </div>

                  {admin ? (
                    <div
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className={`badge ${pub ? 'badge-green' : ''}`}
                        style={{ cursor: 'pointer' }}
                        title="点击切换是否向全体团队成员公开共享"
                        onClick={(e) => handleToggleVisibility(e, r)}
                      >
                        {pub ? (
                          <>
                            <Globe size={11} /> 公开
                          </>
                        ) : (
                          <>
                            <Lock size={11} /> 仅内部
                          </>
                        )}
                      </button>
                      {!r.builtin && (
                        <button
                          type="button"
                          className="btn-icon-ghost"
                          title="删除 MCP"
                          aria-label={`删除 ${r.name}`}
                          onClick={(e) => handleDelete(e, r)}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>

                <p className="catalog-card-desc">
                  {r.description || '点击查看该 MCP 提供的工具清单、参数定义、在线调试与一键接入命令。'}
                </p>

                <div className="catalog-card-foot">
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className={`badge ${r.builtin ? 'badge-blue' : ''}`}>
                      {getMcpCategoryLabel(r)}
                    </span>
                    <span className="badge mono" style={{ fontSize: '0.69rem' }}>
                      {r.transportType}
                    </span>
                    {admin && !r.enabled && <span className="badge badge-orange">已停用</span>}
                  </div>
                  <span className="catalog-card-cta">
                    调试与接入 <ArrowRight size={13} />
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {admin && (
        <McpFormModal
          open={modalOpen}
          editing={null}
          onClose={() => setModalOpen(false)}
          onSaved={(saved, created) => {
            setModalOpen(false);
            if (created && isCustomGateway(saved)) {
              navigate(`/mcps/${saved.id}`);
            } else {
              load();
            }
          }}
        />
      )}
    </div>
  );
}
