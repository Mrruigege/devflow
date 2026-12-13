import React, { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Brain, Check, CheckCircle2, ChevronDown, ChevronUp, ClipboardList, Clock, ExternalLink, FileText, FolderGit2, GitBranch, Kanban, Layers, List as ListIcon, MessageSquare, MessageSquarePlus, Pencil, Play, Plus, RotateCcw, Search, Server, Settings2, Sparkles, StopCircle, Tag, Users, X, XCircle } from 'lucide-react';
import { apiRequest, getCached, isAdmin, setCached } from '../api/client';
import { CreateRequirementModal } from '../components/CreateRequirementModal';
import { MarkdownPreview } from '../components/MarkdownPreview';
import { ModalDialog } from '../components/ModalDialog';
import { BotRef, PipelineFlowGraph, StageNodeData } from '../components/PipelineFlowGraph';
import { ProjectMemoryPanel } from '../components/ProjectMemoryPanel';
import { ProjectSettingsPanel, FullProjectItem } from '../components/ProjectSettingsPanel';
import { RequirementGroupChatDrawer } from '../components/RequirementGroupChatDrawer';
import { RequirementKanbanBoard } from '../components/RequirementKanbanBoard';
import { RequirementScmStatusBar } from '../components/RequirementScmStatusBar';
import { ResponsiveTable } from '../components/ResponsiveTable';
import { useToast } from '../components/ToastProvider';

interface RequirementRun {
  id: number;
  runCode: string;
  projectId: number;
  templateId: number;
  title: string;
  description: string;
  status: string;
  currentStageKey: string;
  feishuChatId: string;
  gitBranch: string;
  worktreePath: string;
  createdBy: string;
  ownerUserId?: number | null;
  stageOwnersJson?: string | null;
}

interface WorktreeEntry {
  repoId?: number | null;
  repoName: string;
  repoRole: string;
  repoPath: string;
  gitRemoteUrl?: string;
  baseBranch: string;
  branch: string;
  worktreePath: string;
  primaryRepo?: boolean;
}

interface DeliveryRepoItem {
  repoName: string;
  repoRole?: string;
  branch: string;
  baseBranch?: string;
  status: string;
  pushed?: boolean;
  prUrl?: string;
  prError?: string;
  tagName?: string;
  error?: string;
  message?: string;
  gitAccountLabel?: string;
}

interface DeliveryResult {
  deliveredAt?: string;
  deliveredBy?: string;
  tagName?: string;
  totalRepos?: number;
  successRepos?: number;
  repositories?: DeliveryRepoItem[];
}

interface MemoryCandidate {
  id: string;
  category: string;
  title: string;
  content: string;
  origin?: string;
  adopted?: boolean;
  adoptedMemoryId?: number;
}

interface ResolvedStageOwner {
  source: 'RUN_OVERRIDE' | 'TEMPLATE_DEFAULT' | 'CREATOR_FALLBACK' | string;
  overrideUserId?: number | null;
  templateOwnerUserId?: number | null;
  userId?: number;
  username?: string;
  displayName?: string;
  feishuBound?: boolean;
}

interface UserOption {
  id: number;
  username: string;
  displayName: string;
  avatarUrl?: string;
  role: string;
  feishuBound: boolean;
}

interface StageExecution {
  id: number;
  stageKey: string;
  attemptNo: number;
  status: string;
  summary: string;
  artifactsJson: string;
  reviewerComment: string;
  progressLog: string;
}

interface ArtifactFile { name: string; size: number; }
interface PipelineDef { id: number; code: string; name: string; stages: StageNodeData[]; }

function statusBadgeClass(status: string) {
  if (status === 'COMPLETED' || status === 'APPROVED') return 'badge-green';
  if (status === 'WAITING_APPROVAL' || status === 'PENDING_LAUNCH') return 'badge-orange';
  if (status === 'GROUP_READY') return 'badge-blue';
  if (status === 'FAILED' || status === 'REJECTED' || status === 'TERMINATED') return 'badge-red';
  if (status === 'SKIPPED') return '';
  return 'badge-info';
}

function statusDisplayLabel(status: string) {
  switch (status) {
    case 'PENDING_LAUNCH':
      return '待拉群';
    case 'GROUP_READY':
      return '已建群 · 待启动';
    case 'RUNNING':
      return '进行中';
    case 'WAITING_APPROVAL':
      return '待审批';
    case 'APPROVED':
      return '已通过';
    case 'COMPLETED':
      return '已完成';
    case 'TERMINATED':
      return '已终止';
    case 'FAILED':
      return '执行失败';
    case 'REJECTED':
      return '已驳回';
    default:
      return status;
  }
}

export function RequirementsPage() {
  const navigate = useNavigate();
  const { projectId: routeProjectId, runCode: routeRunCode } = useParams<{ projectId: string; runCode?: string }>();
  const currentProjectId = routeProjectId ? Number(routeProjectId) : 0;
  const { notify } = useToast();
  const [runs, setRuns] = useState<RequirementRun[]>(() => getCached<RequirementRun[]>('req:runs') ?? []);
  const [projects, setProjects] = useState<FullProjectItem[]>(() => getCached<FullProjectItem[]>('req:projects') ?? []);
  const [pipelines, setPipelines] = useState<PipelineDef[]>(() => getCached<PipelineDef[]>('req:pipelines') ?? []);
  const [bots, setBots] = useState<BotRef[]>(() => getCached<BotRef[]>('req:bots') ?? []);
  const [userOptions, setUserOptions] = useState<UserOption[]>([]);
  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ATTENTION' | 'RUNNING' | 'COMPLETED'>('ALL');
  const [viewMode, setViewMode] = useState<'list' | 'kanban'>(() => {
    const saved = localStorage.getItem('devflow_req_view_mode');
    return saved === 'kanban' ? 'kanban' : 'list';
  });
  const [projectTab, setProjectTab] = useState<'runs' | 'memories' | 'settings'>('runs');

  const [createOpen, setCreateOpen] = useState(false);
  const [editBasicOpen, setEditBasicOpen] = useState(false);
  const [editProjName, setEditProjName] = useState('');
  const [editProjDesc, setEditProjDesc] = useState('');
  const [savingBasic, setSavingBasic] = useState(false);
  const admin = isAdmin();
  const [selected, setSelected] = useState<{
    run: RequirementRun;
    executions: StageExecution[];
    artifactFiles: ArtifactFile[];
    owner?: UserOption | null;
    stageOwners?: Record<string, number>;
    resolvedStageOwners?: Record<string, ResolvedStageOwner>;
    worktrees?: WorktreeEntry[];
    deliveryResult?: DeliveryResult | null;
    memoryCandidates?: MemoryCandidate[];
  } | null>(null);
  const [updatingOwner, setUpdatingOwner] = useState(false);
  const [stageOwnersModalOpen, setStageOwnersModalOpen] = useState(false);
  const [distilling, setDistilling] = useState(false);
  const [adoptingId, setAdoptingId] = useState<string | null>(null);
  const [jenkinsBusyJob, setJenkinsBusyJob] = useState<string | null>(null);
  const [jenkinsLogModal, setJenkinsLogModal] = useState<{
    jobName: string;
    buildNumber?: number;
    result?: string;
    building?: boolean;
    url?: string;
    consoleLogTail?: string;
  } | null>(null);
  const [previewArtifact, setPreviewArtifact] = useState<{ name: string; content: string } | null>(null);
  const [loadingArtifactName, setLoadingArtifactName] = useState<string | null>(null);
  const [specExpanded, setSpecExpanded] = useState(false);
  const [fullscreenArtifact, setFullscreenArtifact] = useState(false);
  const [detailTab, setDetailTab] = useState<'spec' | 'artifacts' | 'history' | 'memories' | 'meta'>('spec');
  const [showFlowGraph, setShowFlowGraph] = useState(false);
  const [focusedStageKey, setFocusedStageKey] = useState<string>('');
  const [spotlightStageKey, setSpotlightStageKey] = useState<string>('');
  const [comment, setComment] = useState('');
  const [targetStageKey, setTargetStageKey] = useState('');
  const [launching, setLaunching] = useState(false);
  const [startingStage, setStartingStage] = useState(false);
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);
  const [chatMsgCount, setChatMsgCount] = useState(0);

  const currentProject = useMemo(
    () => projects.find((p) => p.id === currentProjectId) || null,
    [projects, currentProjectId]
  );

  const load = async () => {
    try {
      const [r, p, t, b, u] = await Promise.all([
        apiRequest<RequirementRun[]>('/api/requirements'),
        apiRequest<FullProjectItem[]>('/api/projects'),
        apiRequest<PipelineDef[]>('/api/pipelines'),
        apiRequest<BotRef[]>('/api/bots'),
        apiRequest<UserOption[]>('/api/auth/users/options').catch(() => [] as UserOption[]),
      ]);
      setCached('req:runs', r);
      setCached('req:projects', p);
      setCached('req:pipelines', t);
      setCached('req:bots', b);
      setRuns(r);
      setProjects(p);
      setPipelines(t);
      setBots(b);
      setUserOptions(u);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载失败', 'error');
    }
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (routeRunCode) {
      openDetail(routeRunCode);
    } else {
      setSelected(null);
      setPreviewArtifact(null);
    }
  }, [routeRunCode]);

  useEffect(() => {
    if (!routeRunCode || !selected) return;
    if (selected.run.status !== 'RUNNING' && selected.run.status !== 'WAITING_APPROVAL') return;
    const timer = window.setInterval(async () => {
      try {
        const data = await apiRequest<{
          run: RequirementRun;
          executions: StageExecution[];
          artifactFiles?: ArtifactFile[];
          owner?: UserOption | null;
          stageOwners?: Record<string, number>;
          resolvedStageOwners?: Record<string, ResolvedStageOwner>;
          worktrees?: WorktreeEntry[];
          deliveryResult?: DeliveryResult | null;
          memoryCandidates?: MemoryCandidate[];
        }>(`/api/requirements/${selected.run.runCode}`);
        const prevStatus = selected.run.status;
        const prevStage = selected.run.currentStageKey;
        setSelected({
          run: data.run,
          executions: data.executions,
          artifactFiles: data.artifactFiles || [],
          owner: data.owner ?? null,
          stageOwners: data.stageOwners || {},
          resolvedStageOwners: data.resolvedStageOwners || {},
          worktrees: data.worktrees || [],
          deliveryResult: data.deliveryResult ?? null,
          memoryCandidates: data.memoryCandidates || [],
        });
        if (data.run.status !== prevStatus || data.run.currentStageKey !== prevStage) {
          await load();
        }
      } catch {
        // silent poll
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [routeRunCode, selected?.run.runCode, selected?.run.status, selected?.run.currentStageKey]);

  const projectScopedRuns = useMemo(
    () => runs.filter((r) => !currentProjectId || r.projectId === currentProjectId),
    [runs, currentProjectId]
  );

  const runCounts = useMemo(() => {
    let attention = 0;
    let running = 0;
    let completed = 0;
    for (const r of projectScopedRuns) {
      if (r.status === 'PENDING_LAUNCH' || r.status === 'GROUP_READY' || r.status === 'WAITING_APPROVAL') attention += 1;
      if (r.status === 'RUNNING') running += 1;
      if (r.status === 'COMPLETED') completed += 1;
    }
    return { total: projectScopedRuns.length, attention, running, completed };
  }, [projectScopedRuns]);

  const filteredRuns = useMemo(() => {
    return projectScopedRuns.filter((r) => {
      if (statusFilter === 'ATTENTION' && !['PENDING_LAUNCH', 'GROUP_READY', 'WAITING_APPROVAL'].includes(r.status)) {
        return false;
      }
      if (statusFilter === 'RUNNING' && r.status !== 'RUNNING') return false;
      if (statusFilter === 'COMPLETED' && r.status !== 'COMPLETED') return false;
      if (keyword.trim()) {
        const q = keyword.toLowerCase();
        return r.runCode.toLowerCase().includes(q) || r.title.toLowerCase().includes(q);
      }
      return true;
    });
  }, [projectScopedRuns, statusFilter, keyword]);

  const openDetail = async (runCode: string) => {
    try {
      const data = await apiRequest<{
        run: RequirementRun;
        executions: StageExecution[];
        artifactFiles?: ArtifactFile[];
        owner?: UserOption | null;
        stageOwners?: Record<string, number>;
        resolvedStageOwners?: Record<string, ResolvedStageOwner>;
        worktrees?: WorktreeEntry[];
        deliveryResult?: DeliveryResult | null;
        memoryCandidates?: MemoryCandidate[];
      }>(`/api/requirements/${runCode}`);
      const files = data.artifactFiles || [];
      setSelected({
        run: data.run,
        executions: data.executions,
        artifactFiles: files,
        owner: data.owner ?? null,
        stageOwners: data.stageOwners || {},
        resolvedStageOwners: data.resolvedStageOwners || {},
        worktrees: data.worktrees || [],
        deliveryResult: data.deliveryResult ?? null,
        memoryCandidates: data.memoryCandidates || [],
      });
      setFocusedStageKey(data.run.currentStageKey || '');
      setSpotlightStageKey('');
      setComment('');
      setTargetStageKey('');
      setPreviewArtifact(null);
      setSpecExpanded(false);
      if (files.length > 0 && data.run.status !== 'PENDING_LAUNCH' && data.run.status !== 'GROUP_READY') {
        setDetailTab('artifacts');
      } else {
        setDetailTab(data.run.description ? 'spec' : (data.executions.length > 0 ? 'history' : 'spec'));
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '读取需求详情失败', 'error');
    }
  };

  const toggleArtifact = async (runCode: string, fileName: string, openModal = false) => {
    if (!openModal && previewArtifact?.name === fileName) {
      setPreviewArtifact(null);
      return;
    }
    if (previewArtifact?.name === fileName && openModal) {
      setFullscreenArtifact(true);
      return;
    }
    setLoadingArtifactName(fileName);
    try {
      const res = await apiRequest<{ name: string; content: string }>(
        `/api/requirements/${runCode}/artifact?name=${encodeURIComponent(fileName)}`
      );
      setPreviewArtifact(res);
      if (openModal) {
        setFullscreenArtifact(true);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '读取产物失败', 'error');
    } finally {
      setLoadingArtifactName(null);
    }
  };

  const handleChangeOwner = async (runCode: string, nextOwnerId: number) => {
    setUpdatingOwner(true);
    try {
      await apiRequest(`/api/requirements/${runCode}/owner`, {
        method: 'PUT',
        body: JSON.stringify({ ownerUserId: nextOwnerId || null }),
      });
      notify('已更新需求默认负责人，后续未单独指定步骤的飞书卡片将自动 @ 新负责人', 'success');
      await openDetail(runCode);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '更新负责人失败', 'error');
    } finally {
      setUpdatingOwner(false);
    }
  };

  const handleChangeStageOwner = async (runCode: string, stageKey: string, nextUserId: number) => {
    if (!selected) return;
    setUpdatingOwner(true);
    try {
      const nextMap: Record<string, number> = { ...(selected.stageOwners || {}) };
      if (nextUserId > 0) {
        nextMap[stageKey] = nextUserId;
      } else {
        delete nextMap[stageKey];
      }
      await apiRequest(`/api/requirements/${runCode}/stage-owners`, {
        method: 'PUT',
        body: JSON.stringify({ stageOwners: nextMap }),
      });
      notify('已更新步骤负责人（如已建群将自动拉入新负责人）', 'success');
      await openDetail(runCode);
    } catch (err) {
      notify(err instanceof Error ? err.message : '更新步骤负责人失败', 'error');
    } finally {
      setUpdatingOwner(false);
    }
  };

  const handleLaunch = async (runCode: string) => {
    setLaunching(true);
    try {
      await apiRequest(`/api/requirements/${runCode}/launch`, { method: 'POST' });
      notify('已创建飞书群并在群内展示需求说明，请确认后点击进入第 1 阶段', 'success');
      await openDetail(runCode);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '拉群失败', 'error');
    } finally {
      setLaunching(false);
    }
  };

  const handleStartFirstStage = async (runCode: string) => {
    setStartingStage(true);
    try {
      await apiRequest(`/api/requirements/${runCode}/start-first-stage`, { method: 'POST' });
      notify('已正式进入第 1 阶段并派发负责机器人', 'success');
      await openDetail(runCode);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '启动第 1 阶段失败', 'error');
    } finally {
      setStartingStage(false);
    }
  };

  const runAction = async (runCode: string, action: 'approve' | 'reject' | 'retry' | 'terminate') => {
    try {
      const payload = action === 'approve'
        ? { comment, targetStageKey: targetStageKey || null }
        : { comment };
      await apiRequest(`/api/requirements/${runCode}/${action}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      notify('操作已执行', 'success');
      setTargetStageKey('');
      await openDetail(runCode);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '操作失败', 'error');
    }
  };

  const selectedPipeline = selected ? pipelines.find((p) => p.id === selected.run.templateId) : null;
  const upcomingStages = useMemo(() => {
    if (!selected || !selectedPipeline) return [];
    const idx = selectedPipeline.stages.findIndex((s) => s.stageKey === selected.run.currentStageKey);
    if (idx < 0) return [];
    return selectedPipeline.stages.slice(idx + 1);
  }, [selected, selectedPipeline]);
  const stageStatusMap = useMemo(() => {
    const map: Record<string, string> = {};
    selected?.executions.forEach((ex) => { map[ex.stageKey] = ex.status; });
    return map;
  }, [selected]);

  if (routeRunCode) {
    const allStages = selectedPipeline?.stages || [];
    const currentStageIdx = selected
      ? allStages.findIndex((s) => s.stageKey === selected.run.currentStageKey)
      : -1;
    const currentStageObj = currentStageIdx >= 0 ? allStages[currentStageIdx] : null;
    const currentStageRole = currentStageObj
      ? bots.find((b) => b.id === currentStageObj.botRoleId)?.name || '未分配角色'
      : '';
    const doneStagesCount = allStages.filter((s) => {
      const st = stageStatusMap[s.stageKey];
      return st === 'APPROVED' || st === 'SKIPPED';
    }).length;
    const isPreStart = selected?.run.status === 'PENDING_LAUNCH' || selected?.run.status === 'GROUP_READY';
    const progressPct = selected?.run.status === 'COMPLETED'
      ? 100
      : isPreStart
        ? 0
        : allStages.length > 0
          ? Math.round(((doneStagesCount + (selected?.run.status === 'WAITING_APPROVAL' ? 0.5 : 0.2)) / allStages.length) * 100)
          : 0;
    const visibleExecutions = selected
      ? (focusedStageKey ? selected.executions.filter((e) => e.stageKey === focusedStageKey) : selected.executions)
      : [];
    const nextStageObj = upcomingStages[0] || null;
    const hasLiveGroup = Boolean(selected?.run.feishuChatId && !selected.run.feishuChatId.startsWith('sim_chat_'));

    return (
      <div className="form-stack">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <Link to={`/projects/${currentProjectId || selected?.run.projectId || ''}`} className="btn btn-sm" style={{ textDecoration: 'none' }}>
            <ArrowLeft size={14} /> 返回「{currentProject?.name || '项目'}」需求列表
          </Link>
          {selected && (
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {selected.owner && (
                <span className="feishu-mention-chip" title="需求负责人">
                  {selected.owner.avatarUrl ? (
                    <img src={selected.owner.avatarUrl} alt={selected.owner.displayName} className="feishu-mention-avatar" />
                  ) : (
                    <span className="feishu-mention-avatar">{selected.owner.displayName.slice(0, 1)}</span>
                  )}
                  {selected.owner.displayName}
                </span>
              )}
              {selected.run.gitBranch && (
                <span className="badge badge-cyan" style={{ fontSize: '0.72rem' }}>
                  <GitBranch size={11} /> {selected.run.gitBranch}
                </span>
              )}
              {selected.run.status === 'RUNNING' && (
                <>
                  <button type="button" className="btn btn-sm" onClick={() => runAction(selected.run.runCode, 'retry')}>
                    <RotateCcw size={13} /> 重试
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => runAction(selected.run.runCode, 'terminate')}>
                    <StopCircle size={13} /> 终止
                  </button>
                </>
              )}
              <button
                type="button"
                className={`btn btn-sm ${chatDrawerOpen ? 'btn-primary' : 'group-chat-trigger-btn'}`}
                onClick={() => setChatDrawerOpen((v) => !v)}
              >
                <MessageSquare size={13} />
                {chatDrawerOpen ? '收起群聊' : '群聊直播'}
                {hasLiveGroup && !chatDrawerOpen && <span className="group-chat-live-dot" />}
                {chatMsgCount > 0 && (
                  <span className="group-chat-count-pill">{chatMsgCount}</span>
                )}
              </button>
            </div>
          )}
        </div>

        {!selected ? (
          <div className="card" style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
            正在加载需求 {routeRunCode} 详情...
          </div>
        ) : (
          <div className={`req-detail-layout ${chatDrawerOpen ? 'chat-open' : ''}`}>
          <div className="req-detail-main form-stack">
            {/* PRIORITY #1: Active Gate Action Banner AT THE VERY TOP */}
            {selected.run.status === 'PENDING_LAUNCH' && (
              <div className="req-top-gate gate-primary">
                <div className="req-top-gate-head">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="badge badge-orange">待拉群</span>
                      <strong style={{ fontSize: '0.95rem' }}>等待人工确认创建飞书群</strong>
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                      审阅下方「需求说明」无误后点击右侧按钮拉群，拉群后不会立即开始评审。
                    </div>
                  </div>
                  <div className="actions-row">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={launching}
                      onClick={() => handleLaunch(selected.run.runCode)}
                    >
                      <MessageSquarePlus size={14} /> {launching ? '正在创建飞书群...' : '创建飞书群并展示需求'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={launching}
                      onClick={() => runAction(selected.run.runCode, 'terminate')}
                    >
                      <StopCircle size={14} /> 取消
                    </button>
                  </div>
                </div>
              </div>
            )}

            {selected.run.status === 'GROUP_READY' && (
              <div className="req-top-gate gate-info">
                <div className="req-top-gate-head">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="badge badge-blue">已建群 · 待启动</span>
                      <strong style={{ fontSize: '0.95rem' }}>
                        准备进入第 1 阶段「{allStages[0]?.name || '需求评审'}」
                      </strong>
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                      飞书群卡片与此处双向同步，确认后点击右侧按钮正式启动第 1 阶段。
                    </div>
                  </div>
                  <div className="actions-row">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={startingStage}
                      onClick={() => handleStartFirstStage(selected.run.runCode)}
                    >
                      <Play size={14} /> {startingStage ? '正在启动...' : `进入第 1 阶段：${allStages[0]?.name || '需求评审'}`}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={startingStage}
                      onClick={() => runAction(selected.run.runCode, 'terminate')}
                    >
                      <StopCircle size={14} /> 取消
                    </button>
                  </div>
                </div>
              </div>
            )}

            {selected.run.status === 'WAITING_APPROVAL' && (
              <div className="req-top-gate gate-warning">
                <div className="req-top-gate-head">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="badge badge-orange">当前卡点 · 待审批</span>
                      <strong style={{ fontSize: '0.96rem' }}>
                        {currentStageIdx >= 0 ? `第 ${currentStageIdx + 1}/${allStages.length} 步 · ` : ''}
                        {currentStageObj?.name || selected.run.currentStageKey}
                      </strong>
                      {currentStageRole && (
                        <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>（{currentStageRole} 已提交产物）</span>
                      )}
                    </div>
                  </div>
                  <div className="actions-row">
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => runAction(selected.run.runCode, 'approve')}>
                      <CheckCircle2 size={14} />{' '}
                      {targetStageKey === '__COMPLETE__'
                        ? '跳过剩余并完成交付'
                        : targetStageKey
                          ? `跳过并进入「${upcomingStages.find((s) => s.stageKey === targetStageKey)?.name || targetStageKey}」`
                          : upcomingStages.length > 0
                            ? `通过 → 进入「${upcomingStages[0].name}」`
                            : '通过并完成交付'}
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => runAction(selected.run.runCode, 'reject')}>
                      <XCircle size={14} /> 驳回修改
                    </button>
                  </div>
                </div>
                <div className="req-top-gate-inputs">
                  <input
                    id="review-comment"
                    aria-label="审批或驳回意见"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="选填审批或驳回修改意见（驳回时将自动回传给机器人）..."
                    style={{ height: 36, fontSize: '0.84rem' }}
                  />
                  <select
                    id="target-stage"
                    aria-label="通过后流转目标"
                    className="toolbar-select"
                    value={targetStageKey}
                    onChange={(e) => setTargetStageKey(e.target.value)}
                    style={{ width: '100%' }}
                  >
                    {upcomingStages.length > 0 ? (
                      <>
                        <option value="">
                          下一步：进入「{upcomingStages[0].name}」
                        </option>
                        {upcomingStages.slice(1).map((st) => (
                          <option key={st.stageKey} value={st.stageKey}>
                            跳过中间步骤 → 进入「{st.name}」
                          </option>
                        ))}
                        <option value="__COMPLETE__">跳过剩余步骤 → 直接完成交付</option>
                      </>
                    ) : (
                      <option value="">通过并完成整条流水线交付</option>
                    )}
                  </select>
                </div>
              </div>
            )}

            {/* Zone 2: Compact Unified Requirement Header + Interactive Linked Stage Stepper */}
            <div className="card" style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', minWidth: 0, flex: 1 }}>
                  <span className="badge mono" style={{ fontSize: '0.75rem' }}>{selected.run.runCode}</span>
                  <h1 style={{ margin: 0, fontSize: '1.16rem', lineHeight: 1.35 }}>{selected.run.title}</h1>
                  <span className={`badge ${statusBadgeClass(selected.run.status)}`}>
                    <span className="status-pill-dot" />
                    {statusDisplayLabel(selected.run.status)}
                  </span>
                </div>
                {allStages.length > 0 && (
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                    已完成 {doneStagesCount}/{allStages.length} 阶段 ({Math.min(100, progressPct)}%)
                  </span>
                )}
              </div>

              {allStages.length > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                  <div className="compact-stage-track">
                    {allStages.map((st, idx) => {
                      const stStatus = stageStatusMap[st.stageKey];
                      const isCurrent = selected.run.currentStageKey === st.stageKey && selected.run.status !== 'COMPLETED';
                      const isDone = stStatus === 'APPROVED' || stStatus === 'SKIPPED' || selected.run.status === 'COMPLETED';
                      const isWaiting = isCurrent && selected.run.status === 'WAITING_APPROVAL';
                      const isSpotlight = spotlightStageKey === st.stageKey;
                      const pillClass = [
                        isWaiting ? 'is-waiting' : isCurrent ? 'is-current' : isDone ? 'is-done' : '',
                        isSpotlight ? 'is-focused' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');
                      const resolvedOwner = selected.resolvedStageOwners?.[st.stageKey];
                      return (
                        <React.Fragment key={st.stageKey}>
                          <button
                            type="button"
                            className={`compact-stage-pill ${pillClass}`}
                            onClick={() => {
                              setSpotlightStageKey((prev) => (prev === st.stageKey ? '' : st.stageKey));
                              setFocusedStageKey(st.stageKey);
                            }}
                            title={`点击查看「${st.name}」节点摘要与关联内容`}
                          >
                            {isDone ? (
                              <Check size={12} />
                            ) : isWaiting ? (
                              <Clock size={12} />
                            ) : (
                              <span className="mono" style={{ fontSize: '0.72rem' }}>{idx + 1}</span>
                            )}
                            <span>{st.name}</span>
                            {resolvedOwner?.displayName && (
                              <span style={{ opacity: 0.72, fontSize: '0.72rem', fontWeight: 500 }}>
                                · {resolvedOwner.displayName}
                              </span>
                            )}
                          </button>
                          {idx < allStages.length - 1 && <span className="compact-stage-sep">→</span>}
                        </React.Fragment>
                      );
                    })}
                  </div>
                  <div className="actions-row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setStageOwnersModalOpen(true)}
                    >
                      <Users size={13} /> 负责人
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowFlowGraph((v) => !v)}
                    >
                      {showFlowGraph ? <><ChevronUp size={13} /> 收起流程图</> : <><ChevronDown size={13} /> 流程图</>}
                    </button>
                  </div>
                </div>
              )}

              {/* Inline Linked Stage Spotlight Card when clicking any stage node */}
              {spotlightStageKey && (() => {
                const spIdx = allStages.findIndex((s) => s.stageKey === spotlightStageKey);
                const spStage = spIdx >= 0 ? allStages[spIdx] : null;
                if (!spStage) return null;
                const spBot = bots.find((b) => b.id === spStage.botRoleId);
                const spOwner = selected.resolvedStageOwners?.[spStage.stageKey];
                const stageExecs = selected.executions.filter((e) => e.stageKey === spStage.stageKey);
                const latestExec = stageExecs[stageExecs.length - 1] || null;
                return (
                  <div className="stage-spotlight-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '0.88rem' }}>
                          阶段 {spIdx + 1} · {spStage.name}
                        </strong>
                        {spBot && <span className="badge">{spBot.name}</span>}
                        {spOwner?.displayName && (
                          <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                            审批人：{spOwner.displayName}
                          </span>
                        )}
                        {latestExec ? (
                          <span className={`badge ${statusBadgeClass(latestExec.status)}`}>
                            <span className="status-pill-dot" />
                            {statusDisplayLabel(latestExec.status)}（第 {latestExec.attemptNo} 次）
                          </span>
                        ) : (
                          <span className="badge">尚未执行</span>
                        )}
                      </div>
                      <div className="actions-row" style={{ gap: 6 }}>
                        {selected.artifactFiles.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setDetailTab('artifacts')}
                          >
                            <Layers size={12} /> 查看产物 ({selected.artifactFiles.length})
                          </button>
                        )}
                        {stageExecs.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setFocusedStageKey(spStage.stageKey);
                              setDetailTab('history');
                            }}
                          >
                            <Clock size={12} /> 查看过程日志
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-icon-ghost"
                          onClick={() => setSpotlightStageKey('')}
                          title="收起阶段摘要"
                          aria-label="收起阶段摘要"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>

                    {latestExec?.summary ? (
                      <div style={{ fontSize: '0.83rem', lineHeight: 1.58, color: 'var(--text-secondary)' }}>
                        {latestExec.summary}
                      </div>
                    ) : (
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        该阶段暂未产生执行记录，待前置步骤完成后将自动指派给 {spBot?.name || '对应角色机器人'} 执行。
                      </div>
                    )}

                    {latestExec?.reviewerComment && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--warning)' }}>
                        <strong>审批意见：</strong>{latestExec.reviewerComment}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {showFlowGraph && selectedPipeline && (
              <PipelineFlowGraph
                stages={selectedPipeline.stages}
                bots={bots}
                users={userOptions}
                stageOwnerLabels={Object.fromEntries(
                  Object.entries(selected.resolvedStageOwners || {})
                    .filter(([, info]) => Boolean(info?.displayName))
                    .map(([k, info]) => [k, info.displayName as string])
                )}
                stageStatuses={stageStatusMap}
                currentStageKey={selected.run.currentStageKey}
                hideInspector={true}
                editable={false}
                onSelectStage={(stageKey) => {
                  setFocusedStageKey(stageKey);
                }}
              />
            )}

            {/* Live GitHub / Gitee PR + Jenkins CI Status Strip */}
            <RequirementScmStatusBar
              runCode={selected.run.runCode}
              onInspectJenkinsLog={async (jobName) => {
                try {
                  const logRes = await apiRequest<{
                    jobName: string;
                    buildNumber?: number;
                    result?: string;
                    building?: boolean;
                    url?: string;
                    consoleLogTail?: string;
                  }>(`/api/jenkins/jobs/${encodeURIComponent(jobName)}/builds/log?tailLines=180`);
                  setJenkinsLogModal(logRes);
                } catch (e) {
                  notify(e instanceof Error ? e.message : '读取 Jenkins 构建日志失败', 'error');
                }
              }}
            />

            {/* Zone 3: Unified Tabbed Reading & Records Workspace (Zero Emoji, Crisp Vector Icons) */}
            <div className="card" style={{ padding: 18 }}>
              <div className="detail-tabs-bar">
                <div className="pill-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'spec'}
                    className={`pill-tab ${detailTab === 'spec' ? 'active' : ''}`}
                    onClick={() => setDetailTab('spec')}
                  >
                    <FileText size={14} /> 需求说明
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'artifacts'}
                    className={`pill-tab ${detailTab === 'artifacts' ? 'active' : ''}`}
                    onClick={() => setDetailTab('artifacts')}
                  >
                    <Layers size={14} /> 阶段产物 ({selected.artifactFiles.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'history'}
                    className={`pill-tab ${detailTab === 'history' ? 'active' : ''}`}
                    onClick={() => setDetailTab('history')}
                  >
                    <Clock size={14} /> 执行记录 ({selected.executions.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'memories'}
                    className={`pill-tab ${detailTab === 'memories' ? 'active' : ''}`}
                    onClick={() => setDetailTab('memories')}
                  >
                    <Sparkles size={14} /> 记忆沉淀 ({selected.memoryCandidates?.length || 0})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === 'meta'}
                    className={`pill-tab ${detailTab === 'meta' ? 'active' : ''}`}
                    onClick={() => setDetailTab('meta')}
                  >
                    <Server size={14} /> 环境与交付
                  </button>
                </div>

                {detailTab === 'history' && focusedStageKey && (
                  <button type="button" className="btn btn-sm" onClick={() => setFocusedStageKey('')}>
                    已筛选：{allStages.find((s) => s.stageKey === focusedStageKey)?.name || focusedStageKey} × 查看全部
                  </button>
                )}
              </div>

              {detailTab === 'spec' && (
                <div>
                  {selected.run.description ? (
                    <div className="doc-collapse-list">
                      <div className="doc-collapse-item">
                        <div
                          role="button"
                          tabIndex={0}
                          className="doc-collapse-head"
                          onClick={() => setSpecExpanded((v) => !v)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSpecExpanded((v) => !v);
                            }
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <FileText size={15} color="var(--primary)" />
                              <strong style={{ fontSize: '0.88rem' }}>需求前置分析与说明.md</strong>
                              <span className="badge" style={{ fontSize: '0.7rem' }}>
                                {Math.max(1, Math.round(selected.run.description.length / 1024))} KB
                              </span>
                            </div>
                            {!specExpanded && (
                              <div className="spec-preview-snippet">
                                {selected.run.description.replace(/[#*`>-]/g, '').trim()}
                              </div>
                            )}
                          </div>
                          <div className="actions-row" onClick={(e) => e.stopPropagation()} style={{ flexShrink: 0 }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setSpecExpanded((v) => !v)}
                            >
                              {specExpanded ? <><ChevronUp size={13} /> 收起</> : <><ChevronDown size={13} /> 展开阅读</>}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                setPreviewArtifact({ name: '需求前置分析与说明.md', content: selected.run.description });
                                setFullscreenArtifact(true);
                              }}
                            >
                              全屏阅读
                            </button>
                          </div>
                        </div>
                        {specExpanded && (
                          <div className="doc-collapse-body" style={{ paddingTop: 12 }}>
                            <MarkdownPreview
                              fileName="需求前置分析与说明.md"
                              content={selected.run.description}
                              maxHeight={460}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="page-subtitle" style={{ padding: '24px 0', textAlign: 'center' }}>
                      当前需求暂无详细说明文档。
                    </p>
                  )}
                </div>
              )}

              {detailTab === 'artifacts' && (
                <div>
                  {selected.artifactFiles.length === 0 ? (
                    <p className="page-subtitle" style={{ padding: '18px 0', textAlign: 'center' }}>
                      当前暂无产物文件，机器人写入 artifacts 目录后将自动显示在此。
                    </p>
                  ) : (
                    <div className="doc-collapse-list">
                      {selected.artifactFiles.map((f) => {
                        const isOpen = previewArtifact?.name === f.name && !fullscreenArtifact;
                        const isLoading = loadingArtifactName === f.name;
                        return (
                          <div key={f.name} className="doc-collapse-item">
                            <div
                              role="button"
                              tabIndex={0}
                              className="doc-collapse-head"
                              onClick={() => toggleArtifact(selected.run.runCode, f.name, false)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  toggleArtifact(selected.run.runCode, f.name, false);
                                }
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                                <FileText size={15} color={isOpen ? 'var(--primary)' : 'var(--text-muted)'} style={{ flexShrink: 0 }} />
                                <span className="mono" style={{ fontSize: '0.85rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {f.name}
                                </span>
                                <span className="badge" style={{ fontSize: '0.7rem', flexShrink: 0 }}>
                                  {Math.max(1, Math.round(f.size / 1024))} KB
                                </span>
                              </div>
                              <div className="actions-row" onClick={(e) => e.stopPropagation()} style={{ flexShrink: 0 }}>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={isLoading}
                                  onClick={() => toggleArtifact(selected.run.runCode, f.name, false)}
                                >
                                  {isLoading ? '加载中...' : isOpen ? <><ChevronUp size={13} /> 收起</> : <><ChevronDown size={13} /> 展开预览</>}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  disabled={isLoading}
                                  onClick={() => toggleArtifact(selected.run.runCode, f.name, true)}
                                >
                                  全屏阅读
                                </button>
                              </div>
                            </div>
                            {isOpen && previewArtifact && (
                              <div className="doc-collapse-body" style={{ paddingTop: 12 }}>
                                <MarkdownPreview
                                  fileName={previewArtifact.name}
                                  content={previewArtifact.content}
                                  maxHeight={420}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {detailTab === 'history' && (
                <div className="form-stack">
                  {visibleExecutions.length === 0 ? (
                    <p className="page-subtitle" style={{ padding: '18px 0', textAlign: 'center' }}>
                      该阶段暂无执行记录。
                    </p>
                  ) : (
                    visibleExecutions.map((ex) => {
                      const stObj = allStages.find((s) => s.stageKey === ex.stageKey);
                      return (
                        <div key={ex.id} className="stage-card" style={{ padding: '12px 14px', gap: 8 }}>
                          <div className="actions-row" style={{ justifyContent: 'space-between' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                              <strong>{stObj ? stObj.name : ex.stageKey}</strong>
                              <span className="badge" style={{ fontSize: '0.7rem' }}>第 {ex.attemptNo} 次</span>
                            </span>
                            <span className={`badge ${statusBadgeClass(ex.status)}`}>{statusDisplayLabel(ex.status)}</span>
                          </div>
                          {ex.summary && <div style={{ fontSize: '0.85rem', lineHeight: 1.6, color: 'var(--text-secondary)' }}>{ex.summary}</div>}
                          {ex.reviewerComment && <div style={{ fontSize: '0.82rem', color: 'var(--warning)' }}><strong>审批意见：</strong>{ex.reviewerComment}</div>}
                          {ex.progressLog && (
                            <details>
                              <summary style={{ cursor: 'pointer', fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                                查看过程日志
                              </summary>
                              <pre className="code-viewer" style={{ margin: '8px 0 0', maxHeight: 180 }}>{ex.progressLog}</pre>
                            </details>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {detailTab === 'memories' && (
                <div className="form-stack">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                    <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                      自动从需求产物、阶段摘要与驳回经验中提炼可复用的项目记忆，一键收录后所有 AI 角色将在后续需求中自动遵守。
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={distilling}
                      onClick={async () => {
                        setDistilling(true);
                        try {
                          await apiRequest(`/api/requirements/${selected.run.runCode}/memories/distill?force=true`, { method: 'POST' });
                          notify('已重新提炼候选项目记忆', 'success');
                          await openDetail(selected.run.runCode);
                        } catch (err) {
                          notify(err instanceof Error ? err.message : '提炼失败', 'error');
                        } finally {
                          setDistilling(false);
                        }
                      }}
                    >
                      <Sparkles size={13} /> {distilling ? '提炼中...' : (selected.memoryCandidates?.length ? '重新提炼' : '立即提炼记忆')}
                    </button>
                  </div>

                  {!selected.memoryCandidates?.length ? (
                    <p className="page-subtitle" style={{ padding: '18px 0', textAlign: 'center', margin: 0 }}>
                      需求完成交付后将自动提炼候选项目记忆，也可以点击右上角「立即提炼记忆」手动生成。
                    </p>
                  ) : (
                    <div className="form-stack">
                      {selected.memoryCandidates.map((cand) => (
                        <div key={cand.id} className="stage-card" style={{ padding: 14 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <span className={`badge ${cand.category === 'PITFALL' ? 'badge-orange' : cand.category === 'ARCHITECTURE' ? 'badge-blue' : 'badge-info'}`}>
                                {cand.category}
                              </span>
                              <strong style={{ fontSize: '0.9rem' }}>{cand.title}</strong>
                              {cand.origin && <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>来源：{cand.origin}</span>}
                            </div>
                            {cand.adopted ? (
                              <span className="badge badge-green"><CheckCircle2 size={12} /> 已收录</span>
                            ) : (
                              <div className="actions-row">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  disabled={adoptingId === cand.id}
                                  onClick={async () => {
                                    setAdoptingId(cand.id);
                                    try {
                                      await apiRequest(`/api/requirements/${selected.run.runCode}/memories/${cand.id}/adopt`, {
                                        method: 'POST',
                                        body: JSON.stringify({ scope: 'PROJECT' }),
                                      });
                                      notify('已收录至项目记忆库', 'success');
                                      await openDetail(selected.run.runCode);
                                    } catch (err) {
                                      notify(err instanceof Error ? err.message : '收录失败', 'error');
                                    } finally {
                                      setAdoptingId(null);
                                    }
                                  }}
                                >
                                  {adoptingId === cand.id ? '收录中...' : '收录进项目记忆'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={adoptingId === cand.id}
                                  onClick={async () => {
                                    setAdoptingId(cand.id);
                                    try {
                                      await apiRequest(`/api/requirements/${selected.run.runCode}/memories/${cand.id}/adopt`, {
                                        method: 'POST',
                                        body: JSON.stringify({ scope: 'GLOBAL' }),
                                      });
                                      notify('已收录至全局记忆库（所有 AI 共享）', 'success');
                                      await openDetail(selected.run.runCode);
                                    } catch (err) {
                                      notify(err instanceof Error ? err.message : '收录失败', 'error');
                                    } finally {
                                      setAdoptingId(null);
                                    }
                                  }}
                                >
                                  收录进全局记忆
                                </button>
                              </div>
                            )}
                          </div>
                          <div className="markdown-body markdown-compact">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>{cand.content}</ReactMarkdown>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {detailTab === 'meta' && (
                <div className="form-stack" style={{ gap: 16 }}>
                  {/* 1. Jenkins CI/CD Deployments */}
                  {currentProject?.repositories && currentProject.repositories.length > 0 && (
                    <div>
                      <div style={{ fontSize: '0.86rem', fontWeight: 700, marginBottom: 8 }}>
                        Jenkins CI/CD 发布
                      </div>
                      <div className="dash-run-list">
                        {currentProject.repositories.map((repo, idx) => (
                          <div
                            key={repo.id ?? idx}
                            className="dash-run-row"
                            style={{ cursor: 'default', height: 'auto', minHeight: 52, padding: '10px 14px' }}
                          >
                            <div className="dash-run-main" style={{ flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: '0.86rem' }}>{repo.name}</strong>
                              {repo.jenkinsJobName ? (
                                <span className="badge badge-blue" style={{ fontSize: '0.72rem' }}>Job: {repo.jenkinsJobName}</span>
                              ) : (
                                <span className="badge" style={{ fontSize: '0.72rem' }}>未绑定（发布阶段由 AI 自动创建）</span>
                              )}
                              {repo.deploySpec && (
                                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{repo.deploySpec}</span>
                              )}
                            </div>
                            {repo.jenkinsJobName && (
                              <div className="dash-run-meta">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  disabled={jenkinsBusyJob === repo.jenkinsJobName}
                                  onClick={async () => {
                                    const job = repo.jenkinsJobName!;
                                    setJenkinsBusyJob(job);
                                    try {
                                      const params: Record<string, string> = {};
                                      if (repo.jenkinsParamsJson) {
                                        try {
                                          const raw = JSON.parse(repo.jenkinsParamsJson) as Record<string, string>;
                                          Object.entries(raw).forEach(([k, v]) => {
                                            params[k] = String(v).replace('{{git_branch}}', selected.run.gitBranch || repo.baseBranch);
                                          });
                                        } catch {
                                          // ignore invalid json
                                        }
                                      }
                                      const res = await apiRequest<{ buildNumber?: number; jobName: string }>(`/api/jenkins/jobs/${encodeURIComponent(job)}/build`, {
                                        method: 'POST',
                                        body: JSON.stringify({ params }),
                                      });
                                      notify(`已触发 Jenkins 构建：${res.jobName}${res.buildNumber ? ` #${res.buildNumber}` : '（排队中）'}`, 'success');
                                    } catch (err) {
                                      notify(err instanceof Error ? err.message : '触发 Jenkins 构建失败', 'error');
                                    } finally {
                                      setJenkinsBusyJob(null);
                                    }
                                  }}
                                >
                                  <Play size={12} /> {jenkinsBusyJob === repo.jenkinsJobName ? '触发中...' : '触发构建'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={async () => {
                                    const job = repo.jenkinsJobName!;
                                    try {
                                      const logRes = await apiRequest<{
                                        jobName: string;
                                        buildNumber?: number;
                                        result?: string;
                                        building?: boolean;
                                        url?: string;
                                        consoleLogTail?: string;
                                      }>(`/api/jenkins/jobs/${encodeURIComponent(job)}/builds/log?tailLines=180`);
                                      setJenkinsLogModal(logRes);
                                    } catch (err) {
                                      notify(err instanceof Error ? err.message : '获取构建日志失败', 'error');
                                    }
                                  }}
                                >
                                  查看日志
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 2. Linked Repositories & Branches (compact, local path in tooltip) */}
                  {selected.worktrees && selected.worktrees.length > 0 && (
                    <div>
                      <div style={{ fontSize: '0.86rem', fontWeight: 700, marginBottom: 8 }}>
                        代码仓库与分支（{selected.worktrees.length}）
                      </div>
                      <div className="dash-run-list">
                        {selected.worktrees.map((wt, i) => (
                          <div
                            key={i}
                            className="dash-run-row"
                            style={{ cursor: 'default', height: 48, padding: '0 14px' }}
                            title={wt.worktreePath ? `本地隔离工作区：${wt.worktreePath}` : undefined}
                          >
                            <div className="dash-run-main">
                              <strong style={{ fontSize: '0.86rem' }}>{wt.repoName}</strong>
                              {wt.primaryRepo && <span className="badge badge-green" style={{ fontSize: '0.7rem' }}>主仓库</span>}
                            </div>
                            <div className="dash-run-meta">
                              <span className="badge badge-cyan" style={{ fontSize: '0.72rem' }}>
                                <GitBranch size={11} /> {wt.branch}
                              </span>
                              <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                                基线 {wt.baseBranch}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 3. Conditional PR / Tag Delivery Record (only shown if present) */}
                  {selected.deliveryResult && (
                    <div>
                      <div style={{ fontSize: '0.86rem', fontWeight: 700, marginBottom: 8 }}>
                        最近一次自动交付（{selected.deliveryResult.successRepos}/{selected.deliveryResult.totalRepos} 成功）
                      </div>
                      <div className="dash-run-list">
                        {(selected.deliveryResult.repositories || []).map((repo, idx) => (
                          <div key={idx} className="dash-run-row" style={{ cursor: 'default', height: 'auto', minHeight: 48, padding: '8px 14px' }}>
                            <div className="dash-run-main" style={{ flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: '0.85rem' }}>{repo.repoName}</strong>
                              <code style={{ fontSize: '0.78rem' }}>{repo.branch}</code>
                              {repo.tagName && <span className="badge badge-blue" style={{ fontSize: '0.7rem' }}><Tag size={11} /> {repo.tagName}</span>}
                              {repo.prError && <span style={{ fontSize: '0.76rem', color: 'var(--warning)' }}>{repo.prError}</span>}
                              {repo.error && <span style={{ fontSize: '0.76rem', color: 'var(--danger)' }}>{repo.error}</span>}
                            </div>
                            <div className="dash-run-meta">
                              <span className={`badge ${repo.status === 'SUCCESS' ? 'badge-green' : 'badge-red'}`} style={{ fontSize: '0.72rem' }}>{repo.status}</span>
                              {repo.prUrl && (
                                <a href={repo.prUrl} target="_blank" rel="noreferrer" className="btn btn-sm btn-primary" style={{ textDecoration: 'none' }}>
                                  <ExternalLink size={12} /> 打开 PR
                                </a>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 4. Minimal Metadata Strip (Feishu Chat ID) */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, paddingTop: 10, borderTop: '1px solid var(--border)', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span>关联飞书群：</span>
                      <code>{selected.run.feishuChatId || '尚未创建'}</code>
                    </div>
                    {selected.run.feishuChatId && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          navigator.clipboard.writeText(selected.run.feishuChatId);
                          notify('已复制飞书群 ID', 'success');
                        }}
                      >
                        复制群 ID
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <RequirementGroupChatDrawer
            open={chatDrawerOpen}
            onClose={() => setChatDrawerOpen(false)}
            runCode={selected.run.runCode}
            runStatus={selected.run.status}
            feishuChatId={selected.run.feishuChatId}
            currentStageName={currentStageObj?.name || selected.run.currentStageKey}
            firstStageName={allStages[0]?.name || '需求评审'}
            nextStageName={nextStageObj?.name}
            bots={bots.map((b) => ({ id: b.id, roleKey: b.roleKey, name: b.name }))}
            onCountChange={setChatMsgCount}
            onLaunch={() => handleLaunch(selected.run.runCode)}
            onStartFirstStage={() => handleStartFirstStage(selected.run.runCode)}
            onApproveNext={() => runAction(selected.run.runCode, 'approve')}
            onReject={async (c) => {
              await apiRequest(`/api/requirements/${selected.run.runCode}/reject`, {
                method: 'POST',
                body: JSON.stringify({ comment: c }),
              });
              notify('已驳回返工', 'success');
              await openDetail(selected.run.runCode);
              await load();
            }}
            launching={launching}
            startingStage={startingStage}
          />
          </div>
        )}

        <ModalDialog
          open={!!jenkinsLogModal}
          size="xl"
          title={jenkinsLogModal ? `Jenkins 构建日志：${jenkinsLogModal.jobName} #${jenkinsLogModal.buildNumber || '-'}` : 'Jenkins 构建日志'}
          onClose={() => setJenkinsLogModal(null)}
        >
          {jenkinsLogModal && (
            <div className="form-stack">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className={`badge ${jenkinsLogModal.result === 'SUCCESS' ? 'badge-green' : jenkinsLogModal.building ? 'badge-info' : 'badge-red'}`}>
                    {jenkinsLogModal.building ? '构建中' : (jenkinsLogModal.result || 'UNKNOWN')}
                  </span>
                  <span className="mono" style={{ fontSize: '0.82rem' }}>#{jenkinsLogModal.buildNumber}</span>
                </div>
                <div className="actions-row">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      try {
                        const refreshed = await apiRequest<typeof jenkinsLogModal>(
                          `/api/jenkins/jobs/${encodeURIComponent(jenkinsLogModal.jobName)}/builds/log?tailLines=180`
                        );
                        setJenkinsLogModal(refreshed);
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '刷新日志失败', 'error');
                      }
                    }}
                  >
                    <RotateCcw size={13} /> 刷新日志
                  </button>
                  {jenkinsLogModal.url && (
                    <a href={jenkinsLogModal.url} target="_blank" rel="noreferrer" className="btn btn-sm btn-primary" style={{ textDecoration: 'none' }}>
                      <ExternalLink size={12} /> 在 Jenkins 中打开
                    </a>
                  )}
                </div>
              </div>
              <pre className="code-viewer" style={{ margin: 0, maxHeight: 460 }}>
                {jenkinsLogModal.consoleLogTail || '（暂无日志输出）'}
              </pre>
            </div>
          )}
        </ModalDialog>

        <ModalDialog
          open={stageOwnersModalOpen && !!selected}
          title="调整各流程步骤负责人"
          onClose={() => setStageOwnersModalOpen(false)}
        >
          {selected && (
            <div className="form-stack">
              <p className="page-subtitle" style={{ margin: 0 }}>
                每个步骤完成后，机器人将在飞书群自动 <code>@</code> 对应负责人审批或操作下一步；未指定时默认 <code>@</code> 需求创建人。修改后如已建群会自动将新负责人拉入群聊。
              </p>
              {allStages.map((st, idx) => {
                const resolved = selected.resolvedStageOwners?.[st.stageKey];
                const overrideVal = selected.stageOwners?.[st.stageKey] || 0;
                const tplUser = st.ownerUserId ? userOptions.find((u) => u.id === st.ownerUserId) : null;
                const fallbackLabel = tplUser
                  ? `沿用模板默认（${tplUser.displayName}）`
                  : `默认需求创建人（${selected.owner?.displayName || selected.run.createdBy || '创建人'}）`;
                return (
                  <div key={st.stageKey} className="stage-card" style={{ padding: '10px 12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8 }}>
                      <strong style={{ fontSize: '0.88rem' }}>#{idx + 1} {st.name}</strong>
                      {resolved?.displayName && (
                        <span className={`badge ${resolved.feishuBound ? 'badge-green' : ''}`} style={{ fontSize: '0.74rem' }}>
                          当前：{resolved.displayName}
                        </span>
                      )}
                    </div>
                    <select
                      value={overrideVal}
                      disabled={updatingOwner}
                      onChange={(e) => handleChangeStageOwner(selected.run.runCode, st.stageKey, Number(e.target.value))}
                      style={{ fontSize: '0.84rem', padding: '6px 8px' }}
                    >
                      <option value={0}>{fallbackLabel}</option>
                      {userOptions.map((u) => (
                        <option key={u.id} value={u.id}>
                          指定：{u.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
              <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-primary" onClick={() => setStageOwnersModalOpen(false)}>完成</button>
              </div>
            </div>
          )}
        </ModalDialog>

        <ModalDialog
          open={fullscreenArtifact && !!previewArtifact}
          size="xl"
          title={previewArtifact ? `文档在线阅读：${previewArtifact.name}` : '文档阅读'}
          onClose={() => setFullscreenArtifact(false)}
        >
          {previewArtifact && (
            <MarkdownPreview
              fileName={previewArtifact.name}
              content={previewArtifact.content}
            />
          )}
        </ModalDialog>
      </div>
    );
  }

  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <Link to="/projects" className="btn btn-sm" style={{ textDecoration: 'none' }}>
          <ArrowLeft size={14} /> 返回研发项目列表
        </Link>
      </div>

      <div className="page-header">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <FolderGit2 size={22} color="var(--primary)" />
            <h1 style={{ margin: 0 }}>{currentProject ? currentProject.name : '项目需求流水线'}</h1>
            {currentProject?.baseBranch && <span className="badge badge-blue"><GitBranch size={12} /> 基线: {currentProject.baseBranch}</span>}
            {currentProject?.owners && currentProject.owners.length > 0 && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {currentProject.owners.map((u) => (
                  <span key={u.id} className="feishu-mention-chip" title={`项目负责人：${u.displayName}`}>
                    {u.avatarUrl ? (
                      <img src={u.avatarUrl} alt={u.displayName} className="feishu-mention-avatar" />
                    ) : (
                      <span className="feishu-mention-avatar">{u.displayName.slice(0, 1)}</span>
                    )}
                    {u.displayName}
                  </span>
                ))}
              </div>
            )}
            {admin && currentProject && (
              <button
                type="button"
                className="btn btn-sm"
                title="编辑项目名称与说明"
                onClick={() => {
                  setEditProjName(currentProject.name);
                  setEditProjDesc(currentProject.projectRules || '');
                  setEditBasicOpen(true);
                }}
                style={{ padding: '4px 8px', color: 'var(--text-secondary)' }}
              >
                <Pencil size={13} /> 编辑信息
              </button>
            )}
          </div>
          {currentProject?.projectRules && currentProject.projectRules.trim() && (
            <p className="page-subtitle" style={{ marginTop: 6 }}>
              {currentProject.projectRules.trim()}
            </p>
          )}
        </div>
        {projectTab === 'runs' && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setCreateOpen(true)}
          >
            <Plus size={16} /> 发起新需求
          </button>
        )}
      </div>

      <ModalDialog
        open={editBasicOpen && !!currentProject}
        size="md"
        title="编辑项目基本信息"
        onClose={() => setEditBasicOpen(false)}
      >
        {currentProject && (
          <form
            className="form-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editProjName.trim()) return;
              setSavingBasic(true);
              try {
                await apiRequest(`/api/projects/${currentProject.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    code: currentProject.code,
                    name: editProjName.trim(),
                    repoPath: currentProject.repoPath || '',
                    gitRemoteUrl: currentProject.gitRemoteUrl || '',
                    baseBranch: currentProject.baseBranch || 'main',
                    gitMergeStrategy: currentProject.gitMergeStrategy || 'CREATE_MR',
                    branchPrefix: currentProject.branchPrefix || 'feat/',
                    tagEnabled: !!currentProject.tagEnabled,
                    tagPattern: currentProject.tagPattern || 'v{yyyyMMdd}-{run_code}',
                    tagStrategy: currentProject.tagStrategy || 'MANUAL',
                    projectRules: editProjDesc.trim(),
                    repositories: (currentProject.repositories || []).map((r) => ({
                      id: r.id ?? null,
                      name: r.name,
                      repoRole: r.repoRole || 'GENERAL',
                      repoPath: r.repoPath || '',
                      gitRemoteUrl: r.gitRemoteUrl || '',
                      baseBranch: r.baseBranch || 'main',
                      gitMergeStrategy: r.gitMergeStrategy || 'CREATE_MR',
                      jenkinsJobName: r.jenkinsJobName || '',
                      jenkinsParamsJson: r.jenkinsParamsJson || '',
                      deploySpec: r.deploySpec || '',
                      description: r.description || '',
                      primaryRepo: !!r.primaryRepo,
                    })),
                  }),
                });
                notify('项目基本信息已保存', 'success');
                setEditBasicOpen(false);
                await load();
              } catch (err) {
                notify(err instanceof Error ? err.message : '保存失败', 'error');
              } finally {
                setSavingBasic(false);
              }
            }}
          >
            <div className="field">
              <label htmlFor="edit-proj-name">项目名称</label>
              <input
                id="edit-proj-name"
                value={editProjName}
                onChange={(e) => setEditProjName(e.target.value)}
                required
                placeholder="输入项目名称"
              />
            </div>
            <div className="field">
              <label htmlFor="edit-proj-desc">项目说明（选填）</label>
              <textarea
                id="edit-proj-desc"
                value={editProjDesc}
                onChange={(e) => setEditProjDesc(e.target.value)}
                rows={4}
                placeholder="简述该项目的业务定位或开发规范（填写后会展示在项目名称下方，未填写则不展示）"
              />
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setEditBasicOpen(false)}>取消</button>
              <button type="submit" className="btn btn-primary" disabled={savingBasic}>
                {savingBasic ? '保存中...' : '保存'}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {!admin && currentProject && currentProject.accessible === false ? (
        <div className="card" style={{ textAlign: 'center', padding: 48 }}>
          <h3 style={{ margin: '0 0 8px' }}>无权访问该项目</h3>
          <p className="page-subtitle" style={{ marginBottom: 18 }}>
            您当前不是项目「{currentProject.name}」的负责人，请联系管理员在项目名片上将您添加为负责人后再查看需求。
          </p>
          <Link to="/projects" className="btn btn-primary" style={{ textDecoration: 'none' }}>
            <ArrowLeft size={14} /> 返回研发项目列表
          </Link>
        </div>
      ) : (
      <>
      {/* Project Internal Tabs */}
      <div className="pill-tabs" style={{ marginBottom: 18 }}>
        <button
          type="button"
          className={`pill-tab ${projectTab === 'runs' ? 'active' : ''}`}
          onClick={() => setProjectTab('runs')}
        >
          <ClipboardList size={14} /> 需求列表 ({filteredRuns.length})
        </button>
        <button
          type="button"
          className={`pill-tab ${projectTab === 'memories' ? 'active' : ''}`}
          onClick={() => setProjectTab('memories')}
        >
          <Brain size={14} /> 记忆库
        </button>
        <button
          type="button"
          className={`pill-tab ${projectTab === 'settings' ? 'active' : ''}`}
          onClick={() => setProjectTab('settings')}
        >
          <Settings2 size={14} /> 仓库与规范
        </button>
      </div>

      {projectTab === 'runs' && (
        <>
          <div className="filter-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ position: 'relative' }}>
                <Search size={15} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  type="search"
                  className="search-input"
                  placeholder="搜索需求编号或标题..."
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                />
              </div>

              <div className="pill-tabs">
                <button
                  type="button"
                  className={`pill-tab ${statusFilter === 'ALL' ? 'active' : ''}`}
                  onClick={() => setStatusFilter('ALL')}
                >
                  全部 ({runCounts.total})
                </button>
                <button
                  type="button"
                  className={`pill-tab ${statusFilter === 'ATTENTION' ? 'active' : ''}`}
                  onClick={() => setStatusFilter('ATTENTION')}
                >
                  {runCounts.attention > 0 && (
                    <span className="status-pill-dot" style={{ color: 'var(--warning)' }} />
                  )}
                  待我处理 ({runCounts.attention})
                </button>
                <button
                  type="button"
                  className={`pill-tab ${statusFilter === 'RUNNING' ? 'active' : ''}`}
                  onClick={() => setStatusFilter('RUNNING')}
                >
                  进行中 ({runCounts.running})
                </button>
                <button
                  type="button"
                  className={`pill-tab ${statusFilter === 'COMPLETED' ? 'active' : ''}`}
                  onClick={() => setStatusFilter('COMPLETED')}
                >
                  已完成 ({runCounts.completed})
                </button>
              </div>
            </div>

            <div className="view-toggle-group" role="group" aria-label="视图切换">
              <button
                type="button"
                className={`view-toggle-btn ${viewMode === 'list' ? 'active' : ''}`}
                onClick={() => {
                  setViewMode('list');
                  localStorage.setItem('devflow_req_view_mode', 'list');
                }}
              >
                <ListIcon size={14} /> 列表
              </button>
              <button
                type="button"
                className={`view-toggle-btn ${viewMode === 'kanban' ? 'active' : ''}`}
                onClick={() => {
                  setViewMode('kanban');
                  localStorage.setItem('devflow_req_view_mode', 'kanban');
                }}
              >
                <Kanban size={14} /> 看板
              </button>
            </div>
          </div>

          {viewMode === 'kanban' ? (
            <RequirementKanbanBoard
              runs={filteredRuns}
              pipelines={pipelines}
              bots={bots}
              users={userOptions}
              onOpenRun={(r) => navigate(`/projects/${currentProjectId || r.projectId}/runs/${r.runCode}`)}
            />
          ) : (
          <ResponsiveTable
            caption={`需求列表 (${filteredRuns.length})`}
            rows={filteredRuns}
            rowKey={(r) => r.id}
            emptyText={statusFilter === 'ATTENTION' ? '当前没有待审批或待拉群的卡点需求' : '暂无需求记录，点击右上角「发起新需求」立即体验'}
            rowActionLabel="进入"
            onRowClick={(r) => navigate(`/projects/${currentProjectId || r.projectId}/runs/${r.runCode}`)}
            columns={[
              {
                key: 'runCode',
                label: '需求标题 / 分支',
                isRowHeader: true,
                render: (r) => (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 400, minWidth: 210 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span
                        className="row-title"
                        title={r.title}
                        style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}
                      >
                        {r.title}
                      </span>
                    </div>
                    <small style={{ color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 8, maxWidth: '100%' }}>
                      <span className="mono" style={{ fontSize: '0.73rem' }}>{r.runCode}</span>
                      {r.gitBranch && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          <GitBranch size={11} style={{ flexShrink: 0 }} />
                          <span className="mono" style={{ fontSize: '0.73rem' }}>{r.gitBranch}</span>
                        </span>
                      )}
                    </small>
                  </div>
                ),
              },
              {
                key: 'stage',
                label: '当前阶段',
                render: (r) => {
                  if (r.status === 'PENDING_LAUNCH') {
                    return <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>准备创建飞书群</span>;
                  }
                  if (r.status === 'GROUP_READY') {
                    const pipe = pipelines.find((p) => p.id === r.templateId);
                    const firstName = pipe?.stages?.[0]?.name || '第 1 阶段';
                    return <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>待进入 · {firstName}</span>;
                  }
                  const pipe = pipelines.find((p) => p.id === r.templateId);
                  const stages = pipe?.stages || [];
                  const idx = stages.findIndex((s) => s.stageKey === r.currentStageKey);
                  const stageName = idx >= 0 ? `${idx + 1}/${stages.length} · ${stages[idx].name}` : (r.currentStageKey || '-');
                  return (
                    <span style={{ fontSize: '0.83rem', fontWeight: 500, color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
                      {stageName}
                    </span>
                  );
                },
              },
              {
                key: 'status',
                label: '状态 / 下一步',
                render: (r) => {
                  if (r.status === 'PENDING_LAUNCH') {
                    return <span className="action-cue-pill is-urgent">去拉群 <ArrowRight size={11} /></span>;
                  }
                  if (r.status === 'GROUP_READY') {
                    return <span className="action-cue-pill">启动首阶段 <ArrowRight size={11} /></span>;
                  }
                  if (r.status === 'WAITING_APPROVAL') {
                    return <span className="action-cue-pill is-urgent">立即审批 <ArrowRight size={11} /></span>;
                  }
                  return (
                    <span className={`badge ${statusBadgeClass(r.status)}`}>
                      <span className="status-pill-dot" />
                      {statusDisplayLabel(r.status)}
                    </span>
                  );
                },
              },
              {
                key: 'owner',
                label: '负责人',
                render: (r) => {
                  let overrideMap: Record<string, number> = {};
                  if (r.stageOwnersJson) {
                    try {
                      const parsed = JSON.parse(r.stageOwnersJson);
                      if (parsed && typeof parsed === 'object') {
                        overrideMap = parsed;
                      }
                    } catch {
                      overrideMap = {};
                    }
                  }
                  const pipe = pipelines.find((p) => p.id === r.templateId);
                  const stages = pipe?.stages || [];
                  const entries: Array<{ key: string; stageName: string; user: UserOption }> = [];
                  const seenKeys = new Set<string>();

                  for (const st of stages) {
                    const uid = overrideMap[st.stageKey] || st.ownerUserId || 0;
                    if (uid > 0) {
                      const u = userOptions.find((item) => item.id === uid);
                      if (u) {
                        entries.push({ key: st.stageKey, stageName: st.name, user: u });
                        seenKeys.add(st.stageKey);
                      }
                    }
                  }
                  for (const [stageKey, uid] of Object.entries(overrideMap)) {
                    if (!seenKeys.has(stageKey) && uid > 0) {
                      const u = userOptions.find((item) => item.id === uid);
                      if (u) {
                        entries.push({ key: stageKey, stageName: stageKey, user: u });
                      }
                    }
                  }

                  if (entries.length === 0) {
                    const fallbackCreator = userOptions.find((u) => u.username === r.createdBy || u.id === r.ownerUserId);
                    if (fallbackCreator) {
                      return (
                        <span className="stage-owner-chip">
                          {fallbackCreator.avatarUrl ? (
                            <img src={fallbackCreator.avatarUrl} alt={fallbackCreator.displayName} className="feishu-mention-avatar" />
                          ) : (
                            <span className="feishu-mention-avatar">{fallbackCreator.displayName.slice(0, 1)}</span>
                          )}
                          <span>{fallbackCreator.displayName}</span>
                        </span>
                      );
                    }
                    return <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>{r.createdBy || '-'}</span>;
                  }
                  const uniqueUserIds = Array.from(new Set(entries.map((e) => e.user.id)));
                  if (uniqueUserIds.length === 1 && entries.length > 1) {
                    const u = entries[0].user;
                    return (
                      <div className="stage-owner-list" title={entries.map((e) => `${e.stageName}：${e.user.displayName}`).join(' / ')}>
                        <span className="stage-owner-chip">
                          {u.avatarUrl ? (
                            <img src={u.avatarUrl} alt={u.displayName} className="feishu-mention-avatar" />
                          ) : (
                            <span className="feishu-mention-avatar">{u.displayName.slice(0, 1)}</span>
                          )}
                          <span>{u.displayName}</span>
                        </span>
                      </div>
                    );
                  }
                  const visibleEntries = entries.slice(0, 2);
                  const restCount = entries.length - visibleEntries.length;
                  return (
                    <div className="stage-owner-list" title={entries.map((e) => `${e.stageName}：${e.user.displayName}`).join(' / ')}>
                      {visibleEntries.map((item) => (
                        <span
                          key={item.key}
                          className="stage-owner-chip"
                          title={`${item.stageName}：${item.user.displayName}`}
                        >
                          {item.user.avatarUrl ? (
                            <img src={item.user.avatarUrl} alt={item.user.displayName} className="feishu-mention-avatar" />
                          ) : (
                            <span className="feishu-mention-avatar">{item.user.displayName.slice(0, 1)}</span>
                          )}
                          <span className="stage-owner-chip-stage">{item.stageName}</span>
                          <span>{item.user.displayName}</span>
                        </span>
                      ))}
                      {restCount > 0 && (
                        <span className="badge" style={{ fontSize: '0.7rem', padding: '1px 6px' }}>+{restCount}</span>
                      )}
                    </div>
                  );
                },
              },
            ]}
          />
          )}
        </>
      )}

      {projectTab === 'memories' && currentProjectId > 0 && (
        <ProjectMemoryPanel projectId={currentProjectId} />
      )}

      {projectTab === 'settings' && currentProject && (
        <ProjectSettingsPanel project={currentProject} onSaved={load} />
      )}
      </>
      )}

      <CreateRequirementModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        fixedProjectId={currentProjectId || undefined}
        fixedProjectName={currentProject?.name}
        onCreated={() => load()}
      />
    </div>
  );
}
