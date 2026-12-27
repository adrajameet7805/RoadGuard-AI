import {
  getAccessToken,
  getAuthTicket,
  getRefreshToken,
  isAuthEnabledFlag,
  isRememberMe,
  notifyUnauthorized,
  setSessionTokens,
} from "./auth";

// Empty when served behind Vite proxy (dev) or a single-origin reverse proxy.
// Set VITE_API_BASE_URL (e.g. https://your-space.hf.space) when deploying the
// frontend separately (such as Vercel).
const rawBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";
const BASE_URL = rawBase.trim().replace(/\/+$/, "");

function appendTicket(url: string, ticket: string | null): string {
  if (!ticket) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}ticket=${encodeURIComponent(ticket)}`;
}

export function apiUrl(path: string): string {
  if (/^(https?:|blob:|data:)/i.test(path)) return path;
  if (!BASE_URL) return path;
  return `${BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return appendTicket(apiUrl(path), getAuthTicket("media"));
}

export function downloadUrl(path: string): string {
  return appendTicket(apiUrl(path), getAuthTicket("download"));
}

export class ApiError extends Error {
  status: number;
  retryAfter?: number;
  constructor(message: string, status: number, retryAfter?: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

let _refreshPromise: Promise<string | null> | null = null;

async function tryRefreshAccessToken(): Promise<string | null> {
  const rt = getRefreshToken();
  if (!rt) return null;
  if (_refreshPromise) return _refreshPromise;

  _refreshPromise = (async () => {
    try {
      const res = await fetch(apiUrl("/api/auth/refresh"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: rt }),
      });
      if (!res.ok) return null;
      const payload = (await res.json()) as { access_token?: string; refresh_token?: string };
      if (!payload?.access_token) return null;
      setSessionTokens(payload.access_token, payload.refresh_token ?? rt, isRememberMe());
      return payload.access_token;
    } catch {
      return null;
    } finally {
      _refreshPromise = null;
    }
  })();

  return _refreshPromise;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getAccessToken();
  const buildHeaders = (bearer: string | null): Record<string, string> => {
    const h: Record<string, string> =
      options.body instanceof FormData ? {} : { "Content-Type": "application/json" };
    if (bearer) h.Authorization = `Bearer ${bearer}`;
    return { ...h, ...(options.headers as Record<string, string> | undefined) };
  };

  let res = await fetch(apiUrl(path), {
    ...options,
    headers: buildHeaders(token),
  });

  if (res.status === 401 && !path.startsWith("/api/auth/")) {
    const renewed = await tryRefreshAccessToken();
    if (renewed) {
      res = await fetch(apiUrl(path), {
        ...options,
        headers: buildHeaders(renewed),
      });
    }
  }

  if (res.status === 401 && !path.startsWith("/api/auth/login") && (token || isAuthEnabledFlag())) {
    notifyUnauthorized();
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const raRaw = res.headers?.get?.("Retry-After");
    const retryAfter = raRaw ? Number.parseInt(raRaw, 10) : undefined;
    throw new ApiError(text || res.statusText, res.status, Number.isFinite(retryAfter) ? retryAfter : undefined);
  }

  if (res.status === 204) return undefined as T;

  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) return res.json();
  return (await res.blob()) as unknown as T;
}

export const api = {
  get: <T>(path: string, options: RequestInit = {}) => request<T>(path, options),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  delete: <T = void>(path: string) => request<T>(path, { method: "DELETE" }),
};

export function wsUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  let base: string;
  if (BASE_URL) {
    base = `${BASE_URL.replace(/^http/i, "ws")}${normalized}`;
  } else {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    // Dev server proxies /ws to the backend (see vite.config.ts)
    base = `${protocol}//${window.location.host}${normalized}`;
  }
  return appendTicket(base, getAuthTicket("ws"));
}
