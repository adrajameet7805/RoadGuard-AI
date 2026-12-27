export type UserRole = "admin" | "operator" | "viewer";

export interface AuthUser {
  id: string;
  username: string;
  role: UserRole;
  is_active: boolean;
  created_at: string | null;
  last_login_at: string | null;
}

export interface AuthTickets {
  ws: string | null;
  media: string | null;
  download: string | null;
}

const REFRESH_STORAGE_KEY = "roadguard-auth-refresh";

// Access token & tickets live in JS memory only (never localStorage).
let _accessToken: string | null = null;
let _refreshToken: string | null = null;
let _rememberMe = false;
let _tickets: AuthTickets = { ws: null, media: null, download: null };
let _authEnabled = false;
let _onUnauthorized: (() => void) | null = null;

export const ROLE_RANK: Record<UserRole, number> = {
  viewer: 1,
  operator: 2,
  admin: 3,
};

export function roleAtLeast(actual: UserRole | undefined, required: UserRole): boolean {
  if (!actual) return false;
  return (ROLE_RANK[actual] ?? 0) >= ROLE_RANK[required];
}

export function isAuthEnabledFlag(): boolean {
  return _authEnabled;
}

export function setAuthEnabledFlag(enabled: boolean): void {
  _authEnabled = enabled;
}

export function getAccessToken(): string | null {
  return _accessToken;
}

export function getRefreshToken(): string | null {
  if (_refreshToken) return _refreshToken;
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(REFRESH_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function isRememberMe(): boolean {
  if (_rememberMe) return true;
  if (typeof window === "undefined") return false;
  try {
    return Boolean(window.sessionStorage.getItem(REFRESH_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function setSessionTokens(
  accessToken: string | null,
  refreshToken: string | null,
  rememberMe = false,
): void {
  _accessToken = accessToken;
  _refreshToken = refreshToken;
  _rememberMe = rememberMe;
  if (typeof window === "undefined") return;
  try {
    if (rememberMe && refreshToken) {
      window.sessionStorage.setItem(REFRESH_STORAGE_KEY, refreshToken);
    } else {
      window.sessionStorage.removeItem(REFRESH_STORAGE_KEY);
    }
  } catch {
    /* ignore restricted storage */
  }
}

export function getAuthTicket(scope: keyof AuthTickets): string | null {
  return _tickets[scope];
}

export function setAuthTickets(next: Partial<AuthTickets>): void {
  _tickets = { ..._tickets, ...next };
}

export function clearAuthMemory(): void {
  _accessToken = null;
  _refreshToken = null;
  _rememberMe = false;
  _tickets = { ws: null, media: null, download: null };
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(REFRESH_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
}

export function registerUnauthorizedHandler(cb: (() => void) | null): void {
  _onUnauthorized = cb;
}

export function notifyUnauthorized(): void {
  clearAuthMemory();
  if (_onUnauthorized) _onUnauthorized();
}

/** Reject external/protocol-relative redirect targets to prevent open-redirect vulnerabilities. */
export function isSafeRedirectPath(target: string | null | undefined, fallback = "/dashboard"): string {
  if (!target) return fallback;
  const trimmed = target.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /^\/[a-z]+:/i.test(trimmed) ||
    trimmed === "/login" ||
    trimmed.startsWith("/login?")
  ) {
    return fallback;
  }
  return trimmed;
}
