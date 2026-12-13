import React, { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Pencil, Plus, Shield, Trash2, User } from 'lucide-react';
import { apiRequest, getUsername } from '../api/client';
import { ModalDialog } from '../components/ModalDialog';
import { ResponsiveTable } from '../components/ResponsiveTable';
import { useToast } from '../components/ToastProvider';

interface UserItem {
  id: number;
  username: string;
  displayName: string;
  avatarUrl?: string;
  email?: string;
  role: 'ADMIN' | 'USER';
  enabled: boolean;
  status?: 'ACTIVE' | 'PENDING_APPROVAL' | 'DISABLED' | string;
  feishuOpenId: string;
  hasPassword?: boolean;
  createdAt?: string;
}

export function UsersPage() {
  const { notify, confirm } = useToast();
  const [users, setUsers] = useState<UserItem[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserItem | null>(null);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'ADMIN' | 'USER'>('USER');
  const [enabled, setEnabled] = useState(true);
  const [feishuOpenId, setFeishuOpenId] = useState('');

  const [resetTarget, setResetTarget] = useState<UserItem | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const load = async () => {
    try {
      const list = await apiRequest<UserItem[]>('/api/admin/users');
      setUsers(list);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载用户列表失败', 'error');
    }
  };

  useEffect(() => { load(); }, []);

  const openCreate = () => {
    setEditing(null);
    setUsername('');
    setDisplayName('');
    setPassword('');
    setRole('USER');
    setEnabled(true);
    setFeishuOpenId('');
    setModalOpen(true);
  };

  const openEdit = (u: UserItem) => {
    setEditing(u);
    setUsername(u.username);
    setDisplayName(u.displayName || u.username);
    setPassword('');
    setRole(u.role);
    setEnabled(u.enabled);
    setFeishuOpenId(u.feishuOpenId || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await apiRequest(`/api/admin/users/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({ displayName, role, enabled, feishuOpenId }),
        });
        notify('用户信息已更新', 'success');
      } else {
        await apiRequest('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({ username, displayName, password, role, feishuOpenId }),
        });
        notify(`已创建用户 ${username}`, 'success');
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存失败', 'error');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await apiRequest(`/api/admin/users/${resetTarget.id}/password`, {
        method: 'PUT',
        body: JSON.stringify({ newPassword }),
      });
      notify(`已重置 ${resetTarget.username} 的登录密码`, 'success');
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      notify(err instanceof Error ? err.message : '重置失败', 'error');
    }
  };

  const currentUser = getUsername();

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>用户与权限管理</h1>
          <p className="page-subtitle">
            区分管理员（系统配置、机器人、MCP、Skills、全局规范）与普通用户（查看与审批全部需求、补充项目记忆）。
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openCreate}>
          <Plus size={16} /> 新增用户
        </button>
      </div>

      <ResponsiveTable
        caption={`平台账号 (${users.length})`}
        rows={users}
        rowKey={(u) => u.id}
        columns={[
          {
            key: 'username',
            label: '用户名 / 昵称',
            isRowHeader: true,
            render: (u) => (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {u.avatarUrl ? (
                  <img src={u.avatarUrl} alt="" style={{ width: 30, height: 30, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
                ) : (
                  <div style={{ width: 30, height: 30, borderRadius: '50%', background: 'var(--bg-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <User size={14} />
                  </div>
                )}
                <div>
                  <div>
                    <strong>{u.displayName || u.username}</strong>{' '}
                    <span className="mono" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>@{u.username}</span>
                    {u.username === currentUser && <span className="badge badge-blue" style={{ marginLeft: 8 }}>当前登录</span>}
                  </div>
                  {u.email && <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{u.email}</div>}
                </div>
              </div>
            ),
          },
          {
            key: 'role',
            label: '角色权限',
            render: (u) => (
              <span className={`badge ${u.role === 'ADMIN' ? 'badge-blue' : 'badge-info'}`}>
                {u.role === 'ADMIN' ? <><Shield size={12} /> 管理员</> : <><User size={12} /> 普通用户</>}
              </span>
            ),
          },
          {
            key: 'status',
            label: '状态',
            render: (u) => {
              if (u.status === 'PENDING_APPROVAL') {
                return <span className="badge badge-orange">待审核</span>;
              }
              return (
                <span className={`badge ${u.enabled ? 'badge-green' : 'badge-red'}`}>
                  {u.enabled ? '正常' : '已禁用'}
                </span>
              );
            },
          },
          {
            key: 'feishu',
            label: '飞书身份',
            render: (u) => u.feishuOpenId ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span className="badge badge-green">已绑定</span>
                <code style={{ fontSize: '0.76rem' }}>{u.feishuOpenId}</code>
              </span>
            ) : (
              <span style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>未绑定</span>
            ),
          },
          {
            key: 'actions',
            label: '操作',
            render: (u) => (
              <div className="actions-row">
                {u.status === 'PENDING_APPROVAL' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={async () => {
                      try {
                        await apiRequest(`/api/admin/users/${u.id}/approve`, { method: 'POST' });
                        notify(`已审核通过用户 ${u.displayName || u.username}`, 'success');
                        await load();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : '审核失败', 'error');
                      }
                    }}
                  >
                    <CheckCircle2 size={13} /> 通过审核
                  </button>
                )}
                <button type="button" className="btn btn-sm" onClick={() => openEdit(u)}>
                  <Pencil size={13} /> 编辑
                </button>
                <button type="button" className="btn btn-sm" onClick={() => { setResetTarget(u); setNewPassword(''); }}>
                  <KeyRound size={13} /> 重置密码
                </button>
                {u.username !== currentUser && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      const ok = await confirm({
                        title: '删除用户',
                        message: `确认删除账号「${u.username}」吗？`,
                        confirmLabel: '确认删除',
                        danger: true,
                      });
                      if (!ok) return;
                      await apiRequest(`/api/admin/users/${u.id}`, { method: 'DELETE' });
                      notify('用户已删除', 'success');
                      await load();
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ),
          },
        ]}
      />

      <ModalDialog open={modalOpen} title={editing ? `编辑用户：${editing.username}` : '新增平台用户'} onClose={() => setModalOpen(false)}>
        <form className="form-stack" onSubmit={handleSave}>
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="u-name">登录用户名</label>
              <input id="u-name" value={username} onChange={(e) => setUsername(e.target.value)} disabled={!!editing} required placeholder="例如: zhangsan" />
            </div>
            <div className="field">
              <label htmlFor="u-display">显示昵称</label>
              <input id="u-display" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="例如: 张三" />
            </div>
          </div>

          {!editing && (
            <div className="field">
              <label htmlFor="u-pwd">初始密码（至少 6 位）</label>
              <input id="u-pwd" type="password" minLength={6} required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          )}

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="u-role">角色权限</label>
              <select id="u-role" value={role} onChange={(e) => setRole(e.target.value as 'ADMIN' | 'USER')}>
                <option value="USER">普通用户（看/批需求、补充项目记忆）</option>
                <option value="ADMIN">管理员（全部系统配置权限）</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="u-feishu">飞书 Open ID（选填）</label>
              <input id="u-feishu" value={feishuOpenId} onChange={(e) => setFeishuOpenId(e.target.value)} placeholder="ou_xxxxx" />
            </div>
          </div>

          {editing && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.88rem', fontWeight: 600 }}>
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} style={{ width: 'auto' }} />
              启用该账号
            </label>
          )}

          <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>取消</button>
            <button type="submit" className="btn btn-primary">保存</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={!!resetTarget} title={`重置密码：${resetTarget?.username || ''}`} onClose={() => setResetTarget(null)}>
        <form className="form-stack" onSubmit={handleResetPassword}>
          <div className="field">
            <label htmlFor="u-reset-pwd">新密码（至少 6 位）</label>
            <input id="u-reset-pwd" type="password" minLength={6} required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </div>
          <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setResetTarget(null)}>取消</button>
            <button type="submit" className="btn btn-primary">确认重置</button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
