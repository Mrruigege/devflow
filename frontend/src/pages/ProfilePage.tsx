import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  FolderGit2,
  GitBranch,
  KeyRound,
  Moon,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sliders,
  Star,
  Sun,
  Monitor,
  Trash2,
  User,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import { apiRequest, updateProfileCache } from '../api/client';
import { ModalDialog } from '../components/ModalDialog';
import { useToast } from '../components/ToastProvider';

interface UserProfile {
  id: number;
  username: string;
  displayName: string;
  avatarUrl?: string;
  email?: string;
  role: 'ADMIN' | 'USER';
  enabled: boolean;
  status?: string;
  feishuOpenId: string;
  feishuUnionId?: string;
  hasPassword?: boolean;
  themePreference: 'system' | 'light' | 'dark';
  defaultTemplateId: number | null;
  createdAt?: string;
  gitAccountCount: number;
}

interface GitAccount {
  id: number;
  provider: 'GITHUB' | 'GITEE' | 'GITLAB';
  serverUrl: string;
  accountLabel: string;
  gitUsername: string;
  gitName: string;
  gitEmail: string;
  avatarUrl: string;
  maskedToken: string;
  scopes: string;
  defaultAccount: boolean;
  verified: boolean;
  lastVerifiedAt?: string;
  createdAt?: string;
}

interface WorkbenchRun {
  id: number;
  runCode: string;
  projectId: number;
  projectName: string;
  projectCode: string;
  title: string;
  status: string;
  currentStageKey?: string;
  createdBy: string;
  createdAt?: string;
}

interface PipelineOption {
  id: number;
  code: string;
  name: string;
  defaultTemplate?: boolean;
}

type ProfileTab = 'git' | 'mcp' | 'basic' | 'feishu' | 'workbench' | 'preferences';

const STATUS_LABELS: Record<string, { label: string; cls: string; dotColor: string }> = {
  PENDING_LAUNCH: { label: '待拉群', cls: 'badge-orange', dotColor: 'var(--warning)' },
  GROUP_READY: { label: '待启动', cls: 'badge-blue', dotColor: 'var(--primary)' },
  PENDING: { label: '待启动', cls: '', dotColor: 'var(--text-muted)' },
  RUNNING: { label: '执行中', cls: 'badge-info', dotColor: 'var(--info)' },
  WAITING_APPROVAL: { label: '待审批', cls: 'badge-orange', dotColor: 'var(--warning)' },
  COMPLETED: { label: '已完成', cls: 'badge-green', dotColor: 'var(--success)' },
  TERMINATED: { label: '已终止', cls: 'badge-red', dotColor: 'var(--danger)' },
  FAILED: { label: '异常', cls: 'badge-red', dotColor: 'var(--danger)' },
};

const STAGE_LABELS: Record<string, string> = {
  prd_review: '需求评审',
  tech_plan: '技术方案',
  coding: '代码开发',
  code_review: 'Code Review',
  qa_verify: 'QA 测试验收',
  jenkins_deploy: 'Jenkins 部署',
  deploy: '服务部署',
};

function formatStageLabel(stageKey?: string): string {
  if (!stageKey) return '未开始';
  return STAGE_LABELS[stageKey] || stageKey;
}

function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function applyThemePreference(pref: 'system' | 'light' | 'dark') {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (pref === 'system') {
    localStorage.removeItem('color-scheme');
    if (meta) meta.setAttribute('content', 'light dark');
  } else {
    localStorage.setItem('color-scheme', pref);
    if (meta) meta.setAttribute('content', pref);
  }
  window.dispatchEvent(new CustomEvent('devflow-theme-change', { detail: pref }));
}

export function ProfilePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { notify, confirm } = useToast();
  const initialTab = (searchParams.get('tab') as ProfileTab) || 'git';
  const [activeTab, setActiveTab] = useState<ProfileTab>(
    ['git', 'mcp', 'basic', 'feishu', 'workbench', 'preferences'].includes(initialTab) ? initialTab : 'git'
  );
  const [bindingFeishu, setBindingFeishu] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [gitAccounts, setGitAccounts] = useState<GitAccount[]>([]);
  const [myRuns, setMyRuns] = useState<WorkbenchRun[]>([]);
  const [pendingRuns, setPendingRuns] = useState<WorkbenchRun[]>([]);
  const [wbFilter, setWbFilter] = useState<'ALL' | 'ACTIVE' | 'WAITING' | 'COMPLETED'>('ALL');
  const [wbSearch, setWbSearch] = useState('');
  const [pipelines, setPipelines] = useState<PipelineOption[]>([]);

  // Basic profile form
  const [displayName, setDisplayName] = useState('');
  const [feishuOpenId, setFeishuOpenId] = useState('');
  const [themePref, setThemePref] = useState<'system' | 'light' | 'dark'>('system');
  const [defaultTemplateId, setDefaultTemplateId] = useState<string>('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Change password form
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  // Bind Git account modal
  const [gitModalOpen, setGitModalOpen] = useState(false);
  const [gitProvider, setGitProvider] = useState<'GITHUB' | 'GITEE'>('GITHUB');
  const [gitServerUrl, setGitServerUrl] = useState('https://github.com');
  const [gitLabel, setGitLabel] = useState('');
  const [gitToken, setGitToken] = useState('');
  const [gitMakeDefault, setGitMakeDefault] = useState(true);
  const [bindingGit, setBindingGit] = useState(false);
  const [verifyingId, setVerifyingId] = useState<number | null>(null);

  // Personal MCP Access Token
  const [mcpTokenInfo, setMcpTokenInfo] = useState<{ token: string; maskedToken: string } | null>(null);
  const [showMcpToken, setShowMcpToken] = useState(false);
  const [rotatingMcpToken, setRotatingMcpToken] = useState(false);

  const loadAll = async () => {
    try {
      const [prof, accounts, wb, tplList, mcpTok] = await Promise.all([
        apiRequest<UserProfile>('/api/profile'),
        apiRequest<GitAccount[]>('/api/profile/git-accounts'),
        apiRequest<{ myRuns: WorkbenchRun[]; pendingApprovalRuns: WorkbenchRun[] }>('/api/profile/workbench'),
        apiRequest<PipelineOption[]>('/api/pipelines'),
        apiRequest<{ token: string; maskedToken: string }>('/api/profile/mcp-token').catch(() => null),
      ]);
      setProfile(prof);
      if (mcpTok) setMcpTokenInfo(mcpTok);
      setDisplayName(prof.displayName || prof.username);
      setFeishuOpenId(prof.feishuOpenId || '');
      setThemePref(prof.themePreference || 'system');
      setDefaultTemplateId(prof.defaultTemplateId ? String(prof.defaultTemplateId) : '');
      setGitAccounts(accounts);
      setMyRuns(wb.myRuns || []);
      setPendingRuns(wb.pendingApprovalRuns || []);
      setPipelines(tplList || []);
      updateProfileCache(prof.role, prof.displayName);
      if (prof.defaultTemplateId) {
        localStorage.setItem('devflow_default_template_id', String(prof.defaultTemplateId));
      } else {
        localStorage.removeItem('devflow_default_template_id');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载个人中心失败', 'error');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const wbStats = useMemo(() => {
    let running = 0;
    let completed = 0;
    for (const r of myRuns) {
      if (r.status === 'RUNNING' || r.status === 'GROUP_READY' || r.status === 'PENDING_LAUNCH') running += 1;
      if (r.status === 'COMPLETED') completed += 1;
    }
    return { total: myRuns.length, pending: pendingRuns.length, running, completed };
  }, [myRuns, pendingRuns]);

  const filteredMyRuns = useMemo(() => {
    const q = wbSearch.trim().toLowerCase();
    return myRuns.filter((r) => {
      if (wbFilter === 'ACTIVE' && !['RUNNING', 'GROUP_READY', 'PENDING_LAUNCH', 'WAITING_APPROVAL'].includes(r.status)) return false;
      if (wbFilter === 'WAITING' && r.status !== 'WAITING_APPROVAL') return false;
      if (wbFilter === 'COMPLETED' && r.status !== 'COMPLETED') return false;
      if (!q) return true;
      return (
        r.runCode.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        (r.projectName || '').toLowerCase().includes(q)
      );
    });
  }, [myRuns, wbFilter, wbSearch]);

  const openBindGitModal = (provider: 'GITHUB' | 'GITEE' = 'GITHUB') => {
    setGitProvider(provider);
    setGitServerUrl(provider === 'GITHUB' ? 'https://github.com' : 'https://gitee.com');
    setGitLabel('');
    setGitToken('');
    setGitMakeDefault(gitAccounts.length === 0);
    setGitModalOpen(true);
  };

  const switchProvider = (p: 'GITHUB' | 'GITEE') => {
    setGitProvider(p);
    if (p === 'GITHUB' && (gitServerUrl === 'https://gitee.com' || !gitServerUrl)) {
      setGitServerUrl('https://github.com');
    } else if (p === 'GITEE' && (gitServerUrl === 'https://github.com' || !gitServerUrl)) {
      setGitServerUrl('https://gitee.com');
    }
  };

  const handleBindGit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBindingGit(true);
    try {
      await apiRequest<GitAccount>('/api/profile/git-accounts', {
        method: 'POST',
        body: JSON.stringify({
          provider: gitProvider,
          serverUrl: gitServerUrl,
          accountLabel: gitLabel,
          accessToken: gitToken,
          makeDefault: gitMakeDefault,
        }),
      });
      notify(`${gitProvider} 账号验证通过并已绑定`, 'success');
      setGitModalOpen(false);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'PAT 验证或绑定失败', 'error');
    } finally {
      setBindingGit(false);
    }
  };

  const handleVerifyGit = async (acc: GitAccount) => {
    setVerifyingId(acc.id);
    try {
      await apiRequest<GitAccount>(`/api/profile/git-accounts/${acc.id}/verify`, { method: 'POST' });
      notify(`账号 @${acc.gitUsername} 验证通过，信息已刷新`, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : '验证失败', 'error');
      await loadAll();
    } finally {
      setVerifyingId(null);
    }
  };

  const handleSetDefaultGit = async (acc: GitAccount) => {
    try {
      await apiRequest(`/api/profile/git-accounts/${acc.id}/default`, { method: 'PUT' });
      notify(`已将 ${acc.accountLabel || acc.gitUsername} 设为默认 Git 账号`, 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : '设置默认失败', 'error');
    }
  };

  const handleDeleteGit = async (acc: GitAccount) => {
    const ok = await confirm({
      title: '解绑 Git 账号',
      message: `确认解绑 ${acc.provider} 账号「${acc.accountLabel || acc.gitUsername}」吗？`,
      confirmLabel: '确认解绑',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/profile/git-accounts/${acc.id}`, { method: 'DELETE' });
      notify('已解绑 Git 账号', 'success');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : '解绑失败', 'error');
    }
  };

  const saveBasicProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const updated = await apiRequest<UserProfile>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({ displayName }),
      });
      setProfile(updated);
      updateProfileCache(updated.role, updated.displayName);
      window.dispatchEvent(new CustomEvent('devflow-profile-change', { detail: updated.displayName }));
      notify('个人资料已保存', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      notify('两次输入的新密码不一致', 'error');
      return;
    }
    setSavingPwd(true);
    try {
      await apiRequest('/api/auth/password', {
        method: 'PUT',
        body: JSON.stringify({ oldPassword, newPassword }),
      });
      notify('登录密码已修改', 'success');
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      notify(err instanceof Error ? err.message : '修改密码失败', 'error');
    } finally {
      setSavingPwd(false);
    }
  };

  const saveFeishuBinding = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const updated = await apiRequest<UserProfile>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({ feishuOpenId }),
      });
      setProfile(updated);
      notify('飞书身份 Open ID 已更新', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const savePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const tplId = defaultTemplateId ? Number(defaultTemplateId) : null;
      const updated = await apiRequest<UserProfile>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          themePreference: themePref,
          defaultTemplateId: tplId,
          updateDefaultTemplate: true,
        }),
      });
      setProfile(updated);
      applyThemePreference(themePref);
      if (tplId) {
        localStorage.setItem('devflow_default_template_id', String(tplId));
      } else {
        localStorage.removeItem('devflow_default_template_id');
      }
      notify('个人偏好设置已保存', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>个人中心</h1>
          <p className="page-subtitle">
            管理你的代码托管凭证、个人 MCP 接入令牌、飞书身份与个人待办
          </p>
        </div>
        {profile && (
          <div className="actions-row">
            <span className={`badge ${profile.role === 'ADMIN' ? 'badge-blue' : ''}`}>
              <ShieldCheck size={13} /> {profile.role === 'ADMIN' ? '系统管理员' : '普通成员'}
            </span>
            <span className="badge mono">@{profile.username}</span>
          </div>
        )}
      </div>

      {/* Tab Navigation */}
      <div className="pill-tabs" style={{ marginBottom: 20 }}>
        <button
          type="button"
          className={`pill-tab ${activeTab === 'git' ? 'active' : ''}`}
          onClick={() => setActiveTab('git')}
        >
          <GitBranch size={14} /> Git 账号凭证 ({gitAccounts.length})
        </button>
        <button
          type="button"
          className={`pill-tab ${activeTab === 'mcp' ? 'active' : ''}`}
          onClick={() => setActiveTab('mcp')}
        >
          <Cpu size={14} /> MCP 接入令牌
        </button>
        <button
          type="button"
          className={`pill-tab ${activeTab === 'workbench' ? 'active' : ''}`}
          onClick={() => setActiveTab('workbench')}
        >
          <ClipboardList size={14} /> 我的需求与待办
          {pendingRuns.length > 0 && (
            <span className="badge badge-orange" style={{ padding: '1px 6px', fontSize: '0.7rem' }}>
              {pendingRuns.length}
            </span>
          )}
        </button>
        <button
          type="button"
          className={`pill-tab ${activeTab === 'feishu' ? 'active' : ''}`}
          onClick={() => setActiveTab('feishu')}
        >
          <Bell size={14} /> 飞书身份绑定
        </button>
        <button
          type="button"
          className={`pill-tab ${activeTab === 'basic' ? 'active' : ''}`}
          onClick={() => setActiveTab('basic')}
        >
          <User size={14} /> 基本资料与安全
        </button>
        <button
          type="button"
          className={`pill-tab ${activeTab === 'preferences' ? 'active' : ''}`}
          onClick={() => setActiveTab('preferences')}
        >
          <Sliders size={14} /> 个人偏好
        </button>
      </div>

      {/* Tab 1: Git Accounts */}
      {activeTab === 'git' && (
        <div className="form-stack">
          <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
            <div>
              <h3 style={{ margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: 8 }}>
                <GitBranch size={18} color="var(--primary)" /> GitHub / Gitee 登录凭证记录
              </h3>
              <p className="page-subtitle" style={{ margin: 0 }}>
                通过 Personal Access Token（PAT / 私人令牌）校验并记录你的 Git 身份信息（Token 采用 AES-256-GCM 加密存储），用于后续项目仓库绑定、代码提交与 PR 操作。
              </p>
            </div>
            <div className="actions-row">
              <button type="button" className="btn btn-primary" onClick={() => openBindGitModal('GITHUB')}>
                <Plus size={15} /> 绑定 GitHub
              </button>
              <button type="button" className="btn" onClick={() => openBindGitModal('GITEE')}>
                <Plus size={15} /> 绑定 Gitee
              </button>
            </div>
          </div>

          {gitAccounts.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 48 }}>
              <GitBranch size={40} color="var(--primary)" style={{ marginBottom: 12 }} />
              <h3 style={{ margin: '0 0 8px' }}>尚未绑定 GitHub 或 Gitee 账号</h3>
              <p className="page-subtitle" style={{ marginBottom: 18 }}>
                点击上方按钮输入 Personal Access Token（或 Gitee 私人令牌），系统将自动校验并拉取你的 Git 用户名与邮箱信息。
              </p>
              <div className="actions-row" style={{ justifyContent: 'center' }}>
                <button type="button" className="btn btn-primary" onClick={() => openBindGitModal('GITHUB')}>
                  绑定 GitHub 账号
                </button>
                <button type="button" className="btn" onClick={() => openBindGitModal('GITEE')}>
                  绑定 Gitee 账号
                </button>
              </div>
            </div>
          ) : (
            <div className="card-grid">
              {gitAccounts.map((acc) => (
                <article key={acc.id} className="bot-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      {acc.avatarUrl ? (
                        <img
                          src={acc.avatarUrl}
                          alt={acc.gitUsername}
                          style={{ width: 42, height: 42, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--border)' }}
                        />
                      ) : (
                        <div
                          style={{
                            width: 42,
                            height: 42,
                            borderRadius: '50%',
                            background: 'var(--surface-muted)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 700,
                            color: 'var(--primary)',
                          }}
                        >
                          {acc.provider === 'GITHUB' ? 'GH' : acc.provider === 'GITEE' ? 'GE' : 'GL'}
                        </div>
                      )}
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong>{acc.accountLabel || acc.gitUsername}</strong>
                          <span className={`badge ${acc.provider === 'GITHUB' ? 'badge-blue' : acc.provider === 'GITEE' ? 'badge-red' : 'badge-orange'}`}>
                            {acc.provider === 'GITHUB' ? 'GitHub' : acc.provider === 'GITEE' ? 'Gitee' : 'GitLab'}
                          </span>
                          {acc.defaultAccount && (
                            <span className="badge badge-green">
                              <Star size={11} /> 默认
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                          @{acc.gitUsername} {acc.gitName && acc.gitName !== acc.gitUsername ? `· ${acc.gitName}` : ''}
                        </div>
                      </div>
                    </div>
                    <span className={`badge ${acc.verified ? 'badge-green' : 'badge-red'}`}>
                      {acc.verified ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
                      {acc.verified ? '已验证' : '验证失效'}
                    </span>
                  </div>

                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
                    <div>
                      服务地址：
                      <a href={acc.serverUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        {acc.serverUrl} <ExternalLink size={11} />
                      </a>
                    </div>
                    <div>提交邮箱：<code>{acc.gitEmail || '未公开邮箱'}</code></div>
                    <div>Token 凭证：<code>{acc.maskedToken}</code></div>
                    {acc.scopes && <div>权限范围：<code>{acc.scopes}</code></div>}
                    {acc.lastVerifiedAt && (
                      <div>最近校验：{new Date(acc.lastVerifiedAt).toLocaleString()}</div>
                    )}
                  </div>

                  <div className="actions-row" style={{ marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                    {!acc.defaultAccount && (
                      <button type="button" className="btn btn-sm" onClick={() => handleSetDefaultGit(acc)}>
                        <Star size={13} /> 设为默认
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={verifyingId === acc.id}
                      onClick={() => handleVerifyGit(acc)}
                    >
                      <RefreshCw size={13} /> {verifyingId === acc.id ? '校验中...' : '重新验证'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      style={{ marginLeft: 'auto' }}
                      onClick={() => handleDeleteGit(acc)}
                    >
                      <Trash2 size={13} /> 解绑
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab: Personal MCP Access Token */}
      {activeTab === 'mcp' && (
        <div className="form-stack">
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
              <div>
                <h3 style={{ margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <KeyRound size={18} color="var(--primary)" /> 个人 MCP 访问令牌（Personal Access Token）
                </h3>
                <p className="page-subtitle" style={{ margin: 0, maxWidth: 680 }}>
                  当你在本地 IDE（Cursor、Windsurf、Claude Code）或外部业务系统中接入 DevFlow 开放共享的 MCP 服务时，使用此令牌作为 <code>Authorization: Bearer</code> 身份凭证。
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => navigate('/mcps')}
              >
                前往 MCP 能力集市 <ArrowRight size={13} />
              </button>
            </div>

            <div className="mcp-kv-box" style={{ marginTop: 18, padding: '14px 16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="mcp-kv-label" style={{ marginBottom: 4 }}>你的专属访问令牌</div>
                  <code style={{ fontSize: '0.88rem', wordBreak: 'break-all' }}>
                    {mcpTokenInfo
                      ? (showMcpToken ? mcpTokenInfo.token : mcpTokenInfo.maskedToken)
                      : '正在加载令牌...'}
                  </code>
                </div>
                {mcpTokenInfo && (
                  <div className="actions-row" style={{ flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowMcpToken((v) => !v)}
                    >
                      {showMcpToken ? <EyeOff size={13} /> : <Eye size={13} />}
                      {showMcpToken ? '隐藏' : '显示明文'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        navigator.clipboard.writeText(mcpTokenInfo.token);
                        notify('个人 MCP 访问令牌已复制', 'success');
                      }}
                    >
                      <Copy size={13} /> 复制令牌
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={rotatingMcpToken}
                      onClick={async () => {
                        const ok = await confirm({
                          title: '重置个人 MCP 令牌',
                          message: '重置后，当前旧令牌将立即失效，已配置该令牌的本地 IDE 需更新为新令牌。确认重置吗？',
                          confirmLabel: '确认重置',
                          danger: true,
                        });
                        if (!ok) return;
                        setRotatingMcpToken(true);
                        try {
                          const fresh = await apiRequest<{ token: string; maskedToken: string }>(
                            '/api/profile/mcp-token/rotate',
                            { method: 'POST' }
                          );
                          setMcpTokenInfo(fresh);
                          setShowMcpToken(true);
                          notify('个人 MCP 令牌已重置', 'success');
                        } catch (err) {
                          notify(err instanceof Error ? err.message : '重置令牌失败', 'error');
                        } finally {
                          setRotatingMcpToken(false);
                        }
                      }}
                    >
                      <RefreshCw size={13} className={rotatingMcpToken ? 'spin' : undefined} />
                      重置令牌
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="stage-card" style={{ marginTop: 14, fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              <div>
                <strong>提示：区分两种不同的 Token</strong>
              </div>
              <div>
                1. <strong>个人 MCP 接入令牌（此处）</strong>：供你自己用 IDE 或业务系统调用 DevFlow 上的共享 MCP；你在任意 MCP 详情页点击「接入外部 / IDE」时，系统会自动把你的个人令牌填入复制代码里。
              </div>
              <div>
                2. <strong>下游业务系统凭证（如 Jenkins Token）</strong>：已由管理员在 MCP 网关连接配置中加密托管，调用方完全无需关心或重复配置。
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: My Workbench — Plane Issue-List Redesign */}
      {activeTab === 'workbench' && (
        <div className="form-stack">
          {/* 4-Stat Summary Strip */}
          <div className="wb-stat-strip">
            <div className="wb-stat-tile">
              <div className="wb-stat-icon" style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}>
                <AlertCircle size={18} />
              </div>
              <div>
                <div className="wb-stat-num">{wbStats.pending}</div>
                <div className="wb-stat-label">待人工审批</div>
              </div>
            </div>
            <div className="wb-stat-tile">
              <div className="wb-stat-icon" style={{ background: 'var(--info-soft)', color: 'var(--info)' }}>
                <PlayCircle size={18} />
              </div>
              <div>
                <div className="wb-stat-num">{wbStats.running}</div>
                <div className="wb-stat-label">推进中需求</div>
              </div>
            </div>
            <div className="wb-stat-tile">
              <div className="wb-stat-icon" style={{ background: 'var(--success-soft)', color: 'var(--success)' }}>
                <CheckCircle2 size={18} />
              </div>
              <div>
                <div className="wb-stat-num">{wbStats.completed}</div>
                <div className="wb-stat-label">已完成交付</div>
              </div>
            </div>
            <div className="wb-stat-tile">
              <div className="wb-stat-icon" style={{ background: 'var(--accent-violet-soft)', color: 'var(--accent-violet)' }}>
                <ClipboardList size={18} />
              </div>
              <div>
                <div className="wb-stat-num">{wbStats.total}</div>
                <div className="wb-stat-label">我发起的总需求</div>
              </div>
            </div>
          </div>

          {/* Pending Approvals Section */}
          <div className="card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--warning)' }} />
                <strong style={{ fontSize: '0.94rem' }}>待人工审批卡点</strong>
                <span className="badge badge-orange">{pendingRuns.length}</span>
              </div>
              <button type="button" className="btn btn-sm" onClick={loadAll}>
                <RefreshCw size={13} /> 刷新
              </button>
            </div>
            {pendingRuns.length === 0 ? (
              <div style={{ padding: '18px 12px', textAlign: 'center', fontSize: '0.84rem', color: 'var(--text-muted)', background: 'var(--surface-muted)', borderRadius: 8 }}>
                太棒了，当前没有等待人工审批的需求卡点。
              </div>
            ) : (
              <div className="issue-list">
                {pendingRuns.map((r) => (
                  <div
                    key={r.id}
                    className="issue-row is-urgent"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate(`/projects/${r.projectId}/runs/${r.runCode}`)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/projects/${r.projectId}/runs/${r.runCode}`); } }}
                  >
                    <div className="issue-row-main">
                      <div className="issue-row-top">
                        <span className="badge mono" style={{ fontSize: '0.72rem' }}>{r.runCode}</span>
                        <span className="issue-row-title">{r.title}</span>
                      </div>
                      <div className="issue-row-meta">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <FolderGit2 size={12} /> {r.projectName}
                        </span>
                        <span>卡点阶段：<strong style={{ color: 'var(--text)' }}>{formatStageLabel(r.currentStageKey)}</strong></span>
                        <span>发起人：{r.createdBy}</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <Clock size={11} /> {formatShortTime(r.createdAt)}
                        </span>
                      </div>
                    </div>
                    <div className="issue-row-right">
                      <span className="btn btn-sm btn-primary">
                        去审批 <ArrowRight size={13} />
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* My Created Requirements Section */}
          <div className="card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--primary)' }} />
                <strong style={{ fontSize: '0.94rem' }}>我发起的需求</strong>
                <span className="badge badge-blue">{filteredMyRuns.length}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div className="pill-tabs">
                  {([
                    ['ALL', '全部'],
                    ['ACTIVE', '进行中'],
                    ['WAITING', '待审批'],
                    ['COMPLETED', '已完成'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`pill-tab ${wbFilter === key ? 'active' : ''}`}
                      onClick={() => setWbFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                  <input
                    type="search"
                    className="search-input"
                    style={{ minWidth: 200 }}
                    placeholder="搜索编号、标题或项目..."
                    value={wbSearch}
                    onChange={(e) => setWbSearch(e.target.value)}
                  />
                </div>
              </div>
            </div>

            {filteredMyRuns.length === 0 ? (
              <div style={{ padding: '24px 12px', textAlign: 'center', fontSize: '0.84rem', color: 'var(--text-muted)', background: 'var(--surface-muted)', borderRadius: 8 }}>
                {myRuns.length === 0 ? '你还没有发起过需求，前往「研发项目」即可新建需求流水线。' : '当前筛选条件下没有匹配的需求。'}
              </div>
            ) : (
              <div className="issue-list">
                {filteredMyRuns.map((r) => {
                  const st = STATUS_LABELS[r.status] || { label: r.status, cls: '', dotColor: 'var(--text-muted)' };
                  return (
                    <div
                      key={r.id}
                      className="issue-row"
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate(`/projects/${r.projectId}/runs/${r.runCode}`)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/projects/${r.projectId}/runs/${r.runCode}`); } }}
                    >
                      <div className="issue-row-main">
                        <div className="issue-row-top">
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: st.dotColor, flexShrink: 0 }} />
                          <span className="badge mono" style={{ fontSize: '0.72rem' }}>{r.runCode}</span>
                          <span className="issue-row-title">{r.title}</span>
                        </div>
                        <div className="issue-row-meta">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <FolderGit2 size={12} /> {r.projectName}
                          </span>
                          <span>当前阶段：<strong style={{ color: 'var(--text)' }}>{formatStageLabel(r.currentStageKey)}</strong></span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <Clock size={11} /> {formatShortTime(r.createdAt)}
                          </span>
                        </div>
                      </div>
                      <div className="issue-row-right">
                        <span className={`badge ${st.cls}`}>{st.label}</span>
                        <ArrowRight size={14} color="var(--text-muted)" />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Feishu Identity */}
      {activeTab === 'feishu' && (
        <div className="card" style={{ maxWidth: 680 }}>
          <h3 style={{ margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={18} color="var(--primary)" /> 飞书身份绑定
          </h3>
          <p className="page-subtitle" style={{ marginBottom: 18 }}>
            绑定飞书账号后，需求建群时会自动把你拉进协作群，且机器人在每个阶段完成后会直接 <code>@你</code> 确认下一步操作。
          </p>

          <div className="stage-card" style={{ marginBottom: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              {profile?.avatarUrl ? (
                <img src={profile.avatarUrl} alt="" style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover' }} />
              ) : (
                <div style={{ width: 40, height: 40, borderRadius: '50%', background: 'var(--bg-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <User size={18} />
                </div>
              )}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong>{profile?.feishuOpenId ? '已绑定飞书账号' : '尚未绑定飞书账号'}</strong>
                  {profile?.feishuOpenId ? (
                    <span className="badge badge-green">已就绪</span>
                  ) : (
                    <span className="badge badge-orange">未绑定</span>
                  )}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                  {profile?.feishuOpenId ? (
                    <>Open ID: <code>{profile.feishuOpenId}</code>{profile.feishuUnionId ? <> · Union ID: <code>{profile.feishuUnionId}</code></> : null}</>
                  ) : (
                    '点击右侧按钮通过飞书授权一键绑定，无需手动查找 Open ID。'
                  )}
                </div>
              </div>
            </div>
            <div className="actions-row">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={bindingFeishu}
                onClick={async () => {
                  setBindingFeishu(true);
                  try {
                    const redirectUri = `${window.location.origin}/auth/feishu/callback`;
                    const res = await apiRequest<{ authorizeUrl: string }>('/api/profile/feishu/authorize-url', {
                      method: 'POST',
                      body: JSON.stringify({ redirectUri }),
                    });
                    sessionStorage.setItem('devflow_feishu_oauth_mode', 'BIND');
                    window.location.href = res.authorizeUrl;
                  } catch (err) {
                    notify(err instanceof Error ? err.message : '发起飞书授权失败', 'error');
                    setBindingFeishu(false);
                  }
                }}
              >
                <ExternalLink size={14} /> {bindingFeishu ? '正在跳转...' : profile?.feishuOpenId ? '重新授权飞书' : '一键绑定飞书'}
              </button>
              {profile?.feishuOpenId && profile?.hasPassword && (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={async () => {
                    const ok = await confirm({
                      title: '解绑飞书账号',
                      message: '解绑后将无法在需求群里自动拉群和 @ 提醒你，确定解绑吗？',
                      confirmLabel: '确认解绑',
                      danger: true,
                    });
                    if (!ok) return;
                    try {
                      await apiRequest('/api/profile/feishu/bind', { method: 'DELETE' });
                      notify('已解绑飞书账号', 'success');
                      await loadAll();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : '解绑失败', 'error');
                    }
                  }}
                >
                  解绑
                </button>
              )}
            </div>
          </div>

          <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: 'pointer', fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 12 }}>
              高级：手动填写 Open ID（若飞书 OAuth 回调暂未配置）
            </summary>
            <form className="form-stack" onSubmit={saveFeishuBinding}>
              <div className="field">
                <label htmlFor="profile-feishu-id">飞书 Open ID（编排器应用维度）</label>
                <input
                  id="profile-feishu-id"
                  value={feishuOpenId}
                  onChange={(e) => setFeishuOpenId(e.target.value)}
                  placeholder="例如: ou_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                />
                <span className="field-hint">
                  提示：请填写与「飞书编排器机器人」同一应用下的 <code>open_id</code>。
                </span>
              </div>
              <div className="actions-row">
                <button type="submit" className="btn btn-sm" disabled={savingProfile}>
                  {savingProfile ? '保存中...' : '手动保存 Open ID'}
                </button>
              </div>
            </form>
          </details>
        </div>
      )}

      {/* Tab 4: Basic Profile & Security */}
      {activeTab === 'basic' && (
        <div className="form-grid-2" style={{ alignItems: 'start' }}>
          <div className="card">
            <h3 style={{ margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 8 }}>
              <User size={18} color="var(--primary)" /> 基本资料
            </h3>
            <form className="form-stack" onSubmit={saveBasicProfile}>
              <div className="field">
                <label>登录账号</label>
                <input value={profile?.username || ''} disabled />
              </div>
              <div className="field">
                <label htmlFor="profile-display-name">显示昵称</label>
                <input
                  id="profile-display-name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  required
                  placeholder="请输入显示名称"
                />
              </div>
              <div className="field">
                <label>当前权限角色</label>
                <input value={profile?.role === 'ADMIN' ? '系统管理员（ADMIN）' : '普通成员（USER）'} disabled />
              </div>
              {profile?.createdAt && (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  账号创建时间：{new Date(profile.createdAt).toLocaleString()}
                </div>
              )}
              <div className="actions-row">
                <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                  {savingProfile ? '保存中...' : '保存资料'}
                </button>
              </div>
            </form>
          </div>

          <div className="card">
            <h3 style={{ margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 8 }}>
              <KeyRound size={18} color="var(--primary)" /> 修改登录密码
            </h3>
            <form className="form-stack" onSubmit={handleChangePassword}>
              <div className="field">
                <label htmlFor="p-old-pwd">当前密码</label>
                <input
                  id="p-old-pwd"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="p-new-pwd">新密码（至少 6 位）</label>
                <input
                  id="p-new-pwd"
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="p-confirm-pwd">确认新密码</label>
                <input
                  id="p-confirm-pwd"
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
              <div className="actions-row">
                <button type="submit" className="btn btn-primary" disabled={savingPwd}>
                  {savingPwd ? '更新中...' : '更新密码'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Tab 5: Preferences */}
      {activeTab === 'preferences' && (
        <div className="card" style={{ maxWidth: 680 }}>
          <h3 style={{ margin: '0 0 14px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sliders size={18} color="var(--primary)" /> 工作台个人偏好
          </h3>
          <form className="form-stack" onSubmit={savePreferences}>
            <div className="field">
              <label>界面主题外观</label>
              <div className="actions-row" style={{ gap: 10, marginTop: 4 }}>
                {([
                  ['system', '跟随系统', Monitor],
                  ['light', '浅色模式', Sun],
                  ['dark', '深色模式', Moon],
                ] as const).map(([val, label, Icon]) => (
                  <button
                    key={val}
                    type="button"
                    className={`btn ${themePref === val ? 'btn-primary' : ''}`}
                    onClick={() => {
                      setThemePref(val);
                      applyThemePreference(val);
                    }}
                  >
                    <Icon size={15} /> {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <label htmlFor="pref-template">新建需求时的默认流程模板</label>
              <select
                id="pref-template"
                value={defaultTemplateId}
                onChange={(e) => setDefaultTemplateId(e.target.value)}
              >
                <option value="">跟随系统默认模板</option>
                {pipelines.map((tpl) => (
                  <option key={tpl.id} value={String(tpl.id)}>
                    {tpl.name} ({tpl.code}){tpl.defaultTemplate ? ' · 系统默认' : ''}
                  </option>
                ))}
              </select>
              <span className="field-hint">设置后，在研发项目中点击「发起新需求」时将自动预选你偏好的流程模板。</span>
            </div>

            <div className="actions-row">
              <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                {savingProfile ? '保存中...' : '保存偏好设置'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bind Git Account Modal */}
      <ModalDialog
        open={gitModalOpen}
        size="md"
        title="绑定 GitHub / Gitee 账号（PAT / 私人令牌验证）"
        onClose={() => setGitModalOpen(false)}
      >
        <form className="form-stack" onSubmit={handleBindGit}>
          <div className="field">
            <label>选择代码托管平台</label>
            <div className="actions-row" style={{ gap: 10, marginTop: 4 }}>
              <button
                type="button"
                className={`btn ${gitProvider === 'GITHUB' ? 'btn-primary' : ''}`}
                onClick={() => switchProvider('GITHUB')}
              >
                GitHub
              </button>
              <button
                type="button"
                className={`btn ${gitProvider === 'GITEE' ? 'btn-primary' : ''}`}
                onClick={() => switchProvider('GITEE')}
              >
                Gitee（码云）
              </button>
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="git-server-url">服务器地址</label>
              <input
                id="git-server-url"
                value={gitServerUrl}
                onChange={(e) => setGitServerUrl(e.target.value)}
                required
                placeholder={gitProvider === 'GITHUB' ? 'https://github.com' : 'https://gitee.com'}
              />
            </div>
            <div className="field">
              <label htmlFor="git-account-label">备注名称（选填）</label>
              <input
                id="git-account-label"
                value={gitLabel}
                onChange={(e) => setGitLabel(e.target.value)}
                placeholder={gitProvider === 'GITHUB' ? '例如：个人 GitHub' : '例如：个人 Gitee'}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="git-pat">{gitProvider === 'GITHUB' ? 'Personal Access Token (PAT)' : 'Gitee 私人令牌 (Access Token)'}</label>
            <input
              id="git-pat"
              type="password"
              required
              value={gitToken}
              onChange={(e) => setGitToken(e.target.value)}
              placeholder={gitProvider === 'GITHUB' ? 'ghp_xxxxxxxxxxxx 或 github_pat_xxxx' : '请输入 Gitee 私人令牌'}
            />
            <span className="field-hint">
              {gitProvider === 'GITHUB'
                ? '建议勾选 repo、read:user、user:email 权限。点击确认后系统将实时调用 GitHub API 校验并拉取用户名与邮箱。'
                : '请在 Gitee「设置 → 私人令牌」生成并勾选 user_info、projects、pull_requests 权限。点击确认后系统将实时调用 Gitee /api/v5/user 校验并拉取用户信息。'}
            </span>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.86rem', fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={gitMakeDefault}
              onChange={(e) => setGitMakeDefault(e.target.checked)}
              style={{ width: 'auto' }}
            />
            设为我的默认 Git 账号
          </label>

          <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setGitModalOpen(false)}>取消</button>
            <button type="submit" className="btn btn-primary" disabled={bindingGit}>
              {bindingGit ? '正在验证 Token...' : '验证并绑定账号'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
