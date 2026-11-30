import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  Home,
  Image as ImageIcon,
  Pencil,
  Repeat,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  addDaysLocal,
  api,
  capitalizeLocalizedDate,
  formatPhoneDisplay,
  toISODateLocal,
  type MediaAttachmentItem,
  type MediaCategory,
} from '../lib/api';
import { useI18n } from '../lib/i18n';

interface JobPhotoGroup {
  jobKey: string;
  jobTitle: string;
  isRecurring: boolean;
  before: MediaAttachmentItem[];
  after: MediaAttachmentItem[];
}

interface ResidencePhotoGroup {
  residenceKey: string;
  clientName: string;
  clientPhone: string;
  address: string;
  propertyLabel: string;
  cityState: string;
  jobs: JobPhotoGroup[];
}

interface DayPhotoGroup {
  dateISO: string;
  residences: ResidencePhotoGroup[];
  totalPhotos: number;
}

type TimeRangePreset = 'all' | '7d' | '30d' | 'month' | 'custom';
type JobTypeFilter = 'all' | 'lawn_care' | 'one_off';

export function PortfolioView() {
  const qc = useQueryClient();
  const { t, locale } = useI18n();
  const dateLocale = locale === 'es' ? 'es-US' : 'en-US';
  const todayISO = toISODateLocal(new Date());

  const [scope, setScope] = useState<'all' | 'featured'>('all');
  const [filter, setFilter] = useState<'all' | 'before' | 'after'>('all');
  const [jobTypeFilter, setJobTypeFilter] = useState<JobTypeFilter>('all');
  const [timeRange, setTimeRange] = useState<TimeRangePreset>('all');
  const [customFrom, setCustomFrom] = useState(() => addDaysLocal(todayISO, -30));
  const [customTo, setCustomTo] = useState(todayISO);
  const [search, setSearch] = useState('');
  const [editingPhoto, setEditingPhoto] = useState<MediaAttachmentItem | null>(null);
  const [editCategory, setEditCategory] = useState<MediaCategory>('after');
  const [editCaption, setEditCaption] = useState('');
  const [editFeatured, setEditFeatured] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const portfolioQuery = useQuery({
    queryKey: ['portfolio', scope],
    queryFn: () => api.listPortfolio(scope),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: { category?: MediaCategory; caption?: string; is_portfolio_featured?: boolean };
    }) => api.updateMedia(id, patch),
    onSuccess: () => {
      setEditingPhoto(null);
      setEditError(null);
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
      void qc.invalidateQueries({ queryKey: ['job-media'] });
      void qc.invalidateQueries({ queryKey: ['jobs'] });
    },
    onError: (err) => {
      setEditError(err instanceof Error ? err.message : t('common.errorGeneric'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteMedia(id),
    onSuccess: () => {
      setEditingPhoto(null);
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
      void qc.invalidateQueries({ queryKey: ['job-media'] });
      void qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  function openEditor(item: MediaAttachmentItem) {
    setEditingPhoto(item);
    setEditCategory(item.category);
    setEditCaption(item.caption || '');
    setEditFeatured(item.is_portfolio_featured);
    setEditError(null);
  }

  const allItems = portfolioQuery.data?.items ?? [];

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    const min7d = addDaysLocal(todayISO, -6);
    const min30d = addDaysLocal(todayISO, -29);
    const monthPrefix = todayISO.slice(0, 7); // YYYY-MM

    return allItems.filter((item) => {
      if (filter !== 'all' && item.category !== filter) return false;
      if (jobTypeFilter === 'lawn_care' && !item.job_is_recurring) return false;
      if (jobTypeFilter === 'one_off' && item.job_is_recurring) return false;

      const itemDate = item.job_date || (item.captured_at || item.created_at).slice(0, 10);
      if (timeRange === '7d' && itemDate < min7d) return false;
      if (timeRange === '30d' && itemDate < min30d) return false;
      if (timeRange === 'month' && !itemDate.startsWith(monthPrefix)) return false;
      if (timeRange === 'custom') {
        if (customFrom && itemDate < customFrom) return false;
        if (customTo && itemDate > customTo) return false;
      }

      if (!q) return true;
      const haystack = [
        item.client_name,
        item.client_phone,
        item.property_address,
        item.property_label,
        item.property_city,
        item.property_state,
        item.property_postal_code,
        item.job_title,
        item.caption,
        itemDate,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (haystack.includes(q)) return true;
      if (qDigits.length >= 3 && item.client_phone) {
        const phoneDigits = item.client_phone.replace(/\D/g, '');
        if (phoneDigits.includes(qDigits)) return true;
      }
      return false;
    });
  }, [allItems, filter, jobTypeFilter, timeRange, customFrom, customTo, search, todayISO]);

  // Group cleanly by Day -> Residence -> Job -> Before / After
  const dayGroups: DayPhotoGroup[] = useMemo(() => {
    const dayMap = new Map<string, Map<string, Map<string, JobPhotoGroup>>>();
    const resMeta = new Map<
      string,
      {
        clientName: string;
        clientPhone: string;
        address: string;
        propertyLabel: string;
        cityState: string;
      }
    >();

    for (const item of filteredItems) {
      const dateISO = item.job_date || (item.captured_at || item.created_at).slice(0, 10);
      const resKey = item.property_id || item.property_address || 'unknown-house';
      const jobKey = item.job_id || 'general';

      if (!resMeta.has(resKey)) {
        resMeta.set(resKey, {
          clientName: item.client_name || t('portfolio.yardWorkFallback'),
          clientPhone: item.client_phone || '',
          address: item.property_address || '',
          propertyLabel: item.property_label || '',
          cityState: [item.property_city, item.property_state].filter(Boolean).join(', '),
        });
      }

      let resMap = dayMap.get(dateISO);
      if (!resMap) {
        resMap = new Map();
        dayMap.set(dateISO, resMap);
      }
      let jobMap = resMap.get(resKey);
      if (!jobMap) {
        jobMap = new Map();
        resMap.set(resKey, jobMap);
      }
      let jGroup = jobMap.get(jobKey);
      if (!jGroup) {
        jGroup = {
          jobKey,
          jobTitle:
            item.job_title ||
            (item.job_is_recurring ? t('jobType.lawnCare') : t('jobType.oneOff')),
          isRecurring: Boolean(item.job_is_recurring),
          before: [],
          after: [],
        };
        jobMap.set(jobKey, jGroup);
      }
      if (item.category === 'before') {
        jGroup.before.push(item);
      } else {
        jGroup.after.push(item);
      }
    }

    return Array.from(dayMap.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([dateISO, resMap]) => {
        let totalPhotos = 0;
        const residences: ResidencePhotoGroup[] = Array.from(resMap.entries()).map(
          ([residenceKey, jobMap]) => {
            const meta = resMeta.get(residenceKey)!;
            const jobs = Array.from(jobMap.values());
            for (const j of jobs) totalPhotos += j.before.length + j.after.length;
            return {
              residenceKey,
              ...meta,
              jobs,
            };
          },
        );
        return { dateISO, residences, totalPhotos };
      });
  }, [filteredItems, t]);

  function formatDayHeading(iso: string): string {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    const raw = new Date(y, m - 1, d).toLocaleDateString(dateLocale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    return capitalizeLocalizedDate(raw, locale);
  }

  function renderPhotoTile(item: MediaAttachmentItem) {
    return (
      <div
        key={item.id}
        className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col"
      >
        <button
          type="button"
          onClick={() => openEditor(item)}
          className="relative aspect-[4/3] bg-slate-100 overflow-hidden group"
        >
          <img
            src={item.thumb_url}
            alt={item.caption || item.category}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-[1.03] transition duration-200"
          />
          <span
            className={`absolute top-1.5 left-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
              item.category === 'after'
                ? 'bg-emerald-600 text-white'
                : 'bg-sky-600 text-white'
            }`}
          >
            {item.category === 'after' ? t('media.catAfter') : t('media.catBefore')}
          </span>
          {item.is_portfolio_featured && (
            <span className="absolute top-1.5 right-1.5 rounded-full bg-amber-400 text-amber-950 p-1 shadow">
              <Star className="h-3 w-3 fill-current" />
            </span>
          )}
        </button>

        {/* Quick inline actions right on every card: Before/After dropdown, Star, Edit */}
        <div className="p-2 space-y-1.5 text-xs">
          {item.caption && (
            <div className="font-medium text-slate-800 truncate">{item.caption}</div>
          )}
          <div className="flex items-center gap-1">
            <select
              value={item.category}
              onChange={(e) =>
                updateMutation.mutate({
                  id: item.id,
                  patch: { category: e.target.value as MediaCategory },
                })
              }
              aria-label={t('media.categoryLabel')}
              className="flex-1 min-w-0 h-7 rounded-lg border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-semibold text-slate-800"
            >
              <option value="before">{t('media.catBefore')}</option>
              <option value="after">{t('media.catAfter')}</option>
              <option value="issue_damage">{t('media.catDamage')}</option>
              <option value="payment_proof">{t('media.catPaymentProof')}</option>
            </select>

            <button
              type="button"
              onClick={() =>
                updateMutation.mutate({
                  id: item.id,
                  patch: { is_portfolio_featured: !item.is_portfolio_featured },
                })
              }
              title={
                item.is_portfolio_featured ? t('portfolio.unfeatureBtn') : t('portfolio.featureBtn')
              }
              className={`h-7 w-7 rounded-lg border flex items-center justify-center shrink-0 ${
                item.is_portfolio_featured
                  ? 'bg-amber-50 border-amber-300 text-amber-600'
                  : 'bg-slate-50 border-slate-200 text-slate-400 hover:text-amber-600'
              }`}
            >
              <Star className={`h-3.5 w-3.5 ${item.is_portfolio_featured ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => openEditor(item)}
              title={t('portfolio.editPhotoTitle')}
              className="h-7 w-7 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 flex items-center justify-center shrink-0"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Filters */}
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

        {/* Scope Toggle (All Yard Photos vs Featured Only) + Search */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 shrink-0">
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`h-8 px-3 rounded-lg text-xs font-semibold transition ${
                scope === 'all' ? 'bg-white text-[#14532d] shadow-xs' : 'text-slate-600'
              }`}
            >
              {t('portfolio.scopeAll')}
            </button>
            <button
              type="button"
              onClick={() => setScope('featured')}
              className={`h-8 px-3 rounded-lg text-xs font-semibold transition flex items-center gap-1 ${
                scope === 'featured' ? 'bg-white text-[#14532d] shadow-xs' : 'text-slate-600'
              }`}
            >
              <Star className="h-3 w-3 text-amber-500 fill-current" />
              {t('portfolio.scopeFeatured')}
            </button>
          </div>

          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('portfolio.searchPlaceholder')}
              className="w-full h-10 rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
        </div>

        {/* Photo Type, Job Type (Lawn Care vs One-Off), and Time Frame Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1">
            {(
              [
                ['all', `${t('portfolio.filterAll')} (${filteredItems.length})`],
                ['before', t('media.catBefore')],
                ['after', t('media.catAfter')],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setFilter(val)}
                className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition ${
                  filter === val
                    ? 'bg-[#14532d] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex gap-1">
            {(
              [
                ['all', t('portfolio.jobTypeAll')],
                ['lawn_care', t('jobType.lawnCare')],
                ['one_off', t('jobType.oneOff')],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setJobTypeFilter(val)}
                className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition ${
                  jobTypeFilter === val
                    ? val === 'one_off'
                      ? 'bg-violet-700 text-white'
                      : 'bg-emerald-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            value={timeRange}
            onChange={(e) => setTimeRange(e.target.value as TimeRangePreset)}
            className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700"
          >
            <option value="all">{t('portfolio.timeAll')}</option>
            <option value="7d">{t('portfolio.time7d')}</option>
            <option value="30d">{t('portfolio.time30d')}</option>
            <option value="month">{t('portfolio.timeMonth')}</option>
            <option value="custom">{t('portfolio.timeCustom')}</option>
          </select>
        </div>

        {timeRange === 'custom' && (
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <label className="text-[11px] font-semibold text-slate-600 space-y-1">
              <span>{t('portfolio.fromDate')}</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
              />
            </label>
            <label className="text-[11px] font-semibold text-slate-600 space-y-1">
              <span>{t('portfolio.toDate')}</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
              />
            </label>
          </div>
        )}
      </div>

      {/* Grouped Timeline: Day -> Residence -> Job -> Before / After */}
      {portfolioQuery.isLoading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 text-sm text-slate-500">
          {t('route.loading')}
        </div>
      ) : dayGroups.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2">
          <ImageIcon className="h-8 w-8 text-slate-400 mx-auto" />
          <p className="font-semibold text-slate-800">{t('portfolio.emptyTitle')}</p>
          <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
            {t('portfolio.emptyBody')}
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {dayGroups.map((day) => (
            <section key={day.dateISO} className="space-y-3">
              {/* Day Sticky Header */}
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0f1f17]">
                  <CalendarDays className="h-4 w-4 text-[#14532d]" />
                  {formatDayHeading(day.dateISO)}
                </div>
                <span className="text-xs font-semibold text-slate-500">
                  {day.residences.length}{' '}
                  {day.residences.length === 1 ? t('crm.propertySingular') : t('crm.propertyPlural')}{' '}
                  · {day.totalPhotos} {t('media.photosBtn').toLowerCase()}
                </span>
              </div>

              {/* Residence Cards for This Day */}
              {day.residences.map((res) => (
                <div
                  key={`${day.dateISO}-${res.residenceKey}`}
                  className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs"
                >
                  {/* Residence Header */}
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-sm sm:text-base text-[#0f1f17] flex items-center gap-1.5 truncate">
                        <Home className="h-4 w-4 text-[#14532d] shrink-0" />
                        <span className="truncate">{res.clientName}</span>
                        {res.clientPhone && (
                          <span className="text-xs font-normal text-slate-500 shrink-0">
                            · {formatPhoneDisplay(res.clientPhone)}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 truncate">
                        {res.propertyLabel ? `${res.propertyLabel} · ` : ''}
                        {res.address}
                        {res.cityState ? `, ${res.cityState}` : ''}
                      </div>
                    </div>
                  </div>

                  {/* Jobs at This Residence on This Day */}
                  <div className="divide-y divide-slate-100">
                    {res.jobs.map((job) => {
                      const hasBoth = job.before.length > 0 && job.after.length > 0;
                      return (
                        <div key={job.jobKey} className="p-3.5 space-y-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                job.isRecurring
                                  ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                                  : 'bg-violet-50 text-violet-900 border border-violet-200'
                              }`}
                            >
                              {job.isRecurring ? (
                                <Repeat className="h-3 w-3" />
                              ) : (
                                <Sparkles className="h-3 w-3" />
                              )}
                              {job.jobTitle}
                            </span>
                            {job.before.length > 0 && (
                              <span className="rounded-full bg-sky-100 text-sky-900 px-2 py-0.5 text-[10px] font-bold">
                                {job.before.length} {t('media.catBefore')}
                              </span>
                            )}
                            {job.after.length > 0 && (
                              <span className="rounded-full bg-emerald-100 text-emerald-900 px-2 py-0.5 text-[10px] font-bold">
                                {job.after.length} {t('media.catAfter')}
                              </span>
                            )}
                          </div>

                          {hasBoth ? (
                            /* Side-by-Side Before & After Comparison */
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="rounded-xl bg-sky-50/50 border border-sky-200/80 p-2.5 space-y-2">
                                <div className="text-[11px] font-bold uppercase tracking-wide text-sky-900">
                                  {t('media.catBefore')} ({job.before.length})
                                </div>
                                <div className="grid grid-cols-1 gap-2">
                                  {job.before.map(renderPhotoTile)}
                                </div>
                              </div>

                              <div className="rounded-xl bg-emerald-50/50 border border-emerald-200/80 p-2.5 space-y-2">
                                <div className="text-[11px] font-bold uppercase tracking-wide text-emerald-900">
                                  {t('media.catAfter')} ({job.after.length})
                                </div>
                                <div className="grid grid-cols-1 gap-2">
                                  {job.after.map(renderPhotoTile)}
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                              {[...job.before, ...job.after].map(renderPhotoTile)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}

      {/* Full-Size Viewer + Direct Edit Modal */}
      {editingPhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setEditingPhoto(null)}
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold text-[#0f1f17] truncate">
                  {editingPhoto.client_name || t('portfolio.editPhotoTitle')}
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {editingPhoto.property_address}
                  {editingPhoto.job_date ? ` · ${editingPhoto.job_date}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingPhoto(null)}
                className="h-9 w-9 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3.5">
              <div className="rounded-xl bg-black/95 overflow-hidden flex items-center justify-center max-h-72">
                <img
                  src={editingPhoto.full_url}
                  alt={editingPhoto.caption || editingPhoto.category}
                  className="max-h-72 w-full object-contain"
                />
              </div>

              {editError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800">
                  {editError}
                </div>
              )}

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
                        setEditCategory(val);
                        if (val !== 'before' && val !== 'after') {
                          setEditFeatured(false);
                        }
                      }}
                      className={`h-9 rounded-lg text-xs font-semibold border transition ${
                        editCategory === val
                          ? 'bg-[#14532d] text-white border-[#14532d]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <input
                value={editCaption}
                onChange={(e) => setEditCaption(e.target.value)}
                placeholder={t('media.captionPlaceholder')}
                className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />

              {(editCategory === 'before' || editCategory === 'after') && (
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editFeatured}
                    onChange={(e) => setEditFeatured(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#14532d]"
                  />
                  <Star className="h-3.5 w-3.5 text-amber-500" />
                  {t('media.featureInPortfolio')}
                </label>
              )}

              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  EXIF stripped · SHA-256: {editingPhoto.sha256_hex.slice(0, 12)}…
                </span>
                <span>
                  {new Date(editingPhoto.captured_at || editingPhoto.created_at).toLocaleString(
                    dateLocale,
                  )}
                </span>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(editingPhoto.id)}
                  className="h-11 px-3.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Trash2 className="h-4 w-4" />
                  {t('common.remove')}
                </button>
                <button
                  type="button"
                  disabled={updateMutation.isPending}
                  onClick={() =>
                    updateMutation.mutate({
                      id: editingPhoto.id,
                      patch: {
                        category: editCategory,
                        caption: editCaption,
                        is_portfolio_featured:
                          editCategory === 'before' || editCategory === 'after'
                            ? editFeatured
                            : false,
                      },
                    })
                  }
                  className="flex-1 h-11 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <Check className="h-4 w-4" />
                  {updateMutation.isPending ? t('common.saving') : t('common.save')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
