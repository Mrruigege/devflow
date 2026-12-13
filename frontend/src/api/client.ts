export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
}

const TOKEN_KEY = 'devflow_token';
const USER_KEY = 'devflow_user';
const ROLE_KEY = 'devflow_role';
const DISPLAY_NAME_KEY = 'devflow_display_name';
const memoryCache = new Map<string, unknown>();

export function getCached<T>(key: string): T | null {
  return (memoryCache.get(key) as T | undefined) ?? null;
}

export function setCached<T>(key: string, value: T) {
  memoryCache.set(key, value);
}

export function clearCache() {
  memoryCache.clear();
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuth(token: string, username: string, role = 'ADMIN', displayName?: string) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, username);
  localStorage.setItem(ROLE_KEY, role);
  if (displayName) {
    localStorage.setItem(DISPLAY_NAME_KEY, displayName);
  }
}

export function updateProfileCache(role: string, displayName?: string) {
  localStorage.setItem(ROLE_KEY, role);
  if (displayName) {
    localStorage.setItem(DISPLAY_NAME_KEY, displayName);
  }
}

export function clearAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(ROLE_KEY);
  localStorage.removeItem(DISPLAY_NAME_KEY);
}

export function getUsername(): string {
  return localStorage.getItem(USER_KEY) || 'admin';
}

export function getDisplayName(): string {
  return localStorage.getItem(DISPLAY_NAME_KEY) || getUsername();
}

export function getUserRole(): 'ADMIN' | 'USER' {
  return localStorage.getItem(ROLE_KEY) === 'USER' ? 'USER' : 'ADMIN';
}

export function isAdmin(): boolean {
  return getUserRole() === 'ADMIN';
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...options, headers });
  if (res.status === 401 && path !== '/api/auth/login') {
    clearAuth();
    window.location.href = '/login';
    throw new Error('登录已失效，请重新登录');
  }
  if (res.status === 403) {
    throw new Error('权限不足：该操作仅限管理员执行');
  }

  const json = (await res.json()) as ApiResponse<T>;
  if (!res.ok || !json.success) {
    throw new Error(json.message || `请求失败 (${res.status})`);
  }
  return json.data;
}
