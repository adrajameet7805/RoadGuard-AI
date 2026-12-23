import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import {
  clearAuthMemory,
  getAccessToken,
  getRefreshToken,
  registerUnauthorizedHandler,
  roleAtLeast,
  setAuthEnabledFlag,
  setAuthTickets,
  setSessionTokens,
  type AuthUser,
  type UserRole,
} from "@/lib/auth";

export interface LoginResult {
  ok: true;
  user: AuthUser;
}

interface AuthContextValue {
  authEnabled: boolean;
  statusChecked: boolean;
  loading: boolean;
  user: AuthUser | null;
  sessionExpired: boolean;
  clearSessionExpired: () => void;
  login: (username: string, password: string, rememberMe: boolean) => Promise<AuthUser>;
  logout: () => Promise<void>;
  hasRole: (required: UserRole) => boolean;
}

const AuthContext = createContext<AuthContextValue>({
  authEnabled: false,
  statusChecked: true,
  loading: false,
  user: null,
  sessionExpired: false,
  clearSessionExpired: () => {},
  login: async () => {
    throw new Error("AuthProvider is not mounted.");
  },
  logout: async () => {},
  hasRole: () => true,
});

interface LoginPayload {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: AuthUser;
}

async function fetchScopedTickets(): Promise<void> {
  try {
    const [ws, media, download] = await Promise.all([
      api.post<{ ticket: string }>("/api/auth/ticket", { scope: "ws" }),
      api.post<{ ticket: string }>("/api/auth/ticket", { scope: "media" }),
      api.post<{ ticket: string }>("/api/auth/ticket", { scope: "download" }),
    ]);
    setAuthTickets({ ws: ws.ticket, media: media.ticket, download: download.ticket });
  } catch {
    /* optional ticket refresh failure will retry */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authEnabled, setAuthEnabled] = useState(false);
  const [statusChecked, setStatusChecked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  const handleUnauthorized = useCallback(() => {
    setUser((prev) => {
      if (prev !== null) setSessionExpired(true);
      return null;
    });
  }, []);

  useEffect(() => {
    registerUnauthorizedHandler(handleUnauthorized);
    return () => registerUnauthorizedHandler(null);
  }, [handleUnauthorized]);

  useEffect(() => {
    if (typeof window === "undefined") {
      setStatusChecked(true);
      setLoading(false);
      return;
    }

    let alive = true;
    const bootstrap = async () => {
      try {
        const st = await api.get<{ auth_enabled: boolean }>("/api/auth/status");
        const enabled = Boolean(st?.auth_enabled);
        setAuthEnabledFlag(enabled);
        if (!alive) return;
        setAuthEnabled(enabled);
        setStatusChecked(true);

        if (!enabled) {
          clearAuthMemory();
          setUser(null);
          setLoading(false);
          return;
        }

        const existingAccess = getAccessToken();
        const existingRefresh = getRefreshToken();
        if (existingAccess) {
          const me = await api.get<{ user: AuthUser }>("/api/auth/me");
          await fetchScopedTickets();
          if (alive) setUser(me.user);
        } else if (existingRefresh) {
          const refreshed = await api.post<LoginPayload>("/api/auth/refresh", {
            refresh_token: existingRefresh,
          });
          setSessionTokens(refreshed.access_token, refreshed.refresh_token, true);
          await fetchScopedTickets();
          if (alive) setUser(refreshed.user);
        }
      } catch {
        // When /api/auth/status is unreachable (e.g. offline/unit tests), keep auth OFF
        // unless we already know auth is enabled.
        if (alive) {
          setStatusChecked(true);
        }
      } finally {
        if (alive) setLoading(false);
      }
    };

    void bootstrap();
    return () => {
      alive = false;
    };
  }, []);

  // Periodically refresh short-lived WS/media/download tickets while signed in.
  useEffect(() => {
    if (!authEnabled || !user) return;
    const id = window.setInterval(() => {
      void fetchScopedTickets();
    }, 90_000);
    return () => window.clearInterval(id);
  }, [authEnabled, user]);

  const login = useCallback(async (username: string, password: string, rememberMe: boolean) => {
    const res = await api.post<LoginPayload>("/api/auth/login", {
      username,
      password,
      remember_me: rememberMe,
    });
    setSessionTokens(res.access_token, res.refresh_token, rememberMe);
    await fetchScopedTickets();
    setSessionExpired(false);
    setUser(res.user);
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      if (getAccessToken()) {
        await api.post("/api/auth/logout", {});
      }
    } catch {
      /* ignore network errors on logout */
    } finally {
      clearAuthMemory();
      setSessionExpired(false);
      setUser(null);
    }
  }, []);

  const hasRole = useCallback(
    (required: UserRole) => {
      if (!authEnabled) return true;
      return roleAtLeast(user?.role, required);
    },
    [authEnabled, user?.role],
  );

  return (
    <AuthContext.Provider
      value={{
        authEnabled,
        statusChecked,
        loading,
        user,
        sessionExpired,
        clearSessionExpired: () => setSessionExpired(false),
        login,
        logout,
        hasRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
