import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  Camera,
  CheckCircle2,
  DollarSign,
  MessageSquare,
  Plus,
  Repeat,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { MediaModal } from '../components/MediaModal';
import {
  api,
  dollarsToCents,
  formatCents,
  type ClientBalanceItem,
  type PaymentMethod,
  type PaymentRecord,
} from '../lib/api';
import { useI18n } from '../lib/i18n';
import { openSMS, shareTextSummary } from '../lib/platform';

export function LedgerView() {
  const qc = useQueryClient();
  const { t, locale } = useI18n();
  const initialClient = new URLSearchParams(window.location.search).get('client');
  const [selectedClientId, setSelectedClientIdState] = useState<string | null>(initialClient);

  function setSelectedClientId(next: string | null) {
    setSelectedClientIdState(next);
    window.history.replaceState(null, '', next ? `/ledger?client=${next}` : '/ledger');
  }
  const [recordingForClient, setRecordingForClient] = useState<{
    id: string;
    name: string;
    suggestedCents: number;
  } | null>(null);
  const [voidingPayment, setVoidingPayment] = useState<PaymentRecord | null>(null);
  const [proofPayment, setProofPayment] = useState<PaymentRecord | null>(null);
  const [jobPhotosTarget, setJobPhotosTarget] = useState<{
    jobId: string;
    subtitle: string;
  } | null>(null);

  const dashQuery = useQuery({
    queryKey: ['ledger', 'dashboard'],
    queryFn: api.ledgerDashboard,
  });

  const clientLedgerQuery = useQuery({
    queryKey: ['ledger', 'client', selectedClientId],
    queryFn: () => api.getClientLedger(selectedClientId!),
    enabled: selectedClientId !== null,
  });

  const dateLocale = locale === 'es' ? 'es-US' : 'en-US';

  function sendBalanceReminder(item: ClientBalanceItem) {
    if (!item.phone) return;
    const msg =
      locale === 'es'
        ? `Hola ${item.client_name}, recordatorio amable de su saldo pendiente de jardinería: ${formatCents(item.balance_due_cents)}. ¡Gracias!`
        : `Hi ${item.client_name}, friendly reminder that your lawn care balance is ${formatCents(item.balance_due_cents)}. Thank you!`;
    openSMS(item.phone, msg);
  }

  async function sharePaymentReceipt(pay: PaymentRecord, clientName: string) {
    const coveredLines = (pay.allocations ?? [])
      .map((a) => {
        const title = a.job_title || (a.is_recurring ? t('jobType.lawnCare') : t('jobType.oneOff'));
        return `• ${title} (${a.scheduled_date} · ${a.address_line1}): ${formatCents(a.amount_cents)}`;
      })
      .join('\n');
    const text =
      locale === 'es'
        ? `Comprobante de pago — ${new Date(pay.received_at).toLocaleDateString('es-US')}\nCliente: ${clientName}\nMonto recibido: ${formatCents(pay.amount_cents)}\nMétodo: ${pay.method.toUpperCase()}${pay.reference_number ? `\nRef: ${pay.reference_number}` : ''}${coveredLines ? `\nServicios:\n${coveredLines}` : ''}`
        : `Payment Receipt — ${new Date(pay.received_at).toLocaleDateString('en-US')}\nClient: ${clientName}\nAmount Received: ${formatCents(pay.amount_cents)}\nMethod: ${pay.method.toUpperCase()}${pay.reference_number ? `\nRef: ${pay.reference_number}` : ''}${coveredLines ? `\nServices Covered:\n${coveredLines}` : ''}`;
    try {
      await shareTextSummary('TurfLedger Receipt', text);
    } catch {
      // Dismissed
    }
  }

  function renderAllocationBreakdown(pay: PaymentRecord, clientLabel?: string) {
    const allocs = pay.allocations ?? [];
    const creditCents =
      pay.status === 'posted' ? Math.max(pay.amount_cents - pay.allocated_cents, 0) : 0;
    if (allocs.length === 0 && creditCents === 0 && !pay.notes) return null;

    return (
      <div className="mt-2 space-y-1.5">
        {allocs.map((a) => {
          const title = a.job_title || (a.is_recurring ? t('jobType.lawnCare') : t('jobType.oneOff'));
          return (
            <div
              key={`${pay.id}-${a.job_id}`}
              className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                    a.is_recurring
                      ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                      : 'bg-violet-50 text-violet-900 border border-violet-200'
                  }`}
                >
                  {a.is_recurring ? (
                    <Repeat className="h-2.5 w-2.5" />
                  ) : (
                    <Sparkles className="h-2.5 w-2.5" />
                  )}
                  {a.is_recurring ? t('jobType.lawnCare') : t('jobType.oneOff')}
                </span>
                <span className="font-semibold text-slate-900 truncate">{title}</span>
                <span className="text-slate-500">
                  · {a.scheduled_date} · {a.address_line1}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-mono font-semibold text-slate-700">
                  {formatCents(a.amount_cents)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setJobPhotosTarget({
                      jobId: a.job_id,
                      subtitle: `${clientLabel || pay.client_name || ''} · ${a.address_line1} (${a.scheduled_date})`,
                    })
                  }
                  className={`h-6 px-1.5 rounded-md border text-[10px] font-semibold inline-flex items-center gap-1 ${
                    a.photo_count > 0
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      : 'border-slate-200 bg-white hover:bg-slate-100 text-slate-600'
                  }`}
                  title={t('media.jobPhotosTitle')}
                >
                  <Camera className="h-3 w-3 text-[#14532d]" />
                  {a.photo_count > 0 ? a.photo_count : t('media.photosBtn')}
                </button>
              </div>
            </div>
          );
        })}

        {creditCents > 0 && (
          <div className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-900">
            +{formatCents(creditCents)} {t('ledger.appliedToCredit')}
          </div>
        )}

        {pay.notes && (
          <p className="text-xs text-slate-600 italic px-0.5">“{pay.notes}”</p>
        )}
      </div>
    );
  }

  // ============================================================
  // CLIENT LEDGER DETAIL
  // ============================================================
  if (selectedClientId) {
    const data = clientLedgerQuery.data;

    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setSelectedClientId(null)}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#14532d] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('ledger.backToLedger')}
        </button>

        {clientLedgerQuery.isLoading || !data ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 text-sm text-slate-500">
            {t('crm.loadingProfile')}
          </div>
        ) : (
          <>
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-[#0f1f17]">{data.client.full_name}</h2>
                  {data.client.company_name && (
                    <p className="text-sm text-slate-600">{data.client.company_name}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setRecordingForClient({
                      id: data.client.id,
                      name: data.client.full_name,
                      suggestedCents: data.summary.balance_due_cents || 6000,
                    })
                  }
                  className="h-11 px-4 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white text-sm font-semibold flex items-center gap-1.5 shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  {t('ledger.recordPaymentBtn')}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">
                    {t('ledger.outstandingAr')}
                  </div>
                  <div
                    className={`text-lg font-bold mt-0.5 ${
                      data.summary.balance_due_cents > 0 ? 'text-red-700' : 'text-emerald-800'
                    }`}
                  >
                    {formatCents(data.summary.balance_due_cents)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">
                    {t('ledger.creditBadge')}
                  </div>
                  <div className="text-lg font-bold text-emerald-700 mt-0.5">
                    {formatCents(data.summary.credit_cents)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">
                    {t('ledger.paymentHistory')}
                  </div>
                  <div className="text-lg font-bold text-[#0f1f17] mt-0.5">
                    {formatCents(data.summary.total_paid_cents)}
                  </div>
                </div>
              </div>
            </div>

            {/* Payments History (with Void-Only button) */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-base font-bold">{t('ledger.paymentHistory')}</h3>
              {data.payments.length === 0 ? (
                <p className="text-sm text-slate-500">{t('ledger.noPaymentsYet')}</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {data.payments.map((pay) => {
                    const isVoided = pay.status === 'voided';
                    return (
                      <li
                        key={pay.id}
                        className={`py-3 space-y-1 ${isVoided ? 'opacity-60' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`font-bold text-base ${
                                  isVoided ? 'line-through text-slate-500' : 'text-[#14532d]'
                                }`}
                              >
                                {formatCents(pay.amount_cents)}
                              </span>
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold uppercase text-slate-700">
                                {pay.method}
                              </span>
                              {pay.reference_number && (
                                <span className="text-xs font-mono text-slate-600">
                                  {pay.reference_number}
                                </span>
                              )}
                              {isVoided && (
                                <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800">
                                  {t('ledger.voidedBadge')}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {new Date(pay.received_at).toLocaleString(dateLocale)}
                              {pay.void_reason && ` · ${pay.void_reason}`}
                            </div>
                          </div>
                          {!isVoided && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setProofPayment(pay)}
                                className={`h-9 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1 ${
                                  (pay.proof_photo_count ?? 0) > 0
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                    : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                                }`}
                                title={t('media.paymentProofTitle')}
                              >
                                <Camera className="h-3.5 w-3.5 text-[#14532d]" />
                                {(pay.proof_photo_count ?? 0) > 0 && (
                                  <span className="rounded-full bg-[#14532d] text-white px-1 text-[10px] font-bold">
                                    {pay.proof_photo_count}
                                  </span>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void sharePaymentReceipt(pay, data.client.full_name)}
                                className="h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-emerald-50 text-xs font-semibold text-[#14532d]"
                                title={t('route.shareReceiptBtn')}
                              >
                                <Share2 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setVoidingPayment(pay)}
                                className="h-9 px-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700 flex items-center gap-1"
                              >
                                <Ban className="h-3.5 w-3.5" />
                                {t('ledger.voidBtn')}
                              </button>
                            </div>
                          )}
                        </div>
                        {renderAllocationBreakdown(pay, data.client.full_name)}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Billed Cuts */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-base font-bold">{t('ledger.billedHistory')}</h3>
              <ul className="divide-y divide-slate-100">
                {data.jobs.map((jb) => {
                  const isRec = Boolean(jb.schedule_id);
                  const title = jb.job_title || (isRec ? t('jobType.lawnCare') : t('jobType.oneOff'));
                  return (
                    <li key={jb.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              isRec
                                ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                                : 'bg-violet-50 text-violet-900 border border-violet-200'
                            }`}
                          >
                            {isRec ? (
                              <Repeat className="h-2.5 w-2.5" />
                            ) : (
                              <Sparkles className="h-2.5 w-2.5" />
                            )}
                            {title}
                          </span>
                          <span className="font-semibold text-slate-900 truncate">
                            {jb.scheduled_date.slice(0, 10)} · {jb.address_line1}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 capitalize">
                          {jb.status} · {jb.payment_state}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setJobPhotosTarget({
                              jobId: jb.id,
                              subtitle: `${data.client.full_name} · ${jb.address_line1} (${jb.scheduled_date.slice(0, 10)})`,
                            })
                          }
                          className={`h-8 px-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 ${
                            (jb.photo_count ?? 0) > 0
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                              : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600'
                          }`}
                          title={t('media.jobPhotosTitle')}
                        >
                          <Camera className="h-3.5 w-3.5 text-[#14532d]" />
                          {(jb.photo_count ?? 0) > 0 && <span>{jb.photo_count}</span>}
                        </button>
                        <div className="text-right">
                          <div className="font-bold text-slate-900">{formatCents(jb.total_cents)}</div>
                          {jb.balance_due_cents > 0 && (
                            <div className="text-xs font-semibold text-red-700">
                              {formatCents(jb.balance_due_cents)} due
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </>
        )}

        {recordingForClient && (
          <RecordPaymentModal
            clientId={recordingForClient.id}
            clientName={recordingForClient.name}
            suggestedCents={recordingForClient.suggestedCents}
            onClose={() => setRecordingForClient(null)}
            onSaved={() => {
              setRecordingForClient(null);
              void qc.invalidateQueries({ queryKey: ['ledger'] });
              void qc.invalidateQueries({ queryKey: ['jobs'] });
            }}
          />
        )}

        {voidingPayment && (
          <VoidPaymentModal
            payment={voidingPayment}
            onClose={() => setVoidingPayment(null)}
            onVoided={() => {
              setVoidingPayment(null);
              void qc.invalidateQueries({ queryKey: ['ledger'] });
              void qc.invalidateQueries({ queryKey: ['jobs'] });
            }}
          />
        )}

        {proofPayment && (
          <MediaModal
            title={t('media.paymentProofTitle')}
            subtitle={`${data?.client.full_name || ''} · ${formatCents(proofPayment.amount_cents)} (${proofPayment.method.toUpperCase()})`}
            paymentId={proofPayment.id}
            defaultCategory="payment_proof"
            lockPaymentProof
            onClose={() => setProofPayment(null)}
            onChanged={() => {
              void qc.invalidateQueries({ queryKey: ['ledger'] });
            }}
          />
        )}

        {jobPhotosTarget && (
          <MediaModal
            title={t('media.jobPhotosTitle')}
            subtitle={jobPhotosTarget.subtitle}
            jobId={jobPhotosTarget.jobId}
            defaultCategory="after"
            onClose={() => setJobPhotosTarget(null)}
            onChanged={() => {
              void qc.invalidateQueries({ queryKey: ['ledger'] });
              void qc.invalidateQueries({ queryKey: ['jobs'] });
            }}
          />
        )}
      </div>
    );
  }

  // ============================================================
  // OWNER LEDGER DASHBOARD
  // ============================================================
  const metrics = dashQuery.data?.metrics;
  const balances = dashQuery.data?.client_balances ?? [];
  const recentPayments = dashQuery.data?.recent_payments ?? [];

  return (
    <div className="space-y-4">
      {/* KPI Cards */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">
            {t('ledger.collectedMtd')}
          </div>
          <div className="text-lg sm:text-xl font-bold text-[#14532d] mt-1">
            {formatCents(metrics?.collected_period_cents ?? 0)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">
            {t('ledger.billedMtd')}
          </div>
          <div className="text-lg sm:text-xl font-bold text-[#0f1f17] mt-1">
            {formatCents(metrics?.billed_period_cents ?? 0)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">
            {t('ledger.outstandingAr')}
          </div>
          <div
            className={`text-lg sm:text-xl font-bold mt-1 ${
              (metrics?.outstanding_ar_cents ?? 0) > 0 ? 'text-red-700' : 'text-emerald-800'
            }`}
          >
            {formatCents(metrics?.outstanding_ar_cents ?? 0)}
          </div>
        </div>
      </div>

      {/* Client Balances & Aging List */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <h2 className="text-base font-bold text-[#0f1f17]">{t('ledger.clientBalancesTitle')}</h2>
        {dashQuery.isLoading ? (
          <p className="text-sm text-slate-500">{t('crm.loadingClients')}</p>
        ) : balances.length === 0 ? (
          <p className="text-sm text-slate-500">{t('crm.noClientsTitle')}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {balances.map((item) => (
              <div
                key={item.client_id}
                onClick={() => setSelectedClientId(item.client_id)}
                className="py-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 -mx-2 px-2 rounded-xl transition"
              >
                <div className="min-w-0">
                  <div className="font-bold text-sm sm:text-base text-[#0f1f17] truncate">
                    {item.client_name}
                  </div>
                  <div className="text-xs text-slate-500 flex items-center gap-2 flex-wrap">
                    {item.unpaid_jobs_count > 0 ? (
                      <span className="font-semibold text-red-700">
                        {item.unpaid_jobs_count} {t('ledger.unpaidCuts')}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                        <CheckCircle2 className="h-3 w-3" />
                        {t('ledger.paidUpBadge')}
                      </span>
                    )}
                    {item.credit_cents > 0 && (
                      <span className="rounded-full bg-emerald-100 text-emerald-900 px-2 py-0.5 font-bold">
                        {t('ledger.creditBadge')}: {formatCents(item.credit_cents)}
                      </span>
                    )}
                  </div>
                </div>

                <div
                  className="flex items-center gap-2 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="text-right">
                    <div
                      className={`font-bold text-base ${
                        item.balance_due_cents > 0 ? 'text-red-700' : 'text-slate-700'
                      }`}
                    >
                      {formatCents(item.balance_due_cents)}
                    </div>
                  </div>
                  {item.balance_due_cents > 0 && item.phone && (
                    <button
                      type="button"
                      onClick={() => sendBalanceReminder(item)}
                      className="h-10 w-10 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 flex items-center justify-center"
                      title={t('ledger.smsReminderBtn')}
                    >
                      <MessageSquare className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setRecordingForClient({
                        id: item.client_id,
                        name: item.client_name,
                        suggestedCents: item.balance_due_cents || 6000,
                      })
                    }
                    className="h-10 px-3 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white text-xs font-bold flex items-center gap-1"
                  >
                    <DollarSign className="h-3.5 w-3.5" />
                    {t('route.paidBtn')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent Payments Feed */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <h3 className="text-base font-bold text-[#0f1f17]">{t('ledger.recentPaymentsTitle')}</h3>
        {recentPayments.length === 0 ? (
          <p className="text-sm text-slate-500">{t('ledger.noPaymentsYet')}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {recentPayments.map((pay) => {
              const isVoided = pay.status === 'voided';
              return (
                <li
                  key={pay.id}
                  className={`py-2.5 space-y-1 text-sm ${isVoided ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-900 truncate">{pay.client_name}</span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold uppercase text-slate-700">
                          {pay.method}
                        </span>
                        {pay.reference_number && (
                          <span className="text-xs font-mono text-slate-500">
                            {pay.reference_number}
                          </span>
                        )}
                        {isVoided && (
                          <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800">
                            {t('ledger.voidedBadge')}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {new Date(pay.received_at).toLocaleString(dateLocale)}
                        {pay.void_reason && ` · ${pay.void_reason}`}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`font-bold ${
                          isVoided ? 'line-through text-slate-400' : 'text-[#14532d]'
                        }`}
                      >
                        {formatCents(pay.amount_cents)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setProofPayment(pay)}
                        className={`h-8 px-2 rounded-lg border text-xs font-semibold flex items-center gap-1 ${
                          (pay.proof_photo_count ?? 0) > 0
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                        }`}
                        title={t('media.paymentProofTitle')}
                      >
                        <Camera className="h-3.5 w-3.5 text-[#14532d]" />
                        {(pay.proof_photo_count ?? 0) > 0 ? pay.proof_photo_count : t('media.proofBtn')}
                      </button>
                      {!isVoided && (
                        <button
                          type="button"
                          onClick={() => setVoidingPayment(pay)}
                          className="h-8 px-2 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700"
                        >
                          {t('ledger.voidBtn')}
                        </button>
                      )}
                    </div>
                  </div>
                  {renderAllocationBreakdown(pay, pay.client_name)}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {recordingForClient && (
        <RecordPaymentModal
          clientId={recordingForClient.id}
          clientName={recordingForClient.name}
          suggestedCents={recordingForClient.suggestedCents}
          onClose={() => setRecordingForClient(null)}
          onSaved={() => {
            setRecordingForClient(null);
            void qc.invalidateQueries({ queryKey: ['ledger'] });
            void qc.invalidateQueries({ queryKey: ['jobs'] });
          }}
        />
      )}

      {voidingPayment && (
        <VoidPaymentModal
          payment={voidingPayment}
          onClose={() => setVoidingPayment(null)}
          onVoided={() => {
            setVoidingPayment(null);
            void qc.invalidateQueries({ queryKey: ['ledger'] });
            void qc.invalidateQueries({ queryKey: ['jobs'] });
          }}
        />
      )}

      {proofPayment && (
        <MediaModal
          title={t('media.paymentProofTitle')}
          subtitle={`${proofPayment.client_name || ''} · ${formatCents(proofPayment.amount_cents)} (${proofPayment.method.toUpperCase()})`}
          paymentId={proofPayment.id}
          defaultCategory="payment_proof"
          lockPaymentProof
          onClose={() => setProofPayment(null)}
          onChanged={() => {
            void qc.invalidateQueries({ queryKey: ['ledger'] });
          }}
        />
      )}

      {jobPhotosTarget && (
        <MediaModal
          title={t('media.jobPhotosTitle')}
          subtitle={jobPhotosTarget.subtitle}
          jobId={jobPhotosTarget.jobId}
          defaultCategory="after"
          onClose={() => setJobPhotosTarget(null)}
          onChanged={() => {
            void qc.invalidateQueries({ queryKey: ['ledger'] });
            void qc.invalidateQueries({ queryKey: ['jobs'] });
          }}
        />
      )}
    </div>
  );
}

function RecordPaymentModal({
  clientId,
  clientName,
  suggestedCents,
  onClose,
  onSaved,
}: {
  clientId: string;
  clientName: string;
  suggestedCents: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [amountDollars, setAmountDollars] = useState((suggestedCents / 100).toFixed(2));
  const [method, setMethod] = useState<PaymentMethod>('check');
  const [refNum, setRefNum] = useState('');
  const [notes, setNotes] = useState('');
  const [autoFifo, setAutoFifo] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      await api.recordPayment({
        client_id: clientId,
        amount_cents: dollarsToCents(amountDollars),
        method,
        reference_number: refNum,
        notes,
        auto_allocate_fifo: autoFifo,
      });
      onSaved();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <LedgerModalShell title={`${t('ledger.recordPaymentBtn')} — ${clientName}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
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
        <div>
          <label className="block text-sm font-semibold mb-1">{t('ledger.notesOptional')}</label>
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        <label className="flex items-center gap-2.5 text-sm font-medium">
          <input
            type="checkbox"
            checked={autoFifo}
            onChange={(e) => setAutoFifo(e.target.checked)}
            className="h-4 w-4 accent-emerald-700"
          />
          {t('ledger.autoAllocateFifo')}
        </label>
        <button
          type="submit"
          disabled={saving}
          className="w-full h-12 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white font-bold disabled:opacity-60"
        >
          {saving ? t('common.saving') : t('ledger.savePaymentBtn')}
        </button>
      </form>
    </LedgerModalShell>
  );
}

function VoidPaymentModal({
  payment,
  onClose,
  onVoided,
}: {
  payment: PaymentRecord;
  onClose: () => void;
  onVoided: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      await api.voidPayment(payment.id, reason);
      onVoided();
    } catch (error) {
      setErr(error instanceof Error ? error.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <LedgerModalShell title={t('ledger.voidModalTitle')} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-slate-600">{t('ledger.voidModalDesc')}</p>
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-sm font-semibold">
          {formatCents(payment.amount_cents)} · {payment.method.toUpperCase()}
          {payment.reference_number ? ` · ${payment.reference_number}` : ''}
        </div>
        {err && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
        <div>
          <label className="block text-sm font-semibold mb-1">{t('ledger.voidReasonLabel')}</label>
          <input
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('ledger.voidReasonPlaceholder')}
            className="w-full h-11 rounded-xl border border-slate-300 px-3 text-base"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="w-full h-12 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold disabled:opacity-60"
        >
          {saving ? t('common.saving') : t('ledger.confirmVoidBtn')}
        </button>
      </form>
    </LedgerModalShell>
  );
}

function LedgerModalShell({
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
