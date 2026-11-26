import { useEffect, useState, type ChangeEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Camera,
  Check,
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
  defaultCategory = 'before',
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
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<MediaAttachmentItem | null>(null);

  useEffect(() => {
    if (!stagedFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(stagedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [stagedFile]);

  const queryKey = jobId ? ['job-media', jobId] : ['payment-media', paymentId];
  const mediaQuery = useQuery({
    queryKey,
    queryFn: () => (jobId ? api.listJobMedia(jobId) : api.listPaymentMedia(paymentId!)),
  });

  const canFeature = category === 'before' || category === 'after';

  const uploadMutation = useMutation({
    mutationFn: () => {
      if (!stagedFile) {
        throw new Error('No photo selected');
      }
      const chosenCategory: MediaCategory = lockPaymentProof ? 'payment_proof' : category;
      return api.uploadMedia({
        file: stagedFile,
        job_id: jobId,
        payment_id: paymentId,
        category: chosenCategory,
        caption: caption.trim() || undefined,
        is_portfolio_featured: canFeature && !lockPaymentProof ? featureInPortfolio : false,
      });
    },
    onSuccess: (created) => {
      setStagedFile(null);
      setCaption('');
      setFeatureInPortfolio(false);
      setUploadError(null);

      // Smart next-step prompt & auto-toggle between Before <-> After
      if (created.category === 'before' && !lockPaymentProof) {
        setCategory('after');
        setSavedBanner(t('media.savedBeforePrompt'));
      } else if (created.category === 'after' && !lockPaymentProof) {
        setCategory('before');
        setSavedBanner(t('media.savedAfterPrompt'));
      } else {
        setSavedBanner(t('media.savedGenericPrompt'));
      }

      void qc.invalidateQueries({ queryKey });
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      onChanged?.();
    },
    onError: (err) => {
      setUploadError(err instanceof Error ? err.message : t('common.errorGeneric'));
    },
  });

  const updateMediaMutation = useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: { category?: MediaCategory; is_portfolio_featured?: boolean };
    }) => api.updateMedia(id, patch),
    onSuccess: () => {
      setUploadError(null);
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
    setSavedBanner(null);
    setStagedFile(file);
  }

  function categoryBadge(cat: MediaCategory) {
    switch (cat) {
      case 'before':
        return { label: t('media.catBefore'), cls: 'bg-sky-100 text-sky-900 border-sky-200' };
      case 'after':
        return {
          label: t('media.catAfter'),
          cls: 'bg-emerald-100 text-emerald-900 border-emerald-200',
        };
      case 'issue_damage':
        return { label: t('media.catDamage'), cls: 'bg-red-100 text-red-900 border-red-200' };
      case 'payment_proof':
        return {
          label: t('media.catPaymentProof'),
          cls: 'bg-amber-100 text-amber-950 border-amber-200',
        };
    }
  }

  const items = mediaQuery.data?.items ?? [];

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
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

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-3 py-2 text-xs text-emerald-950 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
            <span>{t('media.optionalPrivacyNote')}</span>
          </div>

          {savedBanner && (
            <div className="rounded-xl bg-emerald-100 border border-emerald-300 px-3.5 py-2.5 text-xs font-semibold text-emerald-950 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>{savedBanner}</span>
            </div>
          )}

          {uploadError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800">
              {uploadError}
            </div>
          )}

          {/* Staged Upload Workflow: Pick -> Tag & Preview -> Explicit Save Photo */}
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3.5">
            {!stagedFile ? (
              <>
                <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  {t('media.stepPickPhoto')}
                </div>

                {!lockPaymentProof && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {(
                      [
                        ['before', t('media.catBefore')],
                        ['after', t('media.catAfter')],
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
                )}

                <div className="grid grid-cols-2 gap-2">
                  <label className="h-11 px-3 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition">
                    <Camera className="h-4 w-4" />
                    {t('media.takePhotoBtn')}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                  </label>

                  <label className="h-11 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition">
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
              </>
            ) : (
              /* Preview + Tag + Explicit Save Photo Button */
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-[#14532d]">
                    {t('media.stepTagAndSave')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setStagedFile(null)}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800 underline"
                  >
                    {t('media.changePhotoBtn')}
                  </button>
                </div>

                {previewUrl && (
                  <div className="relative rounded-xl overflow-hidden border border-slate-300 bg-black/5 max-h-52 flex items-center justify-center">
                    <img
                      src={previewUrl}
                      alt="Preview"
                      className="max-h-52 w-full object-contain"
                    />
                    <span
                      className={`absolute top-2 left-2 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                        categoryBadge(lockPaymentProof ? 'payment_proof' : category).cls
                      }`}
                    >
                      {categoryBadge(lockPaymentProof ? 'payment_proof' : category).label}
                    </span>
                  </div>
                )}

                {!lockPaymentProof && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {t('media.categoryLabel')}
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {(
                        [
                          ['before', t('media.catBefore')],
                          ['after', t('media.catAfter')],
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

                <button
                  type="button"
                  disabled={uploadMutation.isPending}
                  onClick={() => uploadMutation.mutate()}
                  className="w-full h-12 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-xs disabled:opacity-60"
                >
                  <Check className="h-4 w-4" />
                  {uploadMutation.isPending ? t('media.uploading') : t('media.savePhotoBtn')}
                </button>
              </div>
            )}
          </div>

          {/* Saved Photos Grid (with inline category switcher!) */}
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
                          className={`absolute top-1.5 left-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        {item.is_portfolio_featured && (
                          <span className="absolute top-1.5 right-1.5 rounded-full bg-amber-400 text-amber-950 p-1 shadow">
                            <Star className="h-3 w-3 fill-current" />
                          </span>
                        )}
                      </button>

                      <div className="p-2 space-y-1.5 text-xs">
                        {!lockPaymentProof && (
                          <select
                            value={item.category}
                            onChange={(e) =>
                              updateMediaMutation.mutate({
                                id: item.id,
                                patch: { category: e.target.value as MediaCategory },
                              })
                            }
                            aria-label={t('media.categoryLabel')}
                            className="w-full h-7 rounded-lg border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-semibold text-slate-800"
                          >
                            <option value="before">{t('media.catBefore')}</option>
                            <option value="after">{t('media.catAfter')}</option>
                            <option value="issue_damage">{t('media.catDamage')}</option>
                            <option value="payment_proof">{t('media.catPaymentProof')}</option>
                          </select>
                        )}
                        <div className="flex items-center justify-between gap-1">
                          <div className="min-w-0">
                            {item.caption && (
                              <div className="font-medium text-slate-800 truncate">
                                {item.caption}
                              </div>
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
                                onClick={() =>
                                  updateMediaMutation.mutate({
                                    id: item.id,
                                    patch: { is_portfolio_featured: !item.is_portfolio_featured },
                                  })
                                }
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
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Clear Footer Done Button */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold"
          >
            {t('common.done')}
          </button>
        </div>
      </div>

      {/* Full-Size Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex flex-col items-center justify-center p-4"
          onClick={() => setLightbox(null)}
        >
          <div className="max-w-2xl w-full space-y-3" onClick={(e) => e.stopPropagation()}>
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
