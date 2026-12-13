import React, { useEffect, useState } from 'react';
import { FileUp, Search } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { OpenApiApplyResult, OpenApiCandidate, OpenApiPreviewResult } from '../api/mcp';
import { ModalDialog } from './ModalDialog';
import { useToast } from './ToastProvider';

interface OpenApiImportModalProps {
  open: boolean;
  serverId: number;
  onClose: () => void;
  onImported: () => void;
}

export function OpenApiImportModal({ open, serverId, onClose, onImported }: OpenApiImportModalProps) {
  const { notify } = useToast();
  const [inputMode, setInputMode] = useState<'json' | 'url'>('json');
  const [specJson, setSpecJson] = useState('');
  const [specUrl, setSpecUrl] = useState('');
  const [parsing, setParsing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<OpenApiPreviewResult | null>(null);
  const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set());
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [keyword, setKeyword] = useState('');

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setSelectedNames(new Set());
    setKeyword('');
    setOverwriteExisting(false);
  }, [open]);

  const handleParse = async () => {
    setParsing(true);
    try {
      const res = await apiRequest<OpenApiPreviewResult>(
        `/api/mcps/${serverId}/custom-tools/import-openapi/preview`,
        {
          method: 'POST',
          body: JSON.stringify({
            specJson: inputMode === 'json' ? specJson : null,
            specUrl: inputMode === 'url' ? specUrl : null,
          }),
        },
      );
      setPreview(res);
      setSelectedNames(new Set(res.tools.map((t) => t.toolName)));
      if (res.tools.length === 0) {
        notify('文档中未解析到可导入的 HTTP 接口', 'info');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '解析 OpenAPI 失败', 'error');
    } finally {
      setParsing(false);
    }
  };

  const toggleItem = (name: string) => {
    setSelectedNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const filteredTools: OpenApiCandidate[] = (preview?.tools ?? []).filter((t) => {
    if (!keyword.trim()) return true;
    const kw = keyword.trim().toLowerCase();
    return (
      t.toolName.toLowerCase().includes(kw) ||
      t.pathTemplate.toLowerCase().includes(kw) ||
      t.description.toLowerCase().includes(kw) ||
      (t.tag || '').toLowerCase().includes(kw)
    );
  });

  const toggleAllVisible = () => {
    const visibleNames = filteredTools.map((t) => t.toolName);
    const allChecked = visibleNames.every((n) => selectedNames.has(n));
    setSelectedNames((prev) => {
      const next = new Set(prev);
      visibleNames.forEach((n) => {
        if (allChecked) next.delete(n);
        else next.add(n);
      });
      return next;
    });
  };

  const handleApply = async () => {
    if (!preview) return;
    const chosen = preview.tools.filter((t) => selectedNames.has(t.toolName));
    if (chosen.length === 0) {
      notify('请至少勾选一个要导入的接口', 'info');
      return;
    }
    setApplying(true);
    try {
      const res = await apiRequest<OpenApiApplyResult>(
        `/api/mcps/${serverId}/custom-tools/import-openapi/apply`,
        {
          method: 'POST',
          body: JSON.stringify({
            overwriteExisting,
            tools: chosen.map((t) => ({
              toolName: t.toolName,
              description: t.description,
              inputSchemaJson: t.inputSchemaJson,
              httpMethod: t.httpMethod,
              pathTemplate: t.pathTemplate,
              queryTemplateJson: t.queryTemplateJson || null,
              headersTemplateJson: t.headersTemplateJson || null,
              bodyTemplate: t.bodyTemplate || null,
              responseExtractPath: null,
              timeoutMs: 10000,
              enabled: true,
            })),
          }),
        },
      );
      const summary = `导入完成：新增 ${res.imported} 个，更新 ${res.updated} 个，跳过 ${res.skipped} 个`;
      notify(res.errors.length > 0 ? `${summary}（${res.errors.length} 个失败）` : summary, res.errors.length > 0 ? 'info' : 'success');
      onImported();
    } catch (e) {
      notify(e instanceof Error ? e.message : '导入失败', 'error');
    } finally {
      setApplying(false);
    }
  };

  return (
    <ModalDialog open={open} title="从 OpenAPI / Swagger 一键导入工具" onClose={onClose}>
      <div className="form-stack">
        <div className="pill-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === 'json'}
            className={`pill-tab ${inputMode === 'json' ? 'active' : ''}`}
            onClick={() => setInputMode('json')}
          >
            粘贴 OpenAPI / Swagger JSON
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === 'url'}
            className={`pill-tab ${inputMode === 'url' ? 'active' : ''}`}
            onClick={() => setInputMode('url')}
          >
            通过 Spec URL 拉取
          </button>
        </div>

        {inputMode === 'json' ? (
          <div className="field">
            <label htmlFor="openapi-json">OpenAPI 3.x / Swagger 2.0 JSON 内容</label>
            <textarea
              id="openapi-json"
              className="mono"
              rows={6}
              value={specJson}
              onChange={(e) => setSpecJson(e.target.value)}
              placeholder='粘贴 /v3/api-docs 或 swagger.json 内容…'
            />
          </div>
        ) : (
          <div className="field">
            <label htmlFor="openapi-url">OpenAPI JSON 地址</label>
            <input
              id="openapi-url"
              value={specUrl}
              onChange={(e) => setSpecUrl(e.target.value)}
              placeholder="例如: http://127.0.0.1:8081/v3/api-docs"
            />
          </div>
        )}

        <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleParse} disabled={parsing}>
            <FileUp size={14} /> {parsing ? '解析中…' : '解析并预览接口'}
          </button>
        </div>

        {preview && (
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }} className="form-stack">
            <div className="actions-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div>
                <strong>{preview.specTitle}</strong>
                {preview.specVersion && <span className="badge" style={{ marginLeft: 8 }}>v{preview.specVersion}</span>}
                <span className="badge badge-blue" style={{ marginLeft: 8 }}>
                  已选 {selectedNames.size} / {preview.tools.length}
                </span>
              </div>
              <button type="button" className="btn btn-sm" onClick={toggleAllVisible}>
                全选 / 反选当前列表
              </button>
            </div>

            {preview.suggestedBaseUrl && (
              <p className="page-subtitle" style={{ margin: 0 }}>
                文档声明的 Base URL：<code>{preview.suggestedBaseUrl}</code>
              </p>
            )}

            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }} />
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="按工具名、路径、标签或描述筛选…"
                style={{ paddingLeft: 32, width: '100%' }}
              />
            </div>

            <div style={{ maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {filteredTools.map((t) => {
                const checked = selectedNames.has(t.toolName);
                return (
                  <label
                    key={t.toolName}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 10,
                      padding: '8px 10px',
                      border: `1px solid ${checked ? 'var(--primary)' : 'var(--border)'}`,
                      borderRadius: 8,
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleItem(t.toolName)}
                      style={{ marginTop: 3 }}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="badge badge-blue mono">{t.httpMethod}</span>
                        <strong className="mono" style={{ fontSize: '0.84rem' }}>{t.toolName}</strong>
                        <code style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{t.pathTemplate}</code>
                        {t.tag && <span className="badge">{t.tag}</span>}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 3 }}>
                        {t.description}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.85rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={overwriteExisting}
                onChange={(e) => setOverwriteExisting(e.target.checked)}
              />
              若存在同名工具则覆盖更新（默认跳过）
            </label>

            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={onClose}>取消</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleApply}
                disabled={applying || selectedNames.size === 0}
              >
                {applying ? '导入中…' : `一键导入 (${selectedNames.size})`}
              </button>
            </div>
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
