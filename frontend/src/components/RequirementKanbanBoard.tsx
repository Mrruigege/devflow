import React, { useMemo } from 'react';
import { Bot, CheckCircle2, Circle, CircleDot, Clock, GitBranch } from 'lucide-react';
import { BotRef, StageNodeData } from './PipelineFlowGraph';

export interface KanbanRunItem {
  id: number;
  runCode: string;
  projectId: number;
  templateId: number;
  title: string;
  status: string;
  currentStageKey: string;
  gitBranch?: string;
  createdBy?: string;
  ownerUserId?: number | null;
  stageOwnersJson?: string | null;
}

export interface KanbanPipelineDef {
  id: number;
  code: string;
  name: string;
  stages: StageNodeData[];
}

export interface KanbanUserOption {
  id: number;
  username: string;
  displayName: string;
  avatarUrl?: string;
}

interface Props {
  runs: KanbanRunItem[];
  pipelines: KanbanPipelineDef[];
  bots: BotRef[];
  users: KanbanUserOption[];
  onOpenRun: (run: KanbanRunItem) => void;
}

interface KanbanColumn {
  key: string;
  title: string;
  subtitle?: string;
  tone: 'muted' | 'primary' | 'success';
  items: KanbanRunItem[];
}

export function RequirementKanbanBoard({ runs, pipelines, bots, users, onOpenRun }: Props) {
  const columns = useMemo<KanbanColumn[]>(() => {
    const freq = new Map<number, number>();
    for (const r of runs) {
      if (r.templateId) freq.set(r.templateId, (freq.get(r.templateId) ?? 0) + 1);
    }
    let primaryTemplate: KanbanPipelineDef | undefined;
    let bestCount = -1;
    for (const p of pipelines) {
      const c = freq.get(p.id) ?? 0;
      if (c > bestCount) {
        bestCount = c;
        primaryTemplate = p;
      }
    }

    const stages = primaryTemplate?.stages ? [...primaryTemplate.stages].sort((a, b) => a.stageOrder - b.stageOrder) : [];
    const botMap = new Map(bots.map((b) => [b.id, b]));

    const cols: KanbanColumn[] = [
      { key: '__LAUNCH__', title: '待启动', subtitle: '待建群 / 待确认', tone: 'muted', items: [] },
    ];
    const stageColMap = new Map<string, KanbanColumn>();
    for (const st of stages) {
      const bot = botMap.get(st.botRoleId);
      const col: KanbanColumn = {
        key: st.stageKey,
        title: st.name,
        subtitle: bot ? bot.name : undefined,
        tone: 'primary',
        items: [],
      };
      cols.push(col);
      stageColMap.set(st.stageKey, col);
    }
    const completedCol: KanbanColumn = { key: '__COMPLETED__', title: '已完成', tone: 'success', items: [] };
    cols.push(completedCol);

    const extraCols = new Map<string, KanbanColumn>();
    for (const r of runs) {
      if (r.status === 'PENDING_LAUNCH' || r.status === 'GROUP_READY') {
        cols[0].items.push(r);
      } else if (r.status === 'COMPLETED' || r.status === 'TERMINATED') {
        completedCol.items.push(r);
      } else if (r.currentStageKey && stageColMap.has(r.currentStageKey)) {
        stageColMap.get(r.currentStageKey)!.items.push(r);
      } else if (r.currentStageKey) {
        let extra = extraCols.get(r.currentStageKey);
        if (!extra) {
          const anyPipeStage = pipelines.flatMap((p) => p.stages || []).find((s) => s.stageKey === r.currentStageKey);
          extra = {
            key: r.currentStageKey,
            title: anyPipeStage?.name || r.currentStageKey,
            tone: 'primary',
            items: [],
          };
          extraCols.set(r.currentStageKey, extra);
          cols.splice(cols.length - 1, 0, extra);
        }
        extra.items.push(r);
      } else {
        cols[0].items.push(r);
      }
    }

    return cols;
  }, [runs, pipelines, bots]);

  const resolveOwner = (r: KanbanRunItem): KanbanUserOption | null => {
    if (r.stageOwnersJson && r.currentStageKey) {
      try {
        const map = JSON.parse(r.stageOwnersJson) as Record<string, number>;
        const uid = map?.[r.currentStageKey];
        if (uid) {
          const hit = users.find((u) => u.id === uid);
          if (hit) return hit;
        }
      } catch {
        // ignore
      }
    }
    if (r.ownerUserId) {
      const hit = users.find((u) => u.id === r.ownerUserId);
      if (hit) return hit;
    }
    if (r.createdBy) {
      const hit = users.find((u) => u.username === r.createdBy);
      if (hit) return hit;
    }
    return null;
  };

  const resolveStageBot = (r: KanbanRunItem): BotRef | null => {
    const pipe = pipelines.find((p) => p.id === r.templateId);
    const st = pipe?.stages?.find((s) => s.stageKey === r.currentStageKey);
    if (!st) return null;
    return bots.find((b) => b.id === st.botRoleId) || null;
  };

  return (
    <div className="kanban-board">
      {columns.map((col) => (
        <div key={col.key} className="kanban-column">
          <div className="kanban-col-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
              {col.tone === 'success' ? (
                <CheckCircle2 size={14} color="var(--success)" />
              ) : col.tone === 'primary' ? (
                <CircleDot size={14} color="var(--warning)" />
              ) : (
                <Circle size={14} color="var(--text-subtle)" />
              )}
              <span className="kanban-col-title">{col.title}</span>
              <span className="kanban-col-count">{col.items.length}</span>
            </div>
            {col.subtitle && <span className="kanban-col-sub-inline">{col.subtitle}</span>}
          </div>

          <div className="kanban-col-body">
            {col.items.length === 0 ? (
              <div className="kanban-empty">暂无需求</div>
            ) : (
              col.items.map((r) => {
                const owner = resolveOwner(r);
                const bot = resolveStageBot(r);
                const isWaiting = r.status === 'WAITING_APPROVAL';
                const isRunning = r.status === 'RUNNING';
                const isLaunch = r.status === 'PENDING_LAUNCH';
                const isReady = r.status === 'GROUP_READY';
                const isDone = r.status === 'COMPLETED';
                const isTerm = r.status === 'TERMINATED';

                return (
                  <div
                    key={r.id}
                    className={`kanban-card ${isWaiting ? 'is-attention' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenRun(r)}
                    onKeyDown={(e) => { if (e.key === 'Enter') onOpenRun(r); }}
                  >
                    {/* Multica Card Header: Mono ID on left, subtle inline status on right */}
                    <div className="kanban-card-top">
                      <span className="mono kanban-card-code">{r.runCode}</span>
                      {isRunning && (
                        <span className="kanban-live-state is-working">
                          <span className="status-dot online" style={{ width: 6, height: 6 }} /> 执行中
                        </span>
                      )}
                      {isWaiting && (
                        <span className="kanban-live-state is-waiting">
                          <Clock size={11} /> 待审批
                        </span>
                      )}
                      {isLaunch && <span className="kanban-live-state is-waiting">待拉群</span>}
                      {isReady && <span className="kanban-live-state is-ready">待启动</span>}
                      {isDone && <span className="kanban-live-state is-done">已交付</span>}
                      {isTerm && <span className="kanban-live-state is-term">已终止</span>}
                    </div>

                    <div className="kanban-card-title" title={r.title}>{r.title}</div>

                    {r.gitBranch && (
                      <div className="kanban-card-branch mono" title={r.gitBranch}>
                        <GitBranch size={11} style={{ flexShrink: 0 }} />
                        <span>{r.gitBranch}</span>
                      </div>
                    )}

                    {/* Multica Card Footer: Avatar + Actor on left, quiet bot/owner on right */}
                    <div className="kanban-card-foot">
                      {bot && !isDone && !isLaunch ? (
                        <span className="kanban-actor-chip">
                          <span className="kanban-actor-dot"><Bot size={11} /></span>
                          <span>{bot.name}</span>
                        </span>
                      ) : owner ? (
                        <span className="kanban-actor-chip">
                          {owner.avatarUrl ? (
                            <img src={owner.avatarUrl} alt={owner.displayName} className="feishu-mention-avatar" />
                          ) : (
                            <span className="feishu-mention-avatar">{owner.displayName.slice(0, 1)}</span>
                          )}
                          <span>{owner.displayName}</span>
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.73rem', color: 'var(--text-subtle)' }}>{r.createdBy || '-'}</span>
                      )}

                      {owner && bot && !isDone && !isLaunch && (
                        <span className="kanban-meta-right">{owner.displayName}</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
