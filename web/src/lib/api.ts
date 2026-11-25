export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface AuthStatus {
  needs_bootstrap: boolean;
  demo_enabled: boolean;
}

export interface AuthSession {
  user: {
    id: string;
    email: string;
    full_name: string;
    phone?: string;
    totp_enabled: boolean;
  };
  organization: {
    id: string;
    name: string;
    slug: string;
    timezone: string;
    default_tax_bps: number;
    is_demo: boolean;
  };
  role: 'owner' | 'admin' | 'crew' | 'client';
}

export interface AuditLogItem {
  id: number;
  entity_type: string;
  entity_id: string;
  action: string;
  actor_role: string;
  note?: string;
  ip_address?: string;
  created_at: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('X-Requested-With', 'TurfLedger');
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : null;

  if (!res.ok) {
    throw new ApiError(
      data?.error || `Request failed (${res.status})`,
      res.status,
      data?.code,
    );
  }
  return data as T;
}

export const api = {
  authStatus: () => request<AuthStatus>('/api/v1/auth/status'),
  me: () => request<AuthSession>('/api/v1/auth/me'),
  bootstrap: (body: {
    business_name: string;
    full_name: string;
    email: string;
    password: string;
    phone?: string;
    timezone?: string;
  }) =>
    request<AuthSession>('/api/v1/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  login: (body: { email: string; password: string; totp_code?: string }) =>
    request<AuthSession>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  demoLogin: () =>
    request<AuthSession>('/api/v1/auth/demo', {
      method: 'POST',
    }),
  logout: () =>
    request<{ ok: boolean }>('/api/v1/auth/logout', {
      method: 'POST',
    }),
  totpSetup: () =>
    request<{ secret: string; otpauth_url: string }>('/api/v1/auth/totp/setup', {
      method: 'POST',
    }),
  totpConfirm: (code: string) =>
    request<{ totp_enabled: boolean; recovery_codes: string[] }>('/api/v1/auth/totp/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  totpDisable: (code: string) =>
    request<{ totp_enabled: boolean }>('/api/v1/auth/totp/disable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  recentAuditLogs: () => request<{ items: AuditLogItem[] }>('/api/v1/audit-logs'),
};
