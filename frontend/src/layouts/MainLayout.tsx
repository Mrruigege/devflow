import React, { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bot,
  Cpu,
  FolderGit2,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  RefreshCw,
  Server,
  Settings2,
  Sparkles,
  Sun,
  Type,
  Users,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import {
  apiRequest,
  clearAuth,
  clearCache,
  getCached,
  getDisplayName,
  getUserRole,
  setCached,
  updateProfileCache,
} from '../api/client';
import { useToast } from '../components/ToastProvider';

function resolveRenderedScheme(): 'light' | 'dark' {
  const stored = localStorage.getItem('color-scheme');
  if (stored === 'light' || stored === 'dark') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function resolvePageTitle(pathname: string): string {
  if (pathname === '/') return '研发总览';
  if (pathname.startsWith('/projects')) return '研发项目';
  if (pathname.startsWith('/pipelines')) return '流程模板';
  if (pathname.startsWith('/autopilots')) return '自动化任务';
  if (pathname.startsWith('/chat')) return 'AI 对话';
  if (pathname.startsWith('/inbox')) return '收件箱';
  if (pathname.startsWith('/mcps')) return 'MCP 中心';
  if (pathname.startsWith('/skills')) return 'Skills 中心';
  if (pathname.startsWith('/admin/runtime')) return '运行监控';
  if (pathname.startsWith('/bots')) return '机器人中心';
  if (pathname.startsWith('/admin/settings')) return '全局规范';
  if (pathname.startsWith('/admin/users')) return '用户与权限';
  if (pathname.startsWith('/profile')) return '个人中心';
  return 'DevFlow';
}

export function MainLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { notify } = useToast();
  const [scheme, setScheme] = useState<'light' | 'dark'>(() => resolveRenderedScheme());
  const [fontPreset, setFontPreset] = useState<'soft' | 'wenkai' | 'clean'>(() => {
    const saved = localStorage.getItem('devflow_font_preset');
    return saved === 'wenkai' || saved === 'clean' ? saved : 'soft';
  });
  const [role, setRole] = useState<'ADMIN' | 'USER'>(() => getUserRole());
  const [displayName, setDisplayName] = useState<string>(() => getDisplayName());
  const [avatarUrl, setAvatarUrl] = useState<string>('');
  const admin = role === 'ADMIN';
  const [daemonInfo, setDaemonInfo] = useState<{ online: boolean; version?: string; projectsCount?: number } | null>(
    () => getCached<{ ccConnect: { online: boolean; version?: string; projectsCount?: number } }>('admin:runtime')?.ccConnect ?? null
  );
  const [inboxUnread, setInboxUnread] = useState<number>(0);

  // Mobile navigation drawer refs & state
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const openDrawer = useCallback(async () => {
    const drawer = drawerRef.current;
    const scroller = scrollerRef.current;
    if (!drawer || !scroller || drawer.open) return;

    drawer.showModal();
    if (!CSS.supports('scroll-initial-target', 'nearest')) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' as ScrollBehavior });
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
    }
    scroller.scrollTo({ left: 0, behavior: 'auto' });
  }, []);

  const closeDrawer = useCallback((instant = false) => {
    const drawer = drawerRef.current;
    const scroller = scrollerRef.current;
    if (!drawer || !drawer.open) return;
    if (instant || !scroller) {
      drawer.close();
      setDrawerOpen(false);
      return;
    }
    scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const drawer = drawerRef.current;
    const scroller = scrollerRef.current;
    const sheet = sheetRef.current;
    if (!drawer || !scroller || !sheet) return;

    const visibleThreshold = Math.min(0.05, 1 / Math.max(window.innerWidth, 320));
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        if (entry.intersectionRatio < visibleThreshold) {
          if (drawer.open) drawer.close();
          setDrawerOpen(false);
        } else if (entry.intersectionRatio >= 0.99) {
          setDrawerOpen(true);
        }
      },
      { root: drawer, threshold: [visibleThreshold, 1] }
    );
    observer.observe(sheet);

    const onScroll = () => {
      const width = sheet.offsetWidth || 1;
      const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / width));
      drawer.style.setProperty('--drawer-backdrop', String(ratio));
    };
    const needsBackdropFallback = !CSS.supports('animation-timeline: scroll()');
    if (needsBackdropFallback) {
      scroller.addEventListener('scroll', onScroll, { passive: true });
    }

    const onCancel = (event: Event) => {
      if (event.cancelable) {
        event.preventDefault();
        closeDrawer();
      } else {
        setDrawerOpen(false);
      }
    };
    const onClose = () => setDrawerOpen(false);
    drawer.addEventListener('cancel', onCancel);
    drawer.addEventListener('close', onClose);

    const desktopMq = window.matchMedia('(min-width: 901px)');
    const onDesktopChange = (e: MediaQueryListEvent) => {
      if (e.matches) closeDrawer(true);
    };
    desktopMq.addEventListener('change', onDesktopChange);

    return () => {
      observer.disconnect();
      if (needsBackdropFallback) {
        scroller.removeEventListener('scroll', onScroll);
      }
      drawer.removeEventListener('cancel', onCancel);
      drawer.removeEventListener('close', onClose);
      desktopMq.removeEventListener('change', onDesktopChange);
    };
  }, [closeDrawer]);

  // Close mobile drawer automatically after navigating to a new route
  useEffect(() => {
    closeDrawer(true);
  }, [location.pathname, closeDrawer]);

  const loadInboxUnread = async () => {
    try {
      const res = await apiRequest<{ unreadCount: number }>('/api/inbox/unread-count');
      setInboxUnread(res?.unreadCount ?? 0);
    } catch {
      // ignore transient errors
    }
  };

  const loadDaemonStatus = async () => {
    try {
      const ov = await apiRequest<{ ccConnect: { online: boolean; version?: string; projectsCount?: number } }>('/api/dashboard/runtime');
      setCached('admin:runtime', ov);
      setDaemonInfo(ov.ccConnect || { online: false });
    } catch {
      // ignore transient errors
    }
  };

  useEffect(() => {
    apiRequest<{ role: 'ADMIN' | 'USER'; displayName?: string; avatarUrl?: string; themePreference?: string; defaultTemplateId?: number | null }>('/api/auth/me')
      .then((me) => {
        if (me?.role) {
          updateProfileCache(me.role, me.displayName);
          setRole(me.role);
          if (me.displayName) setDisplayName(me.displayName);
        }
        if (me?.avatarUrl) {
          setAvatarUrl(me.avatarUrl);
        }
        if (me?.defaultTemplateId) {
          localStorage.setItem('devflow_default_template_id', String(me.defaultTemplateId));
        }
      })
      .catch(() => {});

    apiRequest<{ avatarUrl?: string; displayName?: string }>('/api/profile')
      .then((prof) => {
        if (prof?.avatarUrl) setAvatarUrl(prof.avatarUrl);
        if (prof?.displayName) setDisplayName(prof.displayName);
      })
      .catch(() => {});

    const onProfileChange = (e: Event) => {
      const name = (e as CustomEvent<string>).detail;
      if (name) setDisplayName(name);
    };
    const onThemeChange = () => setScheme(resolveRenderedScheme());
    const onInboxCount = (e: Event) => {
      const cnt = (e as CustomEvent<number>).detail;
      if (typeof cnt === 'number') setInboxUnread(cnt);
    };
    const onInboxRefresh = () => loadInboxUnread();
    window.addEventListener('devflow-profile-change', onProfileChange);
    window.addEventListener('devflow-theme-change', onThemeChange);
    window.addEventListener('devflow-inbox-count', onInboxCount);
    window.addEventListener('devflow-inbox-refresh', onInboxRefresh);
    loadInboxUnread();
    const inboxTimer = window.setInterval(loadInboxUnread, 30000);
    return () => {
      window.removeEventListener('devflow-profile-change', onProfileChange);
      window.removeEventListener('devflow-theme-change', onThemeChange);
      window.removeEventListener('devflow-inbox-count', onInboxCount);
      window.removeEventListener('devflow-inbox-refresh', onInboxRefresh);
      window.clearInterval(inboxTimer);
    };
  }, []);

  useEffect(() => {
    if (!admin) return;
    loadDaemonStatus();
    const timer = window.setInterval(loadDaemonStatus, 20000);
    return () => window.clearInterval(timer);
  }, [admin]);

  const cycleFontPreset = () => {
    const order: Array<{ key: 'soft' | 'wenkai' | 'clean'; label: string }> = [
      { key: 'soft', label: '柔和均衡（DM Sans + 思源黑体）' },
      { key: 'wenkai', label: '温润文楷（霞鹜文楷）' },
      { key: 'clean', label: '系统原生（DM Sans + 苹方）' },
    ];
    const idx = order.findIndex((o) => o.key === fontPreset);
    const next = order[(idx + 1) % order.length];
    setFontPreset(next.key);
    if (next.key === 'soft') {
      localStorage.removeItem('devflow_font_preset');
      document.documentElement.removeAttribute('data-font');
    } else {
      localStorage.setItem('devflow_font_preset', next.key);
      document.documentElement.setAttribute('data-font', next.key);
    }
    notify(`字体已切换：${next.label}`, 'success');
  };

  const toggleColorScheme = () => {
    const currentRendered = resolveRenderedScheme();
    const target: 'light' | 'dark' = currentRendered === 'dark' ? 'light' : 'dark';
    const systemPref: 'light' | 'dark' = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="color-scheme"]');

    if (target === systemPref) {
      localStorage.removeItem('color-scheme');
      if (meta) meta.setAttribute('content', 'light dark');
    } else {
      localStorage.setItem('color-scheme', target);
      if (meta) meta.setAttribute('content', target);
    }
    setScheme(target);
  };

  const handleRestartDaemon = async () => {
    try {
      await apiRequest('/api/dashboard/cc-connect/restart', { method: 'POST' });
      notify('已触发 cc-connect 平滑重启，正在重新加载所有机器人', 'success');
      window.setTimeout(loadDaemonStatus, 2500);
    } catch (e) {
      notify(e instanceof Error ? e.message : '重启失败', 'error');
    }
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    } finally {
      clearAuth();
      clearCache();
      navigate('/login');
    }
  };

  const userInitial = (displayName || 'U').trim().slice(0, 1).toUpperCase();
  const pageTitle = resolvePageTitle(location.pathname);

  const renderNavItems = (inDrawer: boolean) => (
    <>
      <div className="nav-section-label">工作区</div>
      <NavLink to="/" end className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
        <LayoutDashboard size={16} aria-hidden="true" /> 研发总览
      </NavLink>
      <NavLink to="/projects" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
        <FolderGit2 size={16} aria-hidden="true" /> 研发项目
      </NavLink>
      <NavLink to="/pipelines" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
        <Workflow size={16} aria-hidden="true" /> 流程模板
      </NavLink>
      <NavLink to="/autopilots" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
        <Zap size={16} aria-hidden="true" /> 自动化任务
      </NavLink>
      <NavLink to="/chat" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
        <MessageSquare size={16} aria-hidden="true" /> AI 对话
      </NavLink>
      <NavLink to="/inbox" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
        <Inbox size={16} aria-hidden="true" />
        <span style={{ flex: 1 }}>收件箱</span>
        {inboxUnread > 0 && <span className="nav-badge">{inboxUnread > 99 ? '99+' : inboxUnread}</span>}
      </NavLink>

      <div className="nav-section-label">能力集市</div>
      <NavLink to="/mcps" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
        <Cpu size={16} aria-hidden="true" /> MCP 中心
      </NavLink>
      <NavLink to="/skills" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
        <Sparkles size={16} aria-hidden="true" /> Skills 中心
      </NavLink>

      {admin && (
        <>
          <div className="nav-section-label">系统管理</div>
          <NavLink to="/admin/runtime" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
            <Server size={16} aria-hidden="true" /> 运行监控
          </NavLink>
          <NavLink to="/bots" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
            <Bot size={16} aria-hidden="true" /> 机器人中心
          </NavLink>
          <NavLink to="/admin/settings" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
            <Settings2 size={16} aria-hidden="true" /> 全局规范
          </NavLink>
          <NavLink to="/admin/users" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={inDrawer ? () => closeDrawer() : undefined}>
            <Users size={16} aria-hidden="true" /> 用户与权限
          </NavLink>
        </>
      )}

      <div className="sidebar-footer">
        {admin && (
          <div className="daemon-pill">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <span className={`status-dot ${daemonInfo?.online ? 'online' : 'offline'}`} />
              <span>
                cc-connect {daemonInfo === null ? '检测中' : daemonInfo.online ? `在线 · ${daemonInfo.projectsCount ?? 0} 角色` : '离线'}
              </span>
            </span>
            <button
              type="button"
              className="sidebar-icon-btn"
              style={{ width: 22, height: 22 }}
              onClick={handleRestartDaemon}
              title="平滑重启 cc-connect"
              aria-label="平滑重启 cc-connect"
            >
              <RefreshCw size={12} aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="sidebar-user-pod">
          <button
            type="button"
            className="sidebar-user-trigger"
            onClick={() => {
              if (inDrawer) closeDrawer();
              navigate('/profile');
            }}
            title="打开个人中心与凭证设置"
          >
            {avatarUrl ? (
              <img src={avatarUrl} alt={displayName} className="sidebar-user-avatar" />
            ) : (
              <span className="sidebar-user-avatar">{userInitial}</span>
            )}
            <span className="sidebar-user-meta">
              <span className="sidebar-user-name">{displayName || '个人中心'}</span>
              <span className="sidebar-user-role">{admin ? '系统管理员' : '研发成员'} · 个人设置</span>
            </span>
          </button>
          <div className="sidebar-user-actions">
            <button
              type="button"
              className="sidebar-icon-btn"
              onClick={cycleFontPreset}
              title={`切换字体风格（当前：${fontPreset === 'wenkai' ? '温润文楷' : fontPreset === 'clean' ? '极简原生' : '柔和现代'}）`}
              aria-label="切换字体风格"
            >
              <Type size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="sidebar-icon-btn"
              onClick={toggleColorScheme}
              title={scheme === 'dark' ? '切换浅色外观' : '切换深色外观'}
              aria-label={scheme === 'dark' ? '切换浅色外观' : '切换深色外观'}
            >
              {scheme === 'dark' ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="sidebar-icon-btn is-danger"
              onClick={handleLogout}
              title="退出登录"
              aria-label="退出登录"
            >
              <LogOut size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </>
  );

  return (
    <div className="app-shell">
      {/* Desktop persistent sidebar */}
      <aside className="sidebar" aria-label="主导航">
        <div className="brand">
          <div className="brand-mark">
            <Workflow size={16} aria-hidden="true" />
          </div>
          <div>
            <div className="brand-title">DevFlow</div>
            <div className="brand-sub">AI 研发协同工作台</div>
          </div>
        </div>
        {renderNavItems(false)}
      </aside>

      {/* Mobile sticky top bar */}
      <header className="mobile-topbar">
        <button
          type="button"
          className="mobile-topbar-btn"
          onClick={openDrawer}
          aria-label="打开导航菜单"
          aria-expanded={drawerOpen}
          aria-controls="mobile-nav-drawer"
        >
          <Menu size={20} aria-hidden="true" />
        </button>

        <div className="mobile-topbar-center">
          <div className="brand-mark" style={{ width: 22, height: 22, borderRadius: 6 }}>
            <Workflow size={13} aria-hidden="true" />
          </div>
          <span className="mobile-topbar-title">{pageTitle}</span>
        </div>

        <div className="mobile-topbar-actions">
          <button
            type="button"
            className="mobile-topbar-btn"
            onClick={() => navigate('/inbox')}
            aria-label={inboxUnread > 0 ? `收件箱（${inboxUnread} 条未读）` : '收件箱'}
          >
            <Inbox size={18} aria-hidden="true" />
            {inboxUnread > 0 && (
              <span className="mobile-topbar-badge">{inboxUnread > 99 ? '99+' : inboxUnread}</span>
            )}
          </button>
          <button
            type="button"
            className="mobile-topbar-btn"
            onClick={toggleColorScheme}
            aria-label={scheme === 'dark' ? '切换浅色外观' : '切换深色外观'}
          >
            {scheme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
          </button>
        </div>
      </header>

      {/* Mobile slide-in navigation drawer (native modal <dialog> + scroll-snap swipe) */}
      <dialog
        ref={drawerRef}
        id="mobile-nav-drawer"
        className="mobile-drawer"
        aria-label="主导航菜单"
        onClick={(e) => {
          if (sheetRef.current && !sheetRef.current.contains(e.target as Node)) {
            closeDrawer();
          }
        }}
      >
        <div ref={scrollerRef} className="mobile-drawer-scroller">
          <nav ref={sheetRef} className="mobile-drawer-sheet" aria-label="移动端主导航">
            <div className="brand mobile-drawer-brand">
              <div className="brand-mark">
                <Workflow size={16} aria-hidden="true" />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="brand-title">DevFlow</div>
                <div className="brand-sub">AI 研发协同工作台</div>
              </div>
              <button
                type="button"
                className="mobile-topbar-btn"
                onClick={() => closeDrawer()}
                aria-label="关闭导航菜单"
                autoFocus
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="mobile-drawer-body">{renderNavItems(true)}</div>
          </nav>
        </div>
      </dialog>

      <main className="main-content animate-in">
        <Outlet />
      </main>
    </div>
  );
}
