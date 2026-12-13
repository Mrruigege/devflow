import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderGit2,
  GitBranch,
  Layers,
  Lock,
  Plus,
  Search,
  Settings2,
  Star,
  Tag,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { apiRequest, getCached, getUsername, isAdmin, setCached } from '../api/client';
import { ModalDialog } from '../components/ModalDialog';
import { useToast } from '../components/ToastProvider';

interface ProjectRepoItem {
  id?: number;
  name: string;
  repoRole: string;
  repoPath?: string;
  gitRemoteUrl?: string;
  baseBranch: string;
  gitMergeStrategy: string;
  jenkinsJobName?: string;
  jenkinsParamsJson?: string;
  deploySpec?: string;
  description?: string;
  primaryRepo: boolean;
}

interface OwnerSummary {
  id: number;
  username: string;
  displayName: string;
  avatarUrl?: string;
  feishuBound?: boolean;
}

interface ProjectItem {
  id: number;
  code: string;
  name: string;
  repoPath: string;
  gitRemoteUrl?: string;
  baseBranch: string;
  gitMergeStrategy: string;
  branchPrefix: string;
  tagEnabled: boolean;
  tagPattern?: string;
  tagStrategy: string;
  worktreeRoot: string;
  projectRules?: string;
  repositories?: ProjectRepoItem[];
  ownerUserIds?: number[];
  owners?: OwnerSummary[];
  accessible?: boolean;
}

interface RequirementSummary {
  projectId: number;
  templateId: number;
  status: string;
  currentStageKey?: string | null;
}

interface PipelineSummary {
  id: number;
  name: string;
  stages: Array<{ stageKey: string; name: string; stageOrder?: number }>;
}

interface StageBucket {
  key: string;
  label: string;
  count: number;
  isUrgent: boolean;
  isDone: boolean;
  order: number;
}

interface ProjectRunStats {
  total: number;
  active: number;
  waiting: number;
  completed: number;
  buckets: StageBucket[];
}

const REPO_ROLE_LABELS: Record<string, string> = {
  BACKEND: '后端服务',
  FRONTEND: '前端应用',
  MOBILE: '移动端',
  INFRA: '基础设施 / 运维',
  SHARED: '公共库 / SDK',
  GENERAL: '通用仓库',
};

const TAG_STRATEGY_LABELS: Record<string, string> = {
  MANUAL: '人工确认后打 Tag',
  ON_APPROVE: '审批通过后自动打 Tag',
  ON_DEPLOY: '部署上线阶段打 Tag',
};

function extractRepoNameFromUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const withoutGit = trimmed.replace(/\.git$/i, '');
  const segs = withoutGit.split(/[/:]/).filter(Boolean);
  return segs[segs.length - 1] || '';
}

function shortenGitUrl(rawUrl?: string): string {
  if (!rawUrl) return '';
  return rawUrl
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^git@([^:]+):/i, '$1/')
    .replace(/\.git$/i, '');
}

function buildProjectRunStats(
  runs: RequirementSummary[],
  pipelines: PipelineSummary[]
): Record<number, ProjectRunStats> {
  const stageMetaMap = new Map<string, { name: string; order: number }>();
  for (const pipe of pipelines) {
    for (const st of pipe.stages || []) {
      stageMetaMap.set(`${pipe.id}:${st.stageKey}`, {
        name: st.name || st.stageKey,
        order: st.stageOrder ?? 50,
      });
      if (!stageMetaMap.has(st.stageKey)) {
        stageMetaMap.set(st.stageKey, {
          name: st.name || st.stageKey,
          order: st.stageOrder ?? 50,
        });
      }
    }
  }

  const grouped: Record<
    number,
    { total: number; active: number; waiting: number; completed: number; bucketMap: Map<string, StageBucket> }
  > = {};

  const addBucket = (pid: number, key: string, label: string, isUrgent: boolean, isDone: boolean, order: number) => {
    const entry = grouped[pid];
    const existing = entry.bucketMap.get(key);
    if (existing) {
      existing.count += 1;
      if (isUrgent) existing.isUrgent = true;
    } else {
      entry.bucketMap.set(key, { key, label, count: 1, isUrgent, isDone, order });
    }
  };

  for (const r of runs) {
    if (!grouped[r.projectId]) {
      grouped[r.projectId] = { total: 0, active: 0, waiting: 0, completed: 0, bucketMap: new Map() };
    }
    const entry = grouped[r.projectId];
    entry.total += 1;

    if (r.status === 'COMPLETED') {
      entry.completed += 1;
      addBucket(r.projectId, '__COMPLETED__', '已完成', false, true, 900);
    } else if (r.status === 'TERMINATED' || r.status === 'FAILED') {
      addBucket(r.projectId, '__STOPPED__', r.status === 'FAILED' ? '异常' : '已终止', false, false, 940);
    } else if (r.status === 'PENDING_LAUNCH') {
      entry.active += 1;
      entry.waiting += 1;
      addBucket(r.projectId, '__PENDING_LAUNCH__', '待拉群', true, false, 5);
    } else if (r.status === 'GROUP_READY') {
      entry.active += 1;
      entry.waiting += 1;
      addBucket(r.projectId, '__GROUP_READY__', '待启动', true, false, 10);
    } else {
      entry.active += 1;
      const isWait = r.status === 'WAITING_APPROVAL';
      if (isWait) entry.waiting += 1;
      const stageKey = r.currentStageKey || '';
      const meta = stageMetaMap.get(`${r.templateId}:${stageKey}`) || stageMetaMap.get(stageKey);
      const label = meta?.name || stageKey || '进行中';
      const order = 20 + (meta?.order ?? 50);
      addBucket(r.projectId, `stage:${label}`, label, isWait, false, order);
    }
  }

  const result: Record<number, ProjectRunStats> = {};
  for (const [pidStr, data] of Object.entries(grouped)) {
    const pid = Number(pidStr);
    result[pid] = {
      total: data.total,
      active: data.active,
      waiting: data.waiting,
      completed: data.completed,
      buckets: Array.from(data.bucketMap.values()).sort((a, b) => a.order - b.order || b.count - a.count),
    };
  }
  return result;
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const { notify } = useToast();
  const admin = isAdmin();
  const [projects, setProjects] = useState<ProjectItem[]>(() => getCached<ProjectItem[]>('projects:list') ?? []);
  const [runStats, setRunStats] = useState<Record<number, ProjectRunStats>>({});
  const [userOptions, setUserOptions] = useState<OwnerSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Inline owner picker modal directly from project card
  const [ownerModalProject, setOwnerModalProject] = useState<ProjectItem | null>(null);
  const [selectedOwnerIds, setSelectedOwnerIds] = useState<number[]>([]);
  const [savingOwners, setSavingOwners] = useState(false);

  // Project create modal (Progressive Disclosure)
  const [projOpen, setProjOpen] = useState(false);
  const [showAdvancedCreate, setShowAdvancedCreate] = useState(false);
  const [pName, setPName] = useState('');
  const [createOwnerIds, setCreateOwnerIds] = useState<number[]>([]);
  const [repositories, setRepositories] = useState<ProjectRepoItem[]>([]);
  const [branchPrefix, setBranchPrefix] = useState('feat/');
  const [tagEnabled, setTagEnabled] = useState(false);
  const [tagPattern, setTagPattern] = useState('v{yyyyMMdd}-{run_code}');
  const [tagStrategy, setTagStrategy] = useState('ON_DEPLOY');
  const [projectRules, setProjectRules] = useState('');

  const load = async () => {
    try {
      const [list, runs, pipelines, users] = await Promise.all([
        apiRequest<ProjectItem[]>('/api/projects'),
        apiRequest<RequirementSummary[]>('/api/requirements'),
        apiRequest<PipelineSummary[]>('/api/pipelines').catch(() => [] as PipelineSummary[]),
        apiRequest<OwnerSummary[]>('/api/auth/users/options').catch(() => [] as OwnerSummary[]),
      ]);
      setCached('projects:list', list);
      setProjects(list);
      setUserOptions(users);
      setRunStats(buildProjectRunStats(runs, pipelines));
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载项目失败', 'error');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.gitRemoteUrl || '').toLowerCase().includes(q) ||
        (p.owners || []).some((o) => o.displayName.toLowerCase().includes(q))
    );
  }, [projects, searchQuery]);

  const openOwnerModal = (e: React.MouseEvent, project: ProjectItem) => {
    e.stopPropagation();
    setOwnerModalProject(project);
    setSelectedOwnerIds(project.ownerUserIds ? [...project.ownerUserIds] : []);
  };

  const toggleOwnerId = (uid: number, setter: React.Dispatch<React.SetStateAction<number[]>>) => {
    setter((prev) => (prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]));
  };

  const saveProjectOwners = async () => {
    if (!ownerModalProject) return;
    setSavingOwners(true);
    try {
      const updated = await apiRequest<ProjectItem>(`/api/projects/${ownerModalProject.id}/owners`, {
        method: 'PUT',
        body: JSON.stringify({ ownerUserIds: selectedOwnerIds }),
      });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setOwnerModalProject(null);
      notify('项目负责人已更新', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '更新项目负责人失败', 'error');
    } finally {
      setSavingOwners(false);
    }
  };

  const openCreate = () => {
    setPName('');
    setShowAdvancedCreate(false);
    const me = userOptions.find((u) => u.username === getUsername());
    setCreateOwnerIds(me ? [me.id] : []);
    setRepositories([
      {
        name: '',
        repoRole: 'BACKEND',
        gitRemoteUrl: '',
        baseBranch: 'main',
        gitMergeStrategy: 'CREATE_MR',
        description: '',
        primaryRepo: true,
      },
    ]);
    setBranchPrefix('feat/');
    setTagEnabled(false);
    setTagPattern('v{yyyyMMdd}-{run_code}');
    setTagStrategy('ON_DEPLOY');
    setProjectRules('');
    setProjOpen(true);
  };

  const handlePrimaryUrlChange = (url: string) => {
    const inferred = extractRepoNameFromUrl(url);
    setRepositories((prev) => {
      const next = [...prev];
      const first = next[0] || {
        name: '',
        repoRole: 'BACKEND',
        gitRemoteUrl: '',
        baseBranch: 'main',
        gitMergeStrategy: 'CREATE_MR',
        description: '',
        primaryRepo: true,
      };
      const prevInferred = extractRepoNameFromUrl(first.gitRemoteUrl || '');
      const shouldFillRepoName = !first.name.trim() || first.name === prevInferred;
      next[0] = {
        ...first,
        gitRemoteUrl: url,
        name: shouldFillRepoName ? inferred : first.name,
      };
      return next;
    });
    if (inferred && !pName.trim()) {
      setPName(inferred);
    }
  };

  const updateRepoField = (idx: number, patch: Partial<ProjectRepoItem>) => {
    setRepositories((prev) =>
      prev.map((item, i) => {
        if (patch.primaryRepo) {
          return { ...item, ...(i === idx ? patch : {}), primaryRepo: i === idx };
        }
        if (i === idx) {
          const updated = { ...item, ...patch };
          if (patch.gitRemoteUrl !== undefined && !item.name.trim()) {
            const autoName = extractRepoNameFromUrl(patch.gitRemoteUrl);
            if (autoName) updated.name = autoName;
          }
          return updated;
        }
        return item;
      })
    );
  };

  const addRepoRow = () => {
    setShowAdvancedCreate(true);
    setRepositories((prev) => [
      ...prev,
      {
        name: '',
        repoRole: 'FRONTEND',
        gitRemoteUrl: '',
        baseBranch: 'main',
        gitMergeStrategy: 'CREATE_MR',
        description: '',
        primaryRepo: prev.length === 0,
      },
    ]);
  };

  const removeRepoRow = (idx: number) => {
    setRepositories((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((_, i) => i !== idx);
      if (!next.some((r) => r.primaryRepo) && next.length > 0) {
        next[0] = { ...next[0], primaryRepo: true };
      }
      return next;
    });
  };

  const saveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanProjectName = pName.trim();
    if (!cleanProjectName) return;

    // Auto-derive first repo name if user left it empty in simple mode
    const normalizedRepos = repositories.map((r, idx) => {
      const autoName =
        r.name.trim() ||
        extractRepoNameFromUrl(r.gitRemoteUrl || '') ||
        (idx === 0 ? cleanProjectName : '');
      return { ...r, name: autoName };
    });

    const validRepos = normalizedRepos.filter((r) => r.name.trim());
    const primary = validRepos.find((r) => r.primaryRepo) || validRepos[0];
    try {
      const body = JSON.stringify({
        name: cleanProjectName,
        gitRemoteUrl: primary.gitRemoteUrl || '',
        baseBranch: primary.baseBranch || 'main',
        gitMergeStrategy: primary.gitMergeStrategy || 'CREATE_MR',
        branchPrefix,
        tagEnabled,
        tagPattern,
        tagStrategy,
        projectRules,
        ownerUserIds: createOwnerIds,
        repositories: validRepos.map((r) => ({
          id: r.id ?? null,
          name: r.name.trim(),
          repoRole: r.repoRole || 'GENERAL',
          gitRemoteUrl: r.gitRemoteUrl?.trim() || '',
          baseBranch: r.baseBranch.trim() || 'main',
          gitMergeStrategy: r.gitMergeStrategy || 'CREATE_MR',
          description: r.description?.trim() || '',
          primaryRepo: r === primary,
        })),
      });
      await apiRequest('/api/projects', { method: 'POST', body });
      setProjOpen(false);
      notify('研发项目已创建', 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存项目失败', 'error');
    }
  };

  const primaryCreateRepo = repositories[0] || {
    name: '',
    repoRole: 'BACKEND',
    gitRemoteUrl: '',
    baseBranch: 'main',
    gitMergeStrategy: 'CREATE_MR',
    primaryRepo: true,
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>研发项目</h1>
          <p className="page-subtitle">按项目管理需求流水线、负责人权限、多代码仓库与交付规范</p>
        </div>
        <div className="actions-row">
          {projects.length > 2 && (
            <div style={{ position: 'relative' }}>
              <Search size={15} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input
                type="search"
                className="search-input"
                placeholder="搜索项目或负责人..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ minWidth: 210 }}
              />
            </div>
          )}
          {admin && (
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} /> 新建项目
            </button>
          )}
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: 48 }}>
          <FolderGit2 size={40} color="var(--primary)" style={{ marginBottom: 12 }} />
          <h3 style={{ margin: '0 0 8px' }}>还没有研发项目</h3>
          <p className="page-subtitle" style={{ marginBottom: 18 }}>
            只需填写项目名称或粘贴 Git 仓库地址，5 秒即可开启自动化研发流水线。
          </p>
          {admin && (
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} /> 创建第一个项目
            </button>
          )}
        </div>
      ) : (
        <div className="card-grid">
          {filteredProjects.map((p) => {
            const st = runStats[p.id] || { total: 0, active: 0, waiting: 0, completed: 0, buckets: [] };
            const owners = p.owners || [];
            const repoCount = p.repositories?.length || 1;
            const canEnter = admin || p.accessible !== false;
            const shortUrl = shortenGitUrl(p.gitRemoteUrl);
            const pct = st.total > 0 ? Math.round((st.completed / st.total) * 100) : 0;

            const handleEnterProject = () => {
              if (!canEnter) {
                notify(`您不是项目「${p.name}」的负责人，无权进入查看`, 'error');
                return;
              }
              navigate(`/projects/${p.id}`);
            };

            return (
              <article
                key={p.id}
                className={`bot-card project-card${canEnter ? '' : ' is-locked'}`}
                role="button"
                tabIndex={0}
                onClick={handleEnterProject}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleEnterProject();
                  }
                }}
              >
                {/* Header: Icon + Name + Clean Short Repo Domain */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 9,
                        flexShrink: 0,
                        background: 'var(--surface-muted)',
                        border: '1px solid var(--border)',
                        color: 'var(--primary)',
                        display: 'grid',
                        placeItems: 'center',
                      }}
                    >
                      <FolderGit2 size={18} />
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="project-card-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.name}
                      </div>
                      {shortUrl ? (
                        p.gitRemoteUrl?.startsWith('http') ? (
                          <a
                            href={p.gitRemoteUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              fontSize: '0.75rem',
                              color: 'var(--text-muted)',
                              marginTop: 2,
                              maxWidth: '100%',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              textDecoration: 'none',
                            }}
                          >
                            <ExternalLink size={11} style={{ flexShrink: 0 }} /> {shortUrl}
                          </a>
                        ) : (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {shortUrl}
                          </div>
                        )
                      ) : (
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                          本地托管 Git 仓库
                        </div>
                      )}
                    </div>
                  </div>

                  {st.waiting > 0 && (
                    <span className="badge badge-orange" style={{ flexShrink: 0 }}>
                      <span className="status-pill-dot" /> {st.waiting} 待处理
                    </span>
                  )}
                </div>

                {/* Project Owners Bar */}
                <div className="project-owners-bar">
                  {owners.length > 0 ? (
                    owners.map((u) => (
                      <span key={u.id} className="stage-owner-chip" title={`项目负责人：${u.displayName}`}>
                        {u.avatarUrl ? (
                          <img src={u.avatarUrl} alt={u.displayName} className="feishu-mention-avatar" />
                        ) : (
                          <span className="feishu-mention-avatar">{u.displayName.slice(0, 1)}</span>
                        )}
                        {u.displayName}
                      </span>
                    ))
                  ) : (
                    <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>未指定负责人</span>
                  )}
                  {admin && (
                    <button
                      type="button"
                      className="project-owners-add-btn"
                      onClick={(e) => openOwnerModal(e, p)}
                      title="配置项目负责人（控制访问权限）"
                    >
                      <UserPlus size={11} /> {owners.length > 0 ? '调整' : '设负责人'}
                    </button>
                  )}
                </div>

                {/* Clean Pipeline Progress & Active Stage Summary (Low Visual Noise) */}
                <div className="project-pipeline-box">
                  <div className="project-pipeline-head">
                    <span>需求交付进度</span>
                    <span style={{ color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
                      {st.total > 0 ? `已完成 ${st.completed} / ${st.total}` : '0 需求'}
                    </span>
                  </div>

                  {st.total > 0 ? (
                    <>
                      <div className="stage-progress-track" style={{ height: 5 }}>
                        <div
                          className="stage-progress-fill"
                          style={{
                            width: `${Math.max(st.completed > 0 ? 8 : 0, pct)}%`,
                            background: pct === 100 ? 'var(--success)' : 'var(--primary)',
                          }}
                        />
                      </div>
                      <div className="project-pipeline-pills">
                        {st.buckets.slice(0, 4).map((b) => (
                          <span
                            key={b.key}
                            className={`badge ${b.isUrgent ? 'badge-orange' : b.isDone ? 'badge-green' : ''}`}
                          >
                            {b.label} {b.count}
                          </span>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      点击进入项目即可发起第一条需求
                    </div>
                  )}
                </div>

                {/* Footer: Crisp Neutral Metadata + Enter CTA */}
                <div className="card-enter-footer">
                  <div className="card-enter-stats" style={{ color: 'var(--text-muted)', fontSize: '0.76rem', gap: 10 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Layers size={12} /> {repoCount} 仓库
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <GitBranch size={12} /> {p.baseBranch || 'main'}
                    </span>
                    {p.tagEnabled && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <Tag size={11} /> Tag
                      </span>
                    )}
                  </div>
                  {canEnter ? (
                    <span className="card-enter-cta">
                      进入 <ArrowRight size={13} />
                    </span>
                  ) : (
                    <span className="badge" style={{ flexShrink: 0, gap: 4 }}>
                      <Lock size={11} /> 仅负责人可见
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Quick Project Owner Assignment Modal */}
      <ModalDialog
        open={!!ownerModalProject}
        size="md"
        title={ownerModalProject ? `项目负责人 · ${ownerModalProject.name}` : '项目负责人'}
        onClose={() => setOwnerModalProject(null)}
      >
        <div className="form-stack">
          <p className="page-subtitle" style={{ margin: 0 }}>
            普通成员仅能进入自己担任负责人的项目查看需求；系统管理员可访问全部项目。
          </p>
          {userOptions.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
              暂无可选的飞书用户，请先使用飞书扫码登录同步账号。
            </div>
          ) : (
            <div className="owner-picker-list">
              {userOptions.map((u) => {
                const checked = selectedOwnerIds.includes(u.id);
                return (
                  <div
                    key={u.id}
                    role="button"
                    tabIndex={0}
                    className={`owner-picker-item ${checked ? 'selected' : ''}`}
                    onClick={() => toggleOwnerId(u.id, setSelectedOwnerIds)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleOwnerId(u.id, setSelectedOwnerIds);
                      }
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      {u.avatarUrl ? (
                        <img
                          src={u.avatarUrl}
                          alt={u.displayName}
                          style={{ width: 32, height: 32, borderRadius: '999px', objectFit: 'cover', flexShrink: 0 }}
                        />
                      ) : (
                        <div
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: '999px',
                            flexShrink: 0,
                            background: 'var(--primary-soft)',
                            color: 'var(--primary)',
                            display: 'grid',
                            placeItems: 'center',
                            fontWeight: 700,
                            fontSize: '0.84rem',
                          }}
                        >
                          {u.displayName.slice(0, 1)}
                        </div>
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>
                          {u.displayName}
                        </div>
                        {u.username && !u.username.startsWith('feishu_') && u.username !== u.displayName && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{u.username}</div>
                        )}
                      </div>
                    </div>
                    <div
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: 6,
                        flexShrink: 0,
                        border: checked ? '1px solid var(--primary)' : '1px solid var(--border-strong)',
                        background: checked ? 'var(--primary)' : 'transparent',
                        color: '#fff',
                        display: 'grid',
                        placeItems: 'center',
                      }}
                    >
                      {checked && <Check size={13} />}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setOwnerModalProject(null)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" disabled={savingOwners} onClick={saveProjectOwners}>
              {savingOwners ? '保存中...' : `保存 (${selectedOwnerIds.length})`}
            </button>
          </div>
        </div>
      </ModalDialog>

      {/* Progressive 5-Second Project Create Modal */}
      <ModalDialog
        open={projOpen}
        size={showAdvancedCreate ? 'xl' : 'md'}
        title="新建研发项目"
        onClose={() => setProjOpen(false)}
      >
        <form className="form-stack" onSubmit={saveProject}>
          <div className="field">
            <label htmlFor="p-git-url">Git 远程仓库地址（选填，粘贴自动识别名称）</label>
            <input
              id="p-git-url"
              value={primaryCreateRepo.gitRemoteUrl || ''}
              onChange={(e) => handlePrimaryUrlChange(e.target.value)}
              placeholder="https://github.com/org/repo.git 或 https://gitee.com/org/repo.git"
            />
            <span className="field-hint">
              {primaryCreateRepo.gitRemoteUrl?.trim()
                ? `已识别主仓库名：${primaryCreateRepo.name || extractRepoNameFromUrl(primaryCreateRepo.gitRemoteUrl) || pName || '自动匹配'}`
                : '如果是从零开始的新项目，留空即可，系统会自动初始化本地 Git 仓库。'}
            </span>
          </div>

          <div className="field">
            <label htmlFor="p-name">项目名称</label>
            <input
              id="p-name"
              value={pName}
              onChange={(e) => setPName(e.target.value)}
              required
              placeholder="例如：订单中心 / DevFlow 工作台"
            />
          </div>

          {userOptions.length > 0 && (
            <div className="field">
              <label>项目负责人（控制项目访问与飞书通知）</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {userOptions.map((u) => {
                  const selected = createOwnerIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      className={`btn btn-sm ${selected ? 'btn-primary' : ''}`}
                      onClick={() => toggleOwnerId(u.id, setCreateOwnerIds)}
                      style={{ borderRadius: 999, padding: '4px 10px 4px 5px' }}
                    >
                      {u.avatarUrl ? (
                        <img src={u.avatarUrl} alt={u.displayName} className="feishu-mention-avatar" />
                      ) : (
                        <span className="feishu-mention-avatar">{u.displayName.slice(0, 1)}</span>
                      )}
                      {u.displayName}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Progressive Disclosure: Advanced Multi-Repo & Git Delivery Rules */}
          <div className="progressive-section">
            <button
              type="button"
              className="progressive-toggle"
              onClick={() => setShowAdvancedCreate((v) => !v)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                <Settings2 size={14} color="var(--text-secondary)" />
                <span>高级仓库、多仓协作与交付规范</span>
                <span className="progressive-toggle-sub">
                  已预设 {primaryCreateRepo.baseBranch || 'main'} 基线 · 特性分支 {branchPrefix} · MR 合并
                  {repositories.length > 1 ? ` · 共 ${repositories.length} 个仓库` : ''}
                </span>
              </span>
              {showAdvancedCreate ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {showAdvancedCreate && (
              <div className="progressive-body">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600, fontSize: '0.84rem' }}>
                    关联代码仓库（前后端分离项目可同时挂载多个仓库）
                  </span>
                  <button type="button" className="btn btn-sm" onClick={addRepoRow}>
                    <Plus size={13} /> 添加子仓库
                  </button>
                </div>

                <div className="form-stack">
                  {repositories.map((repo, idx) => (
                    <div key={idx} className="stage-card" style={{ background: 'var(--surface-muted)', padding: 14 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <strong style={{ fontSize: '0.84rem' }}>仓库 #{idx + 1}</strong>
                          {repo.primaryRepo ? (
                            <span className="badge badge-blue">
                              <Star size={11} /> 主仓库
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => updateRepoField(idx, { primaryRepo: true })}
                            >
                              设为主仓库
                            </button>
                          )}
                        </div>
                        {repositories.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => removeRepoRow(idx)}
                          >
                            <Trash2 size={12} /> 移除
                          </button>
                        )}
                      </div>

                      <div className="form-grid-2">
                        <div className="field">
                          <label>仓库名称</label>
                          <input
                            value={repo.name}
                            onChange={(e) => updateRepoField(idx, { name: e.target.value })}
                            placeholder={idx === 0 && pName ? pName : '例如：order-backend / order-web'}
                          />
                        </div>
                        <div className="field">
                          <label>职责分类</label>
                          <select
                            value={repo.repoRole}
                            onChange={(e) => updateRepoField(idx, { repoRole: e.target.value })}
                          >
                            {Object.entries(REPO_ROLE_LABELS).map(([k, label]) => (
                              <option key={k} value={k}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {idx > 0 && (
                        <div className="field">
                          <label>Git 远程仓库地址（选填）</label>
                          <input
                            value={repo.gitRemoteUrl || ''}
                            onChange={(e) => updateRepoField(idx, { gitRemoteUrl: e.target.value })}
                            placeholder="https://github.com/org/sub-repo.git"
                          />
                        </div>
                      )}

                      <div className="form-grid-2">
                        <div className="field">
                          <label>基线分支</label>
                          <input
                            value={repo.baseBranch}
                            onChange={(e) => updateRepoField(idx, { baseBranch: e.target.value })}
                            placeholder="main / master / develop"
                          />
                        </div>
                        <div className="field">
                          <label>合并策略</label>
                          <select
                            value={repo.gitMergeStrategy || 'CREATE_MR'}
                            onChange={(e) => updateRepoField(idx, { gitMergeStrategy: e.target.value })}
                          >
                            <option value="CREATE_MR">拉特性分支 → 提 MR/PR 合并（推荐）</option>
                            <option value="DIRECT_COMMIT">直接在基线分支提交</option>
                            <option value="MERGE_LOCAL">特性分支开发 → 本地合并推送</option>
                          </select>
                        </div>
                      </div>

                      <div className="field">
                        <label>仓库职责说明（选填，自动注入给 AI 了解技术栈与边界）</label>
                        <input
                          value={repo.description || ''}
                          onChange={(e) => updateRepoField(idx, { description: e.target.value })}
                          placeholder="例如：Spring Boot 3 核心后端服务；前端代码位于 web 仓库"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="form-grid-2" style={{ paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                  <div className="field">
                    <label htmlFor="p-prefix">特性分支前缀</label>
                    <input
                      id="p-prefix"
                      value={branchPrefix}
                      onChange={(e) => setBranchPrefix(e.target.value)}
                      placeholder="feat/"
                    />
                  </div>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: '0.84rem', paddingTop: 22 }}>
                    <input
                      type="checkbox"
                      checked={tagEnabled}
                      onChange={(e) => setTagEnabled(e.target.checked)}
                      style={{ width: 'auto' }}
                    />
                    启用发布自动打 Tag
                  </label>
                </div>

                {tagEnabled && (
                  <div className="form-grid-2">
                    <div className="field">
                      <label htmlFor="p-tag-strategy">打 Tag 时机</label>
                      <select id="p-tag-strategy" value={tagStrategy} onChange={(e) => setTagStrategy(e.target.value)}>
                        {Object.entries(TAG_STRATEGY_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="p-tag-pattern">Tag 命名模板</label>
                      <input id="p-tag-pattern" value={tagPattern} onChange={(e) => setTagPattern(e.target.value)} />
                    </div>
                  </div>
                )}

                <div className="field">
                  <label htmlFor="p-rules">项目简要说明（选填，展示在项目页顶部）</label>
                  <textarea
                    id="p-rules"
                    value={projectRules}
                    onChange={(e) => setProjectRules(e.target.value)}
                    rows={2}
                    placeholder="简述项目业务定位或核心约束..."
                  />
                </div>
              </div>
            )}
          </div>

          <div className="actions-row" style={{ justifyContent: 'flex-end', paddingTop: 4 }}>
            <button type="button" className="btn" onClick={() => setProjOpen(false)}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={!pName.trim()}>
              创建项目
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
