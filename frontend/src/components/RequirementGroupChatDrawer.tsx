import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AtSign,
  CheckCircle2,
  MessageSquare,
  MessageSquarePlus,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../api/client';
import { useToast } from './ToastProvider';

export interface GroupMessageItem {
  id: number;
  runCode: string | null;
  feishuChatId: string;
  feishuMessageId: string | null;
  msgType: string;
  senderType: string;
  senderId: string | null;
  senderName: string | null;
  senderAvatar: string | null;
  senderRoleKey: string | null;
  cardTitle: string | null;
  contentText: string;
  isKeyEvent: boolean;
  sentAt: string;
}

interface GroupMessagesResponse {
  runCode: string;
  feishuChatId: string | null;
  hasGroup: boolean;
  syncedCount: number;
  messages: GroupMessageItem[];
}

export interface ChatBotOption {
  id: number;
  roleKey: string;
  name: string;
  avatarUrl?: string;
}

interface RequirementGroupChatDrawerProps {
  open: boolean;
  onClose: () => void;
  runCode: string;
  runStatus: string;
  feishuChatId?: string | null;
  currentStageName?: string;
  firstStageName?: string;
  nextStageName?: string;
  bots: ChatBotOption[];
  onCountChange?: (count: number) => void;
  onLaunch?: () => Promise<void> | void;
  onStartFirstStage?: () => Promise<void> | void;
  onApproveNext?: () => Promise<void> | void;
  onReject?: (comment: string) => Promise<void> | void;
  launching?: boolean;
  startingStage?: boolean;
}

function formatMsgTime(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function RequirementGroupChatDrawer({
  open,
  onClose,
  runCode,
  runStatus,
  feishuChatId,
  currentStageName,
  firstStageName,
  nextStageName,
  bots,
  onCountChange,
  onLaunch,
  onStartFirstStage,
  onApproveNext,
  onReject,
  launching,
  startingStage,
}: RequirementGroupChatDrawerProps) {
  const { notify } = useToast();
  const [messages, setMessages] = useState<GroupMessageItem[]>([]);
  const [hasGroup, setHasGroup] = useState(Boolean(feishuChatId && !feishuChatId.startsWith('sim_chat_')));
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [onlyKey, setOnlyKey] = useState(false);

  const [draft, setDraft] = useState('');
  const [mentionBotId, setMentionBotId] = useState<string>('');
  const [sending, setSending] = useState(false);

  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectComment, setRejectComment] = useState('');
  const [actingGate, setActingGate] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const prevLenRef = useRef<number>(0);

  const scrollToBottom = (smooth = false) => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };

  const fetchMessages = useCallback(
    async (opts?: { sync?: boolean; silent?: boolean }) => {
      if (!runCode) return;
      const sync = Boolean(opts?.sync);
      const silent = Boolean(opts?.silent);
      if (sync) setSyncing(true);
      else if (!silent) setLoading(true);
      try {
        const res = await apiRequest<GroupMessagesResponse>(
          `/api/requirements/${runCode}/group-messages${sync ? '?sync=true' : ''}`,
        );
        const list = res.messages || [];
        setHasGroup(Boolean(res.hasGroup));
        setMessages(list);
        onCountChange?.(list.length);
        if (sync) {
          notify(res.syncedCount > 0 ? `已从飞书同步 ${res.syncedCount} 条新消息` : '已是最新群消息', 'success');
        }
      } catch (err) {
        if (!silent) {
          notify(err instanceof Error ? err.message : '加载群消息失败', 'error');
        }
      } finally {
        if (sync) setSyncing(false);
        else if (!silent) setLoading(false);
      }
    },
    [runCode, notify, onCountChange],
  );

  // Initial load + periodic polling while drawer is open
  useEffect(() => {
    if (!open || !runCode) return;
    fetchMessages({ sync: false, silent: false });
    const timer = window.setInterval(() => {
      fetchMessages({ sync: false, silent: true });
    }, 4500);
    return () => window.clearInterval(timer);
  }, [open, runCode, fetchMessages]);

  // Also fetch count once in background when runCode changes (so header badge shows count)
  useEffect(() => {
    if (!runCode || !feishuChatId) return;
    apiRequest<GroupMessagesResponse>(`/api/requirements/${runCode}/group-messages`)
      .then((res) => {
        onCountChange?.((res.messages || []).length);
      })
      .catch(() => {});
  }, [runCode, feishuChatId, onCountChange]);

  // Auto-scroll when new messages arrive and user is near bottom
  useEffect(() => {
    if (!open) return;
    const el = listRef.current;
    const isNearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    if (messages.length > prevLenRef.current && (prevLenRef.current === 0 || isNearBottom)) {
      window.setTimeout(() => scrollToBottom(prevLenRef.current > 0), 30);
    }
    prevLenRef.current = messages.length;
  }, [messages.length, open]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    try {
      const created = await apiRequest<GroupMessageItem>(`/api/requirements/${runCode}/group-messages`, {
        method: 'POST',
        body: JSON.stringify({
          content,
          mentionBotRoleId: mentionBotId ? Number(mentionBotId) : null,
        }),
      });
      setDraft('');
      setMessages((prev) => {
        const next = [...prev, created];
        onCountChange?.(next.length);
        return next;
      });
      window.setTimeout(() => scrollToBottom(true), 30);
    } catch (err) {
      notify(err instanceof Error ? err.message : '发送消息失败', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleGateAction = async (fn?: () => Promise<void> | void) => {
    if (!fn || actingGate) return;
    setActingGate(true);
    try {
      await fn();
      window.setTimeout(() => fetchMessages({ sync: false, silent: true }), 800);
    } finally {
      setActingGate(false);
    }
  };

  if (!open) return null;

  const visibleMessages = onlyKey ? messages.filter((m) => m.isKeyEvent || m.msgType === 'interactive') : messages;
  const isLive = runStatus === 'RUNNING' || runStatus === 'WAITING_APPROVAL' || runStatus === 'GROUP_READY';

  return (
    <aside className="group-chat-drawer" aria-label="飞书群聊直播">
      {/* Header */}
      <div className="group-chat-head">
        <div className="group-chat-title-wrap">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <MessageSquare size={15} color="var(--primary)" />
            <strong style={{ fontSize: '0.9rem' }}>群聊直播</strong>
            {isLive && hasGroup && <span className="group-chat-live-dot" title="实时同步中" />}
            <span className="badge" style={{ fontSize: '0.7rem', padding: '1px 7px' }}>
              {messages.length}
            </span>
          </div>
          <div className="group-chat-filter-pills">
            <button
              type="button"
              className={`group-chat-pill ${!onlyKey ? 'active' : ''}`}
              onClick={() => setOnlyKey(false)}
            >
              全部
            </button>
            <button
              type="button"
              className={`group-chat-pill ${onlyKey ? 'active' : ''}`}
              onClick={() => setOnlyKey(true)}
            >
              <Sparkles size={11} /> 关键进展
            </button>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {hasGroup && (
            <button
              type="button"
              className="btn-icon-ghost"
              title="从飞书同步最新历史消息"
              disabled={syncing}
              onClick={() => fetchMessages({ sync: true })}
            >
              <RefreshCw size={14} className={syncing ? 'spin' : ''} />
            </button>
          )}
          <button type="button" className="btn-icon-ghost" title="收起群聊" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Quick Gate Action Strip */}
      {runStatus === 'PENDING_LAUNCH' && onLaunch && (
        <div className="group-chat-gate gate-primary">
          <div className="group-chat-gate-row">
            <span>尚未拉群 · 确认后开启协作</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={launching || actingGate}
              onClick={() => handleGateAction(onLaunch)}
            >
              <MessageSquarePlus size={12} /> {launching ? '拉群中...' : '创建飞书群'}
            </button>
          </div>
        </div>
      )}

      {runStatus === 'GROUP_READY' && onStartFirstStage && (
        <div className="group-chat-gate gate-info">
          <div className="group-chat-gate-row">
            <span>已建群 · 待启动「{firstStageName || '第 1 阶段'}」</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={startingStage || actingGate}
              onClick={() => handleGateAction(onStartFirstStage)}
            >
              <Play size={12} /> {startingStage ? '启动中...' : '开始第 1 阶段'}
            </button>
          </div>
        </div>
      )}

      {runStatus === 'WAITING_APPROVAL' && onApproveNext && (
        <div className="group-chat-gate gate-warn">
          <div className="group-chat-gate-row">
            <span>
              卡点待审批 · <strong>{currentStageName || '当前阶段'}</strong>
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={actingGate}
                onClick={() => handleGateAction(onApproveNext)}
              >
                <CheckCircle2 size={12} /> {nextStageName ? `通过 → ${nextStageName}` : '通过并完结'}
              </button>
              {onReject && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={actingGate}
                  onClick={() => setRejectOpen((v) => !v)}
                >
                  <XCircle size={12} /> 驳回
                </button>
              )}
            </div>
          </div>
          {rejectOpen && onReject && (
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <input
                value={rejectComment}
                onChange={(e) => setRejectComment(e.target.value)}
                placeholder="输入驳回修改意见..."
                style={{ flex: 1, fontSize: '0.8rem', padding: '5px 8px' }}
              />
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={actingGate}
                onClick={async () => {
                  await handleGateAction(() => onReject(rejectComment));
                  setRejectComment('');
                  setRejectOpen(false);
                }}
              >
                确认驳回
              </button>
            </div>
          )}
        </div>
      )}

      {/* Message Stream */}
      <div className="group-chat-body" ref={listRef}>
        {!hasGroup ? (
          <div className="group-chat-empty">
            <MessageSquare size={26} style={{ opacity: 0.35 }} />
            <div style={{ fontWeight: 600, color: 'var(--text)' }}>尚未关联飞书群</div>
            <div>点击「创建飞书群」后，群内所有机器人汇报与讨论将实时同步到这里。</div>
          </div>
        ) : loading && messages.length === 0 ? (
          <div className="group-chat-empty">正在同步飞书群消息...</div>
        ) : visibleMessages.length === 0 ? (
          <div className="group-chat-empty">
            <MessageSquare size={24} style={{ opacity: 0.35 }} />
            <div>{onlyKey ? '暂无关键进展消息，可切换到「全部」查看。' : '群里暂时还没有消息，点击右上角刷新或直接发一条消息。'}</div>
          </div>
        ) : (
          visibleMessages.map((msg) => {
            const isBot = msg.senderType === 'app' || Boolean(msg.senderRoleKey);
            const isCard = msg.msgType === 'interactive';
            const isWeb = msg.senderType === 'web';
            const senderLabel = msg.senderName || (isBot ? 'AI 机器人' : '飞书成员');
            return (
              <div key={msg.id} className={`group-msg-item ${isCard ? 'is-card' : ''} ${isWeb ? 'is-web' : ''}`}>
                <div className="group-msg-avatar">
                  {msg.senderAvatar ? (
                    <img src={msg.senderAvatar} alt={senderLabel} />
                  ) : (
                    <span>{senderLabel.slice(0, 1)}</span>
                  )}
                </div>
                <div className="group-msg-main">
                  <div className="group-msg-meta">
                    <span className="group-msg-sender">{senderLabel}</span>
                    {msg.senderRoleKey && (
                      <span className="badge badge-blue" style={{ fontSize: '0.65rem', padding: '0 5px' }}>
                        {msg.senderRoleKey}
                      </span>
                    )}
                    {isWeb && (
                      <span className="badge" style={{ fontSize: '0.65rem', padding: '0 5px' }}>
                        Web
                      </span>
                    )}
                    <span className="group-msg-time">{formatMsgTime(msg.sentAt)}</span>
                  </div>
                  <div className={`group-msg-bubble ${isCard ? 'is-card' : isBot ? 'is-bot' : 'is-user'}`}>
                    {msg.cardTitle && <div className="group-msg-card-title">{msg.cardTitle}</div>}
                    <div className="markdown-body markdown-compact">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.contentText || ''}</ReactMarkdown>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Composer */}
      <form className="group-chat-composer" onSubmit={handleSend}>
        <div className="group-chat-mention-row">
          <AtSign size={12} color="var(--text-muted)" />
          <select
            aria-label="选择要提醒的机器人"
            value={mentionBotId}
            onChange={(e) => setMentionBotId(e.target.value)}
            disabled={!hasGroup || sending}
            className="group-chat-mention-select"
          >
            <option value="">直接发群消息（不 @ 机器人）</option>
            {bots.map((b) => (
              <option key={b.id} value={b.id}>
                @{b.name} ({b.roleKey})
              </option>
            ))}
          </select>
        </div>
        <div className="group-chat-input-row">
          <textarea
            rows={2}
            value={draft}
            disabled={!hasGroup || sending}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={
              hasGroup
                ? '输入消息发送到飞书群（Enter 发送，Shift+Enter 换行）...'
                : '请先创建飞书群后再发消息'
            }
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={!hasGroup || sending || !draft.trim()}
            style={{ alignSelf: 'flex-end', height: 34, padding: '0 12px' }}
          >
            <Send size={13} /> {sending ? '发送中' : '发送'}
          </button>
        </div>
      </form>
    </aside>
  );
}
