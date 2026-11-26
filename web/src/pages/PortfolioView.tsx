import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CheckCircle2, Image as ImageIcon, ShieldCheck, Star, X } from 'lucide-react';
import { api, type MediaAttachmentItem } from '../lib/api';
import { useI18n } from '../lib/i18n';

export function PortfolioView() {
  const qc = useQueryClient();
  const { t, locale } = useI18n();
  const dateLocale = locale === 'es' ? 'es-US' : 'en-US';
  const [filter, setFilter] = useState<'all' | 'before' | 'after'>('all');
  const [lightbox, setLightbox] = useState<MediaAttachmentItem | null>(null);

  const portfolioQuery = useQuery({
    queryKey: ['portfolio'],
    queryFn: api.listPortfolio,
  });

  const unfeatureMutation = useMutation({
    mutationFn: (id: string) => api.updateMedia(id, { is_portfolio_featured: false }),
    onSuccess: () => {
      setLightbox(null);
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
    },
  });

  const allItems = portfolioQuery.data?.items ?? [];
  const items =
    filter === 'all' ? allItems : allItems.filter((item) => item.category === filter);

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#0f1f17] flex items-center gap-2">
              <Camera className="h-5 w-5 text-[#14532d]" />
              {t('portfolio.title')}
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">{t('portfolio.subtitle')}</p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 shrink-0">
            <ShieldCheck className="h-3.5 w-3.5" />
            {t('portfolio.privacyBadge')}
          </span>
        </div>

        <div className="flex gap-1.5">
          {(
            [
              ['all', `${t('portfolio.filterAll')} (${allItems.length})`],
              ['after', t('media.catAfter')],
              ['before', t('media.catBefore')],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setFilter(val)}
              className={`h-9 px-3 rounded-xl text-xs font-semibold transition ${
                filter === val
                  ? 'bg-[#14532d] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {portfolioQuery.isLoading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 text-sm text-slate-500">
          {t('route.loading')}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2">
          <ImageIcon className="h-8 w-8 text-slate-400 mx-auto" />
          <p className="font-semibold text-slate-800">{t('portfolio.emptyTitle')}</p>
          <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
            {t('portfolio.emptyBody')}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs flex flex-col"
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
                  className="w-full h-full object-cover hover:scale-[1.03] transition duration-200"
                />
                <span
                  className={`absolute top-2 left-2 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                    item.category === 'after'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-sky-600 text-white'
                  }`}
                >
                  {item.category === 'after' ? t('media.catAfter') : t('media.catBefore')}
                </span>
              </button>
              <div className="p-2.5 flex items-start justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">
                    {item.caption || item.property_label || t('portfolio.yardWorkFallback')}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {[item.property_city, item.property_state].filter(Boolean).join(', ')}
                    {item.job_date ? ` · ${item.job_date}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => unfeatureMutation.mutate(item.id)}
                  title={t('portfolio.unfeatureBtn')}
                  className="h-7 w-7 rounded-lg bg-amber-50 border border-amber-200 text-amber-600 hover:bg-amber-100 flex items-center justify-center shrink-0"
                >
                  <Star className="h-3.5 w-3.5 fill-current" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {lightbox && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setLightbox(null)}
        >
          <div
            className="max-w-2xl w-full space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between text-white">
              <div>
                <div className="text-sm font-bold">
                  {lightbox.caption || lightbox.property_label || t('portfolio.yardWorkFallback')}
                </div>
                <div className="text-xs text-white/70">
                  {[lightbox.property_city, lightbox.property_state].filter(Boolean).join(', ')}
                  {lightbox.job_date ? ` · ${lightbox.job_date}` : ''}
                </div>
              </div>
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
