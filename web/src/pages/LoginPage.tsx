import { useState, type FormEvent } from 'react';
import { ShieldCheck, Sprout, Sparkles, Lock, ArrowRight, WifiOff, RefreshCw } from 'lucide-react';
import { api, ApiError, APP_VERSION } from '../lib/api';
import { useAuth } from '../lib/auth';
import { LanguageToggle, useI18n } from '../lib/i18n';

export function LoginPage() {
  const { status, setSession, serverUnreachable, retryConnection } = useAuth();
  const { t } = useI18n();
  const [mode, setMode] = useState<'login' | 'bootstrap'>(
    status?.needs_bootstrap ? 'bootstrap' : 'login',
  );

  const [businessName, setBusinessName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isBootstrap = status?.needs_bootstrap && mode === 'bootstrap';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (isBootstrap) {
        const session = await api.bootstrap({
          business_name: businessName,
          full_name: fullName,
          email,
          password,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Chicago',
        });
        setSession(session);
      } else {
        const session = await api.login({
          email,
          password,
          totp_code: needsTotp ? totpCode : undefined,
        });
        setSession(session);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'totp_required') {
        setNeedsTotp(true);
        setError(t('auth.totpRequiredMsg'));
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError(t('common.errorGeneric'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDemoLogin() {
    setError(null);
    setSubmitting(true);
    try {
      const session = await api.demoLogin();
      setSession(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.errorGeneric'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh flex flex-col justify-center px-4 py-10 bg-[#f3f5f4]">
      <div className="mx-auto w-full max-w-md">
        <div className="flex items-center justify-between gap-3 mb-6">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-12 w-12 rounded-2xl bg-[#14532d] text-emerald-200 flex items-center justify-center shadow-sm shrink-0">
              <Sprout className="h-7 w-7" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight text-[#0f1f17]">TurfLedger</h1>
              <p className="text-xs sm:text-sm text-slate-600">{t('app.tagline')}</p>
            </div>
          </div>
          <LanguageToggle />
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-lg font-semibold text-[#0f1f17]">
              {isBootstrap
                ? t('auth.setupTitle')
                : needsTotp
                  ? t('auth.totpTitle')
                  : t('auth.signInTitle')}
            </h2>
            {status?.needs_bootstrap && (
              <button
                type="button"
                onClick={() => setMode(mode === 'bootstrap' ? 'login' : 'bootstrap')}
                className="text-xs font-medium text-[#15803d] hover:underline"
              >
                {isBootstrap ? t('auth.haveAccount') : t('auth.firstTimeSetup')}
              </button>
            )}
          </div>

          {serverUnreachable && (
            <div className="mb-4 rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-3 text-sm text-amber-950 space-y-2">
              <div className="flex items-start gap-2">
                <WifiOff className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">{t('auth.serverOfflineTitle')}</div>
                  <div className="text-xs text-amber-900 mt-0.5">{t('auth.serverOfflineBody')}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void retryConnection()}
                className="h-8 px-3 rounded-lg bg-amber-200/80 hover:bg-amber-200 text-amber-950 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t('auth.retryConnection')}
              </button>
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {isBootstrap && (
              <>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    {t('auth.businessName')}
                  </label>
                  <input
                    required
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="GreenEdge Lawn Care"
                    className="w-full h-12 rounded-xl border border-slate-300 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    {t('auth.ownerFullName')}
                  </label>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full h-12 rounded-xl border border-slate-300 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </>
            )}

            {!needsTotp && (
              <>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    {t('auth.email')}
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@business.com"
                    className="w-full h-12 rounded-xl border border-slate-300 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    {t('auth.password')}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    autoComplete={isBootstrap ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('auth.passwordHint')}
                    className="w-full h-12 rounded-xl border border-slate-300 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </>
            )}

            {needsTotp && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  {t('auth.totpInputLabel')}
                </label>
                <input
                  required
                  autoFocus
                  inputMode="text"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456 or XXXX-XXXX"
                  className="w-full h-12 rounded-xl border border-slate-300 px-3.5 text-lg tracking-widest font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
                <button
                  type="button"
                  onClick={() => {
                    setNeedsTotp(false);
                    setTotpCode('');
                    setError(null);
                  }}
                  className="mt-2 text-xs text-slate-600 hover:underline"
                >
                  {t('auth.backToLogin')}
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-12 rounded-xl bg-[#14532d] hover:bg-[#166534] active:scale-[0.99] text-white font-semibold text-base flex items-center justify-center gap-2 transition disabled:opacity-60"
            >
              <Lock className="h-4 w-4" />
              {submitting
                ? t('common.pleaseWait')
                : isBootstrap
                  ? t('auth.createOwnerBtn')
                  : needsTotp
                    ? t('auth.verifySignInBtn')
                    : t('auth.signInBtn')}
            </button>

            {!isBootstrap && !needsTotp && (
              <p className="text-center text-xs text-slate-500 pt-1">
                {t('auth.forgotPasswordHint')}
              </p>
            )}
          </form>

          {status?.demo_enabled && (
            <div className="mt-6 pt-5 border-t border-slate-200">
              <button
                type="button"
                disabled={submitting}
                onClick={handleDemoLogin}
                className="w-full h-12 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-[#14532d] font-semibold text-sm flex items-center justify-center gap-2 transition disabled:opacity-60"
              >
                <Sparkles className="h-4 w-4" />
                {t('auth.demoBtn')}
                <ArrowRight className="h-4 w-4" />
              </button>
              <p className="mt-2 text-center text-xs text-slate-500">{t('auth.demoSubtext')}</p>
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-col items-center justify-center gap-1 text-xs text-slate-500 text-center">
          <div className="flex items-center justify-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
            <span>{t('auth.footerBadge')}</span>
          </div>
          <span className="font-mono text-[11px] text-slate-400">TurfLedger {APP_VERSION}</span>
        </div>
      </div>
    </div>
  );
}
