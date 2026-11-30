import { AlertTriangle, History } from 'lucide-react';
import { toISODateLocal, weekdayFromISODate } from '../lib/api';
import { useI18n } from '../lib/i18n';

/**
 * Date input that blocks past dates by default (via HTML `min={today}` + validation)
 * unless the user explicitly unlocks past-date editing and acknowledges the risk warning.
 */
export function GuardedDateInput({
  label,
  value,
  onChange,
  required = true,
  allowPastToggle = true,
  pastUnlocked,
  onPastUnlockedChange,
  pastRiskAccepted,
  onPastRiskAcceptedChange,
  baselineValue,
  showWeekdayBadge = true,
  compact = false,
}: {
  label?: string;
  value: string;
  onChange: (nextISO: string) => void;
  required?: boolean;
  allowPastToggle?: boolean;
  pastUnlocked: boolean;
  onPastUnlockedChange?: (unlocked: boolean) => void;
  pastRiskAccepted: boolean;
  onPastRiskAcceptedChange?: (accepted: boolean) => void;
  /** If editing an existing record whose untouched date is already in the past, don't nag until changed. */
  baselineValue?: string;
  showWeekdayBadge?: boolean;
  compact?: boolean;
}) {
  const { t, weekdays } = useI18n();
  const todayISO = toISODateLocal(new Date());
  const isPast = Boolean(value) && value < todayISO;
  const isUntouchedHistorical = Boolean(baselineValue) && value === baselineValue && isPast;
  const needsPastWarning = isPast && !isUntouchedHistorical;

  const dow = value ? weekdayFromISODate(value) : null;

  return (
    <div className="space-y-2">
      {(label || (showWeekdayBadge && dow != null)) && (
        <div className="flex items-center justify-between gap-2">
          {label ? (
            <label
              className={
                compact
                  ? 'block text-xs font-semibold text-slate-700'
                  : 'block text-sm font-semibold'
              }
            >
              {label}
            </label>
          ) : (
            <span />
          )}
          {showWeekdayBadge && dow != null && (
            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-[#14532d]">
              {weekdays[dow]}
            </span>
          )}
        </div>
      )}

      <input
        type="date"
        required={required}
        min={pastUnlocked || isUntouchedHistorical ? undefined : todayISO}
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next);
          if (next >= todayISO && onPastRiskAcceptedChange) {
            onPastRiskAcceptedChange(false);
          }
        }}
        className={`w-full ${compact ? 'h-10 text-sm' : 'h-11 text-base'} rounded-xl border ${
          needsPastWarning && (!pastUnlocked || !pastRiskAccepted)
            ? 'border-red-400 bg-red-50/40'
            : 'border-slate-300 bg-white'
        } px-3`}
      />

      {allowPastToggle && onPastUnlockedChange && (
        <label className="flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={pastUnlocked}
            onChange={(e) => {
              const checked = e.target.checked;
              onPastUnlockedChange(checked);
              if (!checked) {
                if (onPastRiskAcceptedChange) onPastRiskAcceptedChange(false);
                if (value && value < todayISO && !isUntouchedHistorical) {
                  onChange(todayISO);
                }
              }
            }}
            className="h-3.5 w-3.5 accent-amber-700"
          />
          <History className="h-3.5 w-3.5 text-slate-500 shrink-0" />
          <span>{t('dateGuard.unlockPastToggle')}</span>
        </label>
      )}

      {needsPastWarning && !pastUnlocked && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-red-900">
          {allowPastToggle ? t('dateGuard.pastLockedError') : t('dateGuard.rainNoPast')}
        </div>
      )}

      {needsPastWarning && pastUnlocked && onPastRiskAcceptedChange && (
        <div className="rounded-xl bg-amber-50 border-2 border-amber-300 p-3 space-y-2">
          <div className="flex items-start gap-2 text-amber-950">
            <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-xs font-bold">{t('dateGuard.riskTitle')}</div>
              <p className="text-[11px] text-amber-900 leading-relaxed">
                {t('dateGuard.riskBody')}
              </p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs font-bold text-amber-950 cursor-pointer pt-0.5">
            <input
              type="checkbox"
              checked={pastRiskAccepted}
              onChange={(e) => onPastRiskAcceptedChange(e.target.checked)}
              className="h-4 w-4 accent-amber-700"
            />
            <span>{t('dateGuard.riskConfirmCheckbox')}</span>
          </label>
        </div>
      )}
    </div>
  );
}

/**
 * Returns true if the given date is blocked by the past-date guardrail.
 */
export function isPastDateBlocked({
  value,
  pastUnlocked,
  pastRiskAccepted,
  baselineValue,
}: {
  value: string;
  pastUnlocked: boolean;
  pastRiskAccepted: boolean;
  baselineValue?: string;
}): boolean {
  if (!value) return false;
  const todayISO = toISODateLocal(new Date());
  if (value >= todayISO) return false;
  if (baselineValue && value === baselineValue) return false;
  return !pastUnlocked || !pastRiskAccepted;
}
