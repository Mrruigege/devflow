import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Code2, Copy, Eye, Maximize2 } from 'lucide-react';
import { useToast } from './ToastProvider';

interface MarkdownPreviewProps {
  fileName: string;
  content: string;
  /** 设为具体像素值时启用内部滚动；默认 'none' 随页面自然展开，避免双滚动条 */
  maxHeight?: number | 'none';
  onExpand?: () => void;
  /** 识别并单独展示 YAML Front Matter（SKILL.md 等场景） */
  frontmatter?: boolean;
}

function splitFrontmatter(content: string): { meta: [string, string][]; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return { meta: [], body: content };
  const meta: [string, string][] = [];
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (key) meta.push([key, value]);
  }
  return { meta, body: content.slice(match[0].length) };
}

export function MarkdownPreview({ fileName, content, maxHeight = 'none', onExpand, frontmatter = false }: MarkdownPreviewProps) {
  const { notify } = useToast();
  const isMarkdown = /\.(md|markdown|txt)$/i.test(fileName) || !fileName.includes('.');
  const [mode, setMode] = useState<'rendered' | 'raw'>(isMarkdown ? 'rendered' : 'raw');
  const parsed = frontmatter ? splitFrontmatter(content) : { meta: [], body: content };

  const handleCopy = () => {
    navigator.clipboard.writeText(content);
    notify(`已复制 ${fileName} 全文内容`, 'success');
  };

  return (
    <div className="md-preview-shell">
      <div className="md-preview-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="mono" style={{ fontWeight: 700, fontSize: '0.84rem' }}>{fileName}</span>
          <span className="badge">{Math.max(1, Math.round(content.length / 1024))} KB</span>
        </div>
        <div className="actions-row">
          {isMarkdown && (
            <div className="pill-tabs" style={{ padding: 2 }}>
              <button
                type="button"
                className={`pill-tab ${mode === 'rendered' ? 'active' : ''}`}
                style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                onClick={() => setMode('rendered')}
              >
                <Eye size={12} /> 渲染预览
              </button>
              <button
                type="button"
                className={`pill-tab ${mode === 'raw' ? 'active' : ''}`}
                style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                onClick={() => setMode('raw')}
              >
                <Code2 size={12} /> 源码
              </button>
            </div>
          )}
          <button type="button" className="btn btn-sm" onClick={handleCopy}>
            <Copy size={12} /> 复制
          </button>
          {onExpand && (
            <button type="button" className="btn btn-sm btn-primary" onClick={onExpand}>
              <Maximize2 size={12} /> 全屏阅读
            </button>
          )}
        </div>
      </div>

      {mode === 'rendered' ? (
        <>
          {parsed.meta.length > 0 && (
            <div className="md-frontmatter">
              {parsed.meta.map(([key, value]) => (
                <span key={key} className="badge">
                  <span className="mono" style={{ opacity: 0.7 }}>{key}</span> {value || '—'}
                </span>
              ))}
            </div>
          )}
          <div
            className="markdown-body"
            style={maxHeight === 'none' ? { maxHeight: 'none', overflowY: 'visible' } : { maxHeight, overflowY: 'auto' }}
          >
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{parsed.body}</ReactMarkdown>
          </div>
        </>
      ) : (
        <pre
          className="code-viewer"
          style={
            maxHeight === 'none'
              ? { margin: 0, maxHeight: 'none', overflowY: 'visible', borderRadius: '0 0 var(--radius) var(--radius)' }
              : { margin: 0, maxHeight, borderRadius: '0 0 var(--radius) var(--radius)' }
          }
        >
          {content}
        </pre>
      )}
    </div>
  );
}
