import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Hammer,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../api/client';

interface PrInfo {
  number?: number;
  title?: string;
  url?: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED' | string;
  draft?: boolean;
  hasConflicts?: boolean;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  headBranch?: string;
  baseBranch?: string;
  checksState?: string;
}

interface CiInfo {
  jobName: string;
  jobUrl?: string;
  buildNumber?: number;
  building?: boolean;
  result?: string;
  buildUrl?: string;
  durationMs?: number;
  error?: string;
}

interface ScmRepoItem {
  repoId?: number | null;
  repoName: string;
  repoRole?: string;
  remoteUrl?: string;
  provider?: string | null;
  branch?: string;
  baseBranch?: string;
  pr?: PrInfo | null;
  prHint?: string;
  prError?: string;
  jenkinsJobName?: string | null;
  ci?: CiInfo | null;
}

interface ScmStatusResponse {
  runCode: string;
  checkedAt: string;
  repositories: ScmRepoItem[];
}

interface Props {
  runCode: string;
  onInspectJenkinsLog?: (jobName: string) => void;
}

export function RequirementScmStatusBar({ runCode, onInspectJenkinsLog }: Props) {
  const [data, setData] = useState<ScmStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<ScmStatusResponse>(`/api/requirements/${encodeURIComponent(runCode)}/scm-status`);
      setData(res);
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [runCode]);

  const repos = data?.repositories ?? [];
  const hasRelevantInfo = repos.some((r) => r.pr || r.ci || r.branch || r.remoteUrl);
  if (!loading && !hasRelevantInfo) return null;

  return (
    <div className="scm-status-strip">
      <div className="scm-status-head">
        <span className="scm-status-title">
          <GitPullRequest size={13} /> Pull Requests &amp; CI 构建
        </span>
        <button
          type="button"
          className="btn-inline-link"
          disabled={loading}
          onClick={load}
        >
          <RefreshCw size={11} /> {loading ? '同步中...' : '同步状态'}
        </button>
      </div>

      {loading && !data ? (
        <div className="skeleton" style={{ height: 36, marginTop: 8 }} />
      ) : (
        <div className="scm-repo-list">
          {repos.map((repo, idx) => {
            const pr = repo.pr;
            const ci = repo.ci;

            return (
              <div key={`${repo.repoName}-${idx}`} className="scm-repo-row">
                <div className="scm-repo-left">
                  <span className="scm-repo-name">{repo.repoName}</span>
                  {repo.branch && (
                    <span className="mono scm-branch-tag" title={`${repo.branch} → ${repo.baseBranch || 'main'}`}>
                      <GitBranch size={11} /> {repo.branch}
                    </span>
                  )}
                </div>

                <div className="scm-repo-badges">
                  {pr ? (
                    <>
                      <a
                        href={pr.url}
                        target="_blank"
                        rel="noreferrer"
                        className="scm-pr-link"
                        title={pr.title}
                      >
                        {pr.state === 'MERGED' ? (
                          <GitMerge size={13} color="var(--accent-violet)" />
                        ) : pr.state === 'CLOSED' ? (
                          <XCircle size={13} color="var(--danger)" />
                        ) : (
                          <GitPullRequest size={13} color="var(--success)" />
                        )}
                        <span className="mono" style={{ fontWeight: 600 }}>#{pr.number || 'PR'}</span>
                        <span>{pr.state === 'MERGED' ? '已合并' : pr.state === 'CLOSED' ? '已关闭' : pr.draft ? '草稿' : 'Open'}</span>
                        <ExternalLink size={10} color="var(--text-subtle)" />
                      </a>
                      {((pr.additions ?? 0) > 0 || (pr.deletions ?? 0) > 0) && (
                        <span className="scm-diff-inline mono" title={`变更 ${pr.changedFiles ?? 0} 个文件`}>
                          <span style={{ color: 'var(--success)' }}>+{pr.additions ?? 0}</span>
                          <span style={{ color: 'var(--danger)' }}>-{pr.deletions ?? 0}</span>
                        </span>
                      )}
                      {pr.hasConflicts && (
                        <span className="scm-warn-text">
                          <AlertTriangle size={12} /> 冲突
                        </span>
                      )}
                    </>
                  ) : repo.prError ? (
                    <span style={{ fontSize: '0.74rem', color: 'var(--warning)' }}>{repo.prError}</span>
                  ) : repo.prHint ? (
                    <span style={{ fontSize: '0.74rem', color: 'var(--text-subtle)' }}>{repo.prHint}</span>
                  ) : null}

                  {ci && (
                    <span className="scm-ci-inline">
                      {ci.error ? (
                        <span style={{ color: 'var(--danger)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <XCircle size={12} /> Jenkins 异常
                        </span>
                      ) : (
                        <>
                          <a
                            href={ci.buildUrl || ci.jobUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="scm-pr-link"
                            title={`Jenkins Job: ${ci.jobName}`}
                          >
                            {ci.building || ci.result === 'BUILDING' ? (
                              <Clock size={12} color="var(--primary)" />
                            ) : ci.result === 'SUCCESS' ? (
                              <CheckCircle2 size={12} color="var(--success)" />
                            ) : ci.result === 'FAILURE' || ci.result === 'ABORTED' ? (
                              <XCircle size={12} color="var(--danger)" />
                            ) : (
                              <Hammer size={12} color="var(--text-subtle)" />
                            )}
                            <span>
                              Jenkins {ci.building ? '构建中' : ci.result === 'SUCCESS' ? '通过' : ci.result === 'FAILURE' ? '失败' : '未构建'}
                              {ci.buildNumber ? ` #${ci.buildNumber}` : ''}
                            </span>
                          </a>
                          {onInspectJenkinsLog && (
                            <button
                              type="button"
                              className="btn-inline-link"
                              onClick={() => onInspectJenkinsLog(ci.jobName)}
                            >
                              日志
                            </button>
                          )}
                        </>
                      )}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
