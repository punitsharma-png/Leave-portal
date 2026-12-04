'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { disablePush } from '@/features/pwa/push';
import { api, errorStatus, setSessionExpiredHandler } from '@/lib/api';
import type { AuthUser, Permission } from '@/lib/types';

interface AuthContextValue {
  user: AuthUser | null;
  /** true until the first /auth/me answer */
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  can: (permission: Permission) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);
export const ME_KEY = ['auth', 'me'] as const;

async function fetchMe(): Promise<AuthUser | null> {
  try {
    return (await api.get<AuthUser>('/auth/me')).data;
  } catch (error) {
    if (errorStatus(error) === 401) return null; // not signed in (refresh already attempted)
    throw error;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const { data, isPending } = useQuery({
    queryKey: ME_KEY,
    queryFn: fetchMe,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const user = data ?? null;

  /**
   * Switches the session to `next` (null = signed out): drops every other cached query (they
   * belong to the previous session) and updates the "me" query IN PLACE. Never use
   * queryClient.clear() here: it removes the "me" query that this provider observes, so the
   * provider would keep showing the old user until a page reload (login looked like it did
   * nothing, logout left the user signed in on screen).
   */
  const switchSession = useCallback(
    (next: AuthUser | null) => {
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== ME_KEY[0] });
      queryClient.setQueryData(ME_KEY, next);
    },
    [queryClient],
  );

  useEffect(() => {
    setSessionExpiredHandler(() => switchSession(null));
  }, [switchSession]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api.post<{ user: AuthUser }>('/auth/login', { email, password });
      switchSession(res.data.user);
      return res.data.user;
    },
    [switchSession],
  );

  const logout = useCallback(async () => {
    try {
      // While still signed in: stop this device's push, so a shared phone does not keep getting
      // the previous person's notifications. Best effort and quick.
      await disablePush();
      await api.post('/auth/logout');
    } finally {
      switchSession(null);
    }
  }, [switchSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading: isPending,
      login,
      logout,
      can: (permission) => user?.permissions.includes(permission) ?? false,
    }),
    [user, isPending, login, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** The signed-in user; only for components rendered behind <RequireAuth>. */
export function useUser(): AuthUser {
  const { user } = useAuth();
  if (!user) throw new Error('useUser called without a signed-in user');
  return user;
}
