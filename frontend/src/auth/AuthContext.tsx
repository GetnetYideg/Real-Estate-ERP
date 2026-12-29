import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  apiRequest,
  refreshAccessToken,
  setAccessToken,
  setOnSessionExpired,
} from '@/api/client';
import type { Role } from '@/routes/access';

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  status: string;
  staffProfile?: { name: string; jobTitle?: string | null } | null;
  ownerProfile?: { id: string; name: string } | null;
  tenantProfile?: { id: string; name: string } | null;
  vendorProfile?: { id: string; name: string } | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  isInitializing: boolean;
  sessionExpired: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  clearSessionExpired: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const queryClient = useQueryClient();

  const loadMe = useCallback(async () => {
    const me = await apiRequest<AuthUser>('/auth/me', { skipAuthRefresh: true });
    setUser(me);
    return me;
  }, []);

  useEffect(() => {
    setOnSessionExpired(() => {
      setAccessToken(null);
      setUser(null);
      setSessionExpired(true);
      queryClient.clear();
    });
    return () => setOnSessionExpired(null);
  }, [queryClient]);

  useEffect(() => {
    let active = true;
    (async () => {
      const token = await refreshAccessToken();
      if (token && active) {
        try {
          await loadMe();
        } catch {
          setAccessToken(null);
          setUser(null);
        }
      }
      if (active) setIsInitializing(false);
    })();
    return () => {
      active = false;
    };
  }, [loadMe]);

  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    const res = await apiRequest<{ accessToken: string; user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuthRefresh: true,
    });
    setAccessToken(res.accessToken);
    setSessionExpired(false);
    const fullUser = await loadMe();
    return fullUser;
  }, [loadMe]);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', skipAuthRefresh: true });
    } catch {
      // clear local state even if server call fails
    }
    setAccessToken(null);
    setUser(null);
    setSessionExpired(false);
    queryClient.clear();
  }, [queryClient]);

  const refreshUser = useCallback(async () => {
    await loadMe();
  }, [loadMe]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isInitializing,
        sessionExpired,
        login,
        logout,
        refreshUser,
        clearSessionExpired: () => setSessionExpired(false),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export function getDisplayName(user: AuthUser | null): string {
  if (!user) return '';
  return (
    user.staffProfile?.name ??
    user.ownerProfile?.name ??
    user.tenantProfile?.name ??
    user.vendorProfile?.name ??
    user.email
  );
}
