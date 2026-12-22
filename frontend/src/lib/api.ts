// Empty when served behind Vite proxy (dev) or a single-origin reverse proxy.
// Set VITE_API_BASE_URL (e.g. https://your-space.hf.space) when deploying the
// frontend separately (such as Vercel).
const rawBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";
const BASE_URL = rawBase.trim().replace(/\/+$/, "");

export function apiUrl(path: string): string {
  if (/^(https?:|blob:|data:)/i.test(path)) return path;
  if (!BASE_URL) return path;
  return `${BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return apiUrl(path);
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(apiUrl(path), {
    headers: options.body instanceof FormData ? undefined : { "Content-Type": "application/json" },
    ...options,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ApiError(text || res.statusText, res.status);
  }

  if (res.status === 204) return undefined as T;

  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) return res.json();
  return (await res.blob()) as unknown as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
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
  if (BASE_URL) {
    return `${BASE_URL.replace(/^http/i, "ws")}${normalized}`;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  // Dev server proxies /ws to the backend (see vite.config.ts)
  return `${protocol}//${window.location.host}${normalized}`;
}
