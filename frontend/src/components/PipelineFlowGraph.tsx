import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CornerUpLeft,
  Flag,
  GitBranch,
  LayoutGrid,
  ListTree,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';

export interface StageNodeData {
  stageOrder: number;
  stageKey: string;
  name: string;
  botRoleId: number;
  ownerUserId?: number | null;
  promptTemplate: string;
  requireApproval: boolean;
  rejectTargetStageKey: string;
  timeoutMinutes: number;
}

export interface BotRef {
  id: number;
  roleKey: string;
  name: string;
}

export interface UserRef {
  id: number;
  username: string;
  displayName: string;
  feishuBound?: boolean;
}

interface PipelineFlowGraphProps {
  stages: StageNodeData[];
  bots: BotRef[];
  users?: UserRef[];
  stageOwnerLabels?: Record<string, string>;
  editable?: boolean;
  stageStatuses?: Record<string, string>;
  currentStageKey?: string;
  hideInspector?: boolean;
  onSelectStage?: (stageKey: string) => void;
  onChange?: (nextStages: StageNodeData[]) => void;
}

type LayoutMode = 'vertical' | 'serpentine';

interface CrossRollbackArc {
  id: string;
  fromIdx: number;
  toIdx: number;
  fromStage: StageNodeData;
  toStage: StageNodeData;
  lane: number;
  color: string;
}

const ARC_COLORS = [
  '#d97706', // amber
  '#ea580c', // orange
  '#e11d48', // rose
  '#7c3aed', // violet
  '#0284c7', // sky
];

function formatStageStatus(status?: string): { label: string; cls: string } | null {
  if (!status) return null;
  if (status === 'APPROVED') return { label: '已完成', cls: 'badge-green' };
  if (status === 'RUNNING') return { label: '执行中', cls: 'badge-info' };
  if (status === 'WAITING_APPROVAL') return { label: '待审批', cls: 'badge-orange' };
  if (status === 'SKIPPED') return { label: '已跳过', cls: '' };
  if (status === 'REJECTED') return { label: '已驳回', cls: 'badge-red' };
  if (status === 'FAILED') return { label: '异常', cls: 'badge-red' };
  return { label: status, cls: '' };
}

/** Razor-sharp vertical SVG line with minimal arrowhead tip */
function VerticalConnector({
  editable,
  insertTitle,
  onInsert,
}: {
  editable: boolean;
  insertTitle?: string;
  onInsert?: () => void;
}) {
  return (
    <div className={`pfg-v-conn ${editable ? 'is-editable' : ''}`}>
      <svg className="pfg-v-svg" width="14" height="100%" viewBox="0 0 14 40" preserveAspectRatio="none" aria-hidden="true">
        <line x1="7" y1="0" x2="7" y2="38" stroke="currentColor" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
      </svg>
      <svg className="pfg-v-tip" width="10" height="6" viewBox="0 0 10 6" aria-hidden="true">
        <path d="M1.5 1L5 4.8L8.5 1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {editable && onInsert && (
        <button
          type="button"
          className="pfg-insert-dot"
          title={insertTitle || '在此处插入新阶段'}
          onClick={onInsert}
        >
          <Plus size={11} strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
}

/** Razor-sharp horizontal SVG line with minimal directional chevron */
function HorizontalConnector({
  direction,
  editable,
  insertTitle,
  onInsert,
}: {
  direction: 'right' | 'left';
  editable: boolean;
  insertTitle?: string;
  onInsert?: () => void;
}) {
  return (
    <div className={`pfg-h-conn ${editable ? 'is-editable' : ''}`}>
      <svg className="pfg-h-svg" width="100%" height="14" viewBox="0 0 48 14" preserveAspectRatio="none" aria-hidden="true">
        <line
          x1={direction === 'left' ? 3 : 0}
          y1="7"
          x2={direction === 'right' ? 45 : 48}
          y2="7"
          stroke="currentColor"
          strokeWidth="1.4"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {direction === 'right' ? (
        <svg className="pfg-h-tip is-right" width="7" height="10" viewBox="0 0 7 10" aria-hidden="true">
          <path d="M1.2 1.5L5.2 5L1.2 8.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg className="pfg-h-tip is-left" width="7" height="10" viewBox="0 0 7 10" aria-hidden="true">
          <path d="M5.8 1.5L1.8 5L5.8 8.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {editable && onInsert && (
        <button
          type="button"
          className="pfg-insert-dot"
          title={insertTitle || '在此处插入新阶段'}
          onClick={onInsert}
        >
          <Plus size={11} strokeWidth={2.2} />
        </button>
      )}
    </div>
  );
}

const SNAKE_COLS = 3;
const LANE_STEP = 14;
const RAIL_PAD_LEFT = 10;
const RAIL_PAD_RIGHT = 14;

export function PipelineFlowGraph({
  stages,
  bots,
  users = [],
  stageOwnerLabels,
  editable = false,
  stageStatuses,
  currentStageKey,
  hideInspector = false,
  onSelectStage,
  onChange,
}: PipelineFlowGraphProps) {
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [hoveredArcId, setHoveredArcId] = useState<string | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(hideInspector ? 'serpentine' : 'vertical');
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Refs for pixel-accurate multi-lane vertical rollback rail (strictly ZERO layout shift!)
  const spineRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [cardGeo, setCardGeo] = useState<{ height: number; centers: number[] }>({
    height: 0,
    centers: [],
  });

  const safeSelectedIdx = stages.length > 0 ? Math.min(selectedIdx, stages.length - 1) : -1;
  const selectedStage = safeSelectedIdx >= 0 ? stages[safeSelectedIdx] : null;
  const focusIdx = hoveredIdx !== null ? hoveredIdx : safeSelectedIdx;

  const botMap = useMemo(() => {
    const m = new Map<number, BotRef>();
    bots.forEach((b) => m.set(b.id, b));
    return m;
  }, [bots]);

  const userMap = useMemo(() => {
    const m = new Map<number, UserRef>();
    users.forEach((u) => m.set(u.id, u));
    return m;
  }, [users]);

  const stageByKey = useMemo(() => {
    const m = new Map<string, { stage: StageNodeData; index: number }>();
    stages.forEach((s, idx) => m.set(s.stageKey, { stage: s, index: idx }));
    return m;
  }, [stages]);

  // Compute ALL cross-stage rollback arcs with non-overlapping lane assignment (Git-graph style)
  const crossRollbacks = useMemo<CrossRollbackArc[]>(() => {
    const raw: Array<{ fromIdx: number; toIdx: number; fromStage: StageNodeData; toStage: StageNodeData }> = [];
    stages.forEach((st, fromIdx) => {
      if (!st.requireApproval || !st.rejectTargetStageKey) return;
      const target = stageByKey.get(st.rejectTargetStageKey);
      if (target && target.index < fromIdx) {
        raw.push({ fromIdx, toIdx: target.index, fromStage: st, toStage: target.stage });
      }
    });
    // Shorter spans hug inner lanes, longer spans cleanly wrap outside
    raw.sort((a, b) => a.fromIdx - a.toIdx - (b.fromIdx - b.toIdx) || a.toIdx - b.toIdx);

    const laneIntervals: Array<Array<[number, number]>> = [];
    return raw.map((item, idx) => {
      let lane = 0;
      while (true) {
        if (!laneIntervals[lane]) {
          laneIntervals[lane] = [];
          break;
        }
        const overlaps = laneIntervals[lane].some(
          ([s, e]) => !(item.fromIdx < s || item.toIdx > e)
        );
        if (!overlaps) break;
        lane += 1;
      }
      laneIntervals[lane].push([item.toIdx, item.fromIdx]);
      return {
        id: `${item.fromIdx}->${item.toIdx}`,
        fromIdx: item.fromIdx,
        toIdx: item.toIdx,
        fromStage: item.fromStage,
        toStage: item.toStage,
        lane,
        color: ARC_COLORS[idx % ARC_COLORS.length],
      };
    });
  }, [stages, stageByKey]);

  const arcByFromIdx = useMemo(() => {
    const m = new Map<number, CrossRollbackArc>();
    crossRollbacks.forEach((a) => m.set(a.fromIdx, a));
    return m;
  }, [crossRollbacks]);

  const incomingArcsByToIdx = useMemo(() => {
    const m = new Map<number, CrossRollbackArc[]>();
    crossRollbacks.forEach((a) => {
      const list = m.get(a.toIdx) || [];
      list.push(a);
      m.set(a.toIdx, list);
    });
    return m;
  }, [crossRollbacks]);

  const maxLaneCount = useMemo(() => {
    if (crossRollbacks.length === 0) return 0;
    return Math.max(...crossRollbacks.map((a) => a.lane)) + 1;
  }, [crossRollbacks]);

  const railWidth = maxLaneCount > 0 ? RAIL_PAD_LEFT + maxLaneCount * LANE_STEP + RAIL_PAD_RIGHT : 0;

  // Determine which arcs are emphasized right now (pure paint highlight — zero layout change!)
  const emphasizedArcIds = useMemo(() => {
    const set = new Set<string>();
    if (hoveredArcId) {
      set.add(hoveredArcId);
      return set;
    }
    if (focusIdx >= 0) {
      const out = arcByFromIdx.get(focusIdx);
      if (out) set.add(out.id);
      const inc = incomingArcsByToIdx.get(focusIdx);
      if (inc) inc.forEach((a) => set.add(a.id));
    }
    return set;
  }, [hoveredArcId, focusIdx, arcByFromIdx, incomingArcsByToIdx]);

  const hasEmphasis = emphasizedArcIds.size > 0;

  const measureCards = useCallback(() => {
    if (layoutMode !== 'vertical' || !spineRef.current) return;
    const h = spineRef.current.scrollHeight;
    const centers = stages.map((_, idx) => {
      const el = cardRefs.current[idx];
      return el ? el.offsetTop + el.offsetHeight / 2 : 0;
    });
    setCardGeo((prev) => {
      if (
        prev.height === h &&
        prev.centers.length === centers.length &&
        prev.centers.every((v, i) => Math.abs(v - centers[i]) < 0.5)
      ) {
        return prev;
      }
      return { height: h, centers };
    });
  }, [layoutMode, stages]);

  useLayoutEffect(() => {
    measureCards();
    const el = spineRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureCards());
    ro.observe(el);
    return () => ro.disconnect();
  }, [measureCards, editable]);

  const approvalCount = useMemo(() => stages.filter((s) => s.requireApproval).length, [stages]);

  const updateSelected = (patch: Partial<StageNodeData>) => {
    if (!editable || !onChange || safeSelectedIdx < 0) return;
    onChange(stages.map((s, i) => (i === safeSelectedIdx ? { ...s, ...patch } : s)));
  };

  const addStageAfter = (afterIdx: number) => {
    if (!editable || !onChange) return;
    const insertAt = afterIdx + 1;
    const nextNum = stages.length + 1;
    const newStage: StageNodeData = {
      stageOrder: insertAt + 1,
      stageKey: `stage_${nextNum}`,
      name: `新阶段 ${nextNum}`,
      botRoleId: bots[0]?.id || 0,
      promptTemplate: '请针对需求「{{requirement_title}}」完成本阶段工作，并写入产物目录 {{artifacts_dir}}。',
      requireApproval: true,
      rejectTargetStageKey: stages[0]?.stageKey || `stage_${nextNum}`,
      timeoutMinutes: 60,
    };
    const next = [...stages];
    next.splice(insertAt, 0, newStage);
    onChange(next.map((s, i) => ({ ...s, stageOrder: i + 1 })));
    setSelectedIdx(insertAt);
  };

  const moveStage = (idx: number, dir: -1 | 1) => {
    if (!editable || !onChange) return;
    const target = idx + dir;
    if (target < 0 || target >= stages.length) return;
    const next = [...stages];
    [next[idx], next[target]] = [next[target], next[idx]];
    onChange(next.map((s, i) => ({ ...s, stageOrder: i + 1 })));
    setSelectedIdx(target);
  };

  const removeStage = (idx: number) => {
    if (!editable || !onChange) return;
    const next = stages.filter((_, i) => i !== idx).map((s, i) => ({ ...s, stageOrder: i + 1 }));
    onChange(next);
    setSelectedIdx(Math.max(0, idx - 1));
  };

  const handleCopyPrompt = () => {
    if (!selectedStage?.promptTemplate) return;
    navigator.clipboard.writeText(selectedStage.promptTemplate).then(() => {
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 1500);
    }).catch(() => {});
  };

  const renderNodeCard = (st: StageNodeData, idx: number, compact = false) => {
    const bot = botMap.get(st.botRoleId);
    const status = stageStatuses?.[st.stageKey];
    const statusInfo = formatStageStatus(status);
    const isCurrent = !!currentStageKey && st.stageKey === currentStageKey && status !== 'APPROVED';
    const isPending = !!stageStatuses && !status && !isCurrent;
    const isSelected = !hideInspector && idx === safeSelectedIdx;

    const outgoingArc = arcByFromIdx.get(idx);
    const incomingArcs = incomingArcsByToIdx.get(idx) || [];
    const activeIncomingArc = incomingArcs.find((a) => emphasizedArcIds.has(a.id));
    const isRollbackTarget = !!activeIncomingArc && idx !== focusIdx;

    const rollbackTarget =
      st.requireApproval && st.rejectTargetStageKey ? stageByKey.get(st.rejectTargetStageKey) : null;
    const ownerLabel =
      stageOwnerLabels?.[st.stageKey] ||
      (st.ownerUserId ? userMap.get(st.ownerUserId)?.displayName || `用户 #${st.ownerUserId}` : '');

    const handleSelect = () => {
      setSelectedIdx(idx);
      onSelectStage?.(st.stageKey);
    };

    const cls = [
      'pfg-node',
      compact ? 'is-compact' : '',
      isSelected ? 'is-selected' : '',
      isCurrent ? 'is-current' : '',
      isPending ? 'is-pending' : '',
      isRollbackTarget ? 'is-rollback-target' : '',
      status ? `status-${status}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const targetStyle: React.CSSProperties | undefined = isRollbackTarget && activeIncomingArc
      ? ({ '--pfg-rb-accent': activeIncomingArc.color } as React.CSSProperties)
      : undefined;

    return (
      <div
        ref={(el) => {
          if (!compact) cardRefs.current[idx] = el;
        }}
        role="button"
        tabIndex={0}
        className={cls}
        style={targetStyle}
        onClick={handleSelect}
        onMouseEnter={() => setHoveredIdx(idx)}
        onMouseLeave={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleSelect();
          }
        }}
      >
        <div className="pfg-node-head">
          <div className="pfg-node-title-wrap">
            <span className={`pfg-step-idx ${isCurrent ? 'is-current' : ''} ${status === 'APPROVED' ? 'is-done' : ''}`}>
              {String(idx + 1).padStart(2, '0')}
            </span>
            <span className="pfg-node-name" title={st.name}>
              {st.name}
            </span>
          </div>

          <div className="pfg-node-right-tag">
            {statusInfo ? (
              <span className={`badge ${statusInfo.cls}`} style={{ fontSize: '0.68rem', padding: '1px 7px' }}>
                {isCurrent && status === 'WAITING_APPROVAL' ? '当前 · 待审批' : statusInfo.label}
              </span>
            ) : stageStatuses ? (
              <span className="pfg-quiet-tag">未开始</span>
            ) : st.requireApproval ? (
              <span className="pfg-gate-tag" title="本阶段完成后需在飞书或工作台人工审批">
                <ShieldCheck size={11} /> 人工审批
              </span>
            ) : (
              <span className="pfg-quiet-tag">自动流转</span>
            )}
          </div>
        </div>

        {/* Single stable metadata row — NEVER changes height on hover/click! */}
        <div className="pfg-node-meta">
          <span className="pfg-meta-item" title={bot ? `${bot.name} (${bot.roleKey})` : '未指定执行机器人'}>
            <Bot size={12} />
            <span>{bot ? bot.name : '未指定角色'}</span>
          </span>
          {ownerLabel && (
            <span className="pfg-meta-item" title={`阶段负责人：${ownerLabel}`}>
              <User size={11} />
              <span>{ownerLabel}</span>
            </span>
          )}

          {/* Static rollback jump-chip (color-coded to match left SVG rail) */}
          {rollbackTarget && (
            <button
              type="button"
              className={`pfg-rb-chip ${outgoingArc && emphasizedArcIds.has(outgoingArc.id) ? 'is-active' : ''}`}
              style={
                outgoingArc
                  ? ({ '--pfg-rb-accent': outgoingArc.color } as React.CSSProperties)
                  : undefined
              }
              title={`驳回时回退到 #${String(rollbackTarget.index + 1).padStart(2, '0')} ${rollbackTarget.stage.name}（点击定位）`}
              onMouseEnter={() => outgoingArc && setHoveredArcId(outgoingArc.id)}
              onMouseLeave={() => setHoveredArcId(null)}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedIdx(rollbackTarget.index);
                onSelectStage?.(rollbackTarget.stage.stageKey);
              }}
            >
              {outgoingArc && (
                <span className="pfg-rb-dot" style={{ background: outgoingArc.color }} />
              )}
              <CornerUpLeft size={10} />
              <span>
                {rollbackTarget.index === idx
                  ? '重做'
                  : `#${String(rollbackTarget.index + 1).padStart(2, '0')} ${rollbackTarget.stage.name}`}
              </span>
            </button>
          )}

          {/* Static incoming rollback indicator (always rendered if this stage is a rollback target -> 0px layout shift) */}
          {incomingArcs.length > 0 && (
            <span
              className={`pfg-rb-in-pill ${activeIncomingArc ? 'is-active' : ''}`}
              style={
                activeIncomingArc
                  ? ({ '--pfg-rb-accent': activeIncomingArc.color } as React.CSSProperties)
                  : undefined
              }
              title={`接收来自 ${incomingArcs.map((a) => `#${String(a.fromIdx + 1).padStart(2, '0')} ${a.fromStage.name}`).join('、')} 的驳回回退`}
            >
              回退落点 · {incomingArcs.map((a) => `#${String(a.fromIdx + 1).padStart(2, '0')}`).join('/')}
            </span>
          )}

          <span className="pfg-meta-item pfg-meta-time">
            <Clock size={11} />
            <span>{st.timeoutMinutes || 60}m</span>
          </span>
        </div>
      </div>
    );
  };

  // Chunk stages into rows of SNAKE_COLS for serpentine S-wrap view
  const snakeRows = useMemo(() => {
    const rows: Array<{
      rowIndex: number;
      reversed: boolean;
      items: Array<{ stage: StageNodeData; idx: number; gridCol: number }>;
    }> = [];
    for (let start = 0; start < stages.length; start += SNAKE_COLS) {
      const rowIndex = Math.floor(start / SNAKE_COLS);
      const reversed = rowIndex % 2 === 1;
      const slice = stages.slice(start, start + SNAKE_COLS);
      const items = slice.map((stage, offset) => {
        const logicalCol = reversed ? SNAKE_COLS - 1 - offset : offset;
        const gridCol = logicalCol * 2 + 1;
        return { stage, idx: start + offset, gridCol };
      });
      rows.push({ rowIndex, reversed, items });
    }
    return rows;
  }, [stages]);

  const renderVerticalSpine = () => (
    <div
      className={`pfg-spine-outer ${railWidth > 0 ? 'has-rail' : ''}`}
      style={railWidth > 0 ? { paddingLeft: railWidth } : undefined}
    >
      {/* Always-Visible Multi-Lane SVG Rollback Rail (Git-graph style — see all cross-stage rollbacks at a glance!) */}
      {railWidth > 0 && cardGeo.height > 0 && (
        <div className="pfg-rb-rail" style={{ width: railWidth }}>
          <svg
            width={railWidth}
            height={cardGeo.height}
            viewBox={`0 0 ${railWidth} ${cardGeo.height}`}
            className="pfg-rb-rail-svg"
          >
            {crossRollbacks.map((arc) => {
              const rawFromY = cardGeo.centers[arc.fromIdx];
              const rawToY = cardGeo.centers[arc.toIdx];
              if (!rawFromY || !rawToY) return null;

              // Spread multiple arrows landing on the same target node vertically by 5px so arrowheads never collide
              const siblings = incomingArcsByToIdx.get(arc.toIdx) || [];
              const sibIndex = siblings.findIndex((s) => s.id === arc.id);
              const toOffset = siblings.length > 1 ? (sibIndex - (siblings.length - 1) / 2) * 6 : 0;

              const y1 = rawFromY;
              const y2 = rawToY + toOffset;
              const laneX = railWidth - RAIL_PAD_RIGHT - arc.lane * LANE_STEP;
              const r = 7;

              const isEmph = emphasizedArcIds.has(arc.id);
              const opacity = hasEmphasis ? (isEmph ? 1 : 0.22) : 0.72;
              const strokeW = isEmph ? 2 : 1.45;

              const pathD = `M ${railWidth} ${y1} H ${laneX + r} Q ${laneX} ${y1} ${laneX} ${y1 - r} V ${y2 + r} Q ${laneX} ${y2} ${laneX + r} ${y2} H ${railWidth - 3}`;

              return (
                <g
                  key={arc.id}
                  style={{ opacity, transition: 'opacity 140ms ease', cursor: 'pointer' }}
                  onMouseEnter={() => setHoveredArcId(arc.id)}
                  onMouseLeave={() => setHoveredArcId(null)}
                  onClick={() => {
                    setSelectedIdx(arc.fromIdx);
                    onSelectStage?.(arc.fromStage.stageKey);
                  }}
                >
                  <title>
                    {`#${String(arc.fromIdx + 1).padStart(2, '0')} ${arc.fromStage.name} 驳回 → #${String(arc.toIdx + 1).padStart(2, '0')} ${arc.toStage.name}`}
                  </title>
                  {/* Wide invisible hit target for easy hover/click */}
                  <path d={pathD} fill="none" stroke="transparent" strokeWidth="10" />
                  {/* Visible rounded bracket line */}
                  <path
                    d={pathD}
                    fill="none"
                    stroke={arc.color}
                    strokeWidth={strokeW}
                    strokeDasharray={isEmph ? 'none' : '4 3'}
                    strokeLinecap="round"
                  />
                  {/* Crisp arrowhead pointing into target card */}
                  <path
                    d={`M ${railWidth - 6.5} ${y2 - 3.2} L ${railWidth - 1.5} ${y2} L ${railWidth - 6.5} ${y2 + 3.2}`}
                    fill="none"
                    stroke={arc.color}
                    strokeWidth={strokeW}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {/* Source anchor dot */}
                  <circle cx={railWidth - 1.5} cy={y1} r={isEmph ? 2.8 : 2.1} fill={arc.color} />
                </g>
              );
            })}
          </svg>
        </div>
      )}

      <div className="pfg-spine-wrap" ref={spineRef}>
        <div className="pfg-terminal-pill is-start">
          <span className="pfg-terminal-icon is-start">
            <Play size={11} />
          </span>
          <span className="pfg-terminal-title">需求录入</span>
          <span className="pfg-terminal-sub">自动建群与隔离分支</span>
        </div>

        <VerticalConnector
          editable={editable}
          insertTitle="在最前面插入阶段"
          onInsert={() => addStageAfter(-1)}
        />

        {stages.length === 0 ? (
          <div className="pfg-empty-box">
            <span>暂无阶段节点</span>
            {editable && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => addStageAfter(-1)}>
                <Plus size={13} /> 添加首个阶段
              </button>
            )}
          </div>
        ) : (
          stages.map((st, idx) => (
            <React.Fragment key={`${st.stageKey}-${idx}`}>
              {renderNodeCard(st, idx, false)}
              <VerticalConnector
                editable={editable}
                insertTitle={`在「${st.name}」后插入新阶段`}
                onInsert={() => addStageAfter(idx)}
              />
            </React.Fragment>
          ))
        )}

        <div className="pfg-terminal-pill is-end">
          <span className="pfg-terminal-icon is-end">
            <Flag size={11} />
          </span>
          <span className="pfg-terminal-title">交付结项</span>
          <span className="pfg-terminal-sub">代码合并与分支归档</span>
        </div>
      </div>
    </div>
  );

  const renderSerpentineGrid = () => {
    if (stages.length === 0) {
      return (
        <div className="pfg-snake-canvas">
          <div className="pfg-empty-box">
            <span>暂无阶段节点</span>
            {editable && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => addStageAfter(-1)}>
                <Plus size={13} /> 添加首个阶段
              </button>
            )}
          </div>
        </div>
      );
    }

    const lastRow = snakeRows[snakeRows.length - 1];
    const lastNodeCol = lastRow ? lastRow.items[lastRow.items.length - 1].gridCol : 1;

    return (
      <div className="pfg-snake-canvas">
        <div className="pfg-snake-terminal-row">
          <div className="pfg-snake-slot" style={{ gridColumn: 1 }}>
            <div className="pfg-terminal-pill is-start is-compact">
              <span className="pfg-terminal-icon is-start">
                <Play size={11} />
              </span>
              <span className="pfg-terminal-title">需求录入</span>
              <span className="pfg-terminal-sub">自动建群</span>
            </div>
            <VerticalConnector
              editable={editable}
              insertTitle="在最前面插入阶段"
              onInsert={() => addStageAfter(-1)}
            />
          </div>
        </div>

        {snakeRows.map((row, rIdx) => {
          const isLastRow = rIdx === snakeRows.length - 1;
          const lastItemInRow = row.items[row.items.length - 1];
          const turnCol = row.reversed ? 1 : SNAKE_COLS * 2 - 1;

          return (
            <React.Fragment key={row.rowIndex}>
              <div className="pfg-snake-row">
                {row.items.map((entry, i) => {
                  const hasNextInRow = i < row.items.length - 1;
                  const connCol = row.reversed ? entry.gridCol - 1 : entry.gridCol + 1;
                  return (
                    <React.Fragment key={`${entry.stage.stageKey}-${entry.idx}`}>
                      <div style={{ gridColumn: entry.gridCol }}>
                        {renderNodeCard(entry.stage, entry.idx, true)}
                      </div>
                      {hasNextInRow && (
                        <div style={{ gridColumn: connCol, display: 'flex', alignItems: 'center' }}>
                          <HorizontalConnector
                            direction={row.reversed ? 'left' : 'right'}
                            editable={editable}
                            insertTitle={`在「${entry.stage.name}」后插入新阶段`}
                            onInsert={() => addStageAfter(entry.idx)}
                          />
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>

              {!isLastRow && (
                <div className="pfg-snake-turn-row">
                  <div className="pfg-snake-slot" style={{ gridColumn: turnCol }}>
                    <VerticalConnector
                      editable={editable}
                      insertTitle={`在「${lastItemInRow.stage.name}」后插入新阶段`}
                      onInsert={() => addStageAfter(lastItemInRow.idx)}
                    />
                  </div>
                </div>
              )}
            </React.Fragment>
          );
        })}

        <div className="pfg-snake-terminal-row">
          <div className="pfg-snake-slot" style={{ gridColumn: lastNodeCol }}>
            <VerticalConnector
              editable={editable}
              insertTitle="在末尾追加新阶段"
              onInsert={() => addStageAfter(stages.length - 1)}
            />
            <div className="pfg-terminal-pill is-end is-compact">
              <span className="pfg-terminal-icon is-end">
                <Flag size={11} />
              </span>
              <span className="pfg-terminal-title">交付结项</span>
              <span className="pfg-terminal-sub">归档分支</span>
            </div>
          </div>
        </div>

        {/* At-a-glance cross-stage rollback summary strip in serpentine view */}
        {crossRollbacks.length > 0 && (
          <div className="pfg-rb-legend">
            <span className="pfg-rb-legend-label">
              <RotateCcw size={11} /> 跨阶段驳回路径：
            </span>
            {crossRollbacks.map((arc) => {
              const active = emphasizedArcIds.has(arc.id);
              return (
                <button
                  key={arc.id}
                  type="button"
                  className={`pfg-rb-legend-pill ${active ? 'is-active' : ''}`}
                  style={{ '--pfg-rb-accent': arc.color } as React.CSSProperties}
                  onMouseEnter={() => setHoveredArcId(arc.id)}
                  onMouseLeave={() => setHoveredArcId(null)}
                  onClick={() => {
                    setSelectedIdx(arc.fromIdx);
                    onSelectStage?.(arc.fromStage.stageKey);
                  }}
                >
                  <span className="pfg-rb-dot" style={{ background: arc.color }} />
                  <span>
                    #{String(arc.fromIdx + 1).padStart(2, '0')} {arc.fromStage.name}
                  </span>
                  <span style={{ opacity: 0.65 }}>→</span>
                  <strong>
                    #{String(arc.toIdx + 1).padStart(2, '0')} {arc.toStage.name}
                  </strong>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderInspector = () => {
    if (hideInspector || !selectedStage) return null;
    const selectedBot = botMap.get(selectedStage.botRoleId);
    const selectedOwner = selectedStage.ownerUserId
      ? userMap.get(selectedStage.ownerUserId)?.displayName || `用户 #${selectedStage.ownerUserId}`
      : '默认需求创建人';
    const targetInfo = selectedStage.rejectTargetStageKey ? stageByKey.get(selectedStage.rejectTargetStageKey) : null;

    return (
      <div className="pfg-inspector">
        <div className="pfg-inspector-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
            <span className="pfg-step-idx is-current">
              {String(safeSelectedIdx + 1).padStart(2, '0')}
            </span>
            <strong style={{ fontSize: '0.96rem', letterSpacing: '-0.01em' }}>{selectedStage.name}</strong>
            {selectedStage.requireApproval ? (
              <span className="pfg-gate-tag">
                <ShieldCheck size={11} /> 人工审批卡点
              </span>
            ) : (
              <span className="badge badge-green" style={{ fontSize: '0.68rem', padding: '1px 7px' }}>
                <CheckCircle2 size={11} /> 自动流转
              </span>
            )}
          </div>

          {editable ? (
            <div className="actions-row" style={{ gap: 5 }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={safeSelectedIdx === 0}
                onClick={() => moveStage(safeSelectedIdx, -1)}
                title="上移阶段"
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={safeSelectedIdx === stages.length - 1}
                onClick={() => moveStage(safeSelectedIdx, 1)}
                title="下移阶段"
              >
                <ArrowDown size={13} />
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => removeStage(safeSelectedIdx)}
                title="删除此阶段"
              >
                <Trash2 size={13} />
              </button>
            </div>
          ) : (
            <span className="mono" style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
              {selectedStage.stageKey}
            </span>
          )}
        </div>

        {editable ? (
          <div className="form-stack" style={{ gap: 12 }}>
            <div className="form-grid-2">
              <div className="field">
                <label>阶段名称</label>
                <input
                  value={selectedStage.name}
                  onChange={(e) => updateSelected({ name: e.target.value })}
                  required
                />
              </div>
              <div className="field">
                <label>阶段标识 (stageKey)</label>
                <input
                  className="mono"
                  value={selectedStage.stageKey}
                  onChange={(e) => updateSelected({ stageKey: e.target.value })}
                  required
                />
              </div>
              <div className="field">
                <label>执行角色机器人</label>
                <select
                  value={selectedStage.botRoleId}
                  onChange={(e) => updateSelected({ botRoleId: Number(e.target.value) })}
                >
                  <option value={0}>请选择角色</option>
                  {bots.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.roleKey})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>默认步骤负责人（完成后飞书提醒）</label>
                <select
                  value={selectedStage.ownerUserId || ''}
                  onChange={(e) =>
                    updateSelected({ ownerUserId: e.target.value ? Number(e.target.value) : null })
                  }
                >
                  <option value="">留空（默认需求创建人）</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pfg-edit-gate-box">
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500, fontSize: '0.83rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={selectedStage.requireApproval}
                  onChange={(e) => updateSelected({ requireApproval: e.target.checked })}
                  style={{ width: 'auto' }}
                />
                完成后发送飞书审批卡片，等待人工确认后进入下一阶段
              </label>

              <div className="form-grid-2" style={{ marginTop: 10 }}>
                <div className="field">
                  <label>驳回回退目标阶段</label>
                  <select
                    value={selectedStage.rejectTargetStageKey || ''}
                    onChange={(e) => updateSelected({ rejectTargetStageKey: e.target.value })}
                    disabled={!selectedStage.requireApproval}
                  >
                    <option value="">回退到当前阶段重做</option>
                    {stages.map((s, i) => (
                      <option key={s.stageKey} value={s.stageKey}>
                        #{String(i + 1).padStart(2, '0')} {s.name} ({s.stageKey})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>超时告警阈值（分钟）</label>
                  <input
                    type="number"
                    min={5}
                    value={selectedStage.timeoutMinutes}
                    onChange={(e) => updateSelected({ timeoutMinutes: Number(e.target.value) })}
                  />
                </div>
              </div>
            </div>

            <div className="field">
              <label>阶段指令 Prompt 模板</label>
              <span className="field-hint">
                可用变量：<code>{'{{requirement_title}}'}</code> <code>{'{{requirement_description}}'}</code>{' '}
                <code>{'{{worktree_path}}'}</code> <code>{'{{artifacts_dir}}'}</code>{' '}
                <code>{'{{git_branch}}'}</code> <code>{'{{reject_comment}}'}</code>
              </span>
              <textarea
                rows={6}
                value={selectedStage.promptTemplate}
                onChange={(e) => updateSelected({ promptTemplate: e.target.value })}
              />
            </div>
          </div>
        ) : (
          <div className="form-stack" style={{ gap: 14 }}>
            <dl className="pfg-props-grid">
              <div className="pfg-prop-cell">
                <dt>执行角色</dt>
                <dd>
                  <Bot size={13} color="var(--text-muted)" />
                  <span>{selectedBot ? `${selectedBot.name} (${selectedBot.roleKey})` : `#${selectedStage.botRoleId}`}</span>
                </dd>
              </div>
              <div className="pfg-prop-cell">
                <dt>默认步骤负责人</dt>
                <dd>
                  <User size={13} color="var(--text-muted)" />
                  <span>{selectedOwner}</span>
                </dd>
              </div>
              <div className="pfg-prop-cell">
                <dt>驳回回退路径</dt>
                <dd>
                  <RotateCcw size={12} color="var(--text-muted)" />
                  {selectedStage.requireApproval && targetInfo ? (
                    <button
                      type="button"
                      className="btn-inline-link"
                      style={{ fontSize: '0.8rem' }}
                      onClick={() => setSelectedIdx(targetInfo.index)}
                    >
                      #{String(targetInfo.index + 1).padStart(2, '0')} {targetInfo.stage.name}
                    </button>
                  ) : (
                    <span>{selectedStage.requireApproval ? '回退当前阶段重做' : '自动流转（无审批驳回）'}</span>
                  )}
                </dd>
              </div>
              <div className="pfg-prop-cell">
                <dt>超时阈值</dt>
                <dd>
                  <Clock size={12} color="var(--text-muted)" />
                  <span>{selectedStage.timeoutMinutes || 60} 分钟</span>
                </dd>
              </div>
            </dl>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 500, color: 'var(--text-secondary)' }}>
                  阶段指令 Prompt 模板
                </span>
                <button type="button" className="btn-inline-link" onClick={handleCopyPrompt}>
                  {copiedPrompt ? <><Check size={12} /> 已复制</> : <><Copy size={12} /> 复制模板</>}
                </button>
              </div>
              <pre className="pfg-prompt-pre">{selectedStage.promptTemplate || '（未配置阶段 Prompt 模板）'}</pre>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="pfg-root">
      {/* Compact Toolbar: Summary + View Mode Switch */}
      <div className="pfg-toolbar">
        <div className="pfg-toolbar-meta">
          <span className="pfg-toolbar-chip">
            <GitBranch size={12} /> {stages.length} 个阶段
          </span>
          <span className="pfg-toolbar-chip">
            <ShieldCheck size={12} /> {approvalCount} 个审批卡点
          </span>
          {crossRollbacks.length > 0 && (
            <span className="pfg-toolbar-chip">
              <RotateCcw size={11} /> {crossRollbacks.length} 条跨阶段回退
            </span>
          )}
          {editable && (
            <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
              点击节点在右侧编辑 · 点连线「+」插入阶段
            </span>
          )}
        </div>

        <div className="pfg-mode-switch" role="tablist" aria-label="流程图布局模式">
          <button
            type="button"
            role="tab"
            aria-selected={layoutMode === 'vertical'}
            className={`pfg-mode-btn ${layoutMode === 'vertical' ? 'active' : ''}`}
            onClick={() => setLayoutMode('vertical')}
            title="纵向链路：左侧清晰展示主链路与所有跨阶段回退线，右侧同步查看/编辑"
          >
            <ListTree size={13} /> 纵向链路
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={layoutMode === 'serpentine'}
            className={`pfg-mode-btn ${layoutMode === 'serpentine' ? 'active' : ''}`}
            onClick={() => setLayoutMode('serpentine')}
            title="蛇形全景：自动 S 形折行排布，一屏总览完整链路"
          >
            <LayoutGrid size={13} /> 蛇形全景
          </button>
        </div>
      </div>

      {/* Main Workspace */}
      {layoutMode === 'vertical' && !hideInspector ? (
        <div className="pfg-studio-split">
          <div className="pfg-studio-left">{renderVerticalSpine()}</div>
          <div className="pfg-studio-right">{renderInspector()}</div>
        </div>
      ) : layoutMode === 'vertical' ? (
        <div className="pfg-vertical-solo">{renderVerticalSpine()}</div>
      ) : (
        <div className="pfg-snake-stack">
          {renderSerpentineGrid()}
          {renderInspector()}
        </div>
      )}
    </div>
  );
}
