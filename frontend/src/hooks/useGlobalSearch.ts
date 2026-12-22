import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Camera, Incident, IncidentListResponse } from "@/lib/types";
import { NAV_ITEMS, NavItem } from "@/lib/nav";

const DEBOUNCE_MS = 200;
const MIN_CHARS = 2;

export interface SearchState {
  pages: NavItem[];
  cameras: Camera[];
  incidents: Incident[];
  loading: boolean;
  error: string | null;
  retry: () => void;
}

export function matchPages(query: string): NavItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return NAV_ITEMS;
  return NAV_ITEMS.filter((i) => i.label.toLowerCase().includes(q) || i.keywords.some((k) => k.includes(q)));
}

/** Searches pages (instantly), cameras (loaded once, filtered here) and incidents
 * (server-side search, debounced; the previous request is cancelled). */
export function useGlobalSearch(query: string, active: boolean): SearchState {
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const camerasLoaded = useRef(false);
  const q = query.trim();

  useEffect(() => {
    if (!active || camerasLoaded.current) return;
    camerasLoaded.current = true;
    api.get<Camera[]>("/api/cameras").then(setCameras).catch(() => { camerasLoaded.current = false; });
  }, [active, nonce]);

  useEffect(() => {
    if (!active) return;
    if (q.length < MIN_CHARS) { setIncidents([]); setLoading(false); setError(null); return; }
    setLoading(true);
    setError(null);
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/incidents?search=${encodeURIComponent(q)}&page_size=5`, { signal: ctrl.signal });
        if (!res.ok) throw new Error(`The server answered ${res.status}`);
        const data = (await res.json()) as IncidentListResponse;
        setIncidents(data.items);
        setLoading(false);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setIncidents([]);
        setError(e instanceof Error ? e.message : "Search failed");
        setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => { window.clearTimeout(t); ctrl.abort(); };
  }, [q, active, nonce]);

  const ql = q.toLowerCase();
  return {
    pages: matchPages(q),
    cameras: ql ? cameras.filter((c) => c.name.toLowerCase().includes(ql)) : [],
    incidents,
    loading,
    error,
    retry: useCallback(() => setNonce((n) => n + 1), []),
  };
}
