import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Loader2, LocateFixed, MapPin, Repeat, X } from 'lucide-react';
import {
  api,
  dollarsToCents,
  nextDateForWeekday,
  toISODateLocal,
  weekdayFromISODate,
  type AddressSuggestion,
  type PropertyRecord,
  type PropertyScheduleRecord,
  type PropertyStatus,
  type RecurrenceKind,
  type UpsertPropertyInput,
} from '../lib/api';
import { GuardedDateInput, isPastDateBlocked } from './GuardedDateInput';
import { useI18n } from '../lib/i18n';

const GEO_BIAS_STORAGE_KEY = 'tl_geo_bias';

function readCachedGeoBias(): { lat: number; lng: number } | null {
  try {
    const raw = sessionStorage.getItem(GEO_BIAS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { lat?: number; lng?: number };
    if (typeof parsed.lat === 'number' && typeof parsed.lng === 'number') {
      return { lat: parsed.lat, lng: parsed.lng };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function AddressAutocompleteInput({
  value,
  onChange,
  onSelect,
  required = false,
  placeholder,
}: {
  value: string;
  onChange: (val: string) => void;
  onSelect: (suggestion: AddressSuggestion) => void;
  required?: boolean;
  placeholder?: string;
}) {
  const { t } = useI18n();
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [geoBias, setGeoBias] = useState<{ lat: number; lng: number } | null>(readCachedGeoBias);
  const [locating, setLocating] = useState(false);
  const justSelectedRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (geoBias || typeof navigator === 'undefined' || !navigator.geolocation) return;
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((perm) => {
          if (perm.state === 'granted') {
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
                setGeoBias(coords);
                try {
                  sessionStorage.setItem(GEO_BIAS_STORAGE_KEY, JSON.stringify(coords));
                } catch {
                  // Ignore
                }
              },
              () => undefined,
              { maximumAge: 600_000, timeout: 4000 },
            );
          }
        })
        .catch(() => undefined);
    }
  }, [geoBias]);

  function requestProximityBias() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setGeoBias(coords);
        setLocating(false);
        try {
          sessionStorage.setItem(GEO_BIAS_STORAGE_KEY, JSON.stringify(coords));
        } catch {
          // Ignore
        }
      },
      () => {
        setLocating(false);
      },
      { enableHighAccuracy: false, maximumAge: 600_000, timeout: 8000 },
    );
  }

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    if (justSelectedRef.current) {
      justSelectedRef.current = false;
      return;
    }
    const q = value.trim();
    if (q.length < 3) {
      setSuggestions([]);
      setOpen(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.geocodeSearch(q, geoBias);
        if (!cancelled) {
          setSuggestions(res.items);
          setActiveIdx(-1);
          setOpen(res.items.length > 0);
        }
      } catch {
        if (!cancelled) {
          setSuggestions([]);
          setOpen(false);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [value, geoBias]);

  function pick(item: AddressSuggestion) {
    justSelectedRef.current = true;
    setOpen(false);
    setSuggestions([]);
    onSelect(item);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!open || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === 'Enter' && activeIdx >= 0) {
      e.preventDefault();
      pick(suggestions[activeIdx]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div ref={containerRef} className="space-y-1.5">
      <div className="flex items-center justify-end">
        {geoBias ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
            <LocateFixed className="h-3 w-3" />
            {t('geo.prioritizingNearby')}
          </span>
        ) : (
          <button
            type="button"
            disabled={locating}
            onClick={requestProximityBias}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#14532d] hover:underline disabled:opacity-50"
          >
            <LocateFixed className="h-3 w-3" />
            {locating ? t('geo.locating') : t('geo.useLocation')}
          </button>
        )}
      </div>

      <div className="relative">
        <MapPin className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          required={required}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          autoComplete="off"
          placeholder={placeholder ?? t('geo.placeholder')}
          className="w-full h-11 rounded-xl border border-slate-300 pl-9 pr-9 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
        {loading && (
          <Loader2 className="h-4 w-4 text-emerald-700 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
        )}

        {open && suggestions.length > 0 && (
          <ul className="absolute z-30 mt-1 w-full bg-white rounded-xl border border-slate-300 shadow-lg overflow-hidden divide-y divide-slate-100 max-h-60 overflow-y-auto">
            {suggestions.map((item, idx) => (
              <li key={`${item.display}-${idx}`}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(item);
                  }}
                  className={`w-full text-left px-3.5 py-2.5 text-sm flex items-start gap-2.5 transition ${
                    idx === activeIdx
                      ? 'bg-emerald-50 text-[#14532d]'
                      : 'hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <MapPin className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{item.address_line1}</div>
                    <div className="text-xs text-slate-500 truncate">
                      {[item.city, item.state, item.postal_code].filter(Boolean).join(', ')}
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function PropertyEditModal({
  clientId,
  propertyId,
  initial = null,
  confirmScheduleChanges = true,
  onClose,
  onSaved,
}: {
  clientId?: string;
  propertyId?: string;
  initial?: PropertyRecord | null;
  confirmScheduleChanges?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, weekdays } = useI18n();
  const resolvedPropertyId = propertyId ?? initial?.id ?? null;
  const isEdit = Boolean(resolvedPropertyId);

  const detailQuery = useQuery({
    queryKey: ['property-detail', resolvedPropertyId],
    queryFn: () => api.getProperty(resolvedPropertyId!),
    enabled: Boolean(resolvedPropertyId),
    staleTime: 0,
  });

  const [hydratedProp, setHydratedProp] = useState(Boolean(initial));
  const [hydratedSched, setHydratedSched] = useState(!isEdit);

  const [label, setLabel] = useState(initial?.label ?? '');
  const [address1, setAddress1] = useState(initial?.address_line1 ?? '');
  const [address2, setAddress2] = useState(initial?.address_line2 ?? '');
  const [city, setCity] = useState(initial?.city ?? '');
  const [state, setState] = useState(initial?.state ?? '');
  const [postalCode, setPostalCode] = useState(initial?.postal_code ?? '');
  const [rateDollars, setRateDollars] = useState(
    initial ? (initial.default_rate_cents / 100).toFixed(2) : '60.00',
  );
  const [serviceDay, setServiceDay] = useState<string>(
    initial?.default_service_day != null ? String(initial.default_service_day) : '',
  );
  const [gateCode, setGateCode] = useState(initial?.gate_code ?? '');
  const [hasDogWarning, setHasDogWarning] = useState(initial?.has_dog_warning ?? false);
  const [hazardNotes, setHazardNotes] = useState(initial?.hazard_notes ?? '');
  const [serviceNotes, setServiceNotes] = useState(initial?.service_notes ?? '');
  const [status, setStatus] = useState<PropertyStatus>(initial?.status ?? 'active');

  // Recurring schedule fields (both create AND edit!)
  const [existingSchedule, setExistingSchedule] = useState<PropertyScheduleRecord | null>(null);
  const [autoSchedule, setAutoSchedule] = useState(!isEdit);
  const [schedKind, setSchedKind] = useState<RecurrenceKind>('weekly');
  const [intervalDays, setIntervalDays] = useState('10');
  const [schedAnchor, setSchedAnchor] = useState(() => toISODateLocal(new Date()));
  const [pastUnlocked, setPastUnlocked] = useState(false);
  const [pastRiskAccepted, setPastRiskAccepted] = useState(false);

  // Baseline snapshot of schedule state when modal opened (to detect schedule changes on edit)
  const [baselineSched, setBaselineSched] = useState<{
    enabled: boolean;
    kind: RecurrenceKind;
    intervalDays: string;
    serviceDay: string;
    anchor: string;
  } | null>(null);

  const [awaitingScheduleConfirm, setAwaitingScheduleConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!detailQuery.data) return;
    const { property: p, schedules } = detailQuery.data;

    if (!hydratedProp) {
      setLabel(p.label ?? '');
      setAddress1(p.address_line1 ?? '');
      setAddress2(p.address_line2 ?? '');
      setCity(p.city ?? '');
      setState(p.state ?? '');
      setPostalCode(p.postal_code ?? '');
      setRateDollars((p.default_rate_cents / 100).toFixed(2));
      setServiceDay(p.default_service_day != null ? String(p.default_service_day) : '');
      setGateCode(p.gate_code ?? '');
      setHasDogWarning(p.has_dog_warning);
      setHazardNotes(p.hazard_notes ?? '');
      setServiceNotes(p.service_notes ?? '');
      setStatus(p.status);
      setHydratedProp(true);
    }

    if (!hydratedSched) {
      const primary = schedules[0] ?? null;
      setExistingSchedule(primary);
      const initDay =
        primary?.day_of_week != null
          ? String(primary.day_of_week)
          : p.default_service_day != null
            ? String(p.default_service_day)
            : '';
      if (initDay !== '' && serviceDay === '') {
        setServiceDay(initDay);
      }
      const initEnabled = Boolean(primary?.is_active);
      const initKind: RecurrenceKind = primary?.recurrence_kind ?? 'weekly';
      const initInterval = String(primary?.interval_days ?? 10);
      const initAnchor = primary?.anchor_date
        ? primary.anchor_date.slice(0, 10)
        : toISODateLocal(new Date());

      setAutoSchedule(initEnabled);
      setSchedKind(initKind);
      setIntervalDays(initInterval);
      setSchedAnchor(initAnchor);
      setBaselineSched({
        enabled: initEnabled,
        kind: initKind,
        intervalDays: initInterval,
        serviceDay: initDay,
        anchor: initAnchor,
      });
      setHydratedSched(true);
    }
  }, [detailQuery.data, hydratedProp, hydratedSched, serviceDay]);

  function handleAddressSelect(s: AddressSuggestion) {
    setAddress1(s.address_line1);
    if (s.city) setCity(s.city);
    if (s.state) setState(s.state);
    if (s.postal_code) setPostalCode(s.postal_code);
  }

  function handleServiceDayChange(nextDay: string) {
    setServiceDay(nextDay);
    if (nextDay !== '' && (schedKind === 'weekly' || schedKind === 'biweekly')) {
      const todayISO = toISODateLocal(new Date());
      const minBase = schedAnchor >= todayISO ? todayISO : todayISO;
      setSchedAnchor(nextDateForWeekday(Number(nextDay), minBase));
    }
  }

  function handleAnchorChange(nextISO: string) {
    setSchedAnchor(nextISO);
    const dow = weekdayFromISODate(nextISO);
    if (dow != null && (schedKind === 'weekly' || schedKind === 'biweekly')) {
      setServiceDay(String(dow));
    }
  }

  const pastBlocked =
    autoSchedule &&
    isPastDateBlocked({
      value: schedAnchor,
      pastUnlocked,
      pastRiskAccepted,
      baselineValue: baselineSched?.anchor,
    });

  function hasScheduleChanged(): boolean {
    if (!isEdit || !baselineSched) return false;
    if (autoSchedule !== baselineSched.enabled) return true;
    if (!autoSchedule) return false;
    if (schedKind !== baselineSched.kind) return true;
    if (schedKind === 'every_n_days' && intervalDays !== baselineSched.intervalDays) return true;
    if ((schedKind === 'weekly' || schedKind === 'biweekly') && serviceDay !== baselineSched.serviceDay) {
      return true;
    }
    if (schedAnchor !== baselineSched.anchor) return true;
    return false;
  }

  function cadenceSummary(): string {
    if (!autoSchedule) return t('modal.noRecurringSchedule');
    const freq =
      schedKind === 'weekly'
        ? t('sched.weekly')
        : schedKind === 'biweekly'
          ? t('sched.biweekly')
          : schedKind === 'every_n_days'
            ? `${t('sched.everyNDays')} (${intervalDays}d)`
            : t('sched.monthly');
    if ((schedKind === 'weekly' || schedKind === 'biweekly') && serviceDay !== '') {
      return `${freq} · ${weekdays[Number(serviceDay)]}`;
    }
    return `${freq} · ${schedAnchor}`;
  }

  async function executeSave() {
    setErr(null);
    setSaving(true);
    try {
      const effectiveDow =
        serviceDay !== ''
          ? Number(serviceDay)
          : new Date(`${schedAnchor}T12:00:00`).getDay();

      const payload: UpsertPropertyInput = {
        label,
        address_line1: address1,
        address_line2: address2,
        city,
        state,
        postal_code: postalCode,
        gate_code: gateCode,
        has_dog_warning: hasDogWarning,
        hazard_notes: hazardNotes,
        service_notes: serviceNotes,
        default_rate_cents: dollarsToCents(rateDollars),
        default_service_day:
          serviceDay !== ''
            ? Number(serviceDay)
            : autoSchedule && (schedKind === 'weekly' || schedKind === 'biweekly')
              ? effectiveDow
              : null,
        status,
      };

      if (isEdit && resolvedPropertyId) {
        await api.updateProperty(resolvedPropertyId, payload);

        if (hasScheduleChanged()) {
          const todayISO = toISODateLocal(new Date());
          // When switching cadence or weekday on an existing schedule without editing anchor explicitly,
          // re-anchor from today if anchor was in the past so biweekly/monthly/weekly shifts cleanly.
          const nextAnchor =
            baselineSched && schedAnchor === baselineSched.anchor && schedAnchor < todayISO
              ? todayISO
              : schedAnchor;

          if (existingSchedule) {
            await api.updateSchedule(existingSchedule.id, {
              property_id: resolvedPropertyId,
              title: existingSchedule.title || 'Standard Lawn Service',
              recurrence_kind: schedKind,
              interval_days: schedKind === 'every_n_days' ? Math.max(1, Number(intervalDays) || 7) : null,
              day_of_week:
                schedKind === 'weekly' || schedKind === 'biweekly' ? effectiveDow : null,
              anchor_date: nextAnchor,
              price_override_cents: existingSchedule.price_override_cents ?? null,
              is_active: autoSchedule,
            });
          } else if (autoSchedule) {
            await api.createSchedule({
              property_id: resolvedPropertyId,
              title: 'Standard Lawn Service',
              recurrence_kind: schedKind,
              interval_days: schedKind === 'every_n_days' ? Math.max(1, Number(intervalDays) || 7) : null,
              day_of_week:
                schedKind === 'weekly' || schedKind === 'biweekly' ? effectiveDow : null,
              anchor_date: nextAnchor,
              is_active: true,
            });
          }
        }
      } else if (clientId) {
        const created = await api.createProperty(clientId, payload);
        if (autoSchedule && status === 'active') {
          await api.createSchedule({
            property_id: created.id,
            title: 'Standard Lawn Service',
            recurrence_kind: schedKind,
            interval_days: schedKind === 'every_n_days' ? Math.max(1, Number(intervalDays) || 7) : null,
            day_of_week:
              schedKind === 'weekly' || schedKind === 'biweekly' ? effectiveDow : null,
            anchor_date: schedAnchor,
            is_active: true,
          });
        }
      }
      onSaved();
    } catch (error) {
      setAwaitingScheduleConfirm(false);
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (pastBlocked) return;
    if (isEdit && confirmScheduleChanges && hasScheduleChanged() && !awaitingScheduleConfirm) {
      setAwaitingScheduleConfirm(true);
      return;
    }
    void executeSave();
  }

  const loadingInitial = isEdit && !hydratedProp && detailQuery.isLoading;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl shadow-xl">
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between">
          <h3 className="text-lg font-bold text-[#0f1f17]">
            {isEdit ? t('modal.editProperty') : t('modal.newProperty')}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-lg hover:bg-slate-100 flex items-center justify-center"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5">
          {loadingInitial ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-sm text-slate-600">
              <Loader2 className="h-6 w-6 animate-spin text-[#14532d]" />
              {t('modal.loadingProperty')}
            </div>
          ) : awaitingScheduleConfirm ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-amber-50 border-2 border-amber-300 p-4 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h4 className="font-bold text-base text-amber-950">
                      {t('modal.scheduleConfirmTitle')}
                    </h4>
                    <p className="text-sm text-amber-900 leading-relaxed">
                      {t('modal.scheduleConfirmBody')}
                    </p>
                  </div>
                </div>
                <div className="rounded-xl bg-white border border-amber-200 px-3 py-2 text-xs font-semibold text-[#0f1f17] flex items-center gap-2">
                  <Repeat className="h-3.5 w-3.5 text-[#14532d] shrink-0" />
                  <span>{cadenceSummary()}</span>
                </div>
              </div>

              {err && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">
                  {err}
                </div>
              )}

              <div className="flex gap-2.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setAwaitingScheduleConfirm(false)}
                  className="flex-1 h-12 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold"
                >
                  {t('modal.scheduleGoBackBtn')}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void executeSave()}
                  className="flex-1 h-12 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white font-bold disabled:opacity-60"
                >
                  {saving ? t('common.saving') : t('modal.scheduleConfirmBtn')}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              {err && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">
                  {err}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold mb-1">{t('modal.propertyLabel')}</label>
                  <input
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    placeholder={t('modal.propertyLabelPlaceholder')}
                    className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-1">{t('modal.status')}</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as PropertyStatus)}
                    className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
                  >
                    <option value="active">{t('common.active')}</option>
                    <option value="paused">{t('common.paused')}</option>
                    <option value="archived">{t('common.archived')}</option>
                  </select>
                </div>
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

              <div>
                <label className="block text-sm font-semibold mb-1">{t('modal.unitSuite')}</label>
                <input
                  value={address2}
                  onChange={(e) => setAddress2(e.target.value)}
                  placeholder="Unit B"
                  className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-1">
                  <label className="block text-sm font-semibold mb-1">{t('modal.city')}</label>
                  <input
                    required
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Bentonville"
                    className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-1">{t('modal.state')}</label>
                  <input
                    required
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    placeholder="AR"
                    className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-1">{t('modal.zip')}</label>
                  <input
                    required
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    placeholder="72712"
                    className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
                  />
                </div>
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
                  <label className="block text-sm font-semibold mb-1">
                    {t('modal.defaultServiceDay')}
                  </label>
                  <select
                    value={serviceDay}
                    onChange={(e) => handleServiceDayChange(e.target.value)}
                    className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base bg-white"
                  >
                    <option value="">{t('modal.flexible')}</option>
                    {weekdays.map((day, idx) => (
                      <option key={day} value={idx}>
                        {day}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Recurring Schedule Section (Create & Edit!) */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-emerald-950 flex items-center gap-1.5">
                    <Repeat className="h-3.5 w-3.5 text-[#14532d]" />
                    {t('modal.recurringScheduleSection')}
                  </span>
                </div>
                <label className="flex items-center gap-2.5 text-sm font-semibold text-emerald-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSchedule}
                    onChange={(e) => setAutoSchedule(e.target.checked)}
                    className="h-4 w-4 accent-emerald-700"
                  />
                  {isEdit ? t('modal.enableRecurringSchedule') : t('crm.autoScheduleToggle')}
                </label>

                {autoSchedule && (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          {t('modal.frequencyLabel')}
                        </label>
                        <select
                          value={schedKind}
                          onChange={(e) => {
                            const nextKind = e.target.value as RecurrenceKind;
                            setSchedKind(nextKind);
                            if (nextKind === 'weekly' || nextKind === 'biweekly') {
                              const dow = weekdayFromISODate(schedAnchor);
                              if (dow != null && serviceDay === '') {
                                setServiceDay(String(dow));
                              }
                            }
                          }}
                          className="w-full h-10 rounded-xl border border-slate-300 px-3 text-sm bg-white"
                        >
                          <option value="weekly">{t('sched.weekly')}</option>
                          <option value="biweekly">{t('sched.biweekly')}</option>
                          <option value="every_n_days">{t('sched.everyNDays')}</option>
                          <option value="monthly">{t('sched.monthly')}</option>
                        </select>
                      </div>

                      {schedKind === 'every_n_days' && (
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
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

                    <GuardedDateInput
                      label={t('sched.startAnchorDate')}
                      value={schedAnchor}
                      onChange={handleAnchorChange}
                      pastUnlocked={pastUnlocked}
                      onPastUnlockedChange={setPastUnlocked}
                      pastRiskAccepted={pastRiskAccepted}
                      onPastRiskAcceptedChange={setPastRiskAccepted}
                      baselineValue={baselineSched?.anchor}
                      compact
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-sm font-semibold mb-1">{t('modal.gateCode')}</label>
                <input
                  value={gateCode}
                  onChange={(e) => setGateCode(e.target.value)}
                  placeholder={t('modal.gateCodePlaceholder')}
                  className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base font-mono"
                />
              </div>

              <label className="flex items-center gap-3 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasDogWarning}
                  onChange={(e) => setHasDogWarning(e.target.checked)}
                  className="h-5 w-5 accent-red-700"
                />
                <span className="text-sm font-bold text-red-900">{t('modal.dogWarningCheckbox')}</span>
              </label>

              <div>
                <label className="block text-sm font-semibold mb-1">{t('modal.hazardNotes')}</label>
                <textarea
                  rows={2}
                  value={hazardNotes}
                  onChange={(e) => setHazardNotes(e.target.value)}
                  placeholder={t('modal.hazardNotesPlaceholder')}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-base"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold mb-1">{t('modal.serviceNotes')}</label>
                <textarea
                  rows={2}
                  value={serviceNotes}
                  onChange={(e) => setServiceNotes(e.target.value)}
                  placeholder={t('modal.serviceNotesPlaceholder')}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-base"
                />
              </div>

              <button
                type="submit"
                disabled={saving || pastBlocked}
                className="w-full h-12 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white font-semibold disabled:opacity-60"
              >
                {saving ? t('common.saving') : isEdit ? t('modal.saveProperty') : t('crm.addProperty')}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
