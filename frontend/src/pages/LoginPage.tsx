import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Code2,
  KeyRound,
  MessageSquare,
  Moon,
  Rocket,
  Sun,
  Workflow,
} from 'lucide-react';
import { apiRequest, setAuth } from '../api/client';

interface FeishuLoginStatus {
  enabled: boolean;
  appId?: string;
  botName?: string;
  autoActivateNewUser?: boolean;
  reason?: string;
}

function resolveScheme(): 'light' | 'dark' {
  const stored = localStorage.getItem('color-scheme');
  if (stored === 'light' || stored === 'dark') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function LoginPage() {
  const navigate = useNavigate();
  const [scheme, setScheme] = useState<'light' | 'dark'>(() => resolveScheme());
  const [feishuStatus, setFeishuStatus] = useState<FeishuLoginStatus | null>(null);
  const [feishuLoading, setFeishuLoading] = useState(false);
  const [showPasswordLogin, setShowPasswordLogin] = useState(false);
  const [showAdminSetupHint, setShowAdminSetupHint] = useState(false);

  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<FeishuLoginStatus>('/api/auth/feishu/status')
      .then((res) => {
        setFeishuStatus(res);
        if (!res.enabled) {
          setShowPasswordLogin(true);
        }
      })
      .catch(() => {
        setFeishuStatus({ enabled: false, reason: '暂无法连接飞书登录配置，请使用管理员账号密码登录' });
        setShowPasswordLogin(true);
      });
  }, []);

  const toggleScheme = () => {
    const next: 'light' | 'dark' = resolveScheme() === 'dark' ? 'light' : 'dark';
    const systemPref: 'light' | 'dark' = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (next === systemPref) {
      localStorage.removeItem('color-scheme');
      if (meta) meta.setAttribute('content', 'light dark');
    } else {
      localStorage.setItem('color-scheme', next);
      if (meta) meta.setAttribute('content', next);
    }
    setScheme(next);
  };

  const handleFeishuLogin = async () => {
    setError(null);
    setFeishuLoading(true);
    try {
      const redirectUri = `${window.location.origin}/auth/feishu/callback`;
      const data = await apiRequest<{ authorizeUrl: string }>('/api/auth/feishu/authorize-url', {
        method: 'POST',
        body: JSON.stringify({ redirectUri }),
      });
      sessionStorage.setItem('devflow_feishu_oauth_mode', 'LOGIN');
      window.location.href = data.authorizeUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : '发起飞书登录失败');
      setFeishuLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiRequest<{ token: string; username: string; role: string; displayName?: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAuth(data.token, data.username, data.role || 'ADMIN', data.displayName);
      navigate(data.role === 'USER' ? '/projects' : '/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查账号或密码');
    } finally {
      setLoading(false);
    }
  };

  const callbackUrl = `${window.location.origin}/auth/feishu/callback`;

  return (
    <div className="login-unified-shell">
      <div className="login-ambient-grid" />

      <div className="login-theme-corner">
        <button
          type="button"
          className="btn btn-sm"
          onClick={toggleScheme}
          title={scheme === 'dark' ? '切换浅色外观' : '切换深色外观'}
          aria-label={scheme === 'dark' ? '切换浅色外观' : '切换深色外观'}
        >
          {scheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          <span>{scheme === 'dark' ? '浅色' : '深色'}</span>
        </button>
      </div>

      <main className="login-center-stack animate-in">
        <div className="login-focal-frame">
          <section className="login-focal-card" aria-labelledby="login-heading">
            <div className="login-hero-header">
              <div className="login-logo-halo">
                <Workflow size={22} />
              </div>
              <h1 id="login-heading" className="login-hero-title">
                登录 DevFlow
              </h1>
              <p className="login-hero-sub">
                AI 虚拟研发协同工作台 · 扫码即自动同步项目与审批权限
              </p>
            </div>

            {error && (
              <div className="alert-error" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertCircle size={16} style={{ flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <button
                type="button"
                className="btn btn-primary login-feishu-btn"
                disabled={feishuLoading || !feishuStatus?.enabled}
                onClick={handleFeishuLogin}
              >
                <MessageSquare size={17} />
                {feishuLoading ? '正在跳转飞书授权...' : '使用飞书账号一键登录'}
              </button>

              <div className="login-capability-strip" aria-label="核心研发闭环">
                <span className="login-capability-item">
                  <MessageSquare size={12} color="var(--primary)" /> 自动拉群评审
                </span>
                <span className="login-capability-sep">·</span>
                <span className="login-capability-item">
                  <Code2 size={12} color="var(--primary)" /> 隔离分支编码
                </span>
                <span className="login-capability-sep">·</span>
                <span className="login-capability-item">
                  <Rocket size={12} color="var(--primary)" /> 卡点审批发布
                </span>
              </div>

              {feishuStatus && !feishuStatus.enabled && (
                <div className="stage-card" style={{ padding: '10px 12px', fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  <div>{feishuStatus.reason}</div>
                  <div style={{ marginTop: 4, color: 'var(--text-muted)' }}>
                    飞书后台重定向 URL：<code style={{ wordBreak: 'break-all' }}>{callbackUrl}</code>
                  </div>
                </div>
              )}
            </div>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ background: 'transparent', border: 'none', padding: '4px 2px', color: 'var(--text-secondary)' }}
                  onClick={() => setShowPasswordLogin((v) => !v)}
                >
                  <KeyRound size={13} />
                  <span>管理员账号登录</span>
                  {showPasswordLogin ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>

                {feishuStatus?.enabled && (
                  <button
                    type="button"
                    onClick={() => setShowAdminSetupHint((v) => !v)}
                    style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '0.73rem', cursor: 'pointer', padding: 0 }}
                  >
                    {showAdminSetupHint ? '收起配置提示' : '回调配置说明'}
                  </button>
                )}
              </div>

              {showAdminSetupHint && feishuStatus?.enabled && (
                <div className="stage-card" style={{ marginTop: 10, padding: '9px 11px', fontSize: '0.75rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  飞书开放平台安全设置重定向 URL：
                  <code style={{ wordBreak: 'break-all' }}>{callbackUrl}</code>
                </div>
              )}

              {showPasswordLogin && (
                <form className="form-stack" onSubmit={handleSubmit} style={{ marginTop: 12 }}>
                  <div className="field">
                    <label htmlFor="username">用户名</label>
                    <input
                      id="username"
                      name="username"
                      type="text"
                      autoComplete="username"
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="none"
                      enterKeyHint="next"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                    />
                    <div className="error-msg">请输入用户名</div>
                  </div>

                  <div className="field">
                    <label htmlFor="current-password">密码</label>
                    <div className="password-row">
                      <input
                        id="current-password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        enterKeyHint="done"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="password-toggle"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-pressed={showPassword}
                      >
                        {showPassword ? '隐藏' : '显示'}
                      </button>
                    </div>
                    <div className="error-msg">请输入登录密码</div>
                  </div>

                  <button type="submit" className="btn" disabled={loading} style={{ width: '100%', padding: '9px' }}>
                    {loading ? '正在登录...' : '密码登录'}
                  </button>
                </form>
              )}
            </div>
          </section>
        </div>

        <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
          {feishuStatus?.enabled
            ? feishuStatus.autoActivateNewUser === false
              ? '首次通过飞书扫码登录需管理员审核激活'
              : '首次通过飞书扫码将自动创建并激活工作台账号'
            : 'DevFlow AI R&D Orchestration Workbench'}
        </div>
      </main>
    </div>
  );
}
