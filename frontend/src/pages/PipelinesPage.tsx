import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Pencil, Plus, Sparkles, Trash2, Workflow } from 'lucide-react';
import { apiRequest, getCached, isAdmin, setCached } from '../api/client';
import { ModalDialog } from '../components/ModalDialog';
import { BotRef, PipelineFlowGraph, StageNodeData, UserRef } from '../components/PipelineFlowGraph';
import { useToast } from '../components/ToastProvider';
import { PIPELINE_PRESETS, PipelinePresetTemplate } from '../data/presets';

interface PipelineItem {
  id: number;
  code: string;
  name: string;
  description: string;
  defaultTemplate: boolean;
  stages: StageNodeData[];
}

function generatePipelineCode(base?: string, existingCodes: string[] = []): string {
  const slug = (base || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const candidate = slug || `flow-${Date.now().toString(36)}`;
  if (!existingCodes.includes(candidate)) {
    return candidate;
  }
  return `${candidate}-${Date.now().toString(36).slice(-4)}`;
}

export function PipelinesPage() {
  const navigate = useNavigate();
  const { pipelineId } = useParams<{ pipelineId: string }>();
  const { notify, confirm } = useToast();
  const admin = isAdmin();
  const [pipelines, setPipelines] = useState<PipelineItem[]>(() => getCached<PipelineItem[]>('pipelines:list') ?? []);
  const [bots, setBots] = useState<BotRef[]>(() => getCached<BotRef[]>('pipelines:bots') ?? []);
  const [users, setUsers] = useState<UserRef[]>([]);

  const [pipeEditorOpen, setPipeEditorOpen] = useState(false);
  const [editingPipe, setEditingPipe] = useState<PipelineItem | null>(null);
  const [tCode, setTCode] = useState('');
  const [tName, setTName] = useState('');
  const [tDesc, setTDesc] = useState('');
  const [tDefault, setTDefault] = useState(false);
  const [stages, setStages] = useState<StageNodeData[]>([]);

  const load = async () => {
    try {
      const [t, b, u] = await Promise.all([
        apiRequest<PipelineItem[]>('/api/pipelines'),
        apiRequest<BotRef[]>('/api/bots'),
        apiRequest<UserRef[]>('/api/auth/users/options').catch(() => [] as UserRef[]),
      ]);
      setCached('pipelines:list', t);
      setCached('pipelines:bots', b);
      setPipelines(t);
      setBots(b);
      setUsers(u);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载流程模板失败', 'error');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreatePipeline = () => {
    setEditingPipe(null);
    setTCode(generatePipelineCode('flow', pipelines.map((p) => p.code)));
    setTName('');
    setTDesc('');
    setTDefault(pipelines.length === 0);
    setStages([]);
    setPipeEditorOpen(true);
  };

  const openEditPipeline = (pipe: PipelineItem) => {
    setEditingPipe(pipe);
    setTCode(pipe.code);
    setTName(pipe.name);
    setTDesc(pipe.description || '');
    setTDefault(pipe.defaultTemplate);
    setStages(pipe.stages.map((s, idx) => ({ ...s, stageOrder: idx + 1 })));
    setPipeEditorOpen(true);
  };

  const applyPipelinePreset = (preset: PipelinePresetTemplate) => {
    const pickBotId = (preferredKeys: string[]) => {
      for (const k of preferredKeys) {
        const found = bots.find((b) => b.roleKey.toLowerCase() === k.toLowerCase());
        if (found) return found.id;
      }
      return bots[0]?.id || 0;
    };

    if (!editingPipe) {
      setTCode(generatePipelineCode(preset.code, pipelines.map((p) => p.code)));
    }
    setTName(preset.name);
    setTDesc(preset.description);
    setStages(
      preset.stages.map((s, i) => ({
        stageOrder: i + 1,
        stageKey: s.stageKey,
        name: s.name,
        botRoleId: pickBotId(s.preferredRoleKeys),
        promptTemplate: s.promptTemplate,
        requireApproval: s.requireApproval,
        rejectTargetStageKey: s.rejectTargetStageKey,
        timeoutMinutes: s.timeoutMinutes,
      }))
    );
    notify(`已载入「${preset.name}」，自动匹配现有角色机器人`, 'info');
  };

  const savePipeline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (stages.length === 0) {
      notify('请至少添加一个流程阶段节点（可点击上方预设模板一键生成）', 'error');
      return;
    }
    if (stages.some((s) => !s.botRoleId)) {
      notify('请为每个阶段节点选择执行角色机器人', 'error');
      return;
    }
    try {
      const finalCode = editingPipe
        ? editingPipe.code
        : tCode.trim() || generatePipelineCode('flow', pipelines.map((p) => p.code));
      const body = JSON.stringify({
        code: finalCode,
        name: tName.trim(),
        description: tDesc.trim(),
        defaultTemplate: tDefault,
        stages,
      });
      if (editingPipe) {
        await apiRequest(`/api/pipelines/${editingPipe.id}`, { method: 'PUT', body });
      } else {
        await apiRequest('/api/pipelines', { method: 'POST', body });
      }
      setPipeEditorOpen(false);
      notify('流程模板已保存', 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存流程模板失败', 'error');
    }
  };

  const activeDetailPipe = pipelineId
    ? pipelines.find((p) => String(p.id) === pipelineId) || null
    : null;

  return (
    <div>
      {pipelineId ? (
        <div className="form-stack">
          <div>
            <Link to="/pipelines" className="btn btn-sm" style={{ textDecoration: 'none' }}>
              <ArrowLeft size={14} /> 返回流程模板
            </Link>
          </div>
          {!activeDetailPipe ? (
            <div className="card" style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
              正在加载流程模板详情...
            </div>
          ) : (
            <>
              <div className="page-header" style={{ marginBottom: 4 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <Workflow size={20} color="var(--primary)" />
                    <h1 style={{ margin: 0 }}>{activeDetailPipe.name}</h1>
                    {activeDetailPipe.defaultTemplate && <span className="badge badge-blue">默认推荐</span>}
                    <span className="badge">{activeDetailPipe.stages.length} 个阶段</span>
                  </div>
                  <p className="page-subtitle" style={{ marginTop: 6 }}>
                    {activeDetailPipe.description || '点击下方任意阶段节点，查看该步骤的负责机器人、审批策略与 Prompt 指令。'}
                  </p>
                </div>
                {admin && (
                  <button type="button" className="btn btn-primary" onClick={() => openEditPipeline(activeDetailPipe)}>
                    <Pencil size={15} /> 编辑流程图
                  </button>
                )}
              </div>

              <PipelineFlowGraph stages={activeDetailPipe.stages} bots={bots} users={users} editable={false} />
            </>
          )}
        </div>
      ) : (
        <>
          <div className="page-header">
            <div>
              <h1>流程模板</h1>
              <p className="page-subtitle">定义多角色协作的研发流水线与审批卡点，发起需求时一键选用</p>
            </div>
            {admin && (
              <button type="button" className="btn btn-primary" onClick={openCreatePipeline}>
                <Plus size={16} /> 新建流程模板
              </button>
            )}
          </div>

          {pipelines.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 48 }}>
              <Workflow size={38} color="var(--primary)" style={{ marginBottom: 12 }} />
              <h3 style={{ margin: '0 0 8px' }}>还没有流程模板</h3>
              <p className="page-subtitle" style={{ marginBottom: 18 }}>
                点击新建即可一键套用「标准全流程研发」或「紧急 Bug 快速修复」内置模板。
              </p>
              {admin && (
                <button type="button" className="btn btn-primary" onClick={openCreatePipeline}>
                  <Plus size={16} /> 创建第一个流程模板
                </button>
              )}
            </div>
          ) : (
            <div className="card-grid">
              {pipelines.map((pipe) => (
                <article
                  key={pipe.id}
                  className="bot-card"
                  role="button"
                  tabIndex={0}
                  style={{ cursor: 'pointer' }}
                  onClick={() => navigate(`/pipelines/${pipe.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(`/pipelines/${pipe.id}`);
                    }
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <div
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 8,
                          background: 'var(--surface-muted)',
                          border: '1px solid var(--border)',
                          color: 'var(--primary)',
                          display: 'grid',
                          placeItems: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <Workflow size={17} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '0.98rem' }}>{pipe.name}</strong>
                          {pipe.defaultTemplate && <span className="badge badge-blue">默认</span>}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: 1 }}>
                          共 {pipe.stages.length} 个阶段 · {pipe.stages.filter((s) => s.requireApproval).length} 个审批卡点
                        </div>
                      </div>
                    </div>
                  </div>

                  <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                    {pipe.description || '点击查看可视化节点连线、驳回回退路径与各阶段指令'}
                  </p>

                  {/* Clean Monochromatic Step Chain (Zero Rainbow Clutter) */}
                  <div className="pipe-step-chain">
                    {pipe.stages.map((s, idx) => (
                      <React.Fragment key={s.stageKey}>
                        <span
                          className="pipe-step-node"
                          title={s.requireApproval ? `${s.name}（含人工审批卡点）` : s.name}
                        >
                          <span className="pipe-step-num">{String(idx + 1).padStart(2, '0')}</span>
                          <span>{s.name}</span>
                          {s.requireApproval && <span className="pipe-step-gate-dot" title="需人工审批" />}
                        </span>
                        {idx < pipe.stages.length - 1 && (
                          <span style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>→</span>
                        )}
                      </React.Fragment>
                    ))}
                  </div>

                  <div
                    className="card-enter-footer"
                    onClick={(e) => {
                      if (admin) e.stopPropagation();
                    }}
                  >
                    {admin ? (
                      <>
                        <div className="actions-row" style={{ gap: 6 }}>
                          <button type="button" className="btn btn-sm" onClick={() => openEditPipeline(pipe)}>
                            <Pencil size={13} /> 编辑
                          </button>
                          <button
                            type="button"
                            className="btn-icon-ghost"
                            title="删除流程模板"
                            aria-label={`删除 ${pipe.name}`}
                            onClick={async () => {
                              const ok = await confirm({
                                title: '删除流程模板',
                                message: `确认删除流程模板「${pipe.name}」吗？`,
                                confirmLabel: '确认删除',
                                danger: true,
                              });
                              if (!ok) return;
                              await apiRequest(`/api/pipelines/${pipe.id}`, { method: 'DELETE' });
                              notify('流程模板已删除', 'success');
                              await load();
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                        <span
                          className="catalog-card-cta"
                          onClick={() => navigate(`/pipelines/${pipe.id}`)}
                          style={{ cursor: 'pointer' }}
                        >
                          查看连图 <ArrowRight size={13} />
                        </span>
                      </>
                    ) : (
                      <>
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                          橙点代表需人工确认的卡点
                        </span>
                        <span className="catalog-card-cta">
                          查看流程图 <ArrowRight size={13} />
                        </span>
                      </>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      <ModalDialog
        open={pipeEditorOpen}
        size="xl"
        title={editingPipe ? `编辑流程模板 · ${editingPipe.name}` : '新建流程模板'}
        onClose={() => setPipeEditorOpen(false)}
      >
        <form className="form-stack" onSubmit={savePipeline}>
          <div className="card" style={{ padding: 14, background: 'var(--surface-muted)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, fontSize: '0.83rem', fontWeight: 600 }}>
              <Sparkles size={14} color="var(--primary)" />
              一键套用推荐预设（自动匹配角色机器人）：
            </div>
            <div className="preset-grid">
              {PIPELINE_PRESETS.map((p) => (
                <button key={p.code} type="button" className="preset-chip" onClick={() => applyPipelinePreset(p)}>
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="t-name">模板名称</label>
              <input
                id="t-name"
                value={tName}
                onChange={(e) => setTName(e.target.value)}
                required
                placeholder="例如：标准全流程研发"
              />
            </div>
            <div className="field">
              <label htmlFor="t-desc">适用场景说明（选填）</label>
              <input
                id="t-desc"
                value={tDesc}
                onChange={(e) => setTDesc(e.target.value)}
                placeholder="例如：适用于常规业务需求开发与自动化部署"
              />
            </div>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500, fontSize: '0.84rem' }}>
            <input
              type="checkbox"
              checked={tDefault}
              onChange={(e) => setTDefault(e.target.checked)}
              style={{ width: 'auto' }}
            />
            设为团队默认流水线模板（发起新需求时默认选中）
          </label>

          <div>
            <PipelineFlowGraph stages={stages} bots={bots} users={users} editable={true} onChange={setStages} />
          </div>

          <div className="actions-row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
            <button type="button" className="btn" onClick={() => setPipeEditorOpen(false)}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={stages.length === 0 || !tName.trim()}>
              保存流程模板
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
