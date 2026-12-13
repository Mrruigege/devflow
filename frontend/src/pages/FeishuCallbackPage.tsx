import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Clock, Workflow } from 'lucide-react';
import { apiRequest, setAuth } from '../api/client';

export function FeishuCallbackPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const processedRef = useRef(false);

  const [status, setStatus] = useState<'loading' | 'pending' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('正在校验飞书授权信息...');

  useEffect(() => {
    if (processedRef.current) return;
    processedRef.current = true;

    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const oauthError = searchParams.get('error');
    const mode = sessionStorage.getItem('devflow_feishu_oauth_mode') || 'LOGIN';

    if (oauthError) {
      setStatus('error');
      setMessage(`飞书授权已取消或失败：${oauthError}`);
      return;
    }
    if (!code || !state) {
      setStatus('error');
      setMessage('回调参数缺失（缺少 code 或 state），请重新发起飞书登录。');
      return;
    }

    const run = async () => {
      try {
        if (mode === 'BIND') {
          await apiRequest('/api/profile/feishu/bind', {
            method: 'POST',
            body: JSON.stringify({ code, state }),
          });
          sessionStorage.removeItem('devflow_feishu_oauth_mode');
          setStatus('success');
          setMessage('飞书账号绑定成功，正在返回个人中心...');
          setTimeout(() => navigate('/profile?tab=feishu', { replace: true }), 900);
          return;
        }

        const data = await apiRequest<{
          pendingApproval?: boolean;
          message?: string;
          token?: string;
          username?: string;
          role?: string;
          displayName?: string;
        }>('/api/auth/feishu/callback', {
          method: 'POST',
          body: JSON.stringify({ code, state }),
        });
        sessionStorage.removeItem('devflow_feishu_oauth_mode');

        if (data.pendingApproval) {
          setStatus('pending');
          setMessage(data.message || '首次飞书登录申请已提交，请等待管理员在「用户与权限」页面审核激活。');
          return;
        }
        if (!data.token || !data.username) {
          setStatus('error');
          setMessage('飞书登录返回数据不完整，请联系管理员检查配置。');
          return;
        }
        setAuth(data.token, data.username, data.role || 'USER', data.displayName);
        setStatus('success');
        setMessage(`欢迎回来，${data.displayName || data.username}！正在进入工作台...`);
        setTimeout(() => {
          navigate(data.role === 'USER' ? '/projects' : '/', { replace: true });
        }, 500);
      } catch (err) {
        sessionStorage.removeItem('devflow_feishu_oauth_mode');
        setStatus('error');
        setMessage(err instanceof Error ? err.message : '飞书授权处理失败，请重试');
      }
    };

    run();
  }, [navigate, searchParams]);

  return (
    <div className="login-shell">
      <section className="card login-card" style={{ textAlign: 'center', padding: '32px 28px' }}>
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <Workflow size={26} color="#2563eb" />
          <h1 style={{ margin: 0, fontSize: '1.25rem' }}>DevFlow 飞书授权</h1>
        </div>

        {status === 'loading' && (
          <p className="page-subtitle" style={{ margin: '12px 0 0' }}>{message}</p>
        )}

        {status === 'success' && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <CheckCircle2 size={36} color="#16a34a" />
            <p style={{ margin: 0, fontWeight: 500 }}>{message}</p>
          </div>
        )}

        {status === 'pending' && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <Clock size={36} color="#d97706" />
            <p style={{ margin: 0, lineHeight: 1.6 }}>{message}</p>
            <button type="button" className="btn" onClick={() => navigate('/login', { replace: true })}>
              返回登录页
            </button>
          </div>
        )}

        {status === 'error' && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <AlertCircle size={36} color="#dc2626" />
            <p style={{ margin: 0, color: 'var(--danger, #dc2626)', lineHeight: 1.6 }}>{message}</p>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/login', { replace: true })}>
              返回登录页重试
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
