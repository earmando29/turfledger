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

export type ContactMethod = 'sms' | 'call' | 'email';
export type PropertyStatus = 'active' | 'paused' | 'archived';

export interface ClientListItem {
  id: string;
  organization_id: string;
  full_name: string;
  company_name?: string | null;
  phone?: string | null;
  email?: string | null;
  preferred_contact: ContactMethod;
  billing_notes?: string | null;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
  property_count: number;
  any_dog_warning: boolean;
}

export interface ClientRecord {
  id: string;
  organization_id: string;
  full_name: string;
  company_name?: string | null;
  phone?: string | null;
  email?: string | null;
  preferred_contact: ContactMethod;
  billing_notes?: string | null;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface PropertyRecord {
  id: string;
  organization_id: string;
  client_id: string;
  label?: string | null;
  address_line1: string;
  address_line2?: string | null;
  city: string;
  state: string;
  postal_code: string;
  lat?: number | null;
  lng?: number | null;
  gate_code?: string | null;
  has_dog_warning: boolean;
  hazard_notes?: string | null;
  service_notes?: string | null;
  default_rate_cents: number;
  default_service_day?: number | null;
  default_route_order: number;
  status: PropertyStatus;
  created_at: string;
  updated_at: string;
}

export interface ClientDetailResponse {
  client: ClientRecord;
  properties: PropertyRecord[];
  audit_logs: AuditLogItem[];
}

export interface ServiceCatalogItem {
  id: string;
  organization_id: string;
  name: string;
  default_price_cents: number;
  is_taxable: boolean;
  is_active: boolean;
  created_at: string;
}

export interface UpsertClientInput {
  full_name: string;
  company_name?: string;
  phone?: string;
  email?: string;
  preferred_contact: ContactMethod;
  billing_notes?: string;
}

export interface UpsertPropertyInput {
  label?: string;
  address_line1: string;
  address_line2?: string;
  city: string;
  state: string;
  postal_code: string;
  lat?: number | null;
  lng?: number | null;
  gate_code?: string;
  has_dog_warning: boolean;
  hazard_notes?: string;
  service_notes?: string;
  default_rate_cents: number;
  default_service_day?: number | null;
  status: PropertyStatus;
}

export interface AddressSuggestion {
  display: string;
  address_line1: string;
  city: string;
  state: string;
  postal_code: string;
}

export const BILLING_NOTE_PRESETS = [
  'Pays cash on service day',
  'Leaves cash envelope at door',
  'Pays by check per cut',
  'Pays by check monthly / multi-cut',
  'Pays via Zelle after service',
  'Pays via Venmo after service',
  'Pays by card / invoice',
  'Net 15 — commercial / HOA billing',
  'Net 30 — commercial / HOA billing',
] as const;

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

  // Clients & Multi-Properties CRM
  listClients: (q: string, includeArchived: boolean) => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (includeArchived) params.set('include_archived', 'true');
    const qs = params.toString();
    return request<{ items: ClientListItem[] }>(`/api/v1/clients${qs ? `?${qs}` : ''}`);
  },
  getClient: (id: string) => request<ClientDetailResponse>(`/api/v1/clients/${id}`),
  createClient: (body: UpsertClientInput) =>
    request<ClientRecord>('/api/v1/clients', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateClient: (id: string, body: UpsertClientInput) =>
    request<ClientRecord>(`/api/v1/clients/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  archiveClient: (id: string, is_archived: boolean) =>
    request<ClientRecord>(`/api/v1/clients/${id}/archive`, {
      method: 'POST',
      body: JSON.stringify({ is_archived }),
    }),
  createProperty: (clientId: string, body: UpsertPropertyInput) =>
    request<PropertyRecord>(`/api/v1/clients/${clientId}/properties`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateProperty: (propertyId: string, body: UpsertPropertyInput) =>
    request<PropertyRecord>(`/api/v1/properties/${propertyId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  archiveProperty: (propertyId: string, is_archived: boolean) =>
    request<PropertyRecord>(`/api/v1/properties/${propertyId}/archive`, {
      method: 'POST',
      body: JSON.stringify({ is_archived }),
    }),

  // Service Catalog
  listCatalog: (includeInactive = false) =>
    request<{ items: ServiceCatalogItem[] }>(
      `/api/v1/catalog${includeInactive ? '?include_inactive=true' : ''}`,
    ),
  createCatalogItem: (body: { name: string; default_price_cents: number; is_taxable: boolean }) =>
    request<ServiceCatalogItem>('/api/v1/catalog', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateCatalogItem: (
    id: string,
    body: { name: string; default_price_cents: number; is_taxable: boolean; is_active: boolean },
  ) =>
    request<ServiceCatalogItem>(`/api/v1/catalog/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deactivateCatalogItem: (id: string) =>
    request<ServiceCatalogItem>(`/api/v1/catalog/${id}`, {
      method: 'DELETE',
    }),

  geocodeSearch: (q: string, bias?: { lat: number; lng: number } | null) => {
    const params = new URLSearchParams({ q });
    if (bias) {
      params.set('lat', String(bias.lat));
      params.set('lng', String(bias.lng));
    }
    return request<{ items: AddressSuggestion[] }>(`/api/v1/geocode/search?${params.toString()}`);
  },
};

export function formatCents(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(cents / 100);
}

export function dollarsToCents(input: string): number {
  const num = Number.parseFloat(input);
  if (Number.isNaN(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
