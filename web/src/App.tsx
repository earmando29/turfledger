import { AuthProvider, useAuth } from './lib/auth';
import { I18nProvider, useI18n } from './lib/i18n';
import { LoginPage } from './pages/LoginPage';
import { AppShell } from './pages/AppShell';

function RouterRoot() {
  const { session, loading } = useAuth();
  const { t } = useI18n();

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#f3f5f4] text-sm font-medium text-slate-600">
        {t('app.loading')}
      </div>
    );
  }

  return session ? <AppShell /> : <LoginPage />;
}

export function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <RouterRoot />
      </AuthProvider>
    </I18nProvider>
  );
}
