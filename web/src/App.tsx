import { AuthProvider, useAuth } from './lib/auth';
import { LoginPage } from './pages/LoginPage';
import { AppShell } from './pages/AppShell';

function RouterRoot() {
  const { session, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#f3f5f4] text-sm font-medium text-slate-600">
        Loading TurfLedger…
      </div>
    );
  }

  return session ? <AppShell /> : <LoginPage />;
}

export function App() {
  return (
    <AuthProvider>
      <RouterRoot />
    </AuthProvider>
  );
}
