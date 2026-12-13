import React, { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Brain, ChevronDown, ChevronUp, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { apiRequest, isAdmin } from '../api/client';
import { ModalDialog } from './ModalDialog';
import { useToast } from './ToastProvider';

interface MemoryItem {
  id: number;
  projectId: number;
  category: string;
  title: string;
  content: string;
  source: string;
  pinned: boolean;
}

const MEMORY_CATEGORIES: Array<{ key: string; label: string; cls: string }> = [
  { key: 'ARCHITECTURE', label: '架构约定', cls: 'badge-blue' },
  { key: 'CONVENTION', label: '编码规范', cls: 'badge-info' },
  { key: 'PITFALL', label: '踩坑记录', cls: 'badge-orange' },
  { key: 'DEPLOY', label: '部署与环境', cls: 'badge-green' },
  { key: 'DOMAIN', label: '领域术语', cls: '' },
];

function isLongMemory(content: string): boolean {
  if (!content) return false;
  return content.length > 360 || content.split('\n').length > 7;
}

export function ProjectMemoryPanel({ projectId }: { projectId: number }) {
  const { notify, confirm } = useToast();
  const admin = isAdmin();
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [filterCat, setFilterCat] = useState('ALL');
  const [keyword, setKeyword] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});

  const [modalOpen, setModalOpen] = useState(false);
  const [editingMem, setEditingMem] = useState<MemoryItem | null>(null);
  const [mCategory, setMCategory] = useState('CONVENTION');
  const [mTitle, setMTitle] = useState('');
  const [mContent, setMContent] = useState('');
  const [saving, setSaving] = useState(false);

  const loadMemories = async () => {
    try {
      setMemories(await apiRequest<MemoryItem[]>(`/api/projects/${projectId}/memories`));
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载项目记忆失败', 'error');
    }
  };

  useEffect(() => {
    if (projectId) loadMemories();
  }, [projectId]);

  const openCreate = () => {
    setEditingMem(null);
    setMCategory('CONVENTION');
    setMTitle('');
    setMContent('');
    setModalOpen(true);
  };

  const openEdit = (mem: MemoryItem) => {
    setEditingMem(mem);
    setMCategory(mem.category || 'CONVENTION');
    setMTitle(mem.title);
    setMContent(mem.content);
    setModalOpen(true);
  };

  const saveMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = JSON.stringify({
        category: mCategory,
        title: mTitle,
        content: mContent,
        source: editingMem ? editingMem.source : 'HUMAN',
        pinned: true,
      });
      if (editingMem) {
        await apiRequest(`/api/projects/${projectId}/memories/${editingMem.id}`, { method: 'PUT', body });
      } else {
        await apiRequest(`/api/projects/${projectId}/memories`, { method: 'POST', body });
      }
      setModalOpen(false);
      setEditingMem(null);
      setMTitle('');
      setMContent('');
      notify('项目记忆已保存，所有角色机器人将自动读取', 'success');
      await loadMemories();
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存记忆失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const deleteMemory = async (mem: MemoryItem) => {
    const ok = await confirm({
      title: '删除项目记忆',
      message: `确认删除项目记忆「${mem.title}」吗？`,
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/projects/${projectId}/memories/${mem.id}`, { method: 'DELETE' });
      notify('已删除该条项目记忆', 'success');
      await loadMemories();
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const filtered = memories.filter((m) => {
    if (filterCat !== 'ALL' && m.category !== filterCat) return false;
    if (keyword.trim()) {
      const q = keyword.toLowerCase();
      return m.title.toLowerCase().includes(q) || m.content.toLowerCase().includes(q);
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
              <strong style={{ fontSize: '1.02rem' }}>项目共享记忆库（{memories.length} 条）</strong>
            </div>
            <p className="page-subtitle" style={{ margin: '4px 0 0' }}>
              沉淀的每一条记忆都会自动注入给执行该项目的所有角色机器人，机器人也可通过 <code>save_project_memory</code> 主动记录踩坑与经验。
            </p>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
            <Plus size={14} /> 新增记忆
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
              全部 ({memories.length})
            </button>
            {MEMORY_CATEGORIES.map((cat) => (
              <button
                key={cat.key}
                type="button"
                className={`preset-chip ${filterCat === cat.key ? 'active' : ''}`}
                style={filterCat === cat.key ? { borderColor: 'var(--primary)', color: 'var(--primary)' } : undefined}
                onClick={() => setFilterCat(cat.key)}
              >
                {cat.label}
              </button>
            ))}
          </div>
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="search"
              className="search-input"
              placeholder="搜索项目记忆..."
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="page-subtitle" style={{ textAlign: 'center', padding: '24px 0', margin: 0 }}>
            {memories.length === 0
              ? '当前项目还没有记忆条目，点击右上角「新增记忆」录入架构约定或避坑规范。'
              : '没有匹配当前筛选条件的项目记忆。'}
          </p>
        ) : (
          <div className="form-stack">
            {filtered.map((m) => {
              const catMeta = MEMORY_CATEGORIES.find((c) => c.key === m.category) || { key: m.category, label: m.category, cls: 'badge-blue' };
              const longDoc = isLongMemory(m.content);
              const expanded = Boolean(expandedIds[m.id]);
              return (
                <div key={m.id} className="stage-card" style={{ padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className={`badge ${catMeta.cls}`}>{catMeta.label}</span>
                      <strong style={{ fontSize: '0.92rem' }}>{m.title}</strong>
                      <span className={`badge ${m.source === 'HUMAN' ? '' : 'badge-green'}`}>
                        {m.source === 'HUMAN' ? '人工录入' : `机器人 · ${m.source}`}
                      </span>
                    </div>
                    <div className="actions-row">
                      <button type="button" className="btn btn-sm" onClick={() => openEdit(m)}>
                        <Pencil size={12} /> 编辑
                      </button>
                      {admin && (
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => deleteMemory(m)}>
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className={`memory-md-collapsible ${longDoc && !expanded ? 'is-clamped' : ''}`}>
                    <div className="markdown-body markdown-compact">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                    </div>
                  </div>
                  {longDoc && (
                    <button
                      type="button"
                      className="memory-md-toggle"
                      onClick={() => setExpandedIds((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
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

      <ModalDialog open={modalOpen} title={editingMem ? `编辑记忆：${editingMem.title}` : '新增项目记忆'} onClose={() => setModalOpen(false)}>
        <form className="form-stack" onSubmit={saveMemory}>
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="pm-cat">记忆分类</label>
              <select id="pm-cat" value={mCategory} onChange={(e) => setMCategory(e.target.value)}>
                {MEMORY_CATEGORIES.map((cat) => (
                  <option key={cat.key} value={cat.key}>{cat.label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="pm-title">标题</label>
              <input
                id="pm-title"
                value={mTitle}
                onChange={(e) => setMTitle(e.target.value)}
                required
                placeholder="例如：订单接口必须走幂等锁 / unstable 分支禁止 force push"
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="pm-content">详细规范或经验内容（支持 Markdown 语法）</label>
            <textarea
              id="pm-content"
              value={mContent}
              onChange={(e) => setMContent(e.target.value)}
              required
              rows={7}
              placeholder="支持标题、列表、代码块等 Markdown 格式，写清楚机器人必须遵守的规则、原因或避坑指南..."
            />
          </div>
          <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>取消</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? '保存中...' : editingMem ? '保存修改' : '写入项目记忆'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
