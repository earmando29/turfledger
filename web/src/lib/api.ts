import { executeOrQueueMutation } from './outbox';
import {
  getApiBaseUrl,
  getNativeBearerToken,
  isNativeCapacitor,
  setNativeBearerToken,
} from './platform';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'v1.0.2';

export interface AuthStatus {
  needs_bootstrap: boolean;
  demo_enabled: boolean;
  version?: string;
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
  session_token?: string;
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

export type RecurrenceKind = 'weekly' | 'biweekly' | 'every_n_days' | 'monthly';
export type JobStatus = 'scheduled' | 'completed' | 'skipped' | 'cancelled' | 'rescheduled';

export interface ActivePropertyOption {
  id: string;
  client_id: string;
  label?: string | null;
  address_line1: string;
  city: string;
  state: string;
  default_rate_cents: number;
  default_service_day?: number | null;
  client_name: string;
}

export interface PropertyScheduleRecord {
  id: string;
  organization_id: string;
  property_id: string;
  title: string;
  recurrence_kind: RecurrenceKind;
  interval_days?: number | null;
  day_of_week?: number | null;
  anchor_date: string;
  price_override_cents?: number | null;
  is_active: boolean;
  paused_until?: string | null;
  effective_until?: string | null;
}

export interface PropertyDetailResponse {
  property: PropertyRecord;
  schedules: PropertyScheduleRecord[];
}

export interface ScheduleListItem {
  id: string;
  organization_id: string;
  property_id: string;
  title: string;
  recurrence_kind: RecurrenceKind;
  interval_days?: number | null;
  day_of_week?: number | null;
  anchor_date: string;
  price_override_cents?: number | null;
  is_active: boolean;
  paused_until?: string | null;
  effective_until?: string | null;
  property_label?: string | null;
  address_line1: string;
  city: string;
  state: string;
  postal_code: string;
  default_rate_cents: number;
  property_status: PropertyStatus;
  client_id: string;
  client_name: string;
}

export type PaymentMethod = 'cash' | 'check' | 'zelle' | 'venmo' | 'card' | 'other';
export type PaymentState = 'unbilled' | 'unpaid' | 'partial' | 'paid' | 'waived';

export interface RouteJobItem {
  id: string;
  organization_id: string;
  client_id: string;
  property_id: string;
  schedule_id?: string | null;
  original_anchor_date?: string | null;
  scheduled_date: string;
  route_order: number;
  status: JobStatus;
  is_waived: boolean;
  subtotal_cents: number;
  tax_rate_bps: number;
  tax_cents: number;
  total_cents: number;
  completion_notes?: string | null;
  completed_at?: string | null;
  client_name: string;
  client_phone?: string | null;
  client_preferred_contact: ContactMethod;
  client_billing_notes?: string | null;
  property_label?: string | null;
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
  schedule_title?: string | null;
  recurrence_kind?: RecurrenceKind | null;
  schedule_interval_days?: number | null;
  paid_cents: number;
  balance_due_cents: number;
  payment_state: PaymentState;
  line_item_count: number;
  primary_description: string;
  photo_count?: number;
}

export type MediaCategory = 'before' | 'after' | 'issue_damage' | 'payment_proof';

export interface MediaAttachmentItem {
  id: string;
  job_id: string | null;
  payment_id: string | null;
  property_id: string | null;
  category: MediaCategory;
  is_portfolio_featured: boolean;
  mime_type: string;
  size_bytes: number;
  sha256_hex: string;
  captured_at: string | null;
  gps_lat: number | null;
  gps_lng: number | null;
  caption: string | null;
  created_at: string;
  thumb_url: string;
  full_url: string;
  property_label?: string | null;
  property_address?: string | null;
  property_city?: string | null;
  property_state?: string | null;
  property_postal_code?: string | null;
  client_name?: string | null;
  client_phone?: string | null;
  job_date?: string | null;
  job_title?: string | null;
  job_is_recurring?: boolean | null;
}

export interface JobLineItem {
  id: string;
  job_id: string;
  catalog_item_id?: string | null;
  description: string;
  unit_price_cents: number;
  line_total_cents: number;
  is_taxable: boolean;
  sort_order: number;
}

export interface RainPushHouse {
  job_id: string;
  prev_route_order: number;
  client_name: string;
  property_label?: string;
  address: string;
}

export interface RainPushBatch {
  id: string;
  from_date: string;
  to_date: string;
  note: string;
  houses: RainPushHouse[];
  created_at: string;
}

export interface ClientBalanceItem {
  client_id: string;
  client_name: string;
  company_name?: string | null;
  phone?: string | null;
  preferred_contact: ContactMethod;
  total_billed_cents: number;
  total_paid_cents: number;
  balance_due_cents: number;
  credit_cents: number;
  unpaid_jobs_count: number;
  oldest_unpaid_date?: string | null;
}

export interface PaymentAllocationDetail {
  job_id: string;
  amount_cents: number;
  scheduled_date: string;
  is_recurring: boolean;
  job_title: string;
  property_label?: string | null;
  address_line1: string;
  photo_count: number;
}

export interface PaymentRecord {
  id: string;
  client_id: string;
  client_name?: string;
  amount_cents: number;
  allocated_cents: number;
  method: PaymentMethod;
  reference_number?: string | null;
  received_at: string;
  notes?: string | null;
  status: 'posted' | 'voided';
  voided_at?: string | null;
  void_reason?: string | null;
  proof_photo_count?: number;
  allocations?: PaymentAllocationDetail[];
}

export interface LedgerDashboardResponse {
  metrics: {
    collected_period_cents: number;
    billed_period_cents: number;
    outstanding_ar_cents: number;
    active_clients_count: number;
  };
  client_balances: ClientBalanceItem[];
  recent_payments: PaymentRecord[];
}

export interface UnpaidJobItem {
  id: string;
  scheduled_date: string;
  total_cents: number;
  address_line1: string;
  property_label?: string | null;
  billable_cents: number;
  paid_cents: number;
  balance_due_cents: number;
  payment_state: PaymentState;
}

export interface ClientLedgerResponse {
  client: ClientRecord;
  summary: {
    total_billed_cents: number;
    total_paid_cents: number;
    balance_due_cents: number;
    credit_cents: number;
  };
  unpaid_jobs: UnpaidJobItem[];
  jobs: Array<{
    id: string;
    schedule_id?: string | null;
    scheduled_date: string;
    status: JobStatus;
    total_cents: number;
    property_label?: string | null;
    address_line1: string;
    paid_cents: number;
    balance_due_cents: number;
    payment_state: PaymentState;
    job_title?: string;
    photo_count?: number;
  }>;
  payments: PaymentRecord[];
}

export interface ImportResolutionDraft {
  client_name: string;
  company_name: string;
  phone: string;
  email: string;
  preferred_contact: ContactMethod;
  billing_preference: string;
  property_label: string;
  address_line1: string;
  city: string;
  state: string;
  postal_code: string;
  rate_cents: number;
  frequency: string;
  service_day?: number | null;
  gate_code: string;
  has_dog_warning: boolean;
  hazard_notes: string;
  service_notes: string;
}

export interface ImportResolutionItem {
  id: string;
  source_filename: string;
  row_number: number;
  status: 'pending' | 'resolved' | 'dismissed';
  raw_row: Record<string, string>;
  parsed_draft: ImportResolutionDraft;
  error_reasons: string[];
  created_at: string;
}

export interface UpsertScheduleInput {
  property_id: string;
  title: string;
  recurrence_kind: RecurrenceKind;
  interval_days?: number | null;
  day_of_week?: number | null;
  anchor_date: string;
  price_override_cents?: number | null;
  is_active?: boolean;
  paused_until?: string;
  effective_until?: string;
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

function serverUnavailableMessage(): string {
  const isSpanish =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('turfledger_locale') === 'es' ||
      (!window.localStorage.getItem('turfledger_locale') &&
        navigator.language.toLowerCase().startsWith('es')));
  return isSpanish
    ? 'No se puede conectar con el servidor de TurfLedger en este momento. Revisa tu conexión o contacta a Armando.'
    : 'Unable to reach the TurfLedger server right now. Check your connection or contact Armando.';
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('X-Requested-With', 'TurfLedger');
  if (isNativeCapacitor()) {
    headers.set('X-Client-Platform', 'capacitor');
    const bearer = getNativeBearerToken();
    if (bearer && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${bearer}`);
    }
  }
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(`${getApiBaseUrl()}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(serverUnavailableMessage(), 0, 'server_unreachable');
  }

  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (res.status >= 502 && res.status <= 504) {
        throw new ApiError(serverUnavailableMessage(), res.status, 'server_unreachable');
      }
      throw new ApiError(serverUnavailableMessage(), res.status, 'invalid_response');
    }
  }

  if (!res.ok) {
    if (res.status >= 502 && res.status <= 504) {
      throw new ApiError(serverUnavailableMessage(), res.status, 'server_unreachable');
    }
    throw new ApiError(
      (typeof data?.error === 'string' && data.error) || `Request failed (${res.status})`,
      res.status,
      typeof data?.code === 'string' ? data.code : undefined,
    );
  }
  return data as T;
}

export const api = {
  authStatus: () => request<AuthStatus>('/api/v1/auth/status'),
  me: () => request<AuthSession>('/api/v1/auth/me'),
  bootstrap: async (body: {
    business_name: string;
    full_name: string;
    email: string;
    password: string;
    phone?: string;
    timezone?: string;
  }) => {
    const s = await request<AuthSession>('/api/v1/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (s.session_token) setNativeBearerToken(s.session_token);
    return s;
  },
  login: async (body: { email: string; password: string; totp_code?: string }) => {
    const s = await request<AuthSession>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (s.session_token) setNativeBearerToken(s.session_token);
    return s;
  },
  demoLogin: async () => {
    const s = await request<AuthSession>('/api/v1/auth/demo', {
      method: 'POST',
    });
    if (s.session_token) setNativeBearerToken(s.session_token);
    return s;
  },
  logout: async () => {
    try {
      return await request<{ ok: boolean }>('/api/v1/auth/logout', {
        method: 'POST',
      });
    } finally {
      setNativeBearerToken(null);
    }
  },
  changePassword: (body: { current_password: string; new_password: string }) =>
    request<{ ok: boolean }>('/api/v1/auth/password', {
      method: 'POST',
      body: JSON.stringify(body),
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
  getProperty: (propertyId: string) =>
    request<PropertyDetailResponse>(`/api/v1/properties/${propertyId}`),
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
  backfillPropertyCoords: (property_ids?: string[]) =>
    request<{
      resolved: Record<string, { lat: number; lng: number }>;
      resolved_count: number;
      attempted: number;
    }>('/api/v1/geocode/backfill', {
      method: 'POST',
      body: JSON.stringify({ property_ids: property_ids ?? [] }),
    }),

  // Schedules, Jobs & Today's Route
  listActiveProperties: () =>
    request<{ items: ActivePropertyOption[] }>('/api/v1/properties/active'),
  listSchedules: () => request<{ items: ScheduleListItem[] }>('/api/v1/schedules'),
  createSchedule: (body: UpsertScheduleInput) =>
    request<ScheduleListItem>('/api/v1/schedules', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSchedule: (id: string, body: UpsertScheduleInput) =>
    request<ScheduleListItem>(`/api/v1/schedules/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  listJobs: (from: string, to: string) =>
    request<{ from: string; to: string; items: RouteJobItem[] }>(
      `/api/v1/jobs?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    ),
  createAdHocJob: (body: {
    property_id: string;
    scheduled_date: string;
    description: string;
    price_cents: number;
  }) =>
    request<RouteJobItem>('/api/v1/jobs', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateJobStatus: async (
    id: string,
    body: { status: JobStatus; completion_notes?: string; note?: string; is_waived?: boolean },
  ) => {
    const res = await executeOrQueueMutation<RouteJobItem>({
      method: 'POST',
      path: `/api/v1/jobs/${id}/status`,
      body,
      label: `Job status -> ${body.status}`,
    });
    return res.data;
  },
  rescheduleJob: async (
    id: string,
    body: {
      new_date: string;
      note?: string;
      scope?: 'this_only' | 'this_and_future';
      recurrence_kind?: RecurrenceKind;
      interval_days?: number | null;
    },
  ) => {
    const res = await executeOrQueueMutation<RouteJobItem>({
      method: 'POST',
      path: `/api/v1/jobs/${id}/reschedule`,
      body,
      label: `Move job -> ${body.new_date}`,
    });
    return res.data;
  },
  reorderRoute: (date: string, job_ids: string[]) =>
    request<{ ok: boolean }>('/api/v1/routes/reorder', {
      method: 'POST',
      body: JSON.stringify({ date, job_ids }),
    }),
  rainPush: (body: { from_date: string; to_date: string; note?: string }) =>
    request<{ batch_id: string; moved_count: number; from_date: string; to_date: string }>(
      '/api/v1/routes/rain-push',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  listActiveRainPushes: () =>
    request<{ items: RainPushBatch[] }>('/api/v1/routes/rain-pushes'),
  revertRainPush: (batchId: string) =>
    request<{ reverted_count: number; from_date: string; to_date: string }>(
      `/api/v1/routes/rain-push/${batchId}/revert`,
      { method: 'POST' },
    ),

  // Job Detail & Line Items
  getJob: (id: string) =>
    request<{ job: RouteJobItem; line_items: JobLineItem[]; audit_logs: AuditLogItem[] }>(
      `/api/v1/jobs/${id}`,
    ),
  addJobLineItem: (
    jobId: string,
    body: { catalog_item_id?: string; description?: string; quantity?: number; unit_price_cents?: number },
  ) =>
    request<{ line_item: JobLineItem }>(`/api/v1/jobs/${jobId}/line-items`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteJobLineItem: (jobId: string, itemId: string) =>
    request<{ job: RouteJobItem }>(`/api/v1/jobs/${jobId}/line-items/${itemId}`, {
      method: 'DELETE',
    }),

  // Client Ledger & Void-Only Payments
  ledgerDashboard: () => request<LedgerDashboardResponse>('/api/v1/ledger/dashboard'),
  getClientLedger: (clientId: string) =>
    request<ClientLedgerResponse>(`/api/v1/clients/${clientId}/ledger`),
  recordPayment: async (body: {
    client_id?: string;
    job_id?: string;
    mark_completed?: boolean;
    complete_job_ids?: string[];
    amount_cents: number;
    method: PaymentMethod;
    reference_number?: string;
    notes?: string;
    auto_allocate_fifo?: boolean;
    allocations?: Array<{ job_id: string; amount_cents: number }>;
  }) => {
    const res = await executeOrQueueMutation<{ payment: PaymentRecord; unallocated_credit: number }>({
      method: 'POST',
      path: '/api/v1/payments',
      body,
      label: `Payment ${formatCents(body.amount_cents)} (${body.method})`,
    });
    return res.data;
  },
  voidPayment: (paymentId: string, reason: string) =>
    request<PaymentRecord>(`/api/v1/payments/${paymentId}/void`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  // CSV Bulk Import & Resolution Queue
  csvTemplateUrl: '/api/v1/import/csv/template',
  importCSVText: (body: { filename: string; csv_text: string; skip_geocode?: boolean }) =>
    request<{
      filename: string;
      imported_clients: number;
      imported_properties: number;
      imported_schedules: number;
      needs_resolution_count: number;
    }>('/api/v1/import/csv', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listImportResolutions: () =>
    request<{ items: ImportResolutionItem[] }>('/api/v1/import/resolutions'),
  resolveImportItem: (
    id: string,
    body: {
      client: UpsertClientInput;
      property: UpsertPropertyInput;
      schedule?: {
        enabled: boolean;
        recurrence_kind: RecurrenceKind;
        interval_days?: number | null;
        day_of_week?: number | null;
        anchor_date: string;
      };
    },
  ) =>
    request<{ client_id: string; property_id: string }>(`/api/v1/import/resolutions/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  dismissImportItem: (id: string) =>
    request<ImportResolutionItem>(`/api/v1/import/resolutions/${id}/dismiss`, {
      method: 'POST',
    }),

  // Per-Org Versioned JSON Backup & Restore
  backupExportUrl: '/api/v1/backup/export',
  backupImport: (bundle: unknown) =>
    request<{
      restored_clients: number;
      restored_properties: number;
      restored_schedules: number;
      restored_jobs: number;
      restored_payments: number;
    }>('/api/v1/backup/import', {
      method: 'POST',
      body: JSON.stringify(bundle),
    }),

  // Optional Photo Proof & Portfolio Gallery
  uploadMedia: async (opts: {
    file: File;
    job_id?: string;
    payment_id?: string;
    category: MediaCategory;
    caption?: string;
    is_portfolio_featured?: boolean;
  }): Promise<MediaAttachmentItem> => {
    const fd = new FormData();
    fd.append('file', opts.file);
    fd.append('category', opts.category);
    if (opts.job_id) fd.append('job_id', opts.job_id);
    if (opts.payment_id) fd.append('payment_id', opts.payment_id);
    if (opts.caption) fd.append('caption', opts.caption);
    if (opts.is_portfolio_featured) fd.append('is_portfolio_featured', 'true');

    let res: Response;
    try {
      res = await fetch('/api/v1/media', {
        method: 'POST',
        headers: { 'X-Requested-With': 'TurfLedger' },
        credentials: 'include',
        body: fd,
      });
    } catch {
      throw new ApiError(serverUnavailableMessage(), 0, 'server_unreachable');
    }
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      throw new ApiError(data?.error || `Upload failed (${res.status})`, res.status, data?.code);
    }
    return data as MediaAttachmentItem;
  },
  listJobMedia: (jobId: string) =>
    request<{ items: MediaAttachmentItem[] }>(`/api/v1/jobs/${jobId}/media`),
  listPaymentMedia: (paymentId: string) =>
    request<{ items: MediaAttachmentItem[] }>(`/api/v1/payments/${paymentId}/media`),
  listPortfolio: (scope: 'featured' | 'all' = 'all') =>
    request<{ items: MediaAttachmentItem[] }>(`/api/v1/portfolio?scope=${scope}`),
  updateMedia: (
    id: string,
    body: { category?: MediaCategory; is_portfolio_featured?: boolean; caption?: string },
  ) =>
    request<MediaAttachmentItem>(`/api/v1/media/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteMedia: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/media/${id}`, { method: 'DELETE' }),
};

export function toISODateLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysLocal(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return toISODateLocal(dt);
}

/**
 * Returns the soonest YYYY-MM-DD date on or after minISO whose weekday matches targetDow (0=Sun..6=Sat).
 */
export function nextDateForWeekday(targetDow: number, minISO: string): string {
  const [y, m, d] = minISO.split('-').map(Number);
  const base = new Date(y, m - 1, d);
  const delta = (targetDow - base.getDay() + 7) % 7;
  base.setDate(base.getDate() + delta);
  return toISODateLocal(base);
}

/**
 * Returns local weekday index (0=Sun..6=Sat) for a YYYY-MM-DD string, or null if invalid.
 */
export function weekdayFromISODate(isoDate: string): number | null {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]).getDay();
}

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

/**
 * Formats a US phone number as (xxx) xxx-xxxx while typing without trapping backspace.
 */
export function formatUSPhoneInput(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    digits = digits.slice(1);
  }
  digits = digits.slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/**
 * Formats stored phone numbers as (xxx) xxx-xxxx for clean reading everywhere.
 */
export function formatPhoneDisplay(raw?: string | null): string {
  if (!raw) return '';
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    digits = digits.slice(1);
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return raw;
}

const LOWERCASE_DATE_WORDS_ES = new Set(['de', 'del', 'y', 'a', 'la', 'el']);

/**
 * Capitalizes localized weekday and month names (e.g., Spanish "lun, 26 nov" -> "Lun, 26 Nov")
 * while preserving natural Spanish prepositions like "de" / "del".
 */
export function capitalizeLocalizedDate(raw: string, locale: 'en' | 'es'): string {
  if (locale !== 'es' || !raw) return raw;
  let seenWord = false;
  return raw.replace(/\p{L}+/gu, (word) => {
    const lower = word.toLowerCase();
    const isFirst = !seenWord;
    seenWord = true;
    if (!isFirst && LOWERCASE_DATE_WORDS_ES.has(lower)) {
      return lower;
    }
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
