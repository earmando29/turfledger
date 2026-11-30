import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Building2,
  Check,
  Copy,
  Download,
  Home,
  KeyRound,
  MessageSquare,
  Navigation,
  PauseCircle,
  Pencil,
  Phone,
  PlayCircle,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import {
  api,
  BILLING_NOTE_PRESETS,
  dollarsToCents,
  formatCents,
  formatPhoneDisplay,
  formatUSPhoneInput,
  nextDateForWeekday,
  toISODateLocal,
  weekdayFromISODate,
  type AddressSuggestion,
  type ClientRecord,
  type ContactMethod,
  type ImportResolutionItem,
  type PropertyRecord,
  type PropertyStatus,
  type RecurrenceKind,
  type ServiceCatalogItem,
  type UpsertClientInput,
} from '../lib/api';
import { AddressAutocompleteInput, PropertyEditModal } from '../components/PropertyEditModal';
import { GuardedDateInput, isPastDateBlocked } from '../components/GuardedDateInput';
import { useI18n } from '../lib/i18n';
import { openMapsNavigation, openPhoneCall, openSMS } from '../lib/platform';

type SubTab = 'clients' | 'catalog' | 'resolutions';

export function ClientsView() {
  const qc = useQueryClient();
  const { t, locale, weekdays, formatBillingNote } = useI18n();
  const urlParams = new URLSearchParams(window.location.search);
  const rawView = urlParams.get('view');
  const initialSubTab: SubTab =
    rawView === 'catalog' || rawView === 'resolutions' ? rawView : 'clients';
  const initialClientId = urlParams.get('client');

  const [subTab, setSubTabState] = useState<SubTab>(initialSubTab);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [showArchivedProps, setShowArchivedProps] = useState(false);
  const [selectedClientId, setSelectedClientIdState] = useState<string | null>(initialClientId);

  function syncClientsURL(nextSub: SubTab, nextClientId: string | null) {
    const params = new URLSearchParams();
    if (nextSub !== 'clients') params.set('view', nextSub);
    if (nextClientId) params.set('client', nextClientId);
    const qs = params.toString();
    window.history.replaceState(null, '', `/clients${qs ? `?${qs}` : ''}`);
  }

  function setSubTab(next: SubTab) {
    setSubTabState(next);
    syncClientsURL(next, selectedClientId);
  }

  function setSelectedClientId(next: string | null) {
    setSelectedClientIdState(next);
    syncClientsURL(subTab, next);
  }

  // Modals
  const [editingClient, setEditingClient] = useState<ClientRecord | 'new' | null>(null);
  const [editingProperty, setEditingProperty] = useState<
    { clientId: string; property: PropertyRecord | null } | null
  >(null);
  const [editingCatalog, setEditingCatalog] = useState<ServiceCatalogItem | 'new' | null>(null);
  const [showCSVModal, setShowCSVModal] = useState(false);
  const [resolvingItem, setResolvingItem] = useState<ImportResolutionItem | null>(null);
  const [copiedGateId, setCopiedGateId] = useState<string | null>(null);

  const clientsQuery = useQuery({
    queryKey: ['clients', search, showArchived],
    queryFn: () => api.listClients(search, showArchived),
  });

  const detailQuery = useQuery({
    queryKey: ['client', selectedClientId],
    queryFn: () => api.getClient(selectedClientId!),
    enabled: selectedClientId !== null,
  });

  const catalogQuery = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.listCatalog(false),
  });

  const resolutionsQuery = useQuery({
    queryKey: ['import-resolutions'],
    queryFn: api.listImportResolutions,
  });

  const schedulesQuery = useQuery({
    queryKey: ['schedules'],
    queryFn: api.listSchedules,
    enabled: selectedClientId !== null,
  });

  const dismissResMutation = useMutation({
    mutationFn: (id: string) => api.dismissImportItem(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['import-resolutions'] });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
      api.archiveClient(id, archived),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ['clients'] });
      void qc.invalidateQueries({ queryKey: ['client', vars.id] });
    },
  });

  const quickTogglePropStatus = useMutation({
    mutationFn: (prop: PropertyRecord) => {
      const nextStatus: PropertyStatus = prop.status === 'active' ? 'paused' : 'active';
      return api.updateProperty(prop.id, {
        label: prop.label ?? '',
        address_line1: prop.address_line1,
        address_line2: prop.address_line2 ?? '',
        city: prop.city,
        state: prop.state,
        postal_code: prop.postal_code,
        gate_code: prop.gate_code ?? '',
        has_dog_warning: prop.has_dog_warning,
        hazard_notes: prop.hazard_notes ?? '',
        service_notes: prop.service_notes ?? '',
        default_rate_cents: prop.default_rate_cents,
        default_service_day: prop.default_service_day ?? null,
        status: nextStatus,
      });
    },
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: ['client', updated.client_id] });
      void qc.invalidateQueries({ queryKey: ['clients'] });
    },
  });

  const archivePropMutation = useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
      api.archiveProperty(id, archived),
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: ['client', updated.client_id] });
      void qc.invalidateQueries({ queryKey: ['clients'] });
    },
  });

  const deactivateCatalogMutation = useMutation({
    mutationFn: (id: string) => api.deactivateCatalogItem(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['catalog'] });
    },
  });

  async function copyGateCode(propId: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedGateId(propId);
      setTimeout(() => setCopiedGateId((prev) => (prev === propId ? null : prev)), 1500);
    } catch {
      // Clipboard may be restricted in non-HTTPS contexts
    }
  }

  const dateLocale = locale === 'es' ? 'es-US' : 'en-US';

  const statusLabel = (status: PropertyStatus) => {
    if (status === 'active') return t('common.active');
    if (status === 'paused') return t('common.paused');
    return t('common.archived');
  };

  // ============================================================
  // CLIENT DETAIL SCREEN (MULTI-PROPERTY + AUDIT TRAIL)
  // ============================================================
  if (selectedClientId) {
    const detail = detailQuery.data;
    const c = detail?.client;

    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setSelectedClientId(null)}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#14532d] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('crm.allClients')}
        </button>

        {detailQuery.isLoading || !c ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 text-sm text-slate-500">
            {t('crm.loadingProfile')}
          </div>
        ) : (
          <>
            {/* Client Profile Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-xl font-bold text-[#0f1f17]">{c.full_name}</h2>
                    {c.is_archived && (
                      <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                        {t('common.archived')}
                      </span>
                    )}
                  </div>
                  {c.company_name && (
                    <div className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-600">
                      <Building2 className="h-4 w-4 shrink-0" />
                      <span>{c.company_name}</span>
                    </div>
                  )}
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
                    {c.phone && <span>{formatPhoneDisplay(c.phone)}</span>}
                    {c.email && <span>{c.email}</span>}
                    <span className="uppercase font-semibold text-emerald-800">
                      {t('crm.prefers')}: {c.preferred_contact}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEditingClient(c)}
                    className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {t('common.edit')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      archiveMutation.mutate({ id: c.id, archived: !c.is_archived })
                    }
                    className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-amber-50 text-xs font-semibold flex items-center gap-1"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    {c.is_archived ? t('common.restore') : t('common.archive')}
                  </button>
                </div>
              </div>

              {/* 1-Tap Field Contact Strip */}
              {c.phone && (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => openPhoneCall(c.phone!)}
                    className="h-12 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#14532d] font-semibold text-sm flex items-center justify-center gap-2"
                  >
                    <Phone className="h-4 w-4" />
                    {t('crm.callClient')}
                  </button>
                  <button
                    type="button"
                    onClick={() => openSMS(c.phone!)}
                    className="h-12 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#14532d] font-semibold text-sm flex items-center justify-center gap-2"
                  >
                    <MessageSquare className="h-4 w-4" />
                    {t('crm.textSms')}
                  </button>
                </div>
              )}

              {c.billing_notes && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-sm text-slate-700">
                  <span className="font-semibold text-slate-900">{t('crm.billingPrefLabel')} </span>
                  {formatBillingNote(c.billing_notes)}
                </div>
              )}
            </div>

            {/* Multi-Property List */}
            {(() => {
              const activeProps = detail.properties.filter((p) => p.status !== 'archived');
              const archivedProps = detail.properties.filter((p) => p.status === 'archived');
              const visibleProps = showArchivedProps ? detail.properties : activeProps;

              return (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-[#0f1f17]">
                        {t('crm.propertiesHeading')} ({activeProps.length})
                      </h3>
                      {archivedProps.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowArchivedProps((v) => !v)}
                          className={`h-8 px-2.5 rounded-lg border text-xs font-semibold transition ${
                            showArchivedProps
                              ? 'bg-slate-800 border-slate-800 text-white'
                              : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {showArchivedProps ? t('crm.hideArchived') : t('crm.showArchived')} (
                          {archivedProps.length})
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingProperty({ clientId: c.id, property: null })}
                      className="h-10 px-3.5 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white text-sm font-semibold flex items-center gap-1.5"
                    >
                      <Plus className="h-4 w-4" />
                      {t('crm.addProperty')}
                    </button>
                  </div>

                  {visibleProps.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
                      {archivedProps.length > 0
                        ? t('crm.allArchivedProps')
                        : t('crm.noPropertiesYet')}
                    </div>
                  ) : (
                    visibleProps.map((prop) => {
                      const isArchivedProp = prop.status === 'archived';
                      const fullAddress = [
                        prop.address_line1,
                        prop.address_line2,
                        `${prop.city}, ${prop.state} ${prop.postal_code}`,
                      ]
                        .filter(Boolean)
                        .join(', ');

                      return (
                        <div
                          key={prop.id}
                          className={`rounded-2xl border p-4 space-y-3 shadow-xs ${
                            isArchivedProp
                              ? 'bg-slate-50 border-slate-200 opacity-85'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          {/* High-Contrast RED Dog / Hazard Warning Banner */}
                          {!isArchivedProp && (prop.has_dog_warning || prop.hazard_notes) && (
                            <div className="rounded-xl bg-red-50 border-2 border-red-300 px-3.5 py-2.5 flex items-start gap-2.5 text-red-950">
                              <AlertTriangle className="h-5 w-5 text-red-700 shrink-0 mt-0.5" />
                              <div className="text-sm leading-snug">
                                <span className="font-bold uppercase tracking-wide text-red-800">
                                  {prop.has_dog_warning
                                    ? t('crm.dogHazardTitle')
                                    : t('crm.hazardTitle')}
                                </span>
                                {prop.hazard_notes && <p className="mt-0.5">{prop.hazard_notes}</p>}
                              </div>
                            </div>
                          )}

                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-base text-[#0f1f17]">
                                  {prop.label || prop.address_line1}
                                </span>
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                    prop.status === 'active'
                                      ? 'bg-emerald-100 text-emerald-900'
                                      : prop.status === 'paused'
                                        ? 'bg-amber-100 text-amber-900'
                                        : 'bg-slate-200 text-slate-700'
                                  }`}
                                >
                                  {statusLabel(prop.status)}
                                </span>
                              </div>
                              <p className="text-sm text-slate-600 mt-0.5">{fullAddress}</p>
                            </div>

                            <div className="text-right shrink-0">
                              <div className="text-lg font-bold text-[#14532d]">
                                {formatCents(prop.default_rate_cents)}
                              </div>
                              <div className="text-xs text-slate-500">
                                {(() => {
                                  const propSched = (schedulesQuery.data?.items ?? []).find(
                                    (s) => s.property_id === prop.id && s.is_active,
                                  );
                                  if (propSched) {
                                    const freq =
                                      propSched.recurrence_kind === 'weekly'
                                        ? t('sched.weekly')
                                        : propSched.recurrence_kind === 'biweekly'
                                          ? t('sched.biweekly')
                                          : propSched.recurrence_kind === 'every_n_days'
                                            ? `${t('sched.everyNDays')} (${propSched.interval_days ?? 7}d)`
                                            : t('sched.monthly');
                                    const dayStr =
                                      propSched.day_of_week != null
                                        ? ` · ${weekdays[propSched.day_of_week]}`
                                        : '';
                                    return (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-900 mt-0.5">
                                        <Repeat className="h-3 w-3" />
                                        {freq}
                                        {dayStr}
                                      </span>
                                    );
                                  }
                                  return prop.default_service_day != null
                                    ? `${t('crm.defaultDay')}: ${weekdays[prop.default_service_day]}`
                                    : t('crm.flexibleDay');
                                })()}
                              </div>
                            </div>
                          </div>

                          {/* Gate Code & Service Notes */}
                          {!isArchivedProp && prop.gate_code && (
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void copyGateCode(prop.id, prop.gate_code!)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 px-3 py-1.5 text-xs font-mono font-bold text-slate-900"
                              >
                                <KeyRound className="h-3.5 w-3.5 text-slate-700" />
                                {t('crm.gatePrefix')}: {prop.gate_code}
                                {copiedGateId === prop.id ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-700" />
                                ) : (
                                  <Copy className="h-3 w-3 text-slate-500" />
                                )}
                              </button>
                            </div>
                          )}

                          {prop.service_notes && (
                            <p className="text-sm text-slate-700 bg-slate-50 rounded-xl px-3 py-2 border border-slate-200">
                              {prop.service_notes}
                            </p>
                          )}

                          {/* Property Quick Actions */}
                          {isArchivedProp ? (
                            <div className="flex gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() =>
                                  archivePropMutation.mutate({ id: prop.id, archived: false })
                                }
                                className="flex-1 h-11 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-[#14532d] text-sm font-semibold flex items-center justify-center gap-1.5"
                              >
                                <RotateCcw className="h-4 w-4" />
                                {t('crm.restoreProperty')}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingProperty({ clientId: c.id, property: prop })
                                }
                                className="h-11 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-sm font-semibold flex items-center gap-1.5"
                              >
                                <Pencil className="h-4 w-4" />
                                {t('common.edit')}
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => openMapsNavigation(fullAddress, prop.lat, prop.lng)}
                                className="flex-1 min-w-[120px] h-11 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white text-sm font-semibold flex items-center justify-center gap-1.5"
                              >
                                <Navigation className="h-4 w-4" />
                                {t('crm.navigate')}
                              </button>
                              <button
                                type="button"
                                onClick={() => quickTogglePropStatus.mutate(prop)}
                                className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-sm font-semibold flex items-center gap-1.5"
                              >
                                {prop.status === 'active' ? (
                                  <>
                                    <PauseCircle className="h-4 w-4 text-amber-700" />
                                    {t('common.pause')}
                                  </>
                                ) : (
                                  <>
                                    <PlayCircle className="h-4 w-4 text-emerald-700" />
                                    {t('common.resume')}
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingProperty({ clientId: c.id, property: prop })
                                }
                                className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-sm font-semibold flex items-center gap-1.5"
                              >
                                <Pencil className="h-4 w-4" />
                                {t('common.edit')}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  archivePropMutation.mutate({ id: prop.id, archived: true })
                                }
                                className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-amber-50 hover:text-amber-900 text-sm font-semibold flex items-center gap-1.5"
                              >
                                <Archive className="h-4 w-4" />
                                {t('common.archive')}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })()}

            {/* Entity Audit History */}
            {detail.audit_logs.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                <h3 className="text-sm font-bold text-slate-800">{t('crm.clientAuditTitle')}</h3>
                <ul className="divide-y divide-slate-100">
                  {detail.audit_logs.map((log) => (
                    <li
                      key={log.id}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-mono font-semibold bg-slate-100 px-2 py-0.5 rounded">
                        {log.action}
                      </span>
                      <span className="text-slate-500">
                        {new Date(log.created_at).toLocaleString(dateLocale)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {editingClient && (
          <ClientFormModal
            initial={editingClient === 'new' ? null : editingClient}
            onClose={() => setEditingClient(null)}
            onSaved={(saved) => {
              setEditingClient(null);
              void qc.invalidateQueries({ queryKey: ['clients'] });
              void qc.invalidateQueries({ queryKey: ['client', saved.id] });
            }}
          />
        )}

        {editingProperty && (
          <PropertyEditModal
            clientId={editingProperty.clientId}
            propertyId={editingProperty.property?.id}
            initial={editingProperty.property}
            confirmScheduleChanges
            onClose={() => setEditingProperty(null)}
            onSaved={() => {
              setEditingProperty(null);
              void qc.invalidateQueries({ queryKey: ['client', editingProperty.clientId] });
              void qc.invalidateQueries({ queryKey: ['clients'] });
              void qc.invalidateQueries({ queryKey: ['schedules'] });
              void qc.invalidateQueries({ queryKey: ['jobs'] });
              void qc.invalidateQueries({ queryKey: ['active-properties'] });
              void qc.invalidateQueries({ queryKey: ['property-detail'] });
            }}
          />
        )}
      </div>
    );
  }

  // ============================================================
  // MAIN CLIENTS & SERVICE CATALOG VIEW
  // ============================================================
  return (
    <div className="space-y-4">
      {/* Sub-navigation: Clients vs. Service Catalog vs. Resolution Queue */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 flex-wrap">
          <button
            type="button"
            onClick={() => setSubTab('clients')}
            className={`h-9 px-3 sm:px-3.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
              subTab === 'clients'
                ? 'bg-[#14532d] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('crm.clientsTab')} ({clientsQuery.data?.items.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('catalog')}
            className={`h-9 px-3 sm:px-3.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
              subTab === 'catalog'
                ? 'bg-[#14532d] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('crm.catalogTab')} ({catalogQuery.data?.items.length ?? 0})
          </button>
          {((resolutionsQuery.data?.items.length ?? 0) > 0 || subTab === 'resolutions') && (
            <button
              type="button"
              onClick={() => setSubTab('resolutions')}
              className={`h-9 px-3 rounded-lg text-xs sm:text-sm font-semibold transition flex items-center gap-1 ${
                subTab === 'resolutions'
                  ? 'bg-amber-600 text-white'
                  : 'text-amber-800 bg-amber-50 hover:bg-amber-100'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              {t('crm.needsResolutionBtn')} ({resolutionsQuery.data?.items.length ?? 0})
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {subTab === 'clients' && (
            <button
              type="button"
              onClick={() => setShowCSVModal(true)}
              className="h-11 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold flex items-center gap-1.5"
            >
              <Upload className="h-4 w-4 text-emerald-800" />
              <span className="hidden sm:inline">{t('crm.importCsvBtn')}</span>
              <span className="sm:hidden">CSV</span>
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              subTab === 'catalog' ? setEditingCatalog('new') : setEditingClient('new')
            }
            className="h-11 px-3.5 sm:px-4 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white text-sm font-semibold flex items-center gap-1.5 shadow-xs shrink-0"
          >
            <Plus className="h-4 w-4" />
            {subTab === 'catalog' ? t('crm.addService') : t('crm.addClient')}
          </button>
        </div>
      </div>

      {subTab === 'clients' ? (
        <>
          {/* Search & Archived Filter */}
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('crm.searchPlaceholder')}
                className="w-full h-12 rounded-xl bg-white border border-slate-300 pl-10 pr-3.5 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className={`h-12 px-3.5 rounded-xl border text-xs font-semibold shrink-0 ${
                showArchived
                  ? 'bg-slate-800 border-slate-800 text-white'
                  : 'bg-white border-slate-300 text-slate-700'
              }`}
            >
              {t('common.archived')}
            </button>
          </div>

          {clientsQuery.isLoading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 text-sm text-slate-500">
              {t('crm.loadingClients')}
            </div>
          ) : (clientsQuery.data?.items.length ?? 0) === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2">
              <p className="font-semibold text-slate-800">{t('crm.noClientsTitle')}</p>
              <p className="text-sm text-slate-500">{t('crm.noClientsBody')}</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {clientsQuery.data?.items.map((client) => (
                <div
                  key={client.id}
                  onClick={() => setSelectedClientId(client.id)}
                  className="bg-white rounded-2xl border border-slate-200 hover:border-emerald-400 p-4 flex items-center justify-between gap-3 cursor-pointer transition active:scale-[0.995]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-base text-[#0f1f17] truncate">
                        {client.full_name}
                      </span>
                      {client.is_archived && (
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {t('common.archived')}
                        </span>
                      )}
                      {client.any_dog_warning && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 border border-red-300 px-2 py-0.5 text-[11px] font-bold text-red-800">
                          <AlertTriangle className="h-3 w-3" />
                          {t('crm.dogBadge')}
                        </span>
                      )}
                    </div>
                    {client.company_name && (
                      <div className="text-xs text-slate-600 truncate">{client.company_name}</div>
                    )}
                    <div className="flex items-center gap-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                        <Home className="h-3.5 w-3.5 text-emerald-700" />
                        {client.property_count}{' '}
                        {client.property_count === 1
                          ? t('crm.propertySingular')
                          : t('crm.propertyPlural')}
                      </span>
                      {client.phone && <span>{formatPhoneDisplay(client.phone)}</span>}
                    </div>
                  </div>

                  {/* Quick 1-tap Call/SMS buttons */}
                  {client.phone && (
                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openPhoneCall(client.phone!)}
                        className="h-11 w-11 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#14532d] flex items-center justify-center"
                        title={`${t('crm.callClient')} ${client.full_name}`}
                        aria-label={`${t('crm.callClient')} ${client.full_name}`}
                      >
                        <Phone className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openSMS(client.phone!)}
                        className="h-11 w-11 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#14532d] flex items-center justify-center"
                        title={`${t('crm.textSms')} ${client.full_name}`}
                        aria-label={`${t('crm.textSms')} ${client.full_name}`}
                      >
                        <MessageSquare className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      ) : subTab === 'resolutions' ? (
        /* CSV Import Resolution Queue */
        <div className="space-y-3">
          <h3 className="text-base font-bold text-[#0f1f17]">{t('crm.resolutionTitle')}</h3>
          {(resolutionsQuery.data?.items.length ?? 0) === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-emerald-800 font-medium">
              {t('crm.resolutionEmpty')}
            </div>
          ) : (
            resolutionsQuery.data?.items.map((item) => (
              <div
                key={item.id}
                className="bg-white rounded-2xl border-2 border-amber-300 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-base text-[#0f1f17]">
                      {item.parsed_draft.client_name || `Row #${item.row_number}`}
                    </div>
                    <div className="text-xs text-slate-500">
                      {item.source_filename} · Row {item.row_number}
                    </div>
                  </div>
                </div>
                <ul className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2 text-xs text-red-900 list-disc list-inside space-y-0.5">
                  {item.error_reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
                <div className="text-xs text-slate-600 bg-slate-50 rounded-xl px-3 py-2 border border-slate-200 font-mono break-all">
                  {[
                    item.parsed_draft.address_line1,
                    item.parsed_draft.city,
                    item.parsed_draft.state,
                    item.parsed_draft.postal_code,
                  ]
                    .filter(Boolean)
                    .join(', ') || JSON.stringify(item.raw_row)}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setResolvingItem(item)}
                    className="flex-1 h-11 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white text-sm font-semibold"
                  >
                    {t('crm.fixAndImport')}
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissResMutation.mutate(item.id)}
                    className="h-11 px-4 rounded-xl border border-slate-300 bg-slate-50 hover:bg-red-50 hover:text-red-700 text-sm font-semibold"
                  >
                    {t('crm.dismissRow')}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        /* Service Catalog View */
        <div className="space-y-2.5">
          <p className="text-sm text-slate-600">{t('catalog.subtitle')}</p>
          {catalogQuery.isLoading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 text-sm text-slate-500">
              {t('catalog.loading')}
            </div>
          ) : (catalogQuery.data?.items.length ?? 0) === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              {t('catalog.empty')}
            </div>
          ) : (
            catalogQuery.data?.items.map((item) => (
              <div
                key={item.id}
                className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-10 w-10 rounded-xl bg-emerald-50 text-[#14532d] flex items-center justify-center shrink-0">
                    <Tag className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-[#0f1f17] truncate">{item.name}</div>
                    <div className="text-xs text-slate-500">
                      {formatCents(item.default_price_cents)} ·{' '}
                      {item.is_taxable ? t('catalog.taxable') : t('catalog.nonTaxable')}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEditingCatalog(item)}
                    className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold"
                  >
                    {t('common.edit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => deactivateCatalogMutation.mutate(item.id)}
                    className="h-10 px-3 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold"
                  >
                    {t('common.remove')}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {editingClient && (
        <ClientFormModal
          initial={editingClient === 'new' ? null : editingClient}
          onClose={() => setEditingClient(null)}
          onSaved={(saved) => {
            setEditingClient(null);
            void qc.invalidateQueries({ queryKey: ['clients'] });
            void qc.invalidateQueries({ queryKey: ['schedules'] });
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            setSelectedClientId(saved.id);
          }}
        />
      )}

      {editingCatalog && (
        <CatalogFormModal
          initial={editingCatalog === 'new' ? null : editingCatalog}
          onClose={() => setEditingCatalog(null)}
          onSaved={() => {
            setEditingCatalog(null);
            void qc.invalidateQueries({ queryKey: ['catalog'] });
          }}
        />
      )}

      {showCSVModal && (
        <CSVImportModal
          onClose={() => setShowCSVModal(false)}
          onCompleted={(needsRes) => {
            void qc.invalidateQueries({ queryKey: ['clients'] });
            void qc.invalidateQueries({ queryKey: ['schedules'] });
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['import-resolutions'] });
            if (needsRes > 0) {
              setShowCSVModal(false);
              setSubTab('resolutions');
            }
          }}
        />
      )}

      {resolvingItem && (
        <ResolveImportModal
          item={resolvingItem}
          onClose={() => setResolvingItem(null)}
          onResolved={() => {
            setResolvingItem(null);
            void qc.invalidateQueries({ queryKey: ['clients'] });
            void qc.invalidateQueries({ queryKey: ['schedules'] });
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['import-resolutions'] });
          }}
        />
      )}
    </div>
  );
}

// ============================================================
// MODALS
// ============================================================

function ClientFormModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: ClientRecord | null;
  onClose: () => void;
  onSaved: (c: ClientRecord) => void;
}) {
  const { t, weekdays, formatBillingNote } = useI18n();
  const [fullName, setFullName] = useState(initial?.full_name ?? '');
  const [companyName, setCompanyName] = useState(initial?.company_name ?? '');
  const [phone, setPhone] = useState(formatUSPhoneInput(initial?.phone ?? ''));
  const [email, setEmail] = useState(initial?.email ?? '');
  const [preferredContact, setPreferredContact] = useState<ContactMethod>(
    initial?.preferred_contact ?? 'sms',
  );
  const [billingNotes, setBillingNotes] = useState(initial?.billing_notes ?? '');

  // Optional initial property + auto-schedule fields when creating a brand-new client
  const [address1, setAddress1] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [rateDollars, setRateDollars] = useState('60.00');
  const [autoSchedule, setAutoSchedule] = useState(true);
  const [schedKind, setSchedKind] = useState<RecurrenceKind>('weekly');
  const [schedDay, setSchedDay] = useState<string>(String(new Date().getDay()));
  const [schedAnchor, setSchedAnchor] = useState(() => toISODateLocal(new Date()));
  const [pastUnlocked, setPastUnlocked] = useState(false);
  const [pastRiskAccepted, setPastRiskAccepted] = useState(false);

  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const newClientPastBlocked =
    !initial &&
    address1.trim() !== '' &&
    autoSchedule &&
    isPastDateBlocked({ value: schedAnchor, pastUnlocked, pastRiskAccepted });

  const hasLegacyBillingNote =
    Boolean(initial?.billing_notes) &&
    !BILLING_NOTE_PRESETS.includes(initial!.billing_notes as (typeof BILLING_NOTE_PRESETS)[number]);

  function handleAddressSelect(s: AddressSuggestion) {
    setAddress1(s.address_line1);
    if (s.city) setCity(s.city);
    if (s.state) setState(s.state);
    if (s.postal_code) setPostalCode(s.postal_code);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (newClientPastBlocked) return;
    setErr(null);
    setSaving(true);
    try {
      const payload: UpsertClientInput = {
        full_name: fullName,
        company_name: companyName,
        phone,
        email,
        preferred_contact: preferredContact,
        billing_notes: billingNotes,
      };
      const saved = initial
        ? await api.updateClient(initial.id, payload)
        : await api.createClient(payload);

      if (!initial && address1.trim() !== '') {
        if (!city.trim() || !state.trim() || !postalCode.trim()) {
          onSaved(saved);
          return;
        }
        const prop = await api.createProperty(saved.id, {
          label: 'Main Residence',
          address_line1: address1,
          city,
          state,
          postal_code: postalCode,
          has_dog_warning: false,
          default_rate_cents: dollarsToCents(rateDollars),
          default_service_day: Number(schedDay),
          status: 'active',
        });
        if (autoSchedule) {
          await api.createSchedule({
            property_id: prop.id,
            title: 'Standard Lawn Service',
            recurrence_kind: schedKind,
            day_of_week: schedKind === 'weekly' || schedKind === 'biweekly' ? Number(schedDay) : null,
            anchor_date: schedAnchor,
            is_active: true,
          });
        }
      }

      onSaved(saved);
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title={initial ? t('modal.editClient') : t('modal.newClient')} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <div>
          <label className="block text-sm font-semibold mb-1">{t('modal.fullName')}</label>
          <input
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Elena Morales"
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">{t('modal.company')}</label>
          <input
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            placeholder="Vance Rental Properties LLC"
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-semibold mb-1">{t('modal.phone')}</label>
            <input
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(formatUSPhoneInput(e.target.value))}
              placeholder="(512) 555-0142"
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">{t('modal.preferredContact')}</label>
            <select
              value={preferredContact}
              onChange={(e) => setPreferredContact(e.target.value as ContactMethod)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
            >
              <option value="sms">{t('modal.contactSms')}</option>
              <option value="call">{t('modal.contactCall')}</option>
              <option value="email">{t('modal.contactEmail')}</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">{t('auth.email')}</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="client@example.com"
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">{t('modal.billingPreference')}</label>
          <select
            value={billingNotes}
            onChange={(e) => setBillingNotes(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
          >
            <option value="">{t('modal.billingStandard')}</option>
            {hasLegacyBillingNote && (
              <option value={initial!.billing_notes!}>{initial!.billing_notes}</option>
            )}
            {BILLING_NOTE_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {formatBillingNote(preset)}
              </option>
            ))}
          </select>
        </div>

        {!initial && (
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <span className="block text-sm font-bold text-[#0f1f17]">
              {t('modal.primaryPropertyOptional')}
            </span>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                {t('modal.streetAutocomplete')}
              </label>
              <AddressAutocompleteInput
                value={address1}
                onChange={setAddress1}
                onSelect={handleAddressSelect}
              />
            </div>
            {address1.trim() !== '' && (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder={t('modal.city')}
                    className="h-11 rounded-xl border border-slate-300 px-3 text-sm"
                  />
                  <input
                    required
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    placeholder={t('modal.state')}
                    className="h-11 rounded-xl border border-slate-300 px-3 text-sm"
                  />
                  <input
                    required
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    placeholder={t('modal.zip')}
                    className="h-11 rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t('modal.standardRate')}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={rateDollars}
                    onChange={(e) => setRateDollars(e.target.value)}
                    className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base font-mono"
                  />
                </div>
                <label className="flex items-center gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 text-xs font-bold text-emerald-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSchedule}
                    onChange={(e) => setAutoSchedule(e.target.checked)}
                    className="h-4 w-4 accent-emerald-700"
                  />
                  {t('crm.autoScheduleToggle')}
                </label>
                {autoSchedule && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={schedKind}
                        onChange={(e) => setSchedKind(e.target.value as RecurrenceKind)}
                        className="h-10 rounded-xl border border-slate-300 px-2.5 text-xs bg-white"
                      >
                        <option value="weekly">{t('sched.weekly')}</option>
                        <option value="biweekly">{t('sched.biweekly')}</option>
                        <option value="monthly">{t('sched.monthly')}</option>
                      </select>
                      <select
                        value={schedDay}
                        onChange={(e) => {
                          const nextDay = e.target.value;
                          setSchedDay(nextDay);
                          if (schedKind === 'weekly' || schedKind === 'biweekly') {
                            setSchedAnchor(
                              nextDateForWeekday(Number(nextDay), toISODateLocal(new Date())),
                            );
                          }
                        }}
                        className="h-10 rounded-xl border border-slate-300 px-2.5 text-xs bg-white"
                      >
                        {weekdays.map((d, idx) => (
                          <option key={d} value={idx}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <GuardedDateInput
                      label={t('sched.startAnchorDate')}
                      value={schedAnchor}
                      onChange={(nextISO) => {
                        setSchedAnchor(nextISO);
                        const dow = weekdayFromISODate(nextISO);
                        if (dow != null && (schedKind === 'weekly' || schedKind === 'biweekly')) {
                          setSchedDay(String(dow));
                        }
                      }}
                      pastUnlocked={pastUnlocked}
                      onPastUnlockedChange={setPastUnlocked}
                      pastRiskAccepted={pastRiskAccepted}
                      onPastRiskAcceptedChange={setPastRiskAccepted}
                      compact
                    />
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={saving || newClientPastBlocked}
          className="w-full h-12 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white font-semibold disabled:opacity-60"
        >
          {saving ? t('common.saving') : initial ? t('modal.saveChanges') : t('modal.createClient')}
        </button>
      </form>
    </ModalShell>
  );
}

function CatalogFormModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: ServiceCatalogItem | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? '');
  const [priceDollars, setPriceDollars] = useState(
    initial ? (initial.default_price_cents / 100).toFixed(2) : '40.00',
  );
  const [isTaxable, setIsTaxable] = useState(initial?.is_taxable ?? true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      if (initial) {
        await api.updateCatalogItem(initial.id, {
          name,
          default_price_cents: dollarsToCents(priceDollars),
          is_taxable: isTaxable,
          is_active: true,
        });
      } else {
        await api.createCatalogItem({
          name,
          default_price_cents: dollarsToCents(priceDollars),
          is_taxable: isTaxable,
        });
      }
      onSaved();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title={initial ? t('modal.editService') : t('modal.newService')} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <div>
          <label className="block text-sm font-semibold mb-1">{t('modal.serviceName')}</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('modal.serviceNamePlaceholder')}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">{t('modal.defaultPrice')}</label>
          <input
            required
            type="number"
            step="0.01"
            min="0"
            value={priceDollars}
            onChange={(e) => setPriceDollars(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base font-mono"
          />
        </div>
        <label className="flex items-center gap-2.5 text-sm font-medium">
          <input
            type="checkbox"
            checked={isTaxable}
            onChange={(e) => setIsTaxable(e.target.checked)}
            className="h-4 w-4 accent-emerald-700"
          />
          {t('modal.taxableCheckbox')}
        </label>
        <button
          type="submit"
          disabled={saving}
          className="w-full h-12 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white font-semibold disabled:opacity-60"
        >
          {saving ? t('common.saving') : initial ? t('modal.saveService') : t('modal.addServiceBtn')}
        </button>
      </form>
    </ModalShell>
  );
}

function CSVImportModal({
  onClose,
  onCompleted,
}: {
  onClose: () => void;
  onCompleted: (needsResolution: number) => void;
}) {
  const { t } = useI18n();
  const [filename, setFilename] = useState('clients.csv');
  const [csvText, setCsvText] = useState('');
  const [skipGeocode, setSkipGeocode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{
    imported_clients: number;
    imported_properties: number;
    imported_schedules: number;
    needs_resolution_count: number;
  } | null>(null);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFilename(file.name);
    setCsvText(await file.text());
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!csvText.trim()) return;
    setErr(null);
    setSubmitting(true);
    try {
      const res = await api.importCSVText({
        filename,
        csv_text: csvText,
        skip_geocode: skipGeocode,
      });
      setResult(res);
      onCompleted(res.needs_resolution_count);
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalShell title={t('crm.csvModalTitle')} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-slate-600 leading-relaxed">{t('crm.csvModalDesc')}</p>

        <a
          href={api.csvTemplateUrl}
          className="inline-flex items-center gap-2 text-xs font-bold text-[#14532d] bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl hover:bg-emerald-100"
        >
          <Download className="h-4 w-4" />
          {t('crm.downloadTemplate')}
        </a>

        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        {result && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-sm text-emerald-950 space-y-1">
            <div className="font-bold">{t('crm.importResultSummary')}</div>
            <div className="text-xs">
              Clients: {result.imported_clients} · Properties: {result.imported_properties} ·
              Schedules: {result.imported_schedules} · Needs Resolution:{' '}
              <strong>{result.needs_resolution_count}</strong>
            </div>
          </div>
        )}

        <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 p-5 cursor-pointer text-center gap-1.5">
          <Upload className="h-6 w-6 text-emerald-800" />
          <span className="text-sm font-semibold text-slate-800">
            {csvText ? `${filename} (${csvText.split('\n').length} lines)` : t('crm.chooseCsvFile')}
          </span>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
        </label>

        <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700">
          <input
            type="checkbox"
            checked={skipGeocode}
            onChange={(e) => setSkipGeocode(e.target.checked)}
            className="h-4 w-4 accent-emerald-700"
          />
          {t('crm.skipGeocodeCheck')}
        </label>

        <button
          type="submit"
          disabled={submitting || !csvText.trim()}
          className="w-full h-12 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white font-semibold disabled:opacity-50"
        >
          {submitting ? t('common.saving') : t('crm.runImportBtn')}
        </button>
      </form>
    </ModalShell>
  );
}

function ResolveImportModal({
  item,
  onClose,
  onResolved,
}: {
  item: ImportResolutionItem;
  onClose: () => void;
  onResolved: () => void;
}) {
  const { t, weekdays, formatBillingNote } = useI18n();
  const d = item.parsed_draft;
  const [fullName, setFullName] = useState(d.client_name ?? '');
  const [phone, setPhone] = useState(formatUSPhoneInput(d.phone ?? ''));
  const [billingNotes, setBillingNotes] = useState(d.billing_preference ?? '');
  const [address1, setAddress1] = useState(d.address_line1 ?? '');
  const [city, setCity] = useState(d.city ?? '');
  const [state, setState] = useState(d.state ?? '');
  const [postalCode, setPostalCode] = useState(d.postal_code ?? '');
  const [rateDollars, setRateDollars] = useState(((d.rate_cents || 6000) / 100).toFixed(2));
  const [autoSchedule, setAutoSchedule] = useState(true);
  const [schedKind, setSchedKind] = useState<RecurrenceKind>(
    d.frequency === 'biweekly' || d.frequency === 'monthly' ? d.frequency : 'weekly',
  );
  const [schedDay, setSchedDay] = useState(String(d.service_day ?? new Date().getDay()));
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function handleAddressSelect(s: AddressSuggestion) {
    setAddress1(s.address_line1);
    if (s.city) setCity(s.city);
    if (s.state) setState(s.state);
    if (s.postal_code) setPostalCode(s.postal_code);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      await api.resolveImportItem(item.id, {
        client: {
          full_name: fullName,
          company_name: d.company_name,
          phone,
          email: d.email,
          preferred_contact: d.preferred_contact || 'sms',
          billing_notes: billingNotes,
        },
        property: {
          label: d.property_label || 'Main Residence',
          address_line1: address1,
          city,
          state,
          postal_code: postalCode,
          gate_code: d.gate_code,
          has_dog_warning: d.has_dog_warning,
          hazard_notes: d.hazard_notes,
          service_notes: d.service_notes,
          default_rate_cents: dollarsToCents(rateDollars),
          default_service_day: Number(schedDay),
          status: 'active',
        },
        schedule: autoSchedule
          ? {
              enabled: true,
              recurrence_kind: schedKind,
              day_of_week: Number(schedDay),
              anchor_date: toISODateLocal(new Date()),
            }
          : undefined,
      });
      onResolved();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title={`${t('crm.resolveModalTitle')} #${item.row_number}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <ul className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2 text-xs text-red-900 list-disc list-inside">
          {item.error_reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-semibold mb-1">{t('modal.fullName')}</label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">{t('modal.phone')}</label>
            <input
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(formatUSPhoneInput(e.target.value))}
              placeholder="(512) 555-0142"
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
            />
          </div>
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">{t('modal.billingPreference')}</label>
          <select
            value={billingNotes}
            onChange={(e) => setBillingNotes(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
          >
            <option value="">{t('modal.billingStandard')}</option>
            {BILLING_NOTE_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {formatBillingNote(preset)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">{t('modal.streetAddress')}</label>
          <AddressAutocompleteInput
            required
            value={address1}
            onChange={setAddress1}
            onSelect={handleAddressSelect}
          />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <input
            required
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder={t('modal.city')}
            className="h-11 rounded-xl border border-slate-300 px-3 text-sm"
          />
          <input
            required
            value={state}
            onChange={(e) => setState(e.target.value)}
            placeholder={t('modal.state')}
            className="h-11 rounded-xl border border-slate-300 px-3 text-sm"
          />
          <input
            required
            value={postalCode}
            onChange={(e) => setPostalCode(e.target.value)}
            placeholder={t('modal.zip')}
            className="h-11 rounded-xl border border-slate-300 px-3 text-sm"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-semibold mb-1">{t('modal.standardRate')}</label>
            <input
              required
              type="number"
              step="0.01"
              min="0"
              value={rateDollars}
              onChange={(e) => setRateDollars(e.target.value)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base font-mono"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">{t('modal.defaultServiceDay')}</label>
            <select
              value={schedDay}
              onChange={(e) => setSchedDay(e.target.value)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
            >
              {weekdays.map((w, idx) => (
                <option key={w} value={idx}>
                  {w}
                </option>
              ))}
            </select>
          </div>
        </div>
        <label className="flex items-center gap-2.5 text-sm font-semibold text-emerald-950">
          <input
            type="checkbox"
            checked={autoSchedule}
            onChange={(e) => setAutoSchedule(e.target.checked)}
            className="h-4 w-4 accent-emerald-700"
          />
          {t('crm.autoScheduleToggle')}
        </label>
        {autoSchedule && (
          <select
            value={schedKind}
            onChange={(e) => setSchedKind(e.target.value as RecurrenceKind)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-sm bg-white"
          >
            <option value="weekly">{t('sched.weekly')}</option>
            <option value="biweekly">{t('sched.biweekly')}</option>
            <option value="monthly">{t('sched.monthly')}</option>
          </select>
        )}
        <button
          type="submit"
          disabled={saving}
          className="w-full h-12 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white font-semibold disabled:opacity-60"
        >
          {saving ? t('common.saving') : t('crm.fixAndImport')}
        </button>
      </form>
    </ModalShell>
  );
}

function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl shadow-xl">
        <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between">
          <h3 className="text-lg font-bold text-[#0f1f17]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-lg hover:bg-slate-100 flex items-center justify-center"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
