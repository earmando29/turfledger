import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  LogOut,
  Shield,
  Sprout,
  Users,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

type Tab = 'today' | 'schedule' | 'clients' | 'ledger';

export function AppShell() {
  const { session, logout, refresh } = useAuth();
  const [tab, setTab] = useState<Tab>('today');
  const [showSecurity, setShowSecurity] = useState(false);
  const [isOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  // TOTP enrollment state
  const [setupData, setSetupData] = useState<{ secret: string; otpauth_url: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [secMsg, setSecMsg] = useState<string | null>(null);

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
      setSecMsg(err instanceof Error ? err.message : 'Failed to initialize 2FA');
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
      setSecMsg(err instanceof Error ? err.message : 'Invalid code');
    }
  }

  async function disableTotp() {
    setSecMsg(null);
    try {
      await api.totpDisable(totpCode);
      setTotpCode('');
      setSecMsg('Two-factor authentication disabled.');
      await refresh();
    } catch (err) {
      setSecMsg(err instanceof Error ? err.message : 'Invalid code');
    }
  }

  const navItems: { id: Tab; label: string; icon: typeof ClipboardList }[] = [
    { id: 'today', label: 'Today', icon: ClipboardList },
    { id: 'schedule', label: 'Schedule', icon: CalendarDays },
    { id: 'clients', label: 'Clients', icon: Users },
    { id: 'ledger', label: 'Ledger', icon: Wallet },
  ];

  return (
    <div className="min-h-dvh flex flex-col bg-[#f3f5f4] text-[#0f1f17]">
      {session.organization.is_demo && (
        <div className="bg-amber-100 border-b border-amber-300 px-4 py-2 text-center text-xs font-medium text-amber-950">
          Portfolio Demo Sandbox — isolated tenant · resets automatically daily at 03:00 UTC
        </div>
      )}

      {/* Top Header */}
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 h-16 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-[#14532d] text-emerald-200 flex items-center justify-center shrink-0">
            <Sprout className="h-5 w-5" />
          </div>
          <div className="truncate">
            <div className="font-bold text-base leading-tight truncate">{session.organization.name}</div>
            <div className="text-xs text-slate-500 flex items-center gap-1.5">
              <span>{session.user.full_name}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3 text-amber-600" />}
                {isOnline ? 'Synced' : 'Offline'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowSecurity((v) => !v)}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-sm font-medium flex items-center gap-1.5"
            title="Security & Audit"
          >
            <Shield className="h-4 w-4 text-emerald-800" />
            <span className="hidden sm:inline">Security</span>
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="h-11 w-11 rounded-xl border border-slate-200 bg-slate-50 hover:bg-red-50 hover:text-red-700 flex items-center justify-center"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-3xl px-4 py-5 pb-24 space-y-4">
        {showSecurity ? (
          <section className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold">Account Security &amp; 2FA</h2>
                  <p className="text-sm text-slate-600">
                    {session.user.email} · Role: <span className="font-semibold uppercase">{session.role}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSecurity(false)}
                  className="text-sm font-medium text-[#15803d] hover:underline"
                >
                  Done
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
                    <div className="font-semibold text-sm">Authenticator App (TOTP 2FA)</div>
                    <div className="text-xs text-slate-600">
                      Status:{' '}
                      {session.user.totp_enabled ? (
                        <span className="text-emerald-700 font-semibold">Enabled</span>
                      ) : (
                        <span className="text-slate-700 font-medium">Not enabled</span>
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
                      Enable 2FA
                    </button>
                  )}
                </div>

                {setupData && (
                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    <p className="text-xs text-slate-700">
                      Add this secret key to Apple Passwords, 1Password, or Google Authenticator, then enter the 6-digit code below:
                    </p>
                    <code className="block rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs font-mono break-all select-all">
                      {setupData.secret}
                    </code>
                    <div className="flex gap-2">
                      <input
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                        placeholder="6-digit code"
                        className="flex-1 h-11 rounded-xl border border-slate-300 px-3 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => void confirmTotp()}
                        className="h-11 px-4 rounded-xl bg-[#14532d] text-white text-sm font-semibold"
                      >
                        Verify
                      </button>
                    </div>
                  </div>
                )}

                {session.user.totp_enabled && !session.organization.is_demo && (
                  <div className="flex gap-2 pt-2 border-t border-slate-200">
                    <input
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="Current 6-digit code to disable"
                      className="flex-1 h-11 rounded-xl border border-slate-300 px-3 font-mono text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => void disableTotp()}
                      className="h-11 px-4 rounded-xl bg-red-600 text-white text-sm font-semibold"
                    >
                      Disable
                    </button>
                  </div>
                )}

                {recoveryCodes && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 space-y-2">
                    <div className="text-xs font-bold text-emerald-900">
                      Save these single-use recovery codes now (shown once):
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
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <h3 className="text-base font-bold">Immutable Audit Trail (Recent 50)</h3>
              {auditQuery.isLoading ? (
                <p className="text-sm text-slate-500">Loading audit trail…</p>
              ) : (auditQuery.data?.items.length ?? 0) === 0 ? (
                <p className="text-sm text-slate-500">No audit entries recorded yet.</p>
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
                        {new Date(item.created_at).toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        ) : (
          <section className="bg-white rounded-2xl border border-slate-200 p-6 space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-900">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Milestone 1 Foundation Live
            </div>
            <h2 className="text-xl font-bold capitalize">
              {tab === 'today' && "Today's Route"}
              {tab === 'schedule' && 'Weekly Schedule & Recurrence'}
              {tab === 'clients' && 'Clients & Properties CRM'}
              {tab === 'ledger' && 'Client Ledger & Payments'}
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              {tab === 'today' &&
                'Ready for Milestone 3: drag-and-drop stop ordering, 1-tap Navigate/Call/SMS, Rain-Day Bulk Push, and instant post-cut completion.'}
              {tab === 'schedule' &&
                'Ready for Milestone 3: weekly/biweekly/custom recurrence rules with rolling-horizon job generation that preserves historical snapshots.'}
              {tab === 'clients' &&
                'Ready for Milestone 2: multi-property CRM with gate codes, red dog/hazard warning banners, standard cut rates, and service catalog presets.'}
              {tab === 'ledger' &&
                'Ready for Milestone 4: Client Ledger bookkeeping with lump-sum check allocation, partial payments, void-only audit protection, and outstanding balances.'}
            </p>
          </section>
        )}
      </main>

      {/* Bottom Thumb Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-20 bg-white border-t border-slate-200 pb-safe">
        <div className="mx-auto max-w-3xl grid grid-cols-4 h-16">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = !showSecurity && tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setShowSecurity(false);
                  setTab(id);
                }}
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
