import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  SessionInfoResponseSchema,
  type LoginRequest,
  type SessionInfoResponse
} from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { purgeAllResponderOfflineData } from '../offline/orbitraOfflineDb.js';

export interface AuthContextValue {
  session: SessionInfoResponse | null;
  loading: boolean;
  authError: string | null;
  login: (req: LoginRequest) => Promise<SessionInfoResponse>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<SessionInfoResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const refreshSession = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<unknown>('/auth/session');
      const parsed = SessionInfoResponseSchema.safeParse(data);
      if (parsed.success) {
        setSession(parsed.data);
      } else {
        setSession(null);
        await purgeAllResponderOfflineData().catch(() => undefined);
      }
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setSession(null);
        await purgeAllResponderOfflineData().catch(() => undefined);
      } else {
        setSession(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const login = useCallback(async (req: LoginRequest): Promise<SessionInfoResponse> => {
    setAuthError(null);
    try {
      const data = await apiRequest<unknown>('/auth/login', { method: 'POST', body: req });
      const parsed = SessionInfoResponseSchema.parse(data);
      setSession(parsed);
      return parsed;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sign-in failed.';
      setAuthError(message);
      throw err;
    }
  }, []);

  const logout = useCallback(async () => {
    setAuthError(null);
    if (session) {
      try {
        await apiRequest<void>('/auth/logout', {
          method: 'POST',
          csrfToken: session.csrfToken
        });
      } catch (err) {
        if (!(err instanceof ApiRequestError && err.status === 401)) {
          const message = err instanceof Error ? err.message : 'Sign-out failed.';
          setAuthError(message);
        }
      }
    }
    setSession(null);
    await purgeAllResponderOfflineData().catch(() => undefined);
  }, [session]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  return (
    <AuthContext.Provider
      value={{ session, loading, authError, login, logout, refreshSession, clearAuthError }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
