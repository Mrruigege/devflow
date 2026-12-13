import React, { useEffect, useState } from 'react';
import { Eye, Pencil } from 'lucide-react';
import { apiRequest } from '../api/client';
import { DEFAULT_SKILL_CONTENT, type SkillItem } from '../api/skill';
import { MarkdownPreview } from './MarkdownPreview';
import { ModalDialog } from './ModalDialog';
import { useToast } from './ToastProvider';

interface SkillFormModalProps {
  open: boolean;
  editing: SkillItem | null;
  onClose: () => void;
  onSaved: (saved: SkillItem, created: boolean) => void;
}

export function SkillFormModal({ open, editing, onClose, onSaved }: SkillFormModalProps) {
  const { notify } = useToast();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [contentMd, setContentMd] = useState(DEFAULT_SKILL_CONTENT);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPreview(false);
    if (editing) {
      setCode(editing.code);
      setName(editing.name);
      setDescription(editing.description || '');
      setContentMd(editing.contentMd);
    } else {
      setCode('');
      setName('');
      setDescription('');
      setContentMd(DEFAULT_SKILL_CONTENT);
    }
  }, [open, editing]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const body = JSON.stringify({
        code,
        name,
        description,
        contentMd,
        sourceType: editing?.sourceType ?? 'INLINE',
        enabled: editing ? editing.enabled : true,
      });
      const saved = editing
        ? await apiRequest<SkillItem>(`/api/skills/${editing.id}`, { method: 'PUT', body })
        : await apiRequest<SkillItem>('/api/skills', { method: 'POST', body });
      notify('Skill 已保存', 'success');
      onSaved(saved, !editing);
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error');
    }
  };

  return (
    <ModalDialog
      open={open}
      size="xl"
      title={editing ? `编辑 Skill：${editing.name}` : '新建 Skill'}
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={handleSave}>
        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="skill-code">Skill 编码</label>
            <input
              id="skill-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              disabled={!!editing}
              required
              placeholder="例如: java-code-review"
            />
          </div>
          <div className="field">
            <label htmlFor="skill-name">显示名称</label>
            <input
              id="skill-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              placeholder="例如: Java 代码审查规范"
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="skill-desc">简介</label>
          <input
            id="skill-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="field">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <label htmlFor="skill-md">SKILL.md 内容</label>
            <div className="pill-tabs" style={{ padding: 2 }}>
              <button
                type="button"
                className={`pill-tab ${preview ? '' : 'active'}`}
                style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                onClick={() => setPreview(false)}
              >
                <Pencil size={12} /> 编辑
              </button>
              <button
                type="button"
                className={`pill-tab ${preview ? 'active' : ''}`}
                style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                onClick={() => setPreview(true)}
              >
                <Eye size={12} /> 实时预览
              </button>
            </div>
          </div>
          {preview ? (
            <MarkdownPreview fileName={`${code || 'skill'}.md`} content={contentMd} maxHeight={360} frontmatter />
          ) : (
            <textarea
              id="skill-md"
              value={contentMd}
              onChange={(e) => setContentMd(e.target.value)}
              required
              rows={12}
            />
          )}
        </div>
        <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="btn btn-primary">保存 Skill</button>
        </div>
      </form>
    </ModalDialog>
  );
}
