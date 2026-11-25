import { useState, type FormEvent } from 'react';
import { ShieldCheck, Sprout, Sparkles, Lock, ArrowRight } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';

export function LoginPage() {
  const { status, setSession } = useAuth();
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
        setError('Enter your 6-digit authenticator code (or a recovery code) to continue.');
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Something went wrong. Please try again.');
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
      setError(err instanceof Error ? err.message : 'Unable to launch demo');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh flex flex-col justify-center px-4 py-10 bg-[#f3f5f4]">
      <div className="mx-auto w-full max-w-md">
        <div className="flex items-center gap-3 mb-6">
          <div className="h-12 w-12 rounded-2xl bg-[#14532d] text-emerald-200 flex items-center justify-center shadow-sm">
            <Sprout className="h-7 w-7" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0f1f17]">TurfLedger</h1>
            <p className="text-sm text-slate-600">Lawn care routes, client ledger &amp; proof of work</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-lg font-semibold text-[#0f1f17]">
              {isBootstrap ? 'Set up owner workspace' : needsTotp ? 'Two-factor verification' : 'Owner Sign In'}
            </h2>
            {status?.needs_bootstrap && (
              <button
                type="button"
                onClick={() => setMode(mode === 'bootstrap' ? 'login' : 'bootstrap')}
                className="text-xs font-medium text-[#15803d] hover:underline"
              >
                {isBootstrap ? 'Have an account?' : 'First-time setup'}
              </button>
            )}
          </div>

          {error && (
            <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {isBootstrap && (
              <>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Business Name</label>
                  <input
                    required
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="GreenEdge Lawn Care"
                    className="w-full h-12 rounded-xl border border-slate-300 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Owner Full Name</label>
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
                  <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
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
                  <label className="block text-sm font-medium text-slate-700 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    autoComplete={isBootstrap ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full h-12 rounded-xl border border-slate-300 px-3.5 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </>
            )}

            {needsTotp && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Authenticator or Recovery Code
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
                  ← Back to email &amp; password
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
                ? 'Please wait…'
                : isBootstrap
                  ? 'Create Owner Account'
                  : needsTotp
                    ? 'Verify & Sign In'
                    : 'Sign In'}
            </button>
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
                Explore Live Portfolio Demo
                <ArrowRight className="h-4 w-4" />
              </button>
              <p className="mt-2 text-center text-xs text-slate-500">
                1-click isolated sandbox · resets automatically every night
              </p>
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="h-4 w-4 text-emerald-700" />
          <span>Self-hosted · Argon2id + Optional TOTP 2FA · Immutable Audit Trail</span>
        </div>
      </div>
    </div>
  );
}
