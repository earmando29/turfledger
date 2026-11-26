import { createContext, useContext, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type AuthSession, type AuthStatus } from './api';

interface AuthContextValue {
  session: AuthSession | null;
  status: AuthStatus | undefined;
  loading: boolean;
  serverUnreachable: boolean;
  retryConnection: () => Promise<void>;
  setSession: (s: AuthSession | null) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();

  const statusQuery = useQuery({
    queryKey: ['auth-status'],
    queryFn: api.authStatus,
    retry: false,
  });

  const meQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: async () => {
      try {
        return await api.me();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          return null;
        }
        throw err;
      }
    },
    retry: false,
  });

  const setSession = (s: AuthSession | null) => {
    qc.setQueryData(['auth-me'], s);
    void qc.invalidateQueries({ queryKey: ['auth-status'] });
  };

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['auth-me'] });
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      qc.clear();
      qc.setQueryData(['auth-me'], null);
      void qc.invalidateQueries({ queryKey: ['auth-status'] });
    }
  };

  const serverUnreachable =
    (statusQuery.error instanceof ApiError && statusQuery.error.code === 'server_unreachable') ||
    (meQuery.error instanceof ApiError && meQuery.error.code === 'server_unreachable');

  const retryConnection = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['auth-status'] }),
      qc.invalidateQueries({ queryKey: ['auth-me'] }),
    ]);
  };

  return (
    <AuthContext.Provider
      value={{
        session: meQuery.data ?? null,
        status: statusQuery.data,
        loading: meQuery.isLoading || statusQuery.isLoading,
        serverUnreachable,
        retryConnection,
        setSession,
        refresh,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
