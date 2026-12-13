import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, FolderGit2, Sparkles, Users } from 'lucide-react';
import { apiRequest, getCached, getUsername, isAdmin, setCached } from '../api/client';
import { ModalDialog } from './ModalDialog';
import { useToast } from './ToastProvider';

interface ProjectOption {
  id: number;
  name: string;
  baseBranch?: string;
  accessible?: boolean;
}

interface StageInfo {
  stageKey: string;
  name: string;
  stageOrder?: number;
  ownerUserId?: number | null;
  requireApproval?: boolean;
}

interface PipelineOption {
  id: number;
  code: string;
  name: string;
  defaultTemplate?: boolean;
  stages: StageInfo[];
}

interface UserOption {
  id: number;
  username: string;
  displayName: string;
  feishuBound?: boolean;
}

interface CreatedRunResponse {
  id: number;
  runCode: string;
  projectId: number;
}

interface CreateRequirementModalProps {
  open: boolean;
  onClose: () => void;
  fixedProjectId?: number;
  fixedProjectName?: string;
  onCreated?: (run: CreatedRunResponse) => void;
}

const QUICK_TEMPLATES: Array<{ label: string; titleHint: string; body: string }> = [
  {
    label: '新功能开发',
    titleHint: '新增',
    body: '【业务目标】\n希望解决什么场景或提供什么新能力：\n\n【核心功能与交互】\n1. \n2. \n\n【验收标准】\n- 接口/页面正常可用，核心边界用例通过',
  },
  {
    label: '问题修复',
    titleHint: '修复',
    body: '【问题现象】\n在什么操作或页面下出现异常/报错：\n\n【预期正确行为】\n修复后应当达到的效果：\n\n【补充线索】\n相关接口、日志或复现步骤（选填）：',
  },
  {
    label: '体验与性能优化',
    titleHint: '优化',
    body: '【当前痛点】\n目前耗时较慢或交互繁琐的地方：\n\n【优化目标】\n期望优化后的交互体验或性能指标：',
  },
];

export function CreateRequirementModal({
  open,
  onClose,
  fixedProjectId,
  fixedProjectName,
  onCreated,
}: CreateRequirementModalProps) {
  const navigate = useNavigate();
  const { notify } = useToast();
  const admin = isAdmin();

  const [projects, setProjects] = useState<ProjectOption[]>(() => getCached<ProjectOption[]>('projects:list') ?? []);
  const [pipelines, setPipelines] = useState<PipelineOption[]>(() => getCached<PipelineOption[]>('req:pipelines') ?? []);
  const [userOptions, setUserOptions] = useState<UserOption[]>([]);

  const [projectId, setProjectId] = useState<number>(fixedProjectId || 0);
  const [templateId, setTemplateId] = useState<number>(0);
  const [ownerUserId, setOwnerUserId] = useState<number>(0);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [stageOwners, setStageOwners] = useState<Record<string, number>>({});
  const [showAdvancedOwners, setShowAdvancedOwners] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const accessibleProjects = useMemo(
    () => projects.filter((p) => admin || p.accessible !== false),
    [projects, admin]
  );

  useEffect(() => {
    if (!open) return;
    setShowAdvancedOwners(false);

    Promise.all([
      apiRequest<ProjectOption[]>('/api/projects'),
      apiRequest<PipelineOption[]>('/api/pipelines'),
      apiRequest<UserOption[]>('/api/auth/users/options').catch(() => [] as UserOption[]),
    ])
      .then(([pList, tList, uList]) => {
        setCached('projects:list', pList);
        setCached('req:pipelines', tList);
        setProjects(pList);
        setPipelines(tList);
        setUserOptions(uList);

        const me = uList.find((u) => u.username === getUsername());
        if (me) {
          setOwnerUserId(me.id);
        }

        const avail = pList.filter((p) => admin || p.accessible !== false);
        if (fixedProjectId) {
          setProjectId(fixedProjectId);
        } else if (avail.length > 0) {
          setProjectId((prev) => (prev && avail.some((x) => x.id === prev) ? prev : avail[0].id));
        }

        if (tList.length > 0) {
          const prefId = Number(localStorage.getItem('devflow_default_template_id') || 0);
          const preferred =
            (prefId ? tList.find((item) => item.id === prefId) : null) ||
            tList.find((item) => item.defaultTemplate) ||
            tList[0];
          setTemplateId((prev) => (prev && tList.some((x) => x.id === prev) ? prev : preferred.id));
        }
      })
      .catch(() => {});
  }, [open, fixedProjectId, admin]);

  const chosenPipe = useMemo(
    () => pipelines.find((p) => p.id === templateId) || null,
    [pipelines, templateId]
  );

  const meUser = useMemo(
    () => userOptions.find((u) => u.id === ownerUserId) || userOptions.find((u) => u.username === getUsername()),
    [userOptions, ownerUserId]
  );

  const customOwnerCount = Object.values(stageOwners).filter((v) => v > 0).length;

  const applyQuickTemplate = (tpl: (typeof QUICK_TEMPLATES)[number]) => {
    if (!description.trim()) {
      setDescription(tpl.body);
    } else {
      setDescription((prev) => `${prev.trim()}\n\n${tpl.body}`);
    }
    if (!title.trim()) {
      setTitle(`${tpl.titleHint}：`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetPid = fixedProjectId || projectId;
    if (!targetPid) {
      notify('请先选择一个研发项目', 'error');
      return;
    }
    if (!templateId) {
      notify('请选择执行的流水线模板', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const cleanStageOwners: Record<string, number> = {};
      Object.entries(stageOwners).forEach(([k, v]) => {
        if (v && v > 0) cleanStageOwners[k] = v;
      });
      const created = await apiRequest<CreatedRunResponse>('/api/requirements', {
        method: 'POST',
        body: JSON.stringify({
          projectId: targetPid,
          templateId,
          title: title.trim(),
          description: description.trim(),
          ownerUserId: ownerUserId || null,
          stageOwners: Object.keys(cleanStageOwners).length > 0 ? cleanStageOwners : null,
        }),
      });

      setTitle('');
      setDescription('');
      setStageOwners({});
      onClose();
      notify('需求已创建，确认后即可一键拉起飞书协作群', 'success');

      if (onCreated) {
        onCreated(created);
      }
      if (created?.runCode && created?.projectId) {
        navigate(`/projects/${created.projectId}/runs/${created.runCode}`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建需求失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      size="md"
      title={fixedProjectName ? `发起新需求 · ${fixedProjectName}` : '发起新需求'}
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={handleSubmit}>
        {!fixedProjectId && (
          <div className="field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="quick-req-proj">所属研发项目</label>
              {accessibleProjects.length === 0 && (
                <Link to="/projects" style={{ fontSize: '0.76rem', color: 'var(--primary)' }} onClick={onClose}>
                  去创建项目 →
                </Link>
              )}
            </div>
            <select
              id="quick-req-proj"
              value={projectId}
              onChange={(e) => setProjectId(Number(e.target.value))}
              required
            >
              {accessibleProjects.length === 0 ? (
                <option value={0}>暂无可用项目</option>
              ) : (
                accessibleProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>
          </div>
        )}

        {fixedProjectId && fixedProjectName && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            <FolderGit2 size={14} color="var(--primary)" />
            <span>目标项目：</span>
            <strong style={{ color: 'var(--text)' }}>{fixedProjectName}</strong>
          </div>
        )}

        <div className="field">
          <label htmlFor="quick-req-title">需求标题</label>
          <input
            id="quick-req-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            placeholder="一句话说清要做什么，例如：支持审批记录导出 Excel"
          />
        </div>

        <div className="field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label htmlFor="quick-req-desc">需求说明</label>
            <div className="template-pill-bar">
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>一键填入结构：</span>
              {QUICK_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  className="template-quick-pill"
                  onClick={() => applyQuickTemplate(tpl)}
                >
                  <Sparkles size={11} /> {tpl.label}
                </button>
              ))}
            </div>
          </div>
          <textarea
            id="quick-req-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={5}
            placeholder="简述背景、期望功能或验收要点，AI 团队将据此自动拆解方案与编码..."
          />
        </div>

        <div className="field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label htmlFor="quick-req-pipe">执行流水线</label>
            {pipelines.length === 0 && (
              <Link to="/pipelines" style={{ fontSize: '0.76rem', color: 'var(--primary)' }} onClick={onClose}>
                去创建流程模板 →
              </Link>
            )}
          </div>
          <select
            id="quick-req-pipe"
            value={templateId}
            onChange={(e) => {
              setTemplateId(Number(e.target.value));
              setStageOwners({});
            }}
            required
          >
            {pipelines.length === 0 ? (
              <option value={0}>暂无流水线模板</option>
            ) : (
              pipelines.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}{t.defaultTemplate ? '（默认推荐）' : ''}
                </option>
              ))
            )}
          </select>

          {chosenPipe && chosenPipe.stages.length > 0 && (
            <div className="pipe-step-chain" style={{ marginTop: 4 }}>
              {chosenPipe.stages.map((st, idx) => (
                <React.Fragment key={st.stageKey}>
                  <span className="pipe-step-node">
                    <span className="pipe-step-num">{idx + 1}</span>
                    <span>{st.name}</span>
                  </span>
                  {idx < chosenPipe.stages.length - 1 && (
                    <span style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>→</span>
                  )}
                </React.Fragment>
              ))}
            </div>
          )}
        </div>

        {chosenPipe && chosenPipe.stages.length > 0 && (
          <div className="progressive-section">
            <button
              type="button"
              className="progressive-toggle"
              onClick={() => setShowAdvancedOwners((v) => !v)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Users size={14} color="var(--text-secondary)" />
                <span>按阶段指定不同负责人</span>
                <span className="progressive-toggle-sub">
                  {customOwnerCount > 0
                    ? `已自定义 ${customOwnerCount} 个阶段`
                    : `默认由 ${meUser?.displayName || '创建人'} 审批确认`}
                </span>
              </span>
              {showAdvancedOwners ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {showAdvancedOwners && (
              <div className="progressive-body" style={{ gap: 8 }}>
                {chosenPipe.stages.map((st, idx) => {
                  const tplOwner = st.ownerUserId ? userOptions.find((u) => u.id === st.ownerUserId) : null;
                  const defaultLabel = tplOwner
                    ? `默认：${tplOwner.displayName}（模板预设）`
                    : `默认：${meUser?.displayName || '当前创建人'}`;
                  return (
                    <div key={st.stageKey} style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '0.82rem', fontWeight: 500, minWidth: 112 }}>
                        {idx + 1}. {st.name}
                      </span>
                      <select
                        value={stageOwners[st.stageKey] || 0}
                        onChange={(e) => {
                          const uid = Number(e.target.value);
                          setStageOwners((prev) => {
                            const next = { ...prev };
                            if (uid > 0) next[st.stageKey] = uid;
                            else delete next[st.stageKey];
                            return next;
                          });
                        }}
                        style={{ flex: 1, fontSize: '0.82rem', padding: '5px 8px' }}
                      >
                        <option value={0}>{defaultLabel}</option>
                        {userOptions.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.displayName}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="actions-row" style={{ justifyContent: 'flex-end', paddingTop: 4 }}>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting || !title.trim() || !(fixedProjectId || projectId) || !templateId}
          >
            {submitting ? '正在创建...' : '创建需求并进入详情'}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
