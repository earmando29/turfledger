import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Copy,
  GripVertical,
  KeyRound,
  MessageSquare,
  Navigation,
  Pencil,
  Phone,
  Plus,
  Repeat,
  RotateCcw,
  SkipForward,
  X,
  XCircle,
} from 'lucide-react';
import {
  addDaysLocal,
  api,
  dollarsToCents,
  formatCents,
  toISODateLocal,
  type JobStatus,
  type RecurrenceKind,
  type RouteJobItem,
  type ScheduleListItem,
} from '../lib/api';
import { useI18n } from '../lib/i18n';
import { openMapsNavigation, openPhoneCall, openSMS } from '../lib/platform';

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
  const [subTab, setSubTab] = useState<'week' | 'rules'>('week');
  const [weekStartISO, setWeekStartISO] = useState(() => startOfWeekISO(todayISO));
  const [selectedDayISO, setSelectedDayISO] = useState(todayISO);
  const [editingRule, setEditingRule] = useState<ScheduleListItem | 'new' | null>(null);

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

  const jobsByDate = new Map<string, RouteJobItem[]>();
  for (const job of weekJobsQuery.data?.items ?? []) {
    const key = job.scheduled_date.slice(0, 10);
    const list = jobsByDate.get(key) ?? [];
    list.push(job);
    jobsByDate.set(key, list);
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
                const count = jobsByDate.get(iso)?.length ?? 0;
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
                  <button
                    type="button"
                    onClick={() => setEditingRule(rule)}
                    className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1 shrink-0"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {t('common.edit')}
                  </button>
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
          }}
        />
      )}
    </div>
  );
}

// ============================================================
// SHARED DAY ROUTE BOARD (TODAY & SELECTED WEEKDAY)
// ============================================================

function DayRouteBoard({ dateISO, isToday }: { dateISO: string; isToday: boolean }) {
  const qc = useQueryClient();
  const { t, locale } = useI18n();
  const [showRainModal, setShowRainModal] = useState(false);
  const [showOneOffModal, setShowOneOffModal] = useState(false);
  const [reschedulingJob, setReschedulingJob] = useState<RouteJobItem | null>(null);
  const [draggedJobId, setDraggedJobId] = useState<string | null>(null);
  const [copiedGateId, setCopiedGateId] = useState<string | null>(null);

  const jobsQuery = useQuery({
    queryKey: ['jobs', dateISO, dateISO],
    queryFn: () => api.listJobs(dateISO, dateISO),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: JobStatus }) =>
      api.updateJobStatus(id, { status }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: string[]) => api.reorderRoute(dateISO, orderedIds),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  const items = jobsQuery.data?.items ?? [];
  const completedCount = items.filter((j) => j.status === 'completed').length;
  const remainingScheduled = items.filter((j) => j.status === 'scheduled').length;
  const totalDayCents = items
    .filter((j) => j.status !== 'cancelled' && j.status !== 'skipped')
    .reduce((acc, j) => acc + j.total_cents, 0);
  const progressPct = items.length > 0 ? Math.round((completedCount / items.length) * 100) : 0;

  function moveJobOrder(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    reorderMutation.mutate(next.map((j) => j.id));
  }

  function handleDrop(targetId: string) {
    if (!draggedJobId || draggedJobId === targetId) return;
    const fromIdx = items.findIndex((j) => j.id === draggedJobId);
    const toIdx = items.findIndex((j) => j.id === targetId);
    setDraggedJobId(null);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...items];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    reorderMutation.mutate(next.map((j) => j.id));
  }

  async function copyGateCode(jobId: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedGateId(jobId);
      setTimeout(() => setCopiedGateId((prev) => (prev === jobId ? null : prev)), 1500);
    } catch {
      // Ignore clipboard errors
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

  return (
    <div className="space-y-4">
      {/* Daily Summary + Rain Push & One-Off CTAs */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#0f1f17]">
              {isToday ? t('route.todayTitle') : formatFullDay(dateISO, locale)}
            </h2>
            <p className="text-xs text-slate-500">
              {isToday ? `${formatFullDay(dateISO, locale)} · ` : ''}
              {completedCount}/{items.length} {t('route.completedCount')} · {remainingScheduled}{' '}
              {t('route.remainingCount')}
            </p>
          </div>
          <div className="text-right">
            <div className="text-lg font-bold text-[#14532d]">{formatCents(totalDayCents)}</div>
            <div className="text-[11px] text-slate-500">
              {items.length} {t('sched.stopsWord')}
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
            onClick={() => setShowOneOffModal(true)}
            className="flex-1 min-w-[140px] h-11 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <Plus className="h-4 w-4" />
            {t('route.oneOffJob')}
          </button>
          {remainingScheduled > 0 && (
            <button
              type="button"
              onClick={() => setShowRainModal(true)}
              className="flex-1 min-w-[140px] h-11 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-950 text-sm font-semibold flex items-center justify-center gap-1.5"
            >
              <CloudRain className="h-4 w-4 text-sky-700" />
              {t('route.rainPush')} ({remainingScheduled})
            </button>
          )}
        </div>
      </div>

      {/* Stop Cards */}
      {jobsQuery.isLoading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 text-sm text-slate-500">
          {t('route.loading')}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2">
          <p className="font-semibold text-slate-800">{t('route.emptyDayTitle')}</p>
          <p className="text-sm text-slate-500">{t('route.emptyDayBody')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((job, idx) => {
            const fullAddress = [
              job.address_line1,
              job.address_line2,
              `${job.city}, ${job.state} ${job.postal_code}`,
            ]
              .filter(Boolean)
              .join(', ');
            const badge = jobStatusBadge(job.status);
            const isCompleted = job.status === 'completed';

            return (
              <div
                key={job.id}
                draggable
                onDragStart={() => setDraggedJobId(job.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDrop(job.id)}
                className={`rounded-2xl border p-4 space-y-3 transition ${
                  isCompleted
                    ? 'bg-emerald-50/40 border-emerald-200'
                    : job.status === 'cancelled' || job.status === 'skipped'
                      ? 'bg-slate-50 border-slate-200 opacity-75'
                      : 'bg-white border-slate-200 shadow-xs'
                }`}
              >
                {/* Red Dog / Hazard Warning Banner */}
                {(job.has_dog_warning || job.hazard_notes) && !isCompleted && (
                  <div className="rounded-xl bg-red-50 border-2 border-red-300 px-3.5 py-2.5 flex items-start gap-2.5 text-red-950">
                    <AlertTriangle className="h-5 w-5 text-red-700 shrink-0 mt-0.5" />
                    <div className="text-sm leading-snug">
                      <span className="font-bold uppercase tracking-wide text-red-800">
                        {job.has_dog_warning ? t('crm.dogHazardTitle') : t('crm.hazardTitle')}
                      </span>
                      {job.hazard_notes && <p className="mt-0.5">{job.hazard_notes}</p>}
                    </div>
                  </div>
                )}

                {/* Stop Header + Reorder Arrows */}
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="flex flex-col items-center gap-0.5 shrink-0 pt-0.5">
                      <span className="h-7 w-7 rounded-lg bg-[#14532d] text-white text-xs font-bold flex items-center justify-center">
                        #{idx + 1}
                      </span>
                      <GripVertical className="h-3.5 w-3.5 text-slate-400 hidden sm:block cursor-grab" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-base text-[#0f1f17]">{job.client_name}</span>
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <p className="text-sm text-slate-600">
                        {job.property_label ? `${job.property_label} · ` : ''}
                        {fullAddress}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <div className="text-right mr-1">
                      <div className="text-base font-bold text-[#14532d]">
                        {formatCents(job.total_cents)}
                      </div>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveJobOrder(idx, -1)}
                        className="h-6 w-7 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center disabled:opacity-30"
                        aria-label={t('route.moveUp')}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === items.length - 1}
                        onClick={() => moveJobOrder(idx, 1)}
                        className="h-6 w-7 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center disabled:opacity-30"
                        aria-label={t('route.moveDown')}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Gate Code & Service Notes */}
                {(job.gate_code || job.service_notes) && (
                  <div className="space-y-1.5">
                    {job.gate_code && (
                      <button
                        type="button"
                        onClick={() => void copyGateCode(job.id, job.gate_code!)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 px-3 py-1 text-xs font-mono font-bold text-slate-900"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-slate-700" />
                        {t('crm.gatePrefix')}: {job.gate_code}
                        {copiedGateId === job.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="h-3 w-3 text-slate-500" />
                        )}
                      </button>
                    )}
                    {job.service_notes && (
                      <p className="text-xs sm:text-sm text-slate-700 bg-slate-50 rounded-xl px-3 py-2 border border-slate-200">
                        {job.service_notes}
                      </p>
                    )}
                  </div>
                )}

                {/* 1-Tap Field Action Strip */}
                <div className="flex flex-wrap gap-2 pt-1">
                  {job.status === 'scheduled' ? (
                    <button
                      type="button"
                      disabled={statusMutation.isPending}
                      onClick={() => statusMutation.mutate({ id: job.id, status: 'completed' })}
                      className="flex-1 min-w-[125px] h-11 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white text-sm font-semibold flex items-center justify-center gap-1.5"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {t('route.completeBtn')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={statusMutation.isPending}
                      onClick={() => statusMutation.mutate({ id: job.id, status: 'scheduled' })}
                      className="flex-1 min-w-[125px] h-11 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-sm font-semibold flex items-center justify-center gap-1.5"
                    >
                      <RotateCcw className="h-4 w-4" />
                      {t('route.reopenBtn')}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openMapsNavigation(fullAddress, job.lat, job.lng)}
                    className="h-11 px-3.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#14532d] text-sm font-semibold flex items-center gap-1.5"
                  >
                    <Navigation className="h-4 w-4" />
                    <span className="hidden sm:inline">{t('crm.navigate')}</span>
                  </button>

                  {job.client_phone && (
                    <>
                      <button
                        type="button"
                        onClick={() => openPhoneCall(job.client_phone!)}
                        className="h-11 w-11 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[#14532d] flex items-center justify-center"
                        aria-label={t('crm.callClient')}
                      >
                        <Phone className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openSMS(job.client_phone!)}
                        className="h-11 w-11 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[#14532d] flex items-center justify-center"
                        aria-label={t('crm.textSms')}
                      >
                        <MessageSquare className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>

                {/* Secondary Controls: Move Day / Skip / Cancel */}
                {job.status === 'scheduled' && (
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setReschedulingJob(job)}
                      className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-sky-50 text-xs font-semibold text-slate-700 flex items-center gap-1"
                    >
                      <CalendarClock className="h-3.5 w-3.5 text-sky-700" />
                      {t('route.rescheduleBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => statusMutation.mutate({ id: job.id, status: 'skipped' })}
                      className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-amber-50 text-xs font-semibold text-slate-700 flex items-center gap-1"
                    >
                      <SkipForward className="h-3.5 w-3.5 text-amber-700" />
                      {t('route.skipBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => statusMutation.mutate({ id: job.id, status: 'cancelled' })}
                      className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-red-50 text-xs font-semibold text-slate-700 flex items-center gap-1"
                    >
                      <XCircle className="h-3.5 w-3.5 text-red-700" />
                      {t('route.cancelBtn')}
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
          count={remainingScheduled}
          onClose={() => setShowRainModal(false)}
          onPushed={() => {
            setShowRainModal(false);
            void qc.invalidateQueries({ queryKey: ['jobs'] });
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
          }}
        />
      )}
    </div>
  );
}

// ============================================================
// MODALS
// ============================================================

function RainPushModal({
  fromDate,
  count,
  onClose,
  onPushed,
}: {
  fromDate: string;
  count: number;
  onClose: () => void;
  onPushed: () => void;
}) {
  const { t } = useI18n();
  const [toDate, setToDate] = useState(addDaysLocal(fromDate, 1));
  const [note, setNote] = useState(t('route.reasonDefault'));
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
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
    <RouteModalShell title={`${t('route.rainModalTitle')} (${count})`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-slate-600 leading-relaxed">{t('route.rainModalDesc')}</p>
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <div>
          <label className="block text-sm font-semibold mb-1">{t('route.moveRemainingTo')}</label>
          <input
            type="date"
            required
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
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
          disabled={saving}
          className="w-full h-12 rounded-xl bg-sky-700 hover:bg-sky-800 text-white font-semibold disabled:opacity-60"
        >
          {saving ? t('common.saving') : t('route.pushStopsBtn')}
        </button>
      </form>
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
  const { t } = useI18n();
  const [newDate, setNewDate] = useState(addDaysLocal(job.scheduled_date.slice(0, 10), 1));
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      await api.rescheduleJob(job.id, { new_date: newDate, note });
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
        <div>
          <label className="block text-sm font-semibold mb-1">{t('route.newDateLabel')}</label>
          <input
            type="date"
            required
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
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
          disabled={saving}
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

  const [propertyId, setPropertyId] = useState('');
  const [date, setDate] = useState(defaultDate);
  const [description, setDescription] = useState('');
  const [priceDollars, setPriceDollars] = useState('65.00');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function handlePropChange(id: string) {
    setPropertyId(id);
    const found = propsQuery.data?.items.find((p) => p.id === id);
    if (found) {
      setPriceDollars((found.default_rate_cents / 100).toFixed(2));
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      await api.createAdHocJob({
        property_id: propertyId,
        scheduled_date: date,
        description,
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
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-semibold mb-1">{t('route.serviceDate')}</label>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
            />
          </div>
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
        <div>
          <label className="block text-sm font-semibold mb-1">{t('route.jobDescription')}</label>
          <input
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('route.jobDescPlaceholder')}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="w-full h-12 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white font-semibold disabled:opacity-60"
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

  const [propertyId, setPropertyId] = useState(initial?.property_id ?? '');
  const [title, setTitle] = useState(initial?.title ?? t('sched.ruleTitlePlaceholder'));
  const [kind, setKind] = useState<RecurrenceKind>(initial?.recurrence_kind ?? 'weekly');
  const [intervalDays, setIntervalDays] = useState(String(initial?.interval_days ?? 10));
  const [dayOfWeek, setDayOfWeek] = useState<string>(
    initial?.day_of_week != null ? String(initial.day_of_week) : String(new Date().getDay()),
  );
  const [anchorDate, setAnchorDate] = useState(
    initial?.anchor_date ? initial.anchor_date.slice(0, 10) : defaultAnchor,
  );
  const [overrideDollars, setOverrideDollars] = useState(
    initial?.price_override_cents != null ? (initial.price_override_cents / 100).toFixed(2) : '',
  );
  const [isActive, setIsActive] = useState(initial?.is_active ?? true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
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
                onChange={(e) => setDayOfWeek(e.target.value)}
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
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-semibold mb-1">{t('sched.startAnchorDate')}</label>
            <input
              type="date"
              required
              value={anchorDate}
              onChange={(e) => setAnchorDate(e.target.value)}
              className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
            />
          </div>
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
          disabled={saving}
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

function startOfWeekISO(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() - dt.getDay()); // Sunday
  return toISODateLocal(dt);
}

function formatFullDay(isoDate: string, locale: 'en' | 'es'): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale === 'es' ? 'es-US' : 'en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function formatShortRange(startISO: string, endISO: string, locale: 'en' | 'es'): string {
  const loc = locale === 'es' ? 'es-US' : 'en-US';
  const [sy, sm, sd] = startISO.split('-').map(Number);
  const [ey, em, ed] = endISO.split('-').map(Number);
  const s = new Date(sy, sm - 1, sd).toLocaleDateString(loc, { month: 'short', day: 'numeric' });
  const e = new Date(ey, em - 1, ed).toLocaleDateString(loc, { month: 'short', day: 'numeric' });
  return `${s} – ${e}`;
}
