import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Clock, Copy, Download, FileText, Globe, Lock, Pencil, Trash2 } from 'lucide-react';
import { apiRequest, isAdmin } from '../api/client';
import type { SkillItem } from '../api/skill';
import { MarkdownPreview } from '../components/MarkdownPreview';
import { SkillFormModal } from '../components/SkillFormModal';
import { useToast } from '../components/ToastProvider';

function formatTime(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function SkillDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { notify, confirm } = useToast();
  const admin = isAdmin();

  const [item, setItem] = useState<SkillItem | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  const load = async () => {
    if (!id) return;
    try {
      setItem(await apiRequest<SkillItem>(`/api/skills/${id}`));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '加载 Skill 详情失败');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleToggleVisibility = async () => {
    if (!item) return;
    const nextVisible = !(item.publicVisible ?? true);
    try {
      const updated = await apiRequest<SkillItem>(`/api/skills/${item.id}/visibility`, {
        method: 'PUT',
        body: JSON.stringify({ publicVisible: nextVisible }),
      });
      setItem(updated);
      notify(nextVisible ? '已设为对外公开共享' : '已设为仅内部机器人可见', 'success');
    } catch (e) {
      notify(e instanceof Error ? e.message : '切换失败', 'error');
    }
  };

  const handleDownload = () => {
    if (!item) return;
    const blob = new Blob([item.contentMd || ''], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${item.code}-SKILL.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    notify(`已下载 ${item.code}-SKILL.md`, 'success');
  };

  const handleCopy = async () => {
    if (!item) return;
    await navigator.clipboard.writeText(item.contentMd || '');
    notify('已复制 SKILL.md 全文内容', 'success');
  };

  const handleDelete = async () => {
    if (!item) return;
    const ok = await confirm({
      title: '删除 Skill',
      message: `确认删除「${item.name} (${item.code})」吗？`,
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/skills/${item.id}`, { method: 'DELETE' });
      notify('Skill 已删除', 'success');
      navigate('/skills');
    } catch (e) {
      notify(e instanceof Error ? e.message : '删除失败', 'error');
    }
  };

  if (loadError) {
    return (
      <div>
        <div style={{ marginBottom: 12 }}>
          <Link to="/skills" className="btn btn-sm" style={{ textDecoration: 'none' }}>
            <ArrowLeft size={14} /> 返回 Skills 中心
          </Link>
        </div>
        <div className="alert-error">{loadError}</div>
      </div>
    );
  }

  if (!item) {
    return <p className="page-subtitle">加载 Skill 详情中…</p>;
  }

  const updatedLabel = formatTime(item.updatedAt);
  const pub = item.publicVisible ?? true;

  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <Link to="/skills" className="btn btn-sm" style={{ textDecoration: 'none' }}>
          <ArrowLeft size={14} /> 返回 Skills 中心
        </Link>
      </div>

      <div className="page-header">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {item.name}
            {item.builtin && <span className="badge badge-blue">内置</span>}
            {admin && !item.enabled && <span className="badge badge-orange">已停用</span>}
            {admin && (
              <span className={`badge ${pub ? 'badge-green' : ''}`}>
                {pub ? '公开共享' : '仅内部'}
              </span>
            )}
          </h1>
          <p className="page-subtitle">{item.description || '暂无简介'}</p>
          <div className="actions-row" style={{ marginTop: 8 }}>
            <span className="badge mono">{item.code}</span>
            <span className="badge">{item.sourceType}</span>
            {updatedLabel && (
              <span className="badge">
                <Clock size={12} /> 更新于 {updatedLabel}
              </span>
            )}
          </div>
          {admin && item.sourcePath && (
            <p className="page-subtitle" style={{ marginTop: 6 }}>
              来源路径：<code>{item.sourcePath}</code>
            </p>
          )}
        </div>
        <div className="actions-row" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" onClick={handleDownload}>
            <Download size={15} /> 下载 SKILL.md
          </button>
          <button type="button" className="btn" onClick={handleCopy}>
            <Copy size={15} /> 复制全文
          </button>
          {admin && (
            <>
              <button type="button" className="btn" onClick={handleToggleVisibility}>
                {pub ? <><Lock size={14} /> 设为仅内部</> : <><Globe size={14} /> 设为公开共享</>}
              </button>
              <button type="button" className="btn" onClick={() => setEditOpen(true)}>
                <Pencil size={15} /> 编辑
              </button>
              {!item.builtin && (
                <button type="button" className="btn btn-danger" onClick={handleDelete}>
                  <Trash2 size={15} /> 删除
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <FileText size={16} color="var(--primary)" />
        <strong>SKILL.md 在线预览</strong>
      </div>
      <MarkdownPreview
        fileName={`${item.code}.md`}
        content={item.contentMd}
        maxHeight={720}
        frontmatter
      />

      {admin && (
        <SkillFormModal
          open={editOpen}
          editing={item}
          onClose={() => setEditOpen(false)}
          onSaved={(saved) => {
            setItem(saved);
            setEditOpen(false);
          }}
        />
      )}
    </div>
  );
}
