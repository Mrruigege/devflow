import React, { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Brain, ChevronDown, ChevronUp, Pencil, Pin, Plus, Search, Trash2 } from 'lucide-react';
import { apiRequest, isAdmin } from '../api/client';
import { ModalDialog } from './ModalDialog';
import { useToast } from './ToastProvider';

export interface GlobalMemoryItem {
  id: number;
  category: string;
  title: string;
  content: string;
  source: string;
  pinned: boolean;
  createdAt?: string;
  updatedAt?: string;
}

const CATEGORY_META: Record<string, { label: string; cls: string }> = {
  PITFALL: { label: '避坑 / 故障经验', cls: 'badge-orange' },
  INFRA: { label: '基础设施 / 环境约束', cls: 'badge-blue' },
  DEPLOY: { label: '部署 / CI·CD 规范', cls: 'badge-green' },
  CONVENTION: { label: '编码与团队规范', cls: 'badge-info' },
  ARCHITECTURE: { label: '架构与设计约束', cls: 'badge-blue' },
  DOMAIN: { label: '通用业务约定', cls: '' },
};

export function GlobalMemoryPanel() {
  const { notify, confirm } = useToast();
  const admin = isAdmin();
  const [items, setItems] = useState<GlobalMemoryItem[]>([]);
  const [filterCat, setFilterCat] = useState('ALL');
  const [keyword, setKeyword] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<GlobalMemoryItem | null>(null);
  const [category, setCategory] = useState('PITFALL');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [pinned, setPinned] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const list = await apiRequest<GlobalMemoryItem[]>('/api/global-memories');
      setItems(list || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载全局记忆库失败', 'error');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setEditing(null);
    setCategory('PITFALL');
    setTitle('');
    setContent('');
    setPinned(true);
    setModalOpen(true);
  };

  const openEdit = (item: GlobalMemoryItem) => {
    setEditing(item);
    setCategory(item.category || 'PITFALL');
    setTitle(item.title);
    setContent(item.content);
    setPinned(item.pinned);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = JSON.stringify({ category, title, content, pinned });
      if (editing) {
        await apiRequest(`/api/global-memories/${editing.id}`, { method: 'PUT', body: payload });
        notify('全局记忆已更新（所有 AI 机器人下次执行自动生效）', 'success');
      } else {
        await apiRequest('/api/global-memories', { method: 'POST', body: payload });
        notify('已新增全局记忆（所有 AI 机器人下次执行自动生效）', 'success');
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: GlobalMemoryItem) => {
    const ok = await confirm({
      title: '删除全局记忆',
      message: `确认删除全局记忆「${item.title}」吗？`,
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/global-memories/${item.id}`, { method: 'DELETE' });
      notify('已删除全局记忆', 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const filtered = items.filter((it) => {
    if (filterCat !== 'ALL' && it.category !== filterCat) return false;
    if (keyword.trim()) {
      const q = keyword.toLowerCase();
      return it.title.toLowerCase().includes(q) || it.content.toLowerCase().includes(q);
    }
    return true;
  });

  return (
    <div className="form-stack">
      <section className="card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Brain size={18} color="var(--primary)" />
              <strong style={{ fontSize: '1.02rem' }}>全局记忆库（全团队共享 · {items.length} 条）</strong>
            </div>
            <p className="page-subtitle" style={{ margin: '4px 0 0' }}>
              记录跨项目通用的踩坑经验、基础设施约束（如 Jenkins/Docker/网络/镜像源）和团队红线。置顶记忆会自动注入所有 AI 角色的阶段指令、<code>get_requirement_context</code> 与工作区 <code>CLAUDE.md</code>，机器人也可调用 <code>save_global_memory</code> 自动沉淀。
            </p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
            <Plus size={14} /> 新增全局记忆
          </button>
        </div>

        <div className="filter-bar" style={{ justifyContent: 'space-between', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
          <div className="actions-row" style={{ flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`preset-chip ${filterCat === 'ALL' ? 'active' : ''}`}
              style={filterCat === 'ALL' ? { borderColor: 'var(--primary)', color: 'var(--primary)' } : undefined}
              onClick={() => setFilterCat('ALL')}
            >
              全部 ({items.length})
            </button>
            {Object.entries(CATEGORY_META).map(([k, meta]) => (
              <button
                key={k}
                type="button"
                className={`preset-chip ${filterCat === k ? 'active' : ''}`}
                style={filterCat === k ? { borderColor: 'var(--primary)', color: 'var(--primary)' } : undefined}
                onClick={() => setFilterCat(k)}
              >
                {meta.label}
              </button>
            ))}
          </div>
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="search"
              className="search-input"
              placeholder="搜索全局记忆..."
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="page-subtitle" style={{ textAlign: 'center', padding: '24px 0', margin: 0 }}>
            暂无全局记忆。点击右上角「新增全局记忆」，或在需求详情页「记忆沉淀」中一键收录。
          </p>
        ) : (
          <div className="form-stack">
            {filtered.map((item) => {
              const meta = CATEGORY_META[item.category] || { label: item.category, cls: '' };
              const longDoc = Boolean(item.content) && (item.content.length > 360 || item.content.split('\n').length > 7);
              const expanded = Boolean(expandedIds[item.id]);
              return (
                <div key={item.id} className="stage-card" style={{ padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className={`badge ${meta.cls}`}>{meta.label}</span>
                      {item.pinned && <span className="badge badge-blue"><Pin size={11} /> 置顶注入</span>}
                      <strong style={{ fontSize: '0.92rem' }}>{item.title}</strong>
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>来源：{item.source}</span>
                    </div>
                    <div className="actions-row">
                      <button type="button" className="btn btn-sm" onClick={() => openEdit(item)}>
                        <Pencil size={12} /> 编辑
                      </button>
                      {admin && (
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDelete(item)}>
                          <Trash2 size={12} /> 删除
                        </button>
                      )}
                    </div>
                  </div>
                  <div className={`memory-md-collapsible ${longDoc && !expanded ? 'is-clamped' : ''}`}>
                    <div className="markdown-body markdown-compact">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.content}</ReactMarkdown>
                    </div>
                  </div>
                  {longDoc && (
                    <button
                      type="button"
                      className="memory-md-toggle"
                      onClick={() => setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                    >
                      {expanded ? <><ChevronUp size={13} /> 收起内容</> : <><ChevronDown size={13} /> 展开全部</>}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ModalDialog open={modalOpen} title={editing ? '编辑全局记忆' : '新增全局记忆'} onClose={() => setModalOpen(false)}>
        <form className="form-stack" onSubmit={handleSave}>
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="gm-cat">分类</label>
              <select id="gm-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                {Object.entries(CATEGORY_META).map(([k, meta]) => (
                  <option key={k} value={k}>{meta.label}</option>
                ))}
              </select>
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.86rem', fontWeight: 600, alignSelf: 'end', paddingBottom: 10 }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
              置顶（自动注入所有 AI 角色上下文）
            </label>
          </div>
          <div className="field">
            <label htmlFor="gm-title">标题</label>
            <input
              id="gm-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              placeholder="例如：Jenkins 容器内 Maven 缓存必须放 /var/jenkins_home"
            />
          </div>
          <div className="field">
            <label htmlFor="gm-content">详细内容（建议写明现象、根因与正确做法）</label>
            <textarea
              id="gm-content"
              rows={6}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              required
              placeholder="描述环境约束、踩坑现象、正确命令或标准写法..."
            />
          </div>
          <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>取消</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? '保存中...' : '保存全局记忆'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
