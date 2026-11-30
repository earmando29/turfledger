import { useEffect, useState, type ChangeEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Camera,
  ClipboardList,
  Download,
  LogOut,
  RefreshCw,
  Shield,
  Sprout,
  Upload,
  Users,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api, APP_VERSION } from '../lib/api';
import { useAuth } from '../lib/auth';
import { LanguageToggle, useI18n } from '../lib/i18n';
import { QUEUED_OFFLINE_EVENT, useOutboxStatus } from '../lib/outbox';
import { ClientsView } from './ClientsView';
import { LedgerView } from './LedgerView';
import { PortfolioView } from './PortfolioView';
import { ScheduleView, TodayRouteView } from './RouteView';

type Tab = 'today' | 'schedule' | 'clients' | 'ledger' | 'gallery';

function parseRouteFromLocation(): { tab: Tab; security: boolean } {
  const path = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (path === 'security') return { tab: 'today', security: true };
  if (
    path === 'schedule' ||
    path === 'clients' ||
    path === 'ledger' ||
    path === 'today' ||
    path === 'gallery'
  ) {
    return { tab: path, security: false };
  }
  return { tab: 'today', security: false };
}

export function AppShell() {
  const qc = useQueryClient();
  const { session, status, logout, refresh } = useAuth();
  const { t, locale } = useI18n();
  const initialRoute = parseRouteFromLocation();
  const [tab, setTab] = useState<Tab>(initialRoute.tab);
  const [showSecurity, setShowSecurity] = useState(initialRoute.security);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [offlineToast, setOfflineToast] = useState(false);
  const { isOnline, pendingCount, syncing, syncNow } = useOutboxStatus(() => {
    void qc.invalidateQueries({ queryKey: ['jobs'] });
    void qc.invalidateQueries({ queryKey: ['ledger'] });
  });

  useEffect(() => {
    const onQueued = () => {
      setOfflineToast(true);
      window.setTimeout(() => setOfflineToast(false), 4500);
    };
    window.addEventListener(QUEUED_OFFLINE_EVENT, onQueued);
    return () => window.removeEventListener(QUEUED_OFFLINE_EVENT, onQueued);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = parseRouteFromLocation();
      setTab(next.tab);
      setShowSecurity(next.security);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigateTab(nextTab: Tab) {
    setShowSecurity(false);
    setTab(nextTab);
    const targetPath = `/${nextTab}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
  }

  function toggleSecurityPanel(open?: boolean) {
    const next = open ?? !showSecurity;
    setShowSecurity(next);
    const targetPath = next ? '/security' : `/${tab}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
  }

  // TOTP enrollment & password change state
  const [setupData, setSetupData] = useState<{ secret: string; otpauth_url: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [secMsg, setSecMsg] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPass, setChangingPass] = useState(false);

  const auditQuery = useQuery({
    queryKey: ['audit-logs'],
    queryFn: api.recentAuditLogs,
    enabled: showSecurity,
  });

  if (!session) return null;

  async function startTotpSetup() {
    setSecMsg(null);
    try {
      const data = await api.totpSetup();
      setSetupData(data);
    } catch (err) {
      setSecMsg(err instanceof Error ? err.message : t('common.errorGeneric'));
    }
  }

  async function confirmTotp() {
    setSecMsg(null);
    try {
      const res = await api.totpConfirm(totpCode);
      setRecoveryCodes(res.recovery_codes);
      setSetupData(null);
      setTotpCode('');
      await refresh();
    } catch (err) {
      setSecMsg(err instanceof Error ? err.message : t('common.errorGeneric'));
    }
  }

  async function disableTotp() {
    setSecMsg(null);
    try {
      await api.totpDisable(totpCode);
      setTotpCode('');
      setSecMsg(t('sec.disabledMsg'));
      await refresh();
    } catch (err) {
      setSecMsg(err instanceof Error ? err.message : t('common.errorGeneric'));
    }
  }

  async function handleChangePassword() {
    setSecMsg(null);
    setChangingPass(true);
    try {
      await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setSecMsg(t('sec.passwordUpdatedMsg'));
    } catch (err) {
      setSecMsg(err instanceof Error ? err.message : t('common.errorGeneric'));
    } finally {
      setChangingPass(false);
    }
  }

  async function handleBackupUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupStatus(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.backupImport(parsed);
      setBackupStatus(
        `${t('backup.restoredMsg')} (${res.restored_clients} clients, ${res.restored_properties} properties, ${res.restored_jobs} jobs, ${res.restored_payments} payments)`,
      );
      void qc.invalidateQueries();
    } catch (err) {
      setBackupStatus(err instanceof Error ? err.message : t('common.errorGeneric'));
    }
  }

  const navItems: { id: Tab; label: string; icon: typeof ClipboardList }[] = [
    { id: 'today', label: t('nav.today'), icon: ClipboardList },
    { id: 'schedule', label: t('nav.schedule'), icon: CalendarDays },
    { id: 'clients', label: t('nav.clients'), icon: Users },
    { id: 'ledger', label: t('nav.ledger'), icon: Wallet },
    { id: 'gallery', label: t('nav.gallery'), icon: Camera },
  ];

  const dateLocale = locale === 'es' ? 'es-US' : 'en-US';
  const serverVersion = status?.version;
  const hasNewerServerVersion = Boolean(
    serverVersion &&
      serverVersion !== APP_VERSION &&
      /^v\d+\.\d+\.\d+/.test(serverVersion) &&
      /^v\d+\.\d+\.\d+/.test(APP_VERSION),
  );

  return (
    <div className="min-h-dvh flex flex-col bg-[#f3f5f4] text-[#0f1f17]">
      {session.organization.is_demo && (
        <div className="bg-amber-100 border-b border-amber-300 px-4 py-2 text-center text-xs font-medium text-amber-950">
          {t('shell.demoBanner')}
        </div>
      )}

      {/* Top Header */}
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-3 sm:px-4 h-16 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-[#14532d] text-emerald-200 flex items-center justify-center shrink-0">
            <Sprout className="h-5 w-5" />
          </div>
          <div className="truncate">
            <div className="font-bold text-sm sm:text-base leading-tight truncate">
              {session.organization.name}
            </div>
            <div className="text-xs text-slate-500 flex items-center gap-1.5">
              <span className="truncate">{session.user.full_name}</span>
              <span>·</span>
              {pendingCount > 0 ? (
                <button
                  type="button"
                  onClick={() => void syncNow()}
                  disabled={!isOnline || syncing}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-bold text-amber-950 shrink-0 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing
                    ? t('shell.syncing')
                    : `${t('shell.pendingSync')} (${pendingCount})`}
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium shrink-0">
                  {isOnline ? (
                    <Wifi className="h-3 w-3" />
                  ) : (
                    <WifiOff className="h-3 w-3 text-amber-600" />
                  )}
                  {isOnline ? t('shell.synced') : t('shell.offline')}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <LanguageToggle />
          <button
            type="button"
            onClick={() => toggleSecurityPanel()}
            className="h-10 px-2.5 sm:px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-sm font-medium flex items-center gap-1.5"
            title={t('shell.security')}
          >
            <Shield className="h-4 w-4 text-emerald-800" />
            <span className="hidden sm:inline">{t('shell.security')}</span>
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="h-10 w-10 rounded-xl border border-slate-200 bg-slate-50 hover:bg-red-50 hover:text-red-700 flex items-center justify-center"
            title={t('shell.signOut')}
            aria-label={t('shell.signOut')}
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-3xl px-4 py-5 pb-24 space-y-4">
        {offlineToast && (
          <div className="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 text-xs font-semibold text-amber-950 flex items-center gap-2 shadow-xs">
            <WifiOff className="h-4 w-4 text-amber-700 shrink-0" />
            <span>{t('shell.savedOfflineNotice')}</span>
          </div>
        )}
        {showSecurity ? (
          <section className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold">{t('sec.title')}</h2>
                  <p className="text-sm text-slate-600">
                    {session.user.email} · {t('sec.role')}:{' '}
                    <span className="font-semibold uppercase">{session.role}</span> ·{' '}
                    <span className="font-mono text-xs text-slate-500">{APP_VERSION}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleSecurityPanel(false)}
                  className="text-sm font-medium text-[#15803d] hover:underline"
                >
                  {t('common.done')}
                </button>
              </div>

              {secMsg && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-sm text-amber-900">
                  {secMsg}
                </div>
              )}

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-sm">{t('sec.totpHeading')}</div>
                    <div className="text-xs text-slate-600">
                      {t('sec.status')}:{' '}
                      {session.user.totp_enabled ? (
                        <span className="text-emerald-700 font-semibold">{t('sec.enabled')}</span>
                      ) : (
                        <span className="text-slate-700 font-medium">{t('sec.notEnabled')}</span>
                      )}
                    </div>
                  </div>
                  {!session.user.totp_enabled && !setupData && (
                    <button
                      type="button"
                      disabled={session.organization.is_demo}
                      onClick={() => void startTotpSetup()}
                      className="h-10 px-4 rounded-xl bg-[#14532d] text-white text-sm font-semibold disabled:opacity-50"
                    >
                      {t('sec.enable2fa')}
                    </button>
                  )}
                </div>

                {setupData && (
                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    <p className="text-xs text-slate-700">{t('sec.totpInstructions')}</p>
                    <code className="block rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs font-mono break-all select-all">
                      {setupData.secret}
                    </code>
                    <div className="flex gap-2">
                      <input
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                        placeholder={t('sec.codePlaceholder')}
                        className="flex-1 h-11 rounded-xl border border-slate-300 px-3 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => void confirmTotp()}
                        className="h-11 px-4 rounded-xl bg-[#14532d] text-white text-sm font-semibold"
                      >
                        {t('sec.verify')}
                      </button>
                    </div>
                  </div>
                )}

                {session.user.totp_enabled && !session.organization.is_demo && (
                  <div className="flex gap-2 pt-2 border-t border-slate-200">
                    <input
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder={t('sec.disablePlaceholder')}
                      className="flex-1 h-11 rounded-xl border border-slate-300 px-3 font-mono text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => void disableTotp()}
                      className="h-11 px-4 rounded-xl bg-red-600 text-white text-sm font-semibold"
                    >
                      {t('sec.disable')}
                    </button>
                  </div>
                )}

                {recoveryCodes && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 space-y-2">
                    <div className="text-xs font-bold text-emerald-900">
                      {t('sec.recoveryTitle')}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 font-mono text-xs text-emerald-950">
                      {recoveryCodes.map((c) => (
                        <div key={c} className="bg-white rounded px-2 py-1 border border-emerald-200">
                          {c}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {!session.organization.is_demo && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                  <div className="font-semibold text-sm">{t('sec.changePassHeading')}</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder={t('sec.currentPassword')}
                      autoComplete="current-password"
                      className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm"
                    />
                    <input
                      type="password"
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder={t('sec.newPassword')}
                      autoComplete="new-password"
                      className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={changingPass || !currentPassword || newPassword.length < 8}
                    onClick={() => void handleChangePassword()}
                    className="h-10 px-4 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white text-sm font-semibold disabled:opacity-50"
                  >
                    {changingPass ? t('common.saving') : t('sec.updatePasswordBtn')}
                  </button>
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <h3 className="text-base font-bold">{t('backup.title')}</h3>
              <p className="text-xs text-slate-600 leading-relaxed">{t('backup.desc')}</p>
              {backupStatus && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-medium text-emerald-950">
                  {backupStatus}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <a
                  href={api.backupExportUrl}
                  className="h-11 px-4 rounded-xl bg-[#14532d] hover:bg-[#166534] text-white text-sm font-semibold inline-flex items-center gap-2"
                >
                  <Download className="h-4 w-4" />
                  {t('backup.exportBtn')}
                </a>
                <label className="h-11 px-4 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer">
                  <Upload className="h-4 w-4" />
                  {t('backup.importBtn')}
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={(e) => void handleBackupUpload(e)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <h3 className="text-base font-bold">{t('sec.auditTitle')}</h3>
              {auditQuery.isLoading ? (
                <p className="text-sm text-slate-500">{t('sec.auditLoading')}</p>
              ) : (auditQuery.data?.items.length ?? 0) === 0 ? (
                <p className="text-sm text-slate-500">{t('sec.auditEmpty')}</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {auditQuery.data?.items.map((item) => (
                    <li key={item.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                      <div>
                        <span className="font-mono text-xs font-semibold bg-slate-100 px-2 py-0.5 rounded">
                          {item.action}
                        </span>
                        <span className="ml-2 text-slate-600 text-xs">
                          {item.entity_type} · {item.actor_role}
                        </span>
                      </div>
                      <span className="text-xs text-slate-500 shrink-0">
                        {new Date(item.created_at).toLocaleString(dateLocale)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        ) : tab === 'today' ? (
          <TodayRouteView />
        ) : tab === 'schedule' ? (
          <ScheduleView />
        ) : tab === 'clients' ? (
          <ClientsView />
        ) : tab === 'gallery' ? (
          <PortfolioView />
        ) : (
          <LedgerView />
        )}

        <footer className="pt-4 pb-1 flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-400">
          <span className="font-mono font-medium">TurfLedger {APP_VERSION}</span>
          {hasNewerServerVersion && serverVersion && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-300 px-2.5 py-0.5 text-[11px] font-semibold text-[#14532d] hover:bg-emerald-100"
            >
              <RefreshCw className="h-3 w-3" />
              {t('shell.updateAvailable')} ({serverVersion}) · {t('shell.refreshApp')}
            </button>
          )}
        </footer>
      </main>

      {/* Bottom Thumb Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-20 bg-white border-t border-slate-200 pb-safe">
        <div className="mx-auto max-w-3xl grid grid-cols-5 h-16">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = !showSecurity && tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => navigateTab(id)}
                className={`flex flex-col items-center justify-center gap-1 text-xs font-semibold transition ${
                  active ? 'text-[#14532d]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? 'stroke-[2.5]' : ''}`} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
