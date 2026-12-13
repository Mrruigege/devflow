import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  FolderInput,
  Globe,
  Lock,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import { apiRequest, isAdmin } from '../api/client';
import type { SkillItem } from '../api/skill';
import { ModalDialog } from '../components/ModalDialog';
import { SkillFormModal } from '../components/SkillFormModal';
import { useToast } from '../components/ToastProvider';

type SkillFilter = 'ALL' | 'BUILTIN' | 'CUSTOM';

function formatSkillSource(sourceType?: string, builtin?: boolean): string {
  if (builtin) return '系统内置';
  switch ((sourceType || '').toUpperCase()) {
    case 'LOCAL_IMPORT':
    case 'LOCAL':
      return '本地导入';
    case 'MANUAL':
      return '在线沉淀';
    case 'GIT':
      return '仓库同步';
    default:
      return sourceType || '团队沉淀';
  }
}

export function SkillsCenterPage() {
  const navigate = useNavigate();
  const { notify } = useToast();
  const admin = isAdmin();
  const [items, setItems] = useState<SkillItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SkillFilter>('ALL');

  const [importCode, setImportCode] = useState('');
  const [importName, setImportName] = useState('');
  const [localPath, setLocalPath] = useState('');

  const load = async () => {
    try {
      setItems(await apiRequest<SkillItem[]>('/api/skills'));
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
    let custom = 0;
    for (const s of items) {
      if (s.builtin) builtin += 1;
      else custom += 1;
    }
    return { all: items.length, builtin, custom };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((r) => {
      if (filter === 'BUILTIN' && !r.builtin) return false;
      if (filter === 'CUSTOM' && r.builtin) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q)
      );
    });
  }, [items, filter, query]);

  const handleToggleVisibility = async (e: React.MouseEvent, item: SkillItem) => {
    e.stopPropagation();
    const nextVisible = !(item.publicVisible ?? true);
    try {
      await apiRequest(`/api/skills/${item.id}/visibility`, {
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

  const openImport = () => {
    setImportCode('');
    setImportName('');
    setLocalPath('');
    setImportOpen(true);
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const saved = await apiRequest<SkillItem>('/api/skills/import-local', {
        method: 'POST',
        body: JSON.stringify({ code: importCode, name: importName, localPath }),
      });
      setImportOpen(false);
      notify('本地 SKILL.md 导入成功', 'success');
      navigate(`/skills/${saved.id}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : '导入失败', 'error');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Skills 技能集市</h1>
          <p className="page-subtitle">
            {admin
              ? '统一沉淀可复用的 SKILL.md 研发规范与工作流；设为「公开」后团队成员均可在线查阅与一键下载'
              : '浏览团队沉淀的 SKILL.md 最佳实践与标准工作流，点击卡片在线阅读或下载复用到本地 Agent'}
          </p>
        </div>
        {admin && (
          <div className="actions-row">
            <button type="button" className="btn" onClick={openImport}>
              <FolderInput size={15} /> 本地导入
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setModalOpen(true)}>
              <Plus size={16} /> 新建 Skill
            </button>
          </div>
        )}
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
              placeholder="搜索 Skill 名称、编码或说明..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="pill-tabs">
            <button
              type="button"
              className={`pill-tab ${filter === 'ALL' ? 'active' : ''}`}
              onClick={() => setFilter('ALL')}
            >
              全部 ({counts.all})
            </button>
            <button
              type="button"
              className={`pill-tab ${filter === 'BUILTIN' ? 'active' : ''}`}
              onClick={() => setFilter('BUILTIN')}
            >
              内置规范 ({counts.builtin})
            </button>
            <button
              type="button"
              className={`pill-tab ${filter === 'CUSTOM' ? 'active' : ''}`}
              onClick={() => setFilter('CUSTOM')}
            >
              团队沉淀 ({counts.custom})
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
          <Sparkles size={36} color="var(--text-muted)" style={{ marginBottom: 10 }} />
          <h3 style={{ margin: '0 0 6px', fontSize: '1rem' }}>
            {items.length === 0 ? '暂无已注册的 Skill' : '没有匹配的 Skill'}
          </h3>
          <p className="page-subtitle" style={{ margin: 0 }}>
            {items.length === 0 && admin
              ? '点击右上角「新建 Skill」或「本地导入」沉淀团队专属工程规范'
              : '请尝试更换搜索关键词或切换筛选分类'}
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
                onClick={() => navigate(`/skills/${r.id}`)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(`/skills/${r.id}`);
                  }
                }}
              >
                <div className="catalog-card-top">
                  <div className="catalog-card-identity">
                    <div className="catalog-icon-box">
                      {r.builtin ? <BookOpen size={18} /> : <Sparkles size={18} />}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="catalog-card-title" title={r.name}>
                        {r.name}
                      </div>
                      <div className="catalog-card-code">{r.code}</div>
                    </div>
                  </div>

                  {admin && (
                    <div onClick={(e) => e.stopPropagation()} style={{ flexShrink: 0 }}>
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
                    </div>
                  )}
                </div>

                <p className="catalog-card-desc">
                  {r.description || '点击在线阅读完整 SKILL.md 指导规范，支持一键复制或下载至本地工作区。'}
                </p>

                <div className="catalog-card-foot">
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className={`badge ${r.builtin ? 'badge-blue' : ''}`}>
                      {formatSkillSource(r.sourceType, r.builtin)}
                    </span>
                    {admin && !r.enabled && <span className="badge badge-orange">已停用</span>}
                  </div>
                  <span className="catalog-card-cta">
                    阅读与复用 <ArrowRight size={13} />
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {admin && (
        <>
          <SkillFormModal
            open={modalOpen}
            editing={null}
            onClose={() => setModalOpen(false)}
            onSaved={() => {
              setModalOpen(false);
              load();
            }}
          />

          <ModalDialog open={importOpen} title="从本地目录导入 SKILL.md" onClose={() => setImportOpen(false)}>
            <form className="form-stack" onSubmit={handleImport}>
              <div className="field">
                <label htmlFor="imp-path">本地目录或 SKILL.md 绝对路径</label>
                <input
                  id="imp-path"
                  value={localPath}
                  onChange={(e) => setLocalPath(e.target.value)}
                  required
                  placeholder="/Users/yourname/.claude/skills/my-skill"
                />
              </div>
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="imp-code">自定义编码（留空自动取目录名）</label>
                  <input id="imp-code" value={importCode} onChange={(e) => setImportCode(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="imp-name">显示名称（选填）</label>
                  <input id="imp-name" value={importName} onChange={(e) => setImportName(e.target.value)} />
                </div>
              </div>
              <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn" onClick={() => setImportOpen(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  开始导入
                </button>
              </div>
            </form>
          </ModalDialog>
        </>
      )}
    </div>
  );
}
