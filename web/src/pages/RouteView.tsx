import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CloudRain,
  Copy,
  DollarSign,
  GripVertical,
  KeyRound,
  LocateFixed,
  MessageSquare,
  Navigation,
  Pencil,
  Phone,
  Plus,
  Receipt,
  Repeat,
  RotateCcw,
  Share2,
  SkipForward,
  Sparkles,
  Trash2,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import {
  addDaysLocal,
  api,
  capitalizeLocalizedDate,
  dollarsToCents,
  formatCents,
  nextDateForWeekday,
  toISODateLocal,
  weekdayFromISODate,
  type JobStatus,
  type PaymentMethod,
  type RainPushBatch,
  type RecurrenceKind,
  type RouteJobItem,
  type ScheduleListItem,
} from '../lib/api';
import { MediaModal } from '../components/MediaModal';
import { PropertyEditModal } from '../components/PropertyEditModal';
import { GuardedDateInput, isPastDateBlocked } from '../components/GuardedDateInput';
import { useI18n } from '../lib/i18n';
import { openMapsNavigation, openPhoneCall, openSMS, shareTextSummary } from '../lib/platform';

// ============================================================
// TODAY'S ROUTE VIEW
// ============================================================

export function TodayRouteView() {
  const todayISO = toISODateLocal(new Date());
  return <DayRouteBoard dateISO={todayISO} isToday />;
}

// ============================================================
// WEEKLY SCHEDULE & RECURRING RULES VIEW
// ============================================================

export function ScheduleView() {
  const qc = useQueryClient();
  const { t, locale, weekdays } = useI18n();
  const todayISO = toISODateLocal(new Date());
  const urlParams = new URLSearchParams(window.location.search);
  const initialSubTab = urlParams.get('view') === 'rules' ? 'rules' : 'week';
  const initialDay = /^\d{4}-\d{2}-\d{2}$/.test(urlParams.get('day') ?? '')
    ? urlParams.get('day')!
    : todayISO;

  const [subTab, setSubTabState] = useState<'week' | 'rules'>(initialSubTab);
  const [weekStartISO, setWeekStartISO] = useState(() => startOfWeekISO(initialDay));
  const [selectedDayISO, setSelectedDayISOState] = useState(initialDay);
  const [editingRule, setEditingRule] = useState<ScheduleListItem | 'new' | null>(null);
  const [editingRulePropertyId, setEditingRulePropertyId] = useState<string | null>(null);

  function syncScheduleURL(nextSub: 'week' | 'rules', nextDay: string) {
    const params = new URLSearchParams(window.location.search);
    if (nextSub === 'rules') params.set('view', 'rules');
    else params.delete('view');
    if (nextDay !== todayISO) params.set('day', nextDay);
    else params.delete('day');
    const qs = params.toString();
    window.history.replaceState(null, '', `/schedule${qs ? `?${qs}` : ''}`);
  }

  function setSubTab(next: 'week' | 'rules') {
    setSubTabState(next);
    syncScheduleURL(next, selectedDayISO);
  }

  function setSelectedDayISO(next: string) {
    setSelectedDayISOState(next);
    syncScheduleURL(subTab, next);
  }

  const weekEndISO = addDaysLocal(weekStartISO, 6);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDaysLocal(weekStartISO, i));

  const weekJobsQuery = useQuery({
    queryKey: ['jobs', weekStartISO, weekEndISO],
    queryFn: () => api.listJobs(weekStartISO, weekEndISO),
  });

  const schedulesQuery = useQuery({
    queryKey: ['schedules'],
    queryFn: api.listSchedules,
  });

  const houseCountByDate = new Map<string, Set<string>>();
  for (const job of weekJobsQuery.data?.items ?? []) {
    const key = job.scheduled_date.slice(0, 10);
    const set = houseCountByDate.get(key) ?? new Set<string>();
    set.add(job.property_id);
    houseCountByDate.set(key, set);
  }

  const cadenceLabel = (rule: ScheduleListItem) => {
    switch (rule.recurrence_kind) {
      case 'weekly':
        return t('sched.weekly');
      case 'biweekly':
        return t('sched.biweekly');
      case 'every_n_days':
        return `${t('sched.everyNDays')} (${rule.interval_days ?? 7}d)`;
      case 'monthly':
        return t('sched.monthly');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1">
          <button
            type="button"
            onClick={() => setSubTab('week')}
            className={`h-9 px-3 sm:px-3.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
              subTab === 'week'
                ? 'bg-[#14532d] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('sched.weekTab')}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('rules')}
            className={`h-9 px-3 sm:px-3.5 rounded-lg text-xs sm:text-sm font-semibold transition ${
              subTab === 'rules'
                ? 'bg-[#14532d] text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t('sched.rulesTab')} ({schedulesQuery.data?.items.length ?? 0})
          </button>
        </div>

        <button
          type="button"
          onClick={() => setEditingRule('new')}
          className="h-11 px-3.5 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white text-sm font-semibold flex items-center gap-1.5 shadow-xs shrink-0"
        >
          <Plus className="h-4 w-4" />
          {t('sched.addRule')}
        </button>
      </div>

      {subTab === 'week' ? (
        <>
          {/* 7-Day Week Navigator */}
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const prev = addDaysLocal(weekStartISO, -7);
                  setWeekStartISO(prev);
                  setSelectedDayISO(prev);
                }}
                className="h-10 w-10 rounded-xl border border-slate-200 hover:bg-slate-50 flex items-center justify-center"
                aria-label={t('sched.prevWeek')}
              >
                <ChevronLeft className="h-5 w-5" />
              </button>

              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-[#0f1f17]">
                  {formatShortRange(weekStartISO, weekEndISO, locale)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setWeekStartISO(startOfWeekISO(todayISO));
                    setSelectedDayISO(todayISO);
                  }}
                  className="text-xs font-semibold text-[#14532d] bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg hover:bg-emerald-100"
                >
                  {t('sched.jumpToday')}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  const next = addDaysLocal(weekStartISO, 7);
                  setWeekStartISO(next);
                  setSelectedDayISO(next);
                }}
                className="h-10 w-10 rounded-xl border border-slate-200 hover:bg-slate-50 flex items-center justify-center"
                aria-label={t('sched.nextWeek')}
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {weekDays.map((iso, idx) => {
                const count = houseCountByDate.get(iso)?.size ?? 0;
                const active = iso === selectedDayISO;
                const isToday = iso === todayISO;
                const dayNum = Number(iso.slice(8, 10));
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setSelectedDayISO(iso)}
                    className={`rounded-xl py-2 px-1 flex flex-col items-center gap-0.5 border transition ${
                      active
                        ? 'bg-[#14532d] border-[#14532d] text-white shadow-xs'
                        : isToday
                          ? 'bg-emerald-50 border-emerald-300 text-[#14532d]'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="text-[11px] font-semibold opacity-80">{weekdays[idx]}</span>
                    <span className="text-base font-bold leading-tight">{dayNum}</span>
                    <span
                      className={`text-[10px] font-bold px-1.5 rounded-full ${
                        count > 0
                          ? active
                            ? 'bg-emerald-700 text-emerald-100'
                            : 'bg-emerald-100 text-emerald-900'
                          : 'opacity-40'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <DayRouteBoard dateISO={selectedDayISO} isToday={selectedDayISO === todayISO} />
        </>
      ) : (
        /* Recurring Rules List */
        <div className="space-y-2.5">
          {schedulesQuery.isLoading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 text-sm text-slate-500">
              {t('route.loading')}
            </div>
          ) : (schedulesQuery.data?.items.length ?? 0) === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2">
              <p className="font-semibold text-slate-800">{t('sched.noRulesTitle')}</p>
              <p className="text-sm text-slate-500">{t('sched.noRulesBody')}</p>
            </div>
          ) : (
            schedulesQuery.data?.items.map((rule) => {
              const effectiveRate = rule.price_override_cents ?? rule.default_rate_cents;
              return (
                <div
                  key={rule.id}
                  className={`bg-white rounded-2xl border p-4 flex items-start justify-between gap-3 ${
                    rule.is_active ? 'border-slate-200' : 'border-slate-200 opacity-70'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-base text-[#0f1f17]">{rule.client_name}</span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-900">
                        <Repeat className="h-3 w-3" />
                        {cadenceLabel(rule)}
                      </span>
                      {!rule.is_active && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                          {t('sched.inactiveBadge')}
                        </span>
                      )}
                    </div>
                    <div className="text-sm text-slate-600">
                      {rule.property_label ? `${rule.property_label} · ` : ''}
                      {rule.address_line1}, {rule.city}
                    </div>
                    <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>{rule.title}</span>
                      {rule.day_of_week != null && (
                        <span className="font-semibold text-slate-700">
                          {weekdays[rule.day_of_week]}
                        </span>
                      )}
                      <span>{formatCents(effectiveRate)}</span>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEditingRulePropertyId(rule.property_id)}
                      className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1"
                    >
                      <Pencil className="h-3.5 w-3.5 text-slate-500" />
                      {t('route.editPropertyBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingRule(rule)}
                      className="h-9 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1"
                    >
                      <Repeat className="h-3.5 w-3.5 text-[#14532d]" />
                      {t('common.edit')}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {editingRule && (
        <ScheduleRuleModal
          initial={editingRule === 'new' ? null : editingRule}
          defaultAnchor={selectedDayISO}
          onClose={() => setEditingRule(null)}
          onSaved={() => {
            setEditingRule(null);
            void qc.invalidateQueries({ queryKey: ['schedules'] });
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['clients'] });
            void qc.invalidateQueries({ queryKey: ['client'] });
          }}
        />
      )}

      {editingRulePropertyId && (
        <PropertyEditModal
          propertyId={editingRulePropertyId}
          confirmScheduleChanges
          onClose={() => setEditingRulePropertyId(null)}
          onSaved={() => {
            setEditingRulePropertyId(null);
            void qc.invalidateQueries({ queryKey: ['schedules'] });
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['clients'] });
            void qc.invalidateQueries({ queryKey: ['client'] });
            void qc.invalidateQueries({ queryKey: ['active-properties'] });
            void qc.invalidateQueries({ queryKey: ['property-detail'] });
          }}
        />
      )}
    </div>
  );
}

// ============================================================
// SHARED DAY ROUTE BOARD (TODAY & SELECTED WEEKDAY)
// ============================================================

interface HouseStopGroup {
  propertyId: string;
  primary: RouteJobItem;
  jobs: RouteJobItem[];
  totalCents: number;
  unpaidJobs: RouteJobItem[];
  scheduledJobs: RouteJobItem[];
  lawnCareJobs: RouteJobItem[];
  oneOffJobs: RouteJobItem[];
  allCompleted: boolean;
  allPaid: boolean;
  allCancelledOrSkipped: boolean;
}

function groupJobsByHouse(items: RouteJobItem[]): HouseStopGroup[] {
  const map = new Map<string, RouteJobItem[]>();
  const order: string[] = [];
  for (const job of items) {
    let list = map.get(job.property_id);
    if (!list) {
      list = [];
      map.set(job.property_id, list);
      order.push(job.property_id);
    }
    list.push(job);
  }

  return order.map((propertyId) => {
    const raw = map.get(propertyId)!;
    // Show Recurring Lawn Care first, then One-Off Jobs
    const jobs = [...raw].sort((a, b) => {
      const aOneOff = a.schedule_id ? 0 : 1;
      const bOneOff = b.schedule_id ? 0 : 1;
      if (aOneOff !== bOneOff) return aOneOff - bOneOff;
      return a.route_order - b.route_order;
    });
    const billableJobs = jobs.filter((j) => j.status !== 'cancelled' && j.status !== 'skipped');
    const totalCents = billableJobs.reduce((acc, j) => acc + j.total_cents, 0);
    const scheduledJobs = jobs.filter((j) => j.status === 'scheduled');
    const unpaidJobs = billableJobs.filter((j) => j.payment_state !== 'paid');
    const lawnCareJobs = jobs.filter((j) => Boolean(j.schedule_id));
    const oneOffJobs = jobs.filter((j) => !j.schedule_id);
    const allCompleted =
      billableJobs.length > 0 && billableJobs.every((j) => j.status === 'completed');
    const allPaid = billableJobs.length > 0 && unpaidJobs.length === 0;
    const allCancelledOrSkipped = billableJobs.length === 0;

    return {
      propertyId,
      primary: jobs[0],
      jobs,
      totalCents,
      unpaidJobs,
      scheduledJobs,
      lawnCareJobs,
      oneOffJobs,
      allCompleted,
      allPaid,
      allCancelledOrSkipped,
    };
  });
}

function DayRouteBoard({ dateISO, isToday }: { dateISO: string; isToday: boolean }) {
  const qc = useQueryClient();
  const { t, locale } = useI18n();
  const [showRainModal, setShowRainModal] = useState(false);
  const [undoRainBatch, setUndoRainBatch] = useState<RainPushBatch | null>(null);
  const [showOneOffModal, setShowOneOffModal] = useState(false);
  const [reschedulingJob, setReschedulingJob] = useState<RouteJobItem | null>(null);
  const [quickPayJob, setQuickPayJob] = useState<RouteJobItem | null>(null);
  const [quickPayHouse, setQuickPayHouse] = useState<HouseStopGroup | null>(null);
  const [addOnsJob, setAddOnsJob] = useState<RouteJobItem | null>(null);
  const [photosJob, setPhotosJob] = useState<RouteJobItem | null>(null);
  const [editingPropertyId, setEditingPropertyId] = useState<string | null>(null);
  const [draggedPropId, setDraggedPropId] = useState<string | null>(null);
  const [copiedGateId, setCopiedGateId] = useState<string | null>(null);
  const [receiptToastId, setReceiptToastId] = useState<string | null>(null);

  // Battery-safe on-demand "Near Me" pull-to-top state (only updates on user tap!)
  const [locatingNearest, setLocatingNearest] = useState(false);
  const [nearestPropId, setNearestPropId] = useState<string | null>(null);
  const [distancesByProp, setDistancesByProp] = useState<Record<string, number>>({});
  const [nearMeHint, setNearMeHint] = useState<string | null>(null);

  const jobsQuery = useQuery({
    queryKey: ['jobs', dateISO, dateISO],
    queryFn: () => api.listJobs(dateISO, dateISO),
  });

  const rainPushesQuery = useQuery({
    queryKey: ['rain-pushes'],
    queryFn: api.listActiveRainPushes,
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: JobStatus }) =>
      api.updateJobStatus(id, { status }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      void qc.invalidateQueries({ queryKey: ['ledger'] });
    },
  });

  const completeAllHouseMutation = useMutation({
    mutationFn: async (jobs: RouteJobItem[]) => {
      for (const j of jobs) {
        if (j.status === 'scheduled') {
          await api.updateJobStatus(j.id, { status: 'completed' });
        }
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      void qc.invalidateQueries({ queryKey: ['ledger'] });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: string[]) => api.reorderRoute(dateISO, orderedIds),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  const rawItems = jobsQuery.data?.items ?? [];
  const rawHouses = groupJobsByHouse(rawItems);

  // If user tapped "Near Me", elevate the closest house (all its tasks) to the top without mutating saved route order
  const houses =
    nearestPropId && rawHouses.some((h) => h.propertyId === nearestPropId)
      ? [
          ...rawHouses.filter((h) => h.propertyId === nearestPropId),
          ...rawHouses.filter((h) => h.propertyId !== nearestPropId),
        ]
      : rawHouses;

  const scheduledStops = rawItems.filter((j) => j.status === 'scheduled');
  const completedHouseCount = rawHouses.filter((h) => h.allCompleted).length;
  const remainingScheduled = scheduledStops.length;
  const totalDayCents = rawHouses.reduce((acc, h) => acc + h.totalCents, 0);
  const progressPct =
    rawHouses.length > 0 ? Math.round((completedHouseCount / rawHouses.length) * 100) : 0;

  const relevantBatches = (rainPushesQuery.data?.items ?? []).filter(
    (b) => b.from_date === dateISO || b.to_date === dateISO || isToday,
  );

  // One-shot battery-friendly proximity pull-to-top by house.
  // Automatically resolves & saves missing house GPS coordinates from their addresses on first tap!
  async function handleNearMeRefresh() {
    setNearMeHint(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setNearMeHint(t('route.locationDeniedHint'));
      return;
    }
    if (rawHouses.length === 0) return;

    setLocatingNearest(true);

    // 1. If any house on today's route is missing saved lat/lng, resolve from its address & persist once.
    const resolvedMap: Record<string, { lat: number; lng: number }> = {};
    const missingPropIds = rawHouses
      .filter((h) => h.primary.lat == null || h.primary.lng == null)
      .map((h) => h.propertyId);

    if (missingPropIds.length > 0) {
      try {
        const backfill = await api.backfillPropertyCoords(missingPropIds);
        Object.assign(resolvedMap, backfill.resolved);
        if (backfill.resolved_count > 0) {
          void qc.invalidateQueries({ queryKey: ['jobs'] });
        }
      } catch {
        // Continue with any coordinates we already have
      }
    }

    const candidates = rawHouses
      .map((h) => {
        const lat = h.primary.lat ?? resolvedMap[h.propertyId]?.lat ?? null;
        const lng = h.primary.lng ?? resolvedMap[h.propertyId]?.lng ?? null;
        return { house: h, lat, lng };
      })
      .filter((c): c is { house: HouseStopGroup; lat: number; lng: number } => c.lat != null && c.lng != null);

    if (candidates.length === 0) {
      setLocatingNearest(false);
      setNearMeHint(t('route.noCoordsHint'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const uLat = pos.coords.latitude;
        const uLng = pos.coords.longitude;
        const distMap: Record<string, number> = {};
        let bestPropId: string | null = null;
        let bestDist = Infinity;

        for (const c of candidates) {
          const miles = haversineMiles(uLat, uLng, c.lat, c.lng);
          distMap[c.house.propertyId] = miles;
          const weight = c.house.scheduledJobs.length > 0 ? miles : miles + 1000;
          if (weight < bestDist) {
            bestDist = weight;
            bestPropId = c.house.propertyId;
          }
        }
        setDistancesByProp(distMap);
        setNearestPropId(bestPropId);
        setLocatingNearest(false);
      },
      () => {
        setLocatingNearest(false);
        setNearMeHint(t('route.locationDeniedHint'));
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 10000 },
    );
  }

  function moveHouseOrder(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= rawHouses.length) return;
    const next = [...rawHouses];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setNearestPropId(null);
    reorderMutation.mutate(next.flatMap((h) => h.jobs.map((j) => j.id)));
  }

  function handleDropHouse(targetPropId: string) {
    if (!draggedPropId || draggedPropId === targetPropId) return;
    const fromIdx = rawHouses.findIndex((h) => h.propertyId === draggedPropId);
    const toIdx = rawHouses.findIndex((h) => h.propertyId === targetPropId);
    setDraggedPropId(null);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...rawHouses];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setNearestPropId(null);
    reorderMutation.mutate(next.flatMap((h) => h.jobs.map((j) => j.id)));
  }

  async function copyGateCode(propId: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedGateId(propId);
      setTimeout(() => setCopiedGateId((prev) => (prev === propId ? null : prev)), 1500);
    } catch {
      // Ignore
    }
  }

  async function handleShareHouseReceipt(house: HouseStopGroup) {
    const p = house.primary;
    const lines = house.jobs
      .filter((j) => j.status !== 'cancelled' && j.status !== 'skipped')
      .map((j) => {
        const label = j.schedule_id
          ? j.schedule_title || t('jobType.lawnCare')
          : j.primary_description || t('jobType.oneOff');
        return `• ${label}: ${formatCents(j.total_cents)}`;
      })
      .join('\n');
    const paidText = house.allPaid
      ? locale === 'es'
        ? 'PAGADO'
        : 'PAID'
      : `${locale === 'es' ? 'Saldo' : 'Balance Due'}: ${formatCents(
          house.unpaidJobs.reduce((acc, j) => acc + (j.balance_due_cents || j.total_cents), 0),
        )}`;
    const text =
      locale === 'es'
        ? `Recibo de servicio — ${p.scheduled_date.slice(0, 10)}\nCliente: ${p.client_name}\nDirección: ${p.address_line1}, ${p.city}\n${lines}\nTotal: ${formatCents(house.totalCents)}\nEstado: ${paidText}`
        : `Service Receipt — ${p.scheduled_date.slice(0, 10)}\nClient: ${p.client_name}\nProperty: ${p.address_line1}, ${p.city}\n${lines}\nTotal: ${formatCents(house.totalCents)}\nStatus: ${paidText}`;
    try {
      await shareTextSummary('TurfLedger Receipt', text);
      setReceiptToastId(house.propertyId);
      setTimeout(
        () => setReceiptToastId((prev) => (prev === house.propertyId ? null : prev)),
        1800,
      );
    } catch {
      // Dismissed
    }
  }

  const jobStatusBadge = (status: JobStatus) => {
    switch (status) {
      case 'completed':
        return { label: t('route.statusCompleted'), cls: 'bg-emerald-100 text-emerald-900' };
      case 'skipped':
        return { label: t('route.statusSkipped'), cls: 'bg-amber-100 text-amber-900' };
      case 'cancelled':
        return { label: t('route.statusCancelled'), cls: 'bg-red-100 text-red-900' };
      case 'rescheduled':
        return { label: t('route.statusRescheduled'), cls: 'bg-sky-100 text-sky-900' };
      default:
        return { label: t('route.statusScheduled'), cls: 'bg-slate-100 text-slate-800' };
    }
  };

  const cadenceShortFor = (job: RouteJobItem) =>
    job.recurrence_kind === 'biweekly'
      ? t('sched.biweekly').split(' ')[0]
      : job.recurrence_kind === 'monthly'
        ? t('sched.monthly')
        : t('sched.weekly');

  return (
    <div className="space-y-4">
      {/* Recent Rain Push Undo Banner */}
      {relevantBatches.length > 0 && (
        <div className="rounded-2xl bg-sky-50 border border-sky-300 px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-bold text-sky-950 uppercase tracking-wide flex items-center gap-1.5">
              <CloudRain className="h-4 w-4 text-sky-700" />
              {t('route.undoRainPushBanner')}
            </div>
            <p className="text-xs text-sky-900 mt-0.5 truncate">
              {relevantBatches[0].from_date} → {relevantBatches[0].to_date} ·{' '}
              <strong>{relevantBatches[0].houses.length}</strong> {t('route.housesAffected')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setUndoRainBatch(relevantBatches[0])}
            className="h-10 px-3 rounded-xl bg-white hover:bg-sky-100 border border-sky-400 text-sky-950 text-xs font-bold flex items-center gap-1.5 shrink-0"
          >
            <Undo2 className="h-3.5 w-3.5" />
            {t('route.undoRainPushBtn')}
          </button>
        </div>
      )}

      {/* Daily Summary + Near Me + One-Off + Rain Push CTAs */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#0f1f17]">
              {isToday ? t('route.todayTitle') : formatFullDay(dateISO, locale)}
            </h2>
            <p className="text-xs text-slate-500">
              {isToday ? `${formatFullDay(dateISO, locale)} · ` : ''}
              {completedHouseCount}/{rawHouses.length} {t('route.completedCount')} ·{' '}
              {remainingScheduled} {t('route.remainingCount')}
            </p>
          </div>
          <div className="text-right">
            <div className="text-lg font-bold text-[#14532d]">{formatCents(totalDayCents)}</div>
            <div className="text-[11px] text-slate-500">
              {rawHouses.length}{' '}
              {rawHouses.length === 1 ? t('house.houseSingular') : t('house.housesWord')}
            </div>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full bg-[#15803d] transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={locatingNearest || rawHouses.length === 0}
            onClick={handleNearMeRefresh}
            className="h-11 px-3.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-[#14532d] text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
            title="One-shot GPS check (battery-safe)"
          >
            <LocateFixed className="h-4 w-4" />
            {locatingNearest ? t('route.locatingNearest') : t('route.nearMeBtn')}
          </button>

          <button
            type="button"
            onClick={() => setShowOneOffModal(true)}
            className="flex-1 min-w-[125px] h-11 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <Plus className="h-4 w-4" />
            {t('route.oneOffJob')}
          </button>

          {remainingScheduled > 0 && (
            <button
              type="button"
              onClick={() => setShowRainModal(true)}
              className="flex-1 min-w-[125px] h-11 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-950 text-sm font-semibold flex items-center justify-center gap-1.5"
            >
              <CloudRain className="h-4 w-4 text-sky-700" />
              {t('route.rainPush')} ({remainingScheduled})
            </button>
          )}
        </div>

        {nearestPropId && (
          <div className="flex items-center justify-between rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-950">
            <span className="font-semibold flex items-center gap-1.5">
              <LocateFixed className="h-3.5 w-3.5 text-emerald-700" />
              {t('route.nearestBanner')}
            </span>
            <button
              type="button"
              onClick={() => {
                setNearestPropId(null);
                setDistancesByProp({});
              }}
              className="font-bold text-[#14532d] hover:underline"
            >
              {t('route.resetOrder')}
            </button>
          </div>
        )}

        {nearMeHint && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
            {nearMeHint}
          </p>
        )}
      </div>

      {/* ONE CARD PER HOUSE */}
      {jobsQuery.isLoading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 text-sm text-slate-500">
          {t('route.loading')}
        </div>
      ) : houses.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2">
          <p className="font-semibold text-slate-800">{t('route.emptyDayTitle')}</p>
          <p className="text-sm text-slate-500">{t('route.emptyDayBody')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {houses.map((house, idx) => {
            const p = house.primary;
            const fullAddress = [
              p.address_line1,
              p.address_line2,
              `${p.city}, ${p.state} ${p.postal_code}`,
            ]
              .filter(Boolean)
              .join(', ');
            const isMultiTask = house.jobs.length > 1;
            const onlyJob = house.jobs[0];
            const distMiles = distancesByProp[house.propertyId];
            const isPinnedNearest = house.propertyId === nearestPropId;
            const totalExtras = house.jobs.reduce(
              (acc, j) => acc + Math.max((j.line_item_count ?? 1) - 1, 0),
              0,
            );
            const isPureOneOffHouse = house.lawnCareJobs.length === 0 && house.oneOffJobs.length > 0;

            return (
              <div
                key={house.propertyId}
                draggable
                onDragStart={() => setDraggedPropId(house.propertyId)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDropHouse(house.propertyId)}
                className={`rounded-2xl border border-l-4 p-4 space-y-3 transition ${
                  isPureOneOffHouse ? 'border-l-violet-600' : 'border-l-[#15803d]'
                } ${
                  isPinnedNearest
                    ? 'bg-white border-2 border-emerald-500 shadow-sm'
                    : house.allCompleted
                      ? 'bg-emerald-50/40 border-emerald-200'
                      : house.allCancelledOrSkipped
                        ? 'bg-slate-50 border-slate-200 opacity-75'
                        : 'bg-white border-slate-200 shadow-xs'
                }`}
              >
                {/* Top Summary Badges for This House */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {house.lawnCareJobs.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-900">
                      <Repeat className="h-3 w-3" />
                      {t('jobType.lawnCare')} · {cadenceShortFor(house.lawnCareJobs[0])}
                    </span>
                  )}

                  {house.oneOffJobs.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 border border-violet-300 px-2.5 py-0.5 text-[11px] font-bold text-violet-900">
                      <Sparkles className="h-3 w-3" />
                      {house.oneOffJobs.length === 1 && !isMultiTask
                        ? t('jobType.oneOff')
                        : `${house.oneOffJobs.length} ${
                            house.oneOffJobs.length === 1
                              ? t('house.oneOffCountSingular')
                              : t('house.oneOffCountPlural')
                          }`}
                    </span>
                  )}

                  {totalExtras > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2.5 py-0.5 text-[11px] font-bold text-amber-950">
                      <Receipt className="h-3 w-3" />+{totalExtras}{' '}
                      {totalExtras === 1 ? t('jobType.extraSingular') : t('jobType.extraPlural')}
                    </span>
                  )}

                  {!isMultiTask && isPureOneOffHouse && onlyJob.primary_description && (
                    <span className="text-xs font-semibold text-violet-900 truncate">
                      — {onlyJob.primary_description}
                    </span>
                  )}
                </div>

                {/* Single Red Dog / Hazard Warning Banner for This House */}
                {(p.has_dog_warning || p.hazard_notes) && !house.allCompleted && (
                  <div className="rounded-xl bg-red-50 border-2 border-red-300 px-3.5 py-2.5 flex items-start gap-2.5 text-red-950">
                    <AlertTriangle className="h-5 w-5 text-red-700 shrink-0 mt-0.5" />
                    <div className="text-sm leading-snug">
                      <span className="font-bold uppercase tracking-wide text-red-800">
                        {p.has_dog_warning ? t('crm.dogHazardTitle') : t('crm.hazardTitle')}
                      </span>
                      {p.hazard_notes && <p className="mt-0.5">{p.hazard_notes}</p>}
                    </div>
                  </div>
                )}

                {/* House Header + Combined Total + Whole-House Reorder */}
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="flex flex-col items-center gap-0.5 shrink-0 pt-0.5">
                      <span className="h-7 w-7 rounded-lg bg-[#14532d] text-white text-xs font-bold flex items-center justify-center">
                        #{idx + 1}
                      </span>
                      <GripVertical className="h-3.5 w-3.5 text-slate-400 hidden sm:block cursor-grab" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-base text-[#0f1f17]">{p.client_name}</span>
                        {!isMultiTask && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              jobStatusBadge(onlyJob.status).cls
                            }`}
                          >
                            {jobStatusBadge(onlyJob.status).label}
                          </span>
                        )}
                        {house.allPaid && (
                          <span className="rounded-full bg-emerald-600 text-white px-2 py-0.5 text-[11px] font-bold">
                            {isMultiTask ? t('house.allPaid') : t('route.paidBadge')} ✓
                          </span>
                        )}
                        {distMiles !== undefined && (
                          <span className="rounded-full bg-sky-100 text-sky-900 px-2 py-0.5 text-[11px] font-bold">
                            {formatDistance(distMiles)}
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-slate-600">
                        {p.property_label ? `${p.property_label} · ` : ''}
                        {fullAddress}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <div className="text-right mr-1">
                      <div className="text-base font-bold text-[#14532d]">
                        {formatCents(house.totalCents)}
                      </div>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0 || Boolean(nearestPropId)}
                        onClick={() => moveHouseOrder(idx, -1)}
                        className="h-6 w-7 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center disabled:opacity-30"
                        aria-label={t('route.moveUp')}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === houses.length - 1 || Boolean(nearestPropId)}
                        onClick={() => moveHouseOrder(idx, 1)}
                        className="h-6 w-7 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center disabled:opacity-30"
                        aria-label={t('route.moveDown')}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Shared House Gate Code, Service Notes & Contact/Nav Bar */}
                {(p.gate_code || p.service_notes) && (
                  <div className="space-y-1.5">
                    {p.gate_code && (
                      <button
                        type="button"
                        onClick={() => void copyGateCode(house.propertyId, p.gate_code!)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 px-3 py-1 text-xs font-mono font-bold text-slate-900"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-slate-700" />
                        {t('crm.gatePrefix')}: {p.gate_code}
                        {copiedGateId === house.propertyId ? (
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="h-3 w-3 text-slate-500" />
                        )}
                      </button>
                    )}
                    {p.service_notes && (
                      <p className="text-xs sm:text-sm text-slate-700 bg-slate-50 rounded-xl px-3 py-2 border border-slate-200">
                        {p.service_notes}
                      </p>
                    )}
                  </div>
                )}

                {/* Shared House Navigation / Call / SMS */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openMapsNavigation(fullAddress, p.lat, p.lng)}
                    className="h-9 px-3 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#14532d] text-xs font-semibold flex items-center gap-1"
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    {t('crm.navigate')}
                  </button>
                  {p.client_phone && (
                    <>
                      <button
                        type="button"
                        onClick={() => openPhoneCall(p.client_phone!)}
                        className="h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[#14532d] flex items-center"
                        aria-label={t('crm.callClient')}
                      >
                        <Phone className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openSMS(p.client_phone!)}
                        className="h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[#14532d] flex items-center"
                        aria-label={t('crm.textSms')}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingPropertyId(house.propertyId)}
                    className="h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 flex items-center gap-1"
                  >
                    <Pencil className="h-3.5 w-3.5 text-slate-500" />
                    {t('route.editPropertyBtn')}
                  </button>
                  {!isMultiTask && (
                    <>
                      <button
                        type="button"
                        onClick={() => setPhotosJob(onlyJob)}
                        className={`h-9 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1 ${
                          (onlyJob.photo_count ?? 0) > 0
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                        }`}
                      >
                        <Camera className="h-3.5 w-3.5 text-[#14532d]" />
                        {t('media.photosBtn')}
                        {(onlyJob.photo_count ?? 0) > 0 && (
                          <span className="rounded-full bg-[#14532d] text-white px-1.5 text-[10px] font-bold">
                            {onlyJob.photo_count}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddOnsJob(onlyJob)}
                        className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 flex items-center gap-1"
                      >
                        <Receipt className="h-3.5 w-3.5 text-emerald-700" />
                        {t('route.addOnsBtn')}
                      </button>
                      {onlyJob.status === 'scheduled' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setReschedulingJob(onlyJob)}
                            className="h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-sky-50 text-xs font-semibold text-slate-700 flex items-center gap-1"
                          >
                            <CalendarClock className="h-3.5 w-3.5 text-sky-700" />
                            {t('route.rescheduleBtn')}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              statusMutation.mutate({ id: onlyJob.id, status: 'skipped' })
                            }
                            className="h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-amber-50 text-xs font-semibold text-slate-700 flex items-center gap-1"
                          >
                            <SkipForward className="h-3.5 w-3.5 text-amber-700" />
                            {t('route.skipBtn')}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              statusMutation.mutate({ id: onlyJob.id, status: 'cancelled' })
                            }
                            className="h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-red-50 text-xs font-semibold text-slate-700 flex items-center gap-1"
                          >
                            <XCircle className="h-3.5 w-3.5 text-red-700" />
                            {t('route.cancelBtn')}
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>

                {/* MULTI-TASK BREAKDOWN: Individual controls per Lawn Care / One-Off Job */}
                {isMultiTask && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 divide-y divide-slate-200 overflow-hidden">
                    <div className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500 bg-slate-100/80">
                      {t('house.tasksAtHouse')} ({house.jobs.length})
                    </div>
                    {house.jobs.map((task) => {
                      const isTaskOneOff = !task.schedule_id;
                      const taskBadge = jobStatusBadge(task.status);
                      const isTaskPaid = task.payment_state === 'paid';
                      const taskExtras = Math.max((task.line_item_count ?? 1) - 1, 0);
                      const taskTitle = isTaskOneOff
                        ? task.primary_description || t('jobType.oneOff')
                        : task.schedule_title || `${t('jobType.lawnCare')} · ${cadenceShortFor(task)}`;

                      return (
                        <div key={task.id} className="p-3 bg-white space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                    isTaskOneOff
                                      ? 'bg-violet-100 text-violet-900'
                                      : 'bg-emerald-50 text-emerald-900'
                                  }`}
                                >
                                  {isTaskOneOff ? (
                                    <Sparkles className="h-2.5 w-2.5" />
                                  ) : (
                                    <Repeat className="h-2.5 w-2.5" />
                                  )}
                                  {isTaskOneOff ? t('jobType.oneOff') : t('jobType.lawnCare')}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${taskBadge.cls}`}
                                >
                                  {taskBadge.label}
                                </span>
                                {isTaskPaid && (
                                  <span className="rounded-full bg-emerald-600 text-white px-2 py-0.5 text-[10px] font-bold">
                                    {t('route.paidBadge')} ✓
                                  </span>
                                )}
                                {taskExtras > 0 && (
                                  <span className="rounded-full bg-amber-100 text-amber-950 px-1.5 py-0.5 text-[10px] font-bold">
                                    +{taskExtras}
                                  </span>
                                )}
                              </div>
                              <div className="text-sm font-semibold text-slate-900 truncate">
                                {taskTitle}
                              </div>
                            </div>
                            <div className="text-sm font-bold text-[#14532d] shrink-0">
                              {formatCents(task.total_cents)}
                            </div>
                          </div>

                          {/* Individual Task Actions: Complete, Paid, Move Day, Add-Ons, Skip/Cancel */}
                          <div className="flex flex-wrap gap-1.5">
                            {task.status === 'scheduled' ? (
                              <button
                                type="button"
                                disabled={statusMutation.isPending}
                                onClick={() =>
                                  statusMutation.mutate({ id: task.id, status: 'completed' })
                                }
                                className="h-8 px-2.5 rounded-lg bg-[#15803d] hover:bg-[#166534] text-white text-xs font-semibold flex items-center gap-1"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {t('route.completeBtn')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={statusMutation.isPending || isTaskPaid}
                                onClick={() =>
                                  statusMutation.mutate({ id: task.id, status: 'scheduled' })
                                }
                                className="h-8 px-2.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
                              >
                                <RotateCcw className="h-3 w-3" />
                                {t('route.reopenBtn')}
                              </button>
                            )}

                            {!isTaskPaid &&
                              task.status !== 'cancelled' &&
                              task.status !== 'skipped' && (
                                <button
                                  type="button"
                                  onClick={() => setQuickPayJob(task)}
                                  className="h-8 px-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold flex items-center gap-1"
                                >
                                  <DollarSign className="h-3.5 w-3.5" />
                                  {t('route.paidBtn')}
                                </button>
                              )}

                            {task.status === 'scheduled' && (
                              <button
                                type="button"
                                onClick={() => setReschedulingJob(task)}
                                className="h-8 px-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-semibold flex items-center gap-1"
                              >
                                <CalendarClock className="h-3.5 w-3.5" />
                                {t('route.rescheduleBtn')}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setPhotosJob(task)}
                              className={`h-8 px-2 rounded-lg border text-xs font-semibold flex items-center gap-1 ${
                                (task.photo_count ?? 0) > 0
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                  : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                              }`}
                            >
                              <Camera className="h-3 w-3 text-[#14532d]" />
                              {t('media.photosBtn')}
                              {(task.photo_count ?? 0) > 0 && (
                                <span className="rounded-full bg-[#14532d] text-white px-1 text-[10px] font-bold">
                                  {task.photo_count}
                                </span>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => setAddOnsJob(task)}
                              className="h-8 px-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1"
                            >
                              <Receipt className="h-3 w-3 text-emerald-700" />
                              {t('route.addOnsBtn')}
                            </button>

                            {task.status === 'scheduled' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    statusMutation.mutate({ id: task.id, status: 'skipped' })
                                  }
                                  className="h-8 px-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-amber-50 text-slate-600 text-xs font-semibold"
                                  title={t('route.skipBtn')}
                                >
                                  <SkipForward className="h-3.5 w-3.5 text-amber-700" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    statusMutation.mutate({ id: task.id, status: 'cancelled' })
                                  }
                                  className="h-8 px-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-red-50 text-slate-600 text-xs font-semibold"
                                  title={t('route.cancelBtn')}
                                >
                                  <XCircle className="h-3.5 w-3.5 text-red-700" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* PRIMARY 2-BUTTON ACTION STRIP FOR THIS HOUSE: COMPLETE (ALL) + PAID (ALL) */}
                {!isMultiTask ? (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {onlyJob.status === 'scheduled' ? (
                      <button
                        type="button"
                        disabled={statusMutation.isPending}
                        onClick={() =>
                          statusMutation.mutate({ id: onlyJob.id, status: 'completed' })
                        }
                        className="h-12 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white text-sm font-bold flex items-center justify-center gap-1.5 shadow-xs"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        {t('route.completeBtn')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={statusMutation.isPending || house.allPaid}
                        title={house.allPaid ? t('route.paidReopenHint') : undefined}
                        onClick={() =>
                          statusMutation.mutate({ id: onlyJob.id, status: 'scheduled' })
                        }
                        className="h-12 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <RotateCcw className="h-4 w-4" />
                        {t('route.reopenBtn')}
                      </button>
                    )}

                    {house.allPaid ? (
                      <button
                        type="button"
                        onClick={() => void handleShareHouseReceipt(house)}
                        className="h-12 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-[#14532d] text-sm font-bold flex items-center justify-center gap-1.5"
                      >
                        <Share2 className="h-4 w-4" />
                        {receiptToastId === house.propertyId
                          ? t('route.receiptCopied')
                          : t('route.shareReceiptBtn')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={house.allCancelledOrSkipped}
                        onClick={() => setQuickPayJob(onlyJob)}
                        className="h-12 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-bold flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-40"
                      >
                        <DollarSign className="h-4 w-4" />
                        {t('route.paidBtn')}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {house.scheduledJobs.length > 0 ? (
                      <button
                        type="button"
                        disabled={completeAllHouseMutation.isPending}
                        onClick={() => completeAllHouseMutation.mutate(house.scheduledJobs)}
                        className="h-12 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white text-sm font-bold flex items-center justify-center gap-1.5 shadow-xs"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        {t('house.completeAll')} ({house.scheduledJobs.length})
                      </button>
                    ) : (
                      <div className="h-12 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center justify-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4" />
                        {t('route.statusCompleted')}
                      </div>
                    )}

                    {house.allPaid ? (
                      <button
                        type="button"
                        onClick={() => void handleShareHouseReceipt(house)}
                        className="h-12 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-[#14532d] text-sm font-bold flex items-center justify-center gap-1.5"
                      >
                        <Share2 className="h-4 w-4" />
                        {receiptToastId === house.propertyId
                          ? t('route.receiptCopied')
                          : t('route.shareReceiptBtn')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={house.unpaidJobs.length === 0}
                        onClick={() => setQuickPayHouse(house)}
                        className="h-12 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-bold flex items-center justify-center gap-1.5 shadow-xs disabled:opacity-40"
                      >
                        <DollarSign className="h-4 w-4" />
                        {t('house.payAll')} (
                        {formatCents(
                          house.unpaidJobs.reduce(
                            (acc, j) => acc + (j.balance_due_cents || j.total_cents),
                            0,
                          ),
                        )}
                        )
                      </button>
                    )}
                  </div>
                )}

                {house.allPaid && (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 px-0.5 flex-wrap">
                    <span>{t('route.paidReopenHint')}</span>
                    <button
                      type="button"
                      onClick={() => {
                        window.history.pushState(null, '', `/ledger?client=${p.client_id}`);
                        window.dispatchEvent(new PopStateEvent('popstate'));
                      }}
                      className="font-semibold text-[#15803d] hover:underline shrink-0"
                    >
                      {t('route.openInLedgerBtn')}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showRainModal && (
        <RainPushModal
          fromDate={dateISO}
          affectedJobs={scheduledStops}
          onClose={() => setShowRainModal(false)}
          onPushed={() => {
            setShowRainModal(false);
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['rain-pushes'] });
          }}
        />
      )}

      {undoRainBatch && (
        <UndoRainPushModal
          batch={undoRainBatch}
          onClose={() => setUndoRainBatch(null)}
          onReverted={() => {
            setUndoRainBatch(null);
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['rain-pushes'] });
          }}
        />
      )}

      {quickPayJob && (
        <QuickPayJobModal
          job={quickPayJob}
          onClose={() => setQuickPayJob(null)}
          onPaid={() => {
            setQuickPayJob(null);
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['ledger'] });
          }}
        />
      )}

      {quickPayHouse && (
        <QuickPayHouseModal
          house={quickPayHouse}
          onClose={() => setQuickPayHouse(null)}
          onPaid={() => {
            setQuickPayHouse(null);
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['ledger'] });
          }}
        />
      )}

      {addOnsJob && (
        <JobAddOnsModal
          job={addOnsJob}
          onClose={() => setAddOnsJob(null)}
          onUpdated={() => {
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['ledger'] });
          }}
        />
      )}

      {showOneOffModal && (
        <OneOffJobModal
          defaultDate={dateISO}
          onClose={() => setShowOneOffModal(false)}
          onCreated={() => {
            setShowOneOffModal(false);
            void qc.invalidateQueries({ queryKey: ['jobs'] });
          }}
        />
      )}

      {reschedulingJob && (
        <RescheduleJobModal
          job={reschedulingJob}
          onClose={() => setReschedulingJob(null)}
          onMoved={() => {
            setReschedulingJob(null);
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['schedules'] });
            void qc.invalidateQueries({ queryKey: ['clients'] });
            void qc.invalidateQueries({ queryKey: ['client'] });
            void qc.invalidateQueries({ queryKey: ['active-properties'] });
            void qc.invalidateQueries({ queryKey: ['property-detail'] });
          }}
        />
      )}

      {editingPropertyId && (
        <PropertyEditModal
          propertyId={editingPropertyId}
          confirmScheduleChanges
          onClose={() => setEditingPropertyId(null)}
          onSaved={() => {
            setEditingPropertyId(null);
            void qc.invalidateQueries({ queryKey: ['jobs'] });
            void qc.invalidateQueries({ queryKey: ['schedules'] });
            void qc.invalidateQueries({ queryKey: ['clients'] });
            void qc.invalidateQueries({ queryKey: ['client'] });
            void qc.invalidateQueries({ queryKey: ['active-properties'] });
            void qc.invalidateQueries({ queryKey: ['property-detail'] });
          }}
        />
      )}

      {photosJob && (
        <MediaModal
          title={t('media.jobPhotosTitle')}
          subtitle={`${photosJob.client_name} · ${photosJob.address_line1}`}
          jobId={photosJob.id}
          defaultCategory={photosJob.status === 'completed' ? 'after' : 'before'}
          onClose={() => setPhotosJob(null)}
          onChanged={() => {
            void qc.invalidateQueries({ queryKey: ['jobs'] });
          }}
        />
      )}
    </div>
  );
}

// ============================================================
// MODALS (RAIN PUSH PREVIEW, UNDO RAIN PUSH, QUICK PAY, ADD-ONS)
// ============================================================

function CollapsibleHousesList({
  houses,
}: {
  houses: Array<{ id: string; clientName: string; address: string }>;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-slate-800 hover:bg-slate-100"
      >
        <span>
          {expanded ? t('route.hideAffectedHouses') : t('route.viewAffectedHouses')} ({houses.length})
        </span>
        {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>
      {expanded && (
        <ul className="border-t border-slate-200 divide-y divide-slate-200 max-h-44 overflow-y-auto bg-white">
          {houses.map((h) => (
            <li key={h.id} className="px-3.5 py-2 text-xs">
              <div className="font-semibold text-slate-900">{h.clientName}</div>
              <div className="text-slate-500">{h.address}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RainPushModal({
  fromDate,
  affectedJobs,
  onClose,
  onPushed,
}: {
  fromDate: string;
  affectedJobs: RouteJobItem[];
  onClose: () => void;
  onPushed: () => void;
}) {
  const { t } = useI18n();
  const todayISO = toISODateLocal(new Date());
  const [toDate, setToDate] = useState(() =>
    addDaysLocal(fromDate >= todayISO ? fromDate : todayISO, 1),
  );
  const [note, setNote] = useState(t('route.reasonDefault'));
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const rainPastBlocked = isPastDateBlocked({
    value: toDate,
    pastUnlocked: false,
    pastRiskAccepted: false,
  });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (rainPastBlocked) return;
    setErr(null);
    setSaving(true);
    try {
      await api.rainPush({ from_date: fromDate, to_date: toDate, note });
      onPushed();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <RouteModalShell
      title={`${t('route.rainModalTitle')} (${affectedJobs.length})`}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-slate-600 leading-relaxed">{t('route.rainModalDesc')}</p>
        <CollapsibleHousesList
          houses={affectedJobs.map((j) => ({
            id: j.id,
            clientName: j.client_name,
            address: `${j.address_line1}, ${j.city}`,
          }))}
        />
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <GuardedDateInput
          label={t('route.moveRemainingTo')}
          value={toDate}
          onChange={setToDate}
          allowPastToggle={false}
          pastUnlocked={false}
          pastRiskAccepted={false}
        />
        <div>
          <label className="block text-sm font-semibold mb-1">{t('route.reasonLabel')}</label>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        <button
          type="submit"
          disabled={saving || rainPastBlocked}
          className="w-full h-12 rounded-xl bg-sky-700 hover:bg-sky-800 text-white font-semibold disabled:opacity-60"
        >
          {saving ? t('common.saving') : `${t('route.pushStopsBtn')} (${affectedJobs.length})`}
        </button>
      </form>
    </RouteModalShell>
  );
}

function UndoRainPushModal({
  batch,
  onClose,
  onReverted,
}: {
  batch: RainPushBatch;
  onClose: () => void;
  onReverted: () => void;
}) {
  const { t } = useI18n();
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleConfirm() {
    setErr(null);
    setSaving(true);
    try {
      await api.revertRainPush(batch.id);
      onReverted();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <RouteModalShell title={t('route.undoRainModalTitle')} onClose={onClose}>
      <div className="space-y-4">
        <div className="rounded-xl bg-amber-50 border border-amber-300 p-3.5 text-sm text-amber-950 font-medium">
          {t('route.undoRainWarning')}
          <div className="mt-1 text-xs font-bold">
            {batch.to_date} → {batch.from_date} · {batch.houses.length} {t('route.housesAffected')}
          </div>
        </div>
        <CollapsibleHousesList
          houses={batch.houses.map((h) => ({
            id: h.job_id,
            clientName: h.client_name,
            address: h.address,
          }))}
        />
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleConfirm()}
          className="w-full h-12 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold disabled:opacity-60"
        >
          {saving ? t('common.saving') : `${t('route.confirmUndoRainBtn')} (${batch.houses.length})`}
        </button>
      </div>
    </RouteModalShell>
  );
}

function guessPaymentMethod(billingNotes?: string | null): PaymentMethod {
  const s = (billingNotes ?? '').toLowerCase();
  if (s.includes('zelle')) return 'zelle';
  if (s.includes('venmo')) return 'venmo';
  if (s.includes('check')) return 'check';
  if (s.includes('card')) return 'card';
  return 'cash';
}

function QuickPayHouseModal({
  house,
  onClose,
  onPaid,
}: {
  house: HouseStopGroup;
  onClose: () => void;
  onPaid: () => void;
}) {
  const { t } = useI18n();
  const totalDue = house.unpaidJobs.reduce(
    (acc, j) => acc + (j.balance_due_cents > 0 ? j.balance_due_cents : j.total_cents),
    0,
  );
  const [amountDollars, setAmountDollars] = useState((totalDue / 100).toFixed(2));
  const [method, setMethod] = useState<PaymentMethod>(() =>
    guessPaymentMethod(house.primary.client_billing_notes),
  );
  const [refNum, setRefNum] = useState('');
  const [markAllCompleted, setMarkAllCompleted] = useState(house.scheduledJobs.length > 0);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      const amountCents = dollarsToCents(amountDollars);
      let remaining = amountCents;
      const allocations: Array<{ job_id: string; amount_cents: number }> = [];
      for (const j of house.unpaidJobs) {
        if (remaining <= 0) break;
        const need = j.balance_due_cents > 0 ? j.balance_due_cents : j.total_cents;
        const apply = Math.min(remaining, need);
        if (apply > 0) {
          allocations.push({ job_id: j.id, amount_cents: apply });
          remaining -= apply;
        }
      }
      await api.recordPayment({
        client_id: house.primary.client_id,
        complete_job_ids: markAllCompleted ? house.scheduledJobs.map((j) => j.id) : [],
        amount_cents: amountCents,
        method,
        reference_number: refNum,
        allocations,
        auto_allocate_fifo: remaining > 0,
      });
      onPaid();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <RouteModalShell title={`${t('house.payAll')} — ${house.primary.client_name}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <p className="text-xs text-slate-600">{house.primary.address_line1}</p>
        <ul className="rounded-xl border border-slate-200 divide-y divide-slate-100 bg-slate-50 text-xs">
          {house.unpaidJobs.map((j) => (
            <li key={j.id} className="px-3 py-2 flex items-center justify-between gap-2">
              <span className="font-medium text-slate-800 truncate">
                {j.schedule_id ? t('jobType.lawnCare') : j.primary_description || t('jobType.oneOff')}
              </span>
              <span className="font-mono font-bold text-[#14532d]">
                {formatCents(j.balance_due_cents > 0 ? j.balance_due_cents : j.total_cents)}
              </span>
            </li>
          ))}
        </ul>
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-semibold mb-1">{t('ledger.amountDollars')}</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={amountDollars}
              onChange={(e) => setAmountDollars(e.target.value)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base font-mono"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">{t('ledger.paymentMethod')}</label>
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
            >
              <option value="cash">{t('ledger.methodCash')}</option>
              <option value="check">{t('ledger.methodCheck')}</option>
              <option value="zelle">{t('ledger.methodZelle')}</option>
              <option value="venmo">{t('ledger.methodVenmo')}</option>
              <option value="card">{t('ledger.methodCard')}</option>
              <option value="other">{t('ledger.methodOther')}</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">{t('ledger.referenceNumber')}</label>
          <input
            value={refNum}
            onChange={(e) => setRefNum(e.target.value)}
            placeholder={t('ledger.referencePlaceholder')}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        {house.scheduledJobs.length > 0 && (
          <label className="flex items-center gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-semibold text-emerald-950">
            <input
              type="checkbox"
              checked={markAllCompleted}
              onChange={(e) => setMarkAllCompleted(e.target.checked)}
              className="h-4 w-4 accent-emerald-700"
            />
            {t('house.markAllCompletedToo')}
          </label>
        )}
        <button
          type="submit"
          disabled={saving}
          className="w-full h-12 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white font-bold disabled:opacity-60"
        >
          {saving ? t('common.saving') : t('ledger.savePaymentBtn')}
        </button>
      </form>
    </RouteModalShell>
  );
}

function QuickPayJobModal({
  job,
  onClose,
  onPaid,
}: {
  job: RouteJobItem;
  onClose: () => void;
  onPaid: () => void;
}) {
  const { t } = useI18n();
  const initialDue = job.balance_due_cents > 0 ? job.balance_due_cents : job.total_cents;
  const [amountDollars, setAmountDollars] = useState((initialDue / 100).toFixed(2));
  const [method, setMethod] = useState<PaymentMethod>(() =>
    guessPaymentMethod(job.client_billing_notes),
  );
  const [refNum, setRefNum] = useState('');
  const [markCompleted, setMarkCompleted] = useState(job.status !== 'completed');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      await api.recordPayment({
        job_id: job.id,
        mark_completed: markCompleted,
        amount_cents: dollarsToCents(amountDollars),
        method,
        reference_number: refNum,
        auto_allocate_fifo: true,
      });
      onPaid();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <RouteModalShell title={`${t('route.quickPayTitle')} — ${job.client_name}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <p className="text-xs text-slate-600">{job.address_line1}</p>
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-semibold mb-1">{t('ledger.amountDollars')}</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={amountDollars}
              onChange={(e) => setAmountDollars(e.target.value)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base font-mono"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">{t('ledger.paymentMethod')}</label>
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
            >
              <option value="cash">{t('ledger.methodCash')}</option>
              <option value="check">{t('ledger.methodCheck')}</option>
              <option value="zelle">{t('ledger.methodZelle')}</option>
              <option value="venmo">{t('ledger.methodVenmo')}</option>
              <option value="card">{t('ledger.methodCard')}</option>
              <option value="other">{t('ledger.methodOther')}</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">{t('ledger.referenceNumber')}</label>
          <input
            value={refNum}
            onChange={(e) => setRefNum(e.target.value)}
            placeholder={t('ledger.referencePlaceholder')}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        {job.status !== 'completed' && (
          <label className="flex items-center gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-sm font-semibold text-emerald-950">
            <input
              type="checkbox"
              checked={markCompleted}
              onChange={(e) => setMarkCompleted(e.target.checked)}
              className="h-4 w-4 accent-emerald-700"
            />
            {t('route.markCompletedToo')}
          </label>
        )}
        <button
          type="submit"
          disabled={saving}
          className="w-full h-12 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white font-bold disabled:opacity-60"
        >
          {saving ? t('common.saving') : t('ledger.savePaymentBtn')}
        </button>
      </form>
    </RouteModalShell>
  );
}

function JobAddOnsModal({
  job,
  onClose,
  onUpdated,
}: {
  job: RouteJobItem;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [customDesc, setCustomDesc] = useState('');
  const [customPrice, setCustomPrice] = useState('35.00');

  const detailQuery = useQuery({
    queryKey: ['job-detail', job.id],
    queryFn: () => api.getJob(job.id),
  });
  const catalogQuery = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.listCatalog(false),
  });

  const addMutation = useMutation({
    mutationFn: (body: { catalog_item_id?: string; description?: string; unit_price_cents?: number }) =>
      api.addJobLineItem(job.id, body),
    onSuccess: () => {
      setCustomDesc('');
      void qc.invalidateQueries({ queryKey: ['job-detail', job.id] });
      onUpdated();
    },
  });

  const removeMutation = useMutation({
    mutationFn: (itemId: string) => api.deleteJobLineItem(job.id, itemId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['job-detail', job.id] });
      onUpdated();
    },
  });

  const lineItems = detailQuery.data?.line_items ?? [];
  const liveTotal = detailQuery.data?.job.total_cents ?? job.total_cents;

  return (
    <RouteModalShell title={t('route.addOnsModalTitle')} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold text-slate-700">{job.client_name}</span>
          <span className="text-lg font-bold text-[#14532d]">{formatCents(liveTotal)}</span>
        </div>

        {/* Current Line Items */}
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 overflow-hidden">
          {lineItems.map((li) => (
            <li key={li.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm bg-white">
              <span>{li.description}</span>
              <div className="flex items-center gap-2">
                <span className="font-mono font-semibold">{formatCents(li.line_total_cents)}</span>
                {lineItems.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeMutation.mutate(li.id)}
                    className="text-red-600 hover:text-red-800"
                    aria-label={t('common.remove')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>

        {/* 1-Tap Catalog Add-Ons */}
        {(catalogQuery.data?.items.length ?? 0) > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase text-slate-500">{t('crm.catalogTab')}</div>
            <div className="flex flex-wrap gap-2">
              {catalogQuery.data?.items.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  disabled={addMutation.isPending}
                  onClick={() => addMutation.mutate({ catalog_item_id: cat.id })}
                  className="h-10 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-xs font-semibold text-[#14532d] flex items-center gap-1"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {cat.name} ({formatCents(cat.default_price_cents)})
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Custom Line Item */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!customDesc.trim()) return;
            addMutation.mutate({
              description: customDesc,
              unit_price_cents: dollarsToCents(customPrice),
            });
          }}
          className="flex gap-2 pt-2 border-t border-slate-200"
        >
          <input
            value={customDesc}
            onChange={(e) => setCustomDesc(e.target.value)}
            placeholder={t('route.jobDescPlaceholder')}
            className="flex-1 h-11 rounded-xl border border-slate-300 px-3 text-sm"
          />
          <input
            type="number"
            step="0.01"
            min="0"
            value={customPrice}
            onChange={(e) => setCustomPrice(e.target.value)}
            className="w-24 h-11 rounded-xl border border-slate-300 px-2.5 text-sm font-mono"
          />
          <button
            type="submit"
            disabled={addMutation.isPending}
            className="h-11 px-3.5 rounded-xl bg-[#14532d] text-white text-sm font-semibold"
          >
            <Plus className="h-4 w-4" />
          </button>
        </form>
      </div>
    </RouteModalShell>
  );
}

function RescheduleJobModal({
  job,
  onClose,
  onMoved,
}: {
  job: RouteJobItem;
  onClose: () => void;
  onMoved: () => void;
}) {
  const { t, weekdays } = useI18n();
  const isRecurring = Boolean(job.schedule_id);
  const todayISO = toISODateLocal(new Date());
  const [newDate, setNewDate] = useState(() => {
    const next = addDaysLocal(job.scheduled_date.slice(0, 10), 1);
    return next >= todayISO ? next : todayISO;
  });
  const [pastUnlocked, setPastUnlocked] = useState(false);
  const [pastRiskAccepted, setPastRiskAccepted] = useState(false);
  const [scope, setScope] = useState<'this_only' | 'this_and_future'>('this_only');
  const [recurrenceKind, setRecurrenceKind] = useState<RecurrenceKind>(
    job.recurrence_kind ?? 'weekly',
  );
  const [intervalDays, setIntervalDays] = useState(String(job.schedule_interval_days ?? 10));
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const pastBlocked = isPastDateBlocked({
    value: newDate,
    pastUnlocked,
    pastRiskAccepted,
  });

  const selectedWeekdayLabel = (() => {
    const dow = weekdayFromISODate(newDate);
    return dow != null ? weekdays[dow] : '';
  })();

  const cadencePreview = (() => {
    const freq =
      recurrenceKind === 'weekly'
        ? t('sched.weekly')
        : recurrenceKind === 'biweekly'
          ? t('sched.biweekly')
          : recurrenceKind === 'every_n_days'
            ? `${t('sched.everyNDays')} (${intervalDays || '7'}d)`
            : t('sched.monthly');
    if ((recurrenceKind === 'weekly' || recurrenceKind === 'biweekly') && selectedWeekdayLabel) {
      return `${freq} · ${selectedWeekdayLabel}`;
    }
    return `${freq} · ${newDate}`;
  })();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (pastBlocked) return;
    setErr(null);
    setSaving(true);
    try {
      await api.rescheduleJob(job.id, {
        new_date: newDate,
        note,
        scope: isRecurring ? scope : 'this_only',
        recurrence_kind: isRecurring && scope === 'this_and_future' ? recurrenceKind : undefined,
        interval_days:
          isRecurring && scope === 'this_and_future' && recurrenceKind === 'every_n_days'
            ? Math.max(1, Number(intervalDays) || 7)
            : undefined,
      });
      onMoved();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <RouteModalShell title={t('route.rescheduleTitle')} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm font-medium text-slate-700">
          {job.client_name} — {job.address_line1}
        </p>
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <GuardedDateInput
          label={t('route.newDateLabel')}
          value={newDate}
          onChange={setNewDate}
          pastUnlocked={pastUnlocked}
          onPastUnlockedChange={setPastUnlocked}
          pastRiskAccepted={pastRiskAccepted}
          onPastRiskAcceptedChange={setPastRiskAccepted}
        />

        {isRecurring && (
          <div className="space-y-2.5">
            <label className="block text-sm font-semibold">{t('route.rescheduleScopeLabel')}</label>
            <div className="space-y-2">
              <label
                className={`flex items-start gap-3 rounded-xl border-2 p-3 cursor-pointer transition ${
                  scope === 'this_only'
                    ? 'border-[#14532d] bg-emerald-50/70'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="reschedule_scope"
                  value="this_only"
                  checked={scope === 'this_only'}
                  onChange={() => setScope('this_only')}
                  className="mt-1 h-4 w-4 accent-[#14532d]"
                />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#0f1f17]">{t('route.scopeThisOnly')}</div>
                  <div className="text-xs text-slate-600 mt-0.5">{t('route.scopeThisOnlyHint')}</div>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 rounded-xl border-2 p-3 cursor-pointer transition ${
                  scope === 'this_and_future'
                    ? 'border-[#14532d] bg-emerald-50/70'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="reschedule_scope"
                  value="this_and_future"
                  checked={scope === 'this_and_future'}
                  onChange={() => setScope('this_and_future')}
                  className="mt-1 h-4 w-4 accent-[#14532d]"
                />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#0f1f17]">
                    {t('route.scopeThisAndFuture')}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    {t('route.scopeThisAndFutureHint')}
                  </div>
                </div>
              </label>
            </div>

            {scope === 'this_and_future' && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-emerald-950 mb-1">
                      {t('route.rescheduleFrequencyLabel')}
                    </label>
                    <select
                      value={recurrenceKind}
                      onChange={(e) => setRecurrenceKind(e.target.value as RecurrenceKind)}
                      className="w-full h-10 rounded-xl border border-slate-300 px-3 text-sm bg-white"
                    >
                      <option value="weekly">{t('sched.weekly')}</option>
                      <option value="biweekly">{t('sched.biweekly')}</option>
                      <option value="every_n_days">{t('sched.everyNDays')}</option>
                      <option value="monthly">{t('sched.monthly')}</option>
                    </select>
                  </div>
                  {recurrenceKind === 'every_n_days' && (
                    <div>
                      <label className="block text-xs font-bold text-emerald-950 mb-1">
                        {t('sched.intervalDays')}
                      </label>
                      <input
                        type="number"
                        min="1"
                        required
                        value={intervalDays}
                        onChange={(e) => setIntervalDays(e.target.value)}
                        className="w-full h-10 rounded-xl border border-slate-300 px-3 text-sm font-mono bg-white"
                      />
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-950">
                  <Repeat className="h-3.5 w-3.5 text-[#14532d] shrink-0" />
                  <span>{cadencePreview}</span>
                </div>
                <p className="text-[11px] text-emerald-900/90 leading-snug">
                  {t('route.seriesPreviewNote')}
                </p>
              </div>
            )}
          </div>
        )}

        <div>
          <label className="block text-sm font-semibold mb-1">{t('route.reasonLabel')}</label>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        <button
          type="submit"
          disabled={saving || pastBlocked}
          className="w-full h-12 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white font-semibold disabled:opacity-60"
        >
          {saving ? t('common.saving') : t('route.moveJobBtn')}
        </button>
      </form>
    </RouteModalShell>
  );
}

function OneOffJobModal({
  defaultDate,
  onClose,
  onCreated,
}: {
  defaultDate: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { t } = useI18n();
  const propsQuery = useQuery({
    queryKey: ['active-properties'],
    queryFn: api.listActiveProperties,
  });
  const catalogQuery = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.listCatalog(false),
  });

  const builtInPresets = [
    { key: 'preset:mow', label: t('oneOff.presetOneTimeMow'), usePropertyRate: true },
    { key: 'preset:leaf', label: t('oneOff.presetLeafCleanup'), usePropertyRate: false },
    { key: 'preset:hedge', label: t('oneOff.presetHedgeTrim'), usePropertyRate: false },
    { key: 'preset:mulch', label: t('oneOff.presetMulchInstall'), usePropertyRate: false },
    { key: 'preset:cleanup', label: t('oneOff.presetYardCleanup'), usePropertyRate: false },
    { key: 'preset:weed', label: t('oneOff.presetWeedBeds'), usePropertyRate: false },
    { key: 'preset:storm', label: t('oneOff.presetStormDebris'), usePropertyRate: false },
  ];

  const todayISO = toISODateLocal(new Date());
  const [propertyId, setPropertyId] = useState('');
  const [date, setDate] = useState(() => (defaultDate >= todayISO ? defaultDate : todayISO));
  const [pastUnlocked, setPastUnlocked] = useState(false);
  const [pastRiskAccepted, setPastRiskAccepted] = useState(false);
  const [selectedService, setSelectedService] = useState<string>('preset:mow');
  const [customDescription, setCustomDescription] = useState('');
  const [priceDollars, setPriceDollars] = useState('65.00');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const oneOffPastBlocked = isPastDateBlocked({
    value: date,
    pastUnlocked,
    pastRiskAccepted,
  });

  const catalogItems = catalogQuery.data?.items ?? [];

  function handlePropChange(id: string) {
    setPropertyId(id);
    const found = propsQuery.data?.items.find((p) => p.id === id);
    if (found && selectedService === 'preset:mow') {
      setPriceDollars((found.default_rate_cents / 100).toFixed(2));
    }
  }

  function handleServiceChange(val: string) {
    setSelectedService(val);
    if (val.startsWith('catalog:')) {
      const catId = val.slice('catalog:'.length);
      const found = catalogItems.find((c) => c.id === catId);
      if (found) {
        setPriceDollars((found.default_price_cents / 100).toFixed(2));
      }
    } else if (val === 'preset:mow' && propertyId) {
      const prop = propsQuery.data?.items.find((p) => p.id === propertyId);
      if (prop) {
        setPriceDollars((prop.default_rate_cents / 100).toFixed(2));
      }
    }
  }

  function resolveDescription(): string {
    if (selectedService === 'other') {
      return customDescription.trim();
    }
    if (selectedService.startsWith('catalog:')) {
      const catId = selectedService.slice('catalog:'.length);
      return catalogItems.find((c) => c.id === catId)?.name ?? '';
    }
    return builtInPresets.find((p) => p.key === selectedService)?.label ?? '';
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (oneOffPastBlocked) return;
    const desc = resolveDescription();
    if (!desc) return;
    setErr(null);
    setSaving(true);
    try {
      await api.createAdHocJob({
        property_id: propertyId,
        scheduled_date: date,
        description: desc,
        price_cents: dollarsToCents(priceDollars),
      });
      onCreated();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <RouteModalShell title={t('route.oneOffModalTitle')} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <div>
          <label className="block text-sm font-semibold mb-1">{t('route.selectProperty')}</label>
          <select
            required
            value={propertyId}
            onChange={(e) => handlePropChange(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
          >
            <option value="">{t('route.selectPropertyPlaceholder')}</option>
            {propsQuery.data?.items.map((p) => (
              <option key={p.id} value={p.id}>
                {p.client_name} — {p.address_line1} ({formatCents(p.default_rate_cents)})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-semibold mb-1">{t('oneOff.selectTypeLabel')}</label>
          <select
            value={selectedService}
            onChange={(e) => handleServiceChange(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
          >
            {catalogItems.length > 0 && (
              <optgroup label={t('crm.catalogTab')}>
                {catalogItems.map((cat) => (
                  <option key={cat.id} value={`catalog:${cat.id}`}>
                    {cat.name} ({formatCents(cat.default_price_cents)})
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={t('jobType.oneOff')}>
              {builtInPresets.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            <option value="other">{t('oneOff.otherOption')}</option>
          </select>
        </div>

        {selectedService === 'other' && (
          <div>
            <label className="block text-sm font-semibold mb-1">{t('oneOff.customLabel')}</label>
            <input
              required
              autoFocus
              value={customDescription}
              onChange={(e) => setCustomDescription(e.target.value)}
              placeholder={t('route.jobDescPlaceholder')}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
            />
          </div>
        )}

        <div className="space-y-3.5">
          <GuardedDateInput
            label={t('route.serviceDate')}
            value={date}
            onChange={setDate}
            pastUnlocked={pastUnlocked}
            onPastUnlockedChange={setPastUnlocked}
            pastRiskAccepted={pastRiskAccepted}
            onPastRiskAcceptedChange={setPastRiskAccepted}
          />
          <div>
            <label className="block text-sm font-semibold mb-1">{t('route.priceDollars')}</label>
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={priceDollars}
              onChange={(e) => setPriceDollars(e.target.value)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base font-mono"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={saving || oneOffPastBlocked}
          className="w-full h-12 rounded-xl bg-violet-700 hover:bg-violet-800 text-white font-semibold disabled:opacity-60"
        >
          {saving ? t('common.saving') : t('route.createJobBtn')}
        </button>
      </form>
    </RouteModalShell>
  );
}

function ScheduleRuleModal({
  initial,
  defaultAnchor,
  onClose,
  onSaved,
}: {
  initial: ScheduleListItem | null;
  defaultAnchor: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, weekdays } = useI18n();
  const propsQuery = useQuery({
    queryKey: ['active-properties'],
    queryFn: api.listActiveProperties,
  });

  const todayISO = toISODateLocal(new Date());
  const baselineAnchor = initial?.anchor_date ? initial.anchor_date.slice(0, 10) : undefined;
  const [propertyId, setPropertyId] = useState(initial?.property_id ?? '');
  const [title, setTitle] = useState(initial?.title ?? t('sched.ruleTitlePlaceholder'));
  const [kind, setKind] = useState<RecurrenceKind>(initial?.recurrence_kind ?? 'weekly');
  const [intervalDays, setIntervalDays] = useState(String(initial?.interval_days ?? 10));
  const [dayOfWeek, setDayOfWeek] = useState<string>(
    initial?.day_of_week != null ? String(initial.day_of_week) : String(new Date().getDay()),
  );
  const [anchorDate, setAnchorDate] = useState(
    baselineAnchor ?? (defaultAnchor >= todayISO ? defaultAnchor : todayISO),
  );
  const [pastUnlocked, setPastUnlocked] = useState(false);
  const [pastRiskAccepted, setPastRiskAccepted] = useState(false);
  const [overrideDollars, setOverrideDollars] = useState(
    initial?.price_override_cents != null ? (initial.price_override_cents / 100).toFixed(2) : '',
  );
  const [isActive, setIsActive] = useState(initial?.is_active ?? true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const rulePastBlocked = isPastDateBlocked({
    value: anchorDate,
    pastUnlocked,
    pastRiskAccepted,
    baselineValue: baselineAnchor,
  });

  function handleRuleDayChange(nextDay: string) {
    setDayOfWeek(nextDay);
    if (kind === 'weekly' || kind === 'biweekly') {
      setAnchorDate(nextDateForWeekday(Number(nextDay), todayISO));
    }
  }

  function handleRuleAnchorChange(nextISO: string) {
    setAnchorDate(nextISO);
    const dow = weekdayFromISODate(nextISO);
    if (dow != null && (kind === 'weekly' || kind === 'biweekly')) {
      setDayOfWeek(String(dow));
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (rulePastBlocked) return;
    setErr(null);
    setSaving(true);
    try {
      const payload = {
        property_id: propertyId,
        title,
        recurrence_kind: kind,
        interval_days: kind === 'every_n_days' ? Number(intervalDays) : null,
        day_of_week: kind === 'weekly' || kind === 'biweekly' ? Number(dayOfWeek) : null,
        anchor_date: anchorDate,
        price_override_cents: overrideDollars.trim() ? dollarsToCents(overrideDollars) : null,
        is_active: isActive,
      };
      if (initial) {
        await api.updateSchedule(initial.id, payload);
      } else {
        await api.createSchedule(payload);
      }
      onSaved();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <RouteModalShell
      title={initial ? t('sched.editRuleTitle') : t('sched.newRuleTitle')}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        {!initial && (
          <div>
            <label className="block text-sm font-semibold mb-1">{t('route.selectProperty')}</label>
            <select
              required
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
            >
              <option value="">{t('route.selectPropertyPlaceholder')}</option>
              {propsQuery.data?.items.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.client_name} — {p.address_line1} ({formatCents(p.default_rate_cents)})
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block text-sm font-semibold mb-1">{t('sched.ruleTitle')}</label>
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-semibold mb-1">{t('sched.cadence')}</label>
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as RecurrenceKind)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
            >
              <option value="weekly">{t('sched.weekly')}</option>
              <option value="biweekly">{t('sched.biweekly')}</option>
              <option value="every_n_days">{t('sched.everyNDays')}</option>
              <option value="monthly">{t('sched.monthly')}</option>
            </select>
          </div>
          {(kind === 'weekly' || kind === 'biweekly') && (
            <div>
              <label className="block text-sm font-semibold mb-1">{t('sched.serviceWeekday')}</label>
              <select
                value={dayOfWeek}
                onChange={(e) => handleRuleDayChange(e.target.value)}
                className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
              >
                {weekdays.map((w, idx) => (
                  <option key={w} value={idx}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
          )}
          {kind === 'every_n_days' && (
            <div>
              <label className="block text-sm font-semibold mb-1">{t('sched.intervalDays')}</label>
              <input
                type="number"
                min="1"
                required
                value={intervalDays}
                onChange={(e) => setIntervalDays(e.target.value)}
                className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base font-mono"
              />
            </div>
          )}
        </div>
        <div className="space-y-3.5">
          <GuardedDateInput
            label={t('sched.startAnchorDate')}
            value={anchorDate}
            onChange={handleRuleAnchorChange}
            pastUnlocked={pastUnlocked}
            onPastUnlockedChange={setPastUnlocked}
            pastRiskAccepted={pastRiskAccepted}
            onPastRiskAcceptedChange={setPastRiskAccepted}
            baselineValue={baselineAnchor}
          />
          <div>
            <label className="block text-sm font-semibold mb-1">{t('sched.priceOverride')}</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={overrideDollars}
              onChange={(e) => setOverrideDollars(e.target.value)}
              placeholder="—"
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base font-mono"
            />
          </div>
        </div>
        <label className="flex items-center gap-2.5 text-sm font-medium">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="h-4 w-4 accent-emerald-700"
          />
          {t('sched.activeToggle')}
        </label>
        <button
          type="submit"
          disabled={saving || rulePastBlocked}
          className="w-full h-12 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white font-semibold disabled:opacity-60"
        >
          {saving ? t('common.saving') : initial ? t('sched.saveRule') : t('sched.createRule')}
        </button>
      </form>
    </RouteModalShell>
  );
}

function RouteModalShell({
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

function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3958.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistance(miles: number): string {
  if (miles < 0.15) {
    const feet = Math.max(10, Math.round((miles * 5280) / 10) * 10);
    return `~${feet} ft`;
  }
  return `${miles.toFixed(1)} mi`;
}

function startOfWeekISO(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() - dt.getDay());
  return toISODateLocal(dt);
}

function formatFullDay(isoDate: string, locale: 'en' | 'es'): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const raw = new Date(y, m - 1, d).toLocaleDateString(locale === 'es' ? 'es-US' : 'en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  return capitalizeLocalizedDate(raw, locale);
}

function formatShortRange(startISO: string, endISO: string, locale: 'en' | 'es'): string {
  const loc = locale === 'es' ? 'es-US' : 'en-US';
  const [sy, sm, sd] = startISO.split('-').map(Number);
  const [ey, em, ed] = endISO.split('-').map(Number);
  const s = capitalizeLocalizedDate(
    new Date(sy, sm - 1, sd).toLocaleDateString(loc, { month: 'short', day: 'numeric' }),
    locale,
  );
  const e = capitalizeLocalizedDate(
    new Date(ey, em - 1, ed).toLocaleDateString(loc, { month: 'short', day: 'numeric' }),
    locale,
  );
  return `${s} – ${e}`;
}
