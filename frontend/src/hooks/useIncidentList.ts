import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { IncidentQuery, toApiParams } from "@/lib/incidentQuery";
import type { Incident, IncidentListResponse } from "@/lib/types";

export interface HistoryEntry { id: number; action: string; from_status: string | null; to_status: string | null; actor: string; note: string | null; created_at: string }

/** One page of incidents from the server (filtering, sorting and paging all happen there). The previous page
 * stays on screen while the next one loads, so the table never flashes empty. A slow, stale answer can
 * never overwrite a newer one. */
export function useIncidentList(query: IncidentQuery, enabled = true) {
  const [data, setData] = useState<IncidentListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const key = enabled ? toApiParams(query).toString() : null;

  const load = useCallback(async () => {
    if (key == null) return;
    const id = ++latest.current;
    setRefreshing(true);
    try {
      const res = await api.get<IncidentListResponse>(`/api/incidents?${key}`);
      if (id !== latest.current) return;
      setData(res); setError(null);
    } catch (e) {
      if (id !== latest.current) return;
      setError(e instanceof Error ? e.message : "Could not load incidents.");
    } finally {
      if (id === latest.current) { setLoading(false); setRefreshing(false); }
    }
  }, [key]);

  useEffect(() => { void load(); }, [load]);
  return { data, loading, refreshing, error, refetch: load };
}

export function useIncidentDetail(id: string | null, refreshKey: unknown = 0) {
  const [incident, setIncident] = useState<Incident | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [loading, setLoading] = useState(!!id);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!id) { setIncident(null); setHistory(null); return; }
    let alive = true;
    setLoading(true); setError(null); setHistoryError(null);
    api.get<Incident>(`/api/incidents/${encodeURIComponent(id)}`)
      .then((i) => alive && setIncident(i))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Could not load this incident."))
      .finally(() => alive && setLoading(false));
    api.get<HistoryEntry[]>(`/api/incidents/${encodeURIComponent(id)}/history`)
      .then((h) => alive && setHistory(h))
      .catch((e) => alive && setHistoryError(e instanceof Error ? e.message : "Could not load the history."));
    return () => { alive = false; };
  }, [id, refreshKey, nonce]);

  return { incident, history, loading, error, historyError, retry: () => setNonce((n) => n + 1) };
}
