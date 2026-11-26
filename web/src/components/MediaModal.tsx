import { useState, type ChangeEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Camera,
  CheckCircle2,
  Image as ImageIcon,
  ShieldCheck,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, type MediaAttachmentItem, type MediaCategory } from '../lib/api';
import { useI18n } from '../lib/i18n';

interface MediaModalProps {
  title: string;
  subtitle?: string;
  jobId?: string;
  paymentId?: string;
  defaultCategory?: MediaCategory;
  /** When uploading for a payment, lock category to payment_proof */
  lockPaymentProof?: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

export function MediaModal({
  title,
  subtitle,
  jobId,
  paymentId,
  defaultCategory = 'after',
  lockPaymentProof = false,
  onClose,
  onChanged,
}: MediaModalProps) {
  const qc = useQueryClient();
  const { t, locale } = useI18n();
  const dateLocale = locale === 'es' ? 'es-US' : 'en-US';

  const [category, setCategory] = useState<MediaCategory>(
    lockPaymentProof ? 'payment_proof' : defaultCategory,
  );
  const [caption, setCaption] = useState('');
  const [featureInPortfolio, setFeatureInPortfolio] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<MediaAttachmentItem | null>(null);

  const queryKey = jobId ? ['job-media', jobId] : ['payment-media', paymentId];
  const mediaQuery = useQuery({
    queryKey,
    queryFn: () =>
      jobId ? api.listJobMedia(jobId) : api.listPaymentMedia(paymentId!),
  });

  const canFeature = category === 'before' || category === 'after';

  const uploadMutation = useMutation({
    mutationFn: (file: File) =>
      api.uploadMedia({
        file,
        job_id: jobId,
        payment_id: paymentId,
        category: lockPaymentProof ? 'payment_proof' : category,
        caption: caption.trim() || undefined,
        is_portfolio_featured: canFeature && !lockPaymentProof ? featureInPortfolio : false,
      }),
    onSuccess: () => {
      setCaption('');
      setFeatureInPortfolio(false);
      setUploadError(null);
      void qc.invalidateQueries({ queryKey });
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      onChanged?.();
    },
    onError: (err) => {
      setUploadError(err instanceof Error ? err.message : t('common.errorGeneric'));
    },
  });

  const togglePortfolioMutation = useMutation({
    mutationFn: (item: MediaAttachmentItem) =>
      api.updateMedia(item.id, { is_portfolio_featured: !item.is_portfolio_featured }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey });
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
    },
    onError: (err) => {
      setUploadError(err instanceof Error ? err.message : t('common.errorGeneric'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteMedia(id),
    onSuccess: () => {
      setLightbox(null);
      void qc.invalidateQueries({ queryKey });
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      onChanged?.();
    },
  });

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    uploadMutation.mutate(file);
  }

  function categoryBadge(cat: MediaCategory) {
    switch (cat) {
      case 'before':
        return { label: t('media.catBefore'), cls: 'bg-sky-100 text-sky-900' };
      case 'after':
        return { label: t('media.catAfter'), cls: 'bg-emerald-100 text-emerald-900' };
      case 'issue_damage':
        return { label: t('media.catDamage'), cls: 'bg-red-100 text-red-900' };
      case 'payment_proof':
        return { label: t('media.catPaymentProof'), cls: 'bg-amber-100 text-amber-950' };
    }
  }

  const items = mediaQuery.data?.items ?? [];

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[#0f1f17] flex items-center gap-1.5 truncate">
              <Camera className="h-4 w-4 text-[#14532d] shrink-0" />
              {title}
            </h3>
            {subtitle && <p className="text-xs text-slate-500 truncate">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-3 py-2 text-xs text-emerald-950 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
            <span>{t('media.optionalPrivacyNote')}</span>
          </div>

          {uploadError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800">
              {uploadError}
            </div>
          )}

          {/* Optional Upload Controls */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-3">
            {!lockPaymentProof && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('media.categoryLabel')}
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      ['after', t('media.catAfter')],
                      ['before', t('media.catBefore')],
                      ['issue_damage', t('media.catDamage')],
                      ['payment_proof', t('media.catPaymentProof')],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => {
                        setCategory(val);
                        if (val !== 'before' && val !== 'after') {
                          setFeatureInPortfolio(false);
                        }
                      }}
                      className={`h-9 rounded-lg text-xs font-semibold border transition ${
                        category === val
                          ? 'bg-[#14532d] text-white border-[#14532d]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <input
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder={t('media.captionPlaceholder')}
              className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm"
            />

            {!lockPaymentProof && canFeature && (
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={featureInPortfolio}
                  onChange={(e) => setFeatureInPortfolio(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#14532d]"
                />
                <Star className="h-3.5 w-3.5 text-amber-500" />
                {t('media.featureInPortfolio')}
              </label>
            )}

            <div className="grid grid-cols-2 gap-2">
              <label
                className={`h-11 px-3 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                  uploadMutation.isPending ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                <Camera className="h-4 w-4" />
                {uploadMutation.isPending ? t('media.uploading') : t('media.takePhotoBtn')}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>

              <label
                className={`h-11 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                  uploadMutation.isPending ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                <Upload className="h-4 w-4" />
                {t('media.chooseLibraryBtn')}
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* Attached Photos Grid */}
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
              {t('media.attachedHeading')} ({items.length})
            </div>

            {mediaQuery.isLoading ? (
              <p className="text-xs text-slate-500">{t('route.loading')}</p>
            ) : items.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 py-6 text-center text-xs text-slate-500 space-y-1">
                <ImageIcon className="h-6 w-6 text-slate-400 mx-auto" />
                <p>{t('media.noPhotosYet')}</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                {items.map((item) => {
                  const badge = categoryBadge(item.category);
                  const eligibleForPortfolio =
                    item.category === 'before' || item.category === 'after';
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => setLightbox(item)}
                        className="relative aspect-[4/3] bg-slate-100 overflow-hidden"
                      >
                        <img
                          src={item.thumb_url}
                          alt={item.caption || item.category}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                        <span
                          className={`absolute top-1.5 left-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        {item.is_portfolio_featured && (
                          <span className="absolute top-1.5 right-1.5 rounded-full bg-amber-400 text-amber-950 p-1 shadow">
                            <Star className="h-3 w-3 fill-current" />
                          </span>
                        )}
                      </button>

                      <div className="p-2 flex items-center justify-between gap-1 text-xs">
                        <div className="min-w-0">
                          {item.caption && (
                            <div className="font-medium text-slate-800 truncate">{item.caption}</div>
                          )}
                          <div className="text-[10px] text-slate-500">
                            {new Date(item.captured_at || item.created_at).toLocaleDateString(
                              dateLocale,
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {eligibleForPortfolio && (
                            <button
                              type="button"
                              onClick={() => togglePortfolioMutation.mutate(item)}
                              title={t('media.togglePortfolio')}
                              className={`h-7 w-7 rounded-lg border flex items-center justify-center ${
                                item.is_portfolio_featured
                                  ? 'bg-amber-50 border-amber-300 text-amber-600'
                                  : 'bg-slate-50 border-slate-200 text-slate-400 hover:text-amber-600'
                              }`}
                            >
                              <Star
                                className={`h-3.5 w-3.5 ${
                                  item.is_portfolio_featured ? 'fill-current' : ''
                                }`}
                              />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteMutation.mutate(item.id)}
                            title={t('common.remove')}
                            className="h-7 w-7 rounded-lg border border-slate-200 bg-slate-50 hover:bg-red-50 hover:text-red-700 text-slate-500 flex items-center justify-center"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Full-Size Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex flex-col items-center justify-center p-4"
          onClick={() => setLightbox(null)}
        >
          <div
            className="max-w-2xl w-full space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between text-white">
              <span className="text-sm font-semibold">
                {lightbox.caption || categoryBadge(lightbox.category).label}
              </span>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                className="h-9 w-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <img
              src={lightbox.full_url}
              alt={lightbox.caption || lightbox.category}
              className="w-full max-h-[70dvh] object-contain rounded-xl bg-black"
            />
            <div className="rounded-xl bg-white/10 text-white/90 px-3.5 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                EXIF stripped · SHA-256: {lightbox.sha256_hex.slice(0, 12)}…
              </span>
              <span>
                {new Date(lightbox.captured_at || lightbox.created_at).toLocaleString(dateLocale)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
