import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { AlertData } from "@/lib/alerts";
import type { Incident, IncidentStatus } from "@/lib/types";

/** Everything about reviewing incidents: the operator's decisions, the review-window deadlines, and the
 * calls that save them. Decisions are written to the backend (and its audit trail) before the screen changes. */
export function useReview() {
  const [overrides, setOverrides] = useState<Record<string, IncidentStatus>>({});
  const [deadlines, setDeadlines] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const armedIds = useRef(new Set<string>());

  const statusOf = useCallback((a: AlertData): IncidentStatus => overrides[a.id] ?? a.status, [overrides]);

  /** Start the review window for a freshly raised incident (idempotent). */
  const arm = useCallback((id: string, deadline: number) => {
    if (armedIds.current.has(id)) return;
    armedIds.current.add(id);
    setDeadlines((d) => ({ ...d, [id]: deadline }));
  }, []);

  const decide = useCallback(async (id: string, status: "confirmed" | "false_alarm") => {
    setBusy(id);
    setErrors((e) => { const { [id]: _drop, ...rest } = e; return rest; });
    try {
      await api.patch<Incident>(`/api/incidents/${id}/status`, { status });
      setOverrides((o) => ({ ...o, [id]: status }));
      setDeadlines((d) => { const { [id]: _drop, ...rest } = d; return rest; });
      return true;
    } catch (e) {
      setErrors((x) => ({ ...x, [id]: `Your decision could not be saved: ${e instanceof Error ? e.message : "request failed"}. Please try again.` }));
      return false;
    } finally {
      setBusy(null);
    }
  }, []);

  /** The countdown ended with no decision: Pending -> Unverified. The server refuses if a human already decided. */
  const expire = useCallback(async (id: string) => {
    try {
      await api.post<Incident>(`/api/incidents/${id}/expire`);
      setOverrides((o) => ({ ...o, [id]: "unverified" }));
    } catch {
      try {                                                    // 409: someone decided first, so show the real status
        const real = await api.get<Incident>(`/api/incidents/${id}`);
        setOverrides((o) => ({ ...o, [id]: real.status }));
      } catch { /* leave as is; the next refresh corrects it */ }
    } finally {
      setDeadlines((d) => { const { [id]: _drop, ...rest } = d; return rest; });
    }
  }, []);

  // EVERY armed review window expires on its own deadline, whichever alert is on screen. (The timer used to live
  // inside the visible card, so an alert that was replaced by a newer one never expired.)
  const expiring = useRef(new Set<string>());
  useEffect(() => {
    const ids = Object.keys(deadlines);
    if (ids.length === 0) return;
    const tick = () => {
      const now = Date.now();
      for (const id of ids) {
        if (now >= deadlines[id] && !expiring.current.has(id)) { expiring.current.add(id); void expire(id); }
      }
    };
    tick();
    const timer = window.setInterval(tick, 250);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [deadlines, expire]);

  return { statusOf, deadlines, arm, decide, expire, busy, errors };
}
