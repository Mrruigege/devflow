import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bot,
  Briefcase,
  Check,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  Cpu,
  MessageSquarePlus,
  Rocket,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import { apiRequest, getDisplayName, getToken } from '../api/client';
import { useToast } from '../components/ToastProvider';

interface ChatBot {
  id: number;
  roleKey: string;
  name: string;
  avatarUrl?: string;
  agentType?: string;
  agentModel?: string;
  description: string;
  mcpCount: number;
  skillCount: number;
}

interface ChatSession {
  id: number;
  botRoleId: number;
  botRoleKey: string;
  botName: string;
  botAvatarUrl?: string;
  title: string;
  messageCount: number;
  lastMessageAt?: string;
  createdAt?: string;
}

interface ToolEvent {
  name: string;
  status: string;
}

interface ChatMessage {
  id: number | string;
  sessionId: number;
  role: 'USER' | 'ASSISTANT';
  content: string;
  toolEvents?: ToolEvent[];
  elapsedMs?: number;
  status?: string;
  errorMessage?: string | null;
  createdAt?: string;
  streaming?: boolean;
}

interface BotVisual {
  gradient: string;
  softBg: string;
  accent: string;
  icon: React.ReactNode;
  starters: string[];
}

function getBotVisual(roleKey?: string): BotVisual {
  const k = (roleKey || '').toLowerCase();
  if (k.includes('pmo') || k.includes('pm') || k.includes('product')) {
    return {
      gradient: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
      softBg: 'var(--accent-violet-soft)',
      accent: 'var(--accent-violet)',
      icon: <Briefcase size={15} />,
      starters: ['帮我梳理一个新需求的功能拆解与验收标准', '查看当前项目列表和可用流程模板', '帮我把这段想法整理成结构化 PRD'],
    };
  }
  if (k.includes('dev') && !k.includes('ops')) {
    return {
      gradient: 'linear-gradient(135deg, #3f76ff 0%, #06b6d4 100%)',
      softBg: 'var(--primary-soft)',
      accent: 'var(--primary)',
      icon: <Code2 size={15} />,
      starters: ['帮我评审一下这个技术方案的合理性', '查看全局记忆库里有哪些开发避坑规范', '帮我排查一个 Spring Boot / React 报错'],
    };
  }
  if (k.includes('qa') || k.includes('test')) {
    return {
      gradient: 'linear-gradient(135deg, #10b981 0%, #0d9488 100%)',
      softBg: 'var(--success-soft)',
      accent: 'var(--success)',
      icon: <ShieldCheck size={15} />,
      starters: ['帮我针对这个功能设计一份边界测试用例清单', '帮我检查常见接口安全与回归测试要点', '总结近期项目中容易返工的质量风险'],
    };
  }
  if (k.includes('ops') || k.includes('deploy') || k.includes('sre')) {
    return {
      gradient: 'linear-gradient(135deg, #f59e0b 0%, #f97316 100%)',
      softBg: 'var(--warning-soft)',
      accent: 'var(--warning)',
      icon: <Rocket size={15} />,
      starters: ['帮我查一下当前 Jenkins 上有哪些已有 Job', '帮我写一份 Spring Boot 项目的标准 Jenkinsfile', '查看全局记忆库中的部署环境约束'],
    };
  }
  return {
    gradient: 'linear-gradient(135deg, #3f76ff 0%, #6366f1 100%)',
    softBg: 'var(--primary-soft)',
    accent: 'var(--primary)',
    icon: <Bot size={15} />,
    starters: ['介绍一下你能帮我做什么', '查看当前项目与记忆库里的核心规范', '帮我分析一个技术问题'],
  };
}

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) {
    return `${hh}:${mi}`;
  }
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatToolLabel(rawName: string): string {
  if (!rawName) return 'tool';
  // Strip verbose mcp__server__ prefix for cleaner display
  const mcpMatch = /^mcp__([^_]+)__(.+)$/.exec(rawName);
  if (mcpMatch) return mcpMatch[2];
  switch (rawName) {
    case 'shell':
    case 'Bash':
      return '终端命令';
    case 'file_edit':
    case 'Edit':
    case 'Write':
      return '文件编辑';
    case 'Read':
      return '读取文件';
    case 'Grep':
    case 'Glob':
      return '检索代码';
    case 'web_search':
    case 'WebSearch':
      return '联网搜索';
    default:
      return rawName;
  }
}

function summarizeToolEvents(events: ToolEvent[]): Array<{ name: string; label: string; count: number }> {
  const map = new Map<string, { name: string; label: string; count: number }>();
  for (const ev of events) {
    const label = formatToolLabel(ev.name);
    const existing = map.get(label);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(label, { name: ev.name, label, count: 1 });
    }
  }
  return Array.from(map.values());
}

function BotAvatar({
  avatarUrl,
  roleKey,
  name,
  className,
  fallbackIcon,
}: {
  avatarUrl?: string;
  roleKey?: string;
  name?: string;
  className: string;
  fallbackIcon?: React.ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [avatarUrl]);

  const vis = getBotVisual(roleKey);
  if (avatarUrl && !failed) {
    return (
      <img
        src={avatarUrl}
        alt={name || roleKey || 'AI Bot'}
        className={`${className} chat-avatar-photo`}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className={className} style={{ background: vis.gradient }}>
      {fallbackIcon ?? vis.icon}
    </div>
  );
}

export function ChatPage() {
  const { notify, confirm } = useToast();
  const [bots, setBots] = useState<ChatBot[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [selectedBotId, setSelectedBotId] = useState<number>(0);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const [userAvatar, setUserAvatar] = useState<string>('');
  const [userName, setUserName] = useState<string>(() => getDisplayName() || '我');
  const [copiedId, setCopiedId] = useState<number | string | null>(null);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadBotsAndSessions = async (keepSelection = true) => {
    try {
      const [botList, sessionList] = await Promise.all([
        apiRequest<ChatBot[]>('/api/chat/bots'),
        apiRequest<ChatSession[]>('/api/chat/sessions'),
      ]);
      setBots(botList);
      setSessions(sessionList);
      if (!keepSelection || !activeSessionId) {
        if (sessionList.length > 0) {
          setActiveSessionId(sessionList[0].id);
        } else if (botList.length > 0 && selectedBotId === 0) {
          setSelectedBotId(botList[0].id);
        }
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载对话列表失败', 'error');
    }
  };

  useEffect(() => {
    loadBotsAndSessions(false);
    apiRequest<{ avatarUrl?: string; displayName?: string; username?: string }>('/api/profile')
      .then((p) => {
        if (p?.avatarUrl) setUserAvatar(p.avatarUrl);
        if (p?.displayName || p?.username) setUserName(p.displayName || p.username || '我');
      })
      .catch(() => {});
    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!activeSessionId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setLoadingMsgs(true);
    apiRequest<ChatMessage[]>(`/api/chat/sessions/${activeSessionId}/messages`)
      .then((list) => {
        if (!cancelled) setMessages(list);
      })
      .catch((e) => {
        if (!cancelled) notify(e instanceof Error ? e.message : '加载聊天记录失败', 'error');
      })
      .finally(() => {
        if (!cancelled) setLoadingMsgs(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  );

  const activeBot = useMemo(() => {
    if (activeSession) return bots.find((b) => b.id === activeSession.botRoleId) ?? null;
    if (selectedBotId > 0) return bots.find((b) => b.id === selectedBotId) ?? null;
    return bots[0] ?? null;
  }, [bots, activeSession, selectedBotId]);

  const filteredSessions = useMemo(
    () => (selectedBotId > 0 ? sessions.filter((s) => s.botRoleId === selectedBotId) : sessions),
    [sessions, selectedBotId]
  );

  const handleSelectBot = (botId: number) => {
    if (sending) return;
    const next = selectedBotId === botId ? 0 : botId;
    setSelectedBotId(next);
    if (next > 0) {
      const existing = sessions.find((s) => s.botRoleId === next);
      if (existing) {
        setActiveSessionId(existing.id);
      } else {
        setActiveSessionId(null);
      }
    }
  };

  const handleCreateSession = async (botId: number) => {
    if (!botId || sending) return;
    try {
      const created = await apiRequest<ChatSession>('/api/chat/sessions', {
        method: 'POST',
        body: JSON.stringify({ botRoleId: botId }),
      });
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      setMessages([]);
    } catch (e) {
      notify(e instanceof Error ? e.message : '创建会话失败', 'error');
    }
  };

  const handleDeleteSession = async (s: ChatSession, e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await confirm({
      title: '删除对话记录',
      message: `确认删除对话「${s.title}」及其全部聊天记录吗？`,
      confirmLabel: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiRequest(`/api/chat/sessions/${s.id}`, { method: 'DELETE' });
      const remaining = sessions.filter((x) => x.id !== s.id);
      setSessions(remaining);
      if (activeSessionId === s.id) {
        setActiveSessionId(remaining.length > 0 ? remaining[0].id : null);
      }
      notify('对话已删除', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;

    let sessionId = activeSessionId;
    if (!sessionId) {
      const targetBotId = selectedBotId > 0 ? selectedBotId : bots[0]?.id;
      if (!targetBotId) {
        notify('暂无可用的执行角色机器人，请先在机器人中心配置', 'error');
        return;
      }
      try {
        const created = await apiRequest<ChatSession>('/api/chat/sessions', {
          method: 'POST',
          body: JSON.stringify({ botRoleId: targetBotId }),
        });
        setSessions((prev) => [created, ...prev]);
        setActiveSessionId(created.id);
        sessionId = created.id;
      } catch (err) {
        notify(err instanceof Error ? err.message : '创建会话失败', 'error');
        return;
      }
    }

    setInput('');
    setSending(true);

    const tempUserId = `u-${Date.now()}`;
    const tempBotId = `a-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: tempUserId, sessionId: sessionId!, role: 'USER', content: text, createdAt: new Date().toISOString() },
      { id: tempBotId, sessionId: sessionId!, role: 'ASSISTANT', content: '', toolEvents: [], streaming: true },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const token = getToken();
      const resp = await fetch(`/api/chat/sessions/${sessionId}/messages/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ content: text }),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        throw new Error(`请求失败 (HTTP ${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let streamDone = false;

      while (!streamDone) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of frame.split(/\r?\n/)) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) continue;
          let payload: Record<string, unknown> = {};
          try {
            payload = JSON.parse(dataLines.join('\n'));
          } catch {
            continue;
          }

          if (eventName === 'start') {
            const newTitle = typeof payload.sessionTitle === 'string' ? payload.sessionTitle : undefined;
            if (newTitle) {
              setSessions((prev) =>
                prev.map((s) =>
                  s.id === sessionId
                    ? { ...s, title: newTitle, lastMessageAt: new Date().toISOString() }
                    : s
                )
              );
            }
          } else if (eventName === 'delta') {
            const chunk = typeof payload.text === 'string' ? payload.text : '';
            if (chunk) {
              setMessages((prev) =>
                prev.map((m) => (m.id === tempBotId ? { ...m, content: m.content + chunk } : m))
              );
            }
          } else if (eventName === 'tool') {
            const tName = typeof payload.name === 'string' ? payload.name : '';
            if (tName) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempBotId
                    ? { ...m, toolEvents: [...(m.toolEvents || []), { name: tName, status: 'called' }] }
                    : m
                )
              );
            }
          } else if (eventName === 'done') {
            const finalMsg = payload.assistantMessage as ChatMessage | undefined;
            if (finalMsg) {
              setMessages((prev) =>
                prev.map((m) => (m.id === tempBotId ? { ...finalMsg, streaming: false } : m))
              );
            } else {
              setMessages((prev) =>
                prev.map((m) => (m.id === tempBotId ? { ...m, streaming: false } : m))
              );
            }
            streamDone = true;
            setSending(false);
            try { await reader.cancel(); } catch { /* ignore */ }
            loadBotsAndSessions(true);
            break;
          }
        }
      }
      // Guarantee streaming flag clears on EOF
      setMessages((prev) => prev.map((m) => (m.id === tempBotId ? { ...m, streaming: false } : m)));
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const errMsg = err instanceof Error ? err.message : '对话请求异常';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempBotId
              ? { ...m, content: m.content || `请求失败：${errMsg}`, streaming: false, status: 'ERROR' }
              : m
          )
        );
        notify(errMsg, 'error');
      }
    } finally {
      setSending(false);
      abortRef.current = null;
    }
  };

  const handleCopy = (id: number | string, text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    }).catch(() => {});
  };

  const activeVisual = getBotVisual(activeBot?.roleKey || activeSession?.botRoleKey);
  const activeBotAvatar = activeBot?.avatarUrl || activeSession?.botAvatarUrl || '';
  const userInitial = (userName || '我').trim().charAt(0).toUpperCase();

  return (
    <div className="chat-shell">
      {/* Left Sidebar: Visual Bot Switcher + Clean History */}
      <aside className="chat-sidebar card">
        <div className="chat-sidebar-top">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', letterSpacing: '0.02em' }}>
              选择 AI 角色
            </span>
          </div>

          <div className="chat-bot-grid">
            {bots.map((b) => {
              const isSelected = selectedBotId === b.id || (!selectedBotId && activeSession?.botRoleId === b.id);
              return (
                <button
                  key={b.id}
                  type="button"
                  className={`chat-bot-tile ${isSelected ? 'active' : ''}`}
                  disabled={sending}
                  onClick={() => handleSelectBot(b.id)}
                  title={b.description || b.name}
                >
                  <BotAvatar avatarUrl={b.avatarUrl} roleKey={b.roleKey} name={b.name} className="chat-bot-tile-avatar" />
                  <div style={{ minWidth: 0, textAlign: 'left' }}>
                    <div className="chat-bot-tile-key">{b.roleKey}</div>
                    <div className="chat-bot-tile-name">{b.name}</div>
                  </div>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={bots.length === 0 || sending}
            onClick={() => handleCreateSession(activeBot?.id || bots[0]?.id)}
          >
            <MessageSquarePlus size={15} />
            与 {activeBot?.roleKey || 'AI'} 开启新对话
          </button>
        </div>

        <div className="chat-history-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span>{selectedBotId > 0 && activeBot ? `${activeBot.roleKey} 历史对话` : '历史对话'}</span>
            <span className="badge" style={{ fontSize: '0.68rem', padding: '1px 6px' }}>{filteredSessions.length}</span>
          </span>
          {selectedBotId > 0 && sessions.length > filteredSessions.length && (
            <button
              type="button"
              className="btn-inline-link"
              style={{ fontSize: '0.72rem' }}
              onClick={() => setSelectedBotId(0)}
            >
              查看全部 ({sessions.length})
            </button>
          )}
        </div>

        <div className="chat-session-list">
          {filteredSessions.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '28px 12px', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              还没有对话记录，直接发消息即可开始
            </div>
          ) : (
            filteredSessions.map((s) => {
              const active = s.id === activeSessionId;
              const sessionBot = bots.find((b) => b.id === s.botRoleId);
              return (
                <div
                  key={s.id}
                  role="button"
                  tabIndex={0}
                  className={`chat-session-item ${active ? 'active' : ''}`}
                  onClick={() => !sending && setActiveSessionId(s.id)}
                  onKeyDown={(e) => {
                    if (!sending && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      setActiveSessionId(s.id);
                    }
                  }}
                >
                  <BotAvatar
                    avatarUrl={s.botAvatarUrl || sessionBot?.avatarUrl}
                    roleKey={s.botRoleKey}
                    name={s.botName}
                    className="chat-session-dot"
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="chat-session-title">{s.title}</div>
                    <div className="chat-session-meta">
                      <span>{s.botRoleKey || s.botName}</span>
                      <span>·</span>
                      <span>{formatShortTime(s.lastMessageAt || s.createdAt)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="chat-session-del"
                    title="删除对话"
                    onClick={(e) => handleDeleteSession(s, e)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Main Chat Area */}
      <section className="chat-main card">
        {/* Header */}
        <header className="chat-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <BotAvatar
              avatarUrl={activeBotAvatar}
              roleKey={activeBot?.roleKey || activeSession?.botRoleKey}
              name={activeBot?.name || activeSession?.botName}
              className="chat-header-avatar"
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: '0.98rem' }}>{activeBot?.name || activeSession?.botName || '选择机器人'}</strong>
                {(activeBot?.roleKey || activeSession?.botRoleKey) && (
                  <span className="badge badge-indigo">{activeBot?.roleKey || activeSession?.botRoleKey}</span>
                )}
                {activeBot && (
                  <span className={`badge ${activeBot.agentType === 'codex' ? 'badge-cyan' : 'badge-violet'}`} style={{ fontSize: '0.72rem' }}>
                    {activeBot.agentType === 'codex' ? 'Codex' : 'Claude Code'}
                    {activeBot.agentModel ? ` · ${activeBot.agentModel}` : ''}
                  </span>
                )}
                {activeBot && (
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Cpu size={11} /> MCP {activeBot.mcpCount} · Skills {activeBot.skillCount}
                  </span>
                )}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {activeBot?.description || '随时开启一对一研发协作对话'}
              </div>
            </div>
          </div>
          {activeSession && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={sending}
              onClick={() => handleCreateSession(activeSession.botRoleId)}
            >
              <MessageSquarePlus size={13} /> 新对话
            </button>
          )}
        </header>

        {/* Messages / Empty Welcome */}
        <div className="chat-messages">
          {loadingMsgs ? (
            <p className="page-subtitle" style={{ textAlign: 'center', padding: 36 }}>加载历史消息中…</p>
          ) : messages.length === 0 ? (
            <div className="chat-empty">
              <BotAvatar
                avatarUrl={activeBotAvatar}
                roleKey={activeBot?.roleKey || activeSession?.botRoleKey}
                name={activeBot?.name || activeSession?.botName}
                className="chat-empty-avatar"
                fallbackIcon={<Sparkles size={26} />}
              />
              <h2 style={{ margin: '0 0 6px', fontSize: '1.15rem', fontWeight: 700 }}>
                你好，{userName}！我是 {activeBot?.name || 'AI 助手'}
              </h2>
              <p className="page-subtitle" style={{ maxWidth: 460, margin: '0 0 22px', textAlign: 'center', fontSize: '0.85rem' }}>
                {activeBot?.description || '我已加载专属角色人设、全局记忆库与已挂载的 MCP / Skills 工具，随时可以开始对话。'}
              </p>
              <div className="chat-starters">
                {activeVisual.starters.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="chat-starter-chip"
                    disabled={sending}
                    onClick={() => handleSend(prompt)}
                  >
                    <Sparkles size={13} style={{ color: activeVisual.accent, flexShrink: 0 }} />
                    <span>{prompt}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="chat-thread">
              {messages.map((m) => {
                const isUser = m.role === 'USER';
                return (
                  <div key={m.id} className={`chat-msg-row ${isUser ? 'is-user' : 'is-bot'}`}>
                    {isUser ? (
                      userAvatar ? (
                        <img src={userAvatar} alt={userName} className="chat-avatar-img" />
                      ) : (
                        <div className="chat-avatar is-user">{userInitial}</div>
                      )
                    ) : (
                      <BotAvatar
                        avatarUrl={activeBotAvatar}
                        roleKey={activeBot?.roleKey || activeSession?.botRoleKey}
                        name={activeBot?.name || activeSession?.botName}
                        className="chat-avatar is-bot"
                      />
                    )}

                    <div className={`chat-bubble ${isUser ? 'is-user' : 'is-bot'}`}>
                      {!isUser && m.toolEvents && m.toolEvents.length > 0 && (() => {
                        const grouped = summarizeToolEvents(m.toolEvents);
                        const lastTool = formatToolLabel(m.toolEvents[m.toolEvents.length - 1].name);
                        const previewText = grouped
                          .slice(0, 3)
                          .map((g) => (g.count > 1 ? `${g.label} ×${g.count}` : g.label))
                          .join(' · ');
                        const extraTypes = grouped.length > 3 ? ` 等 ${grouped.length} 类` : '';
                        return (
                          <details className="chat-tools-collapse">
                            <summary className="chat-tools-summary">
                              <ChevronRight size={13} className="chat-tools-chevron" />
                              <Wrench size={12} style={{ flexShrink: 0, opacity: 0.75 }} />
                              <span className="chat-tools-summary-text">
                                {m.streaming && !m.content
                                  ? `正在执行：${lastTool}（累计 ${m.toolEvents.length} 次工具调用）`
                                  : `已调用 ${m.toolEvents.length} 次工具 · ${previewText}${extraTypes}`}
                              </span>
                            </summary>
                            <div className="chat-tools-detail">
                              {grouped.map((g) => (
                                <span key={g.label} className="chat-tool-chip" title={g.name}>
                                  {g.label}
                                  {g.count > 1 && <em>×{g.count}</em>}
                                </span>
                              ))}
                            </div>
                          </details>
                        );
                      })()}

                      {isUser ? (
                        <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.content}</div>
                      ) : m.content ? (
                        <div className="md-body">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                        </div>
                      ) : (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                          <span className="status-dot online" />
                          <span>{m.streaming ? '正在思考并调用工具中…' : '（无内容）'}</span>
                        </div>
                      )}

                      <div className="chat-bubble-meta">
                        {m.streaming && <span style={{ color: 'var(--primary)', fontWeight: 600 }}>● 生成中…</span>}
                        {!m.streaming && m.elapsedMs ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <Clock size={10} /> {(m.elapsedMs / 1000).toFixed(1)}s
                          </span>
                        ) : null}
                        {m.createdAt && <span>{formatShortTime(m.createdAt)}</span>}
                        {!isUser && !m.streaming && m.content && (
                          <button
                            type="button"
                            className="chat-copy-btn"
                            onClick={() => handleCopy(m.id, m.content)}
                            title="复制回复"
                          >
                            {copiedId === m.id ? <Check size={11} /> : <Copy size={11} />}
                            {copiedId === m.id ? '已复制' : '复制'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* Floating Composer */}
        <div className="chat-composer-wrap">
          <form
            className="chat-composer"
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={`给 ${activeBot?.name || 'AI 助手'} 发消息…（Enter 发送，Shift + Enter 换行）`}
              rows={2}
              disabled={sending}
            />
            {sending ? (
              <button type="button" className="btn btn-danger" onClick={handleStop} style={{ borderRadius: 10 }}>
                <Square size={13} /> 停止
              </button>
            ) : (
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!input.trim()}
                style={{ borderRadius: 10, padding: '8px 16px' }}
              >
                <Send size={14} /> 发送
              </button>
            )}
          </form>
        </div>
      </section>
    </div>
  );
}
