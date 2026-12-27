import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Incident, IncidentListResponse } from "@/lib/types";
import { parseServerDate } from "@/lib/time";
import { playAlertSound } from "@/lib/sound";
import { useToast } from "@/components/ui/Toast";

const POLL_MS = 10_000;
const SEEN_KEY = "roadguard-notifications-seen";

export interface FeedValue {
  items: Incident[];
  /** Total incidents waiting for review (the list above is only the newest few). */
  pendingTotal: number;
  status: "loading" | "ready" | "error";
  error: string | null;
  unread: number;
  markAllRead: () => void;
  refresh: () => void;
}

const FeedContext = createContext<FeedValue | null>(null);

function readSeen(): number {
  try {
    const v = Number(localStorage.getItem(SEEN_KEY));
    if (v > 0) return v;
  } catch { /* storage blocked */ }
  const now = Date.now();
  try { localStorage.setItem(SEEN_KEY, String(now)); } catch { /* ignore */ }
  return now;
}

/** One poll of "incidents waiting for review", shared by the bell, the sidebar
 * badge and the toasts. Polling (not a WebSocket) because the uploads' own
 * WebSocket only exists while a job runs, and this has to work on every page. */
export function IncidentFeedProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [items, setItems] = useState<Incident[]>([]);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [status, setStatus] = useState<FeedValue["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const [seenAt, setSeenAt] = useState(readSeen);
  const known = useRef<Set<string> | null>(null);   // null until the first load (so old incidents never toast)
  const soundOn = useRef(true);
  const timer = useRef<number>();
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await api.get<IncidentListResponse>("/api/incidents?status=pending_review&page_size=8");
      if (!alive.current) return;
      setItems(res.items);
      setPendingTotal(res.total);
      setStatus("ready");
      setError(null);

      if (known.current === null) {
        known.current = new Set(res.items.map((i) => i.id));
      } else {
        const fresh = res.items.filter((i) => !known.current!.has(i.id));
        fresh.forEach((i) => known.current!.add(i.id));
        fresh.slice(0, 3).forEach((i) =>
          toast.push({
            tone: i.severity === "High" ? "danger" : "warning",
            title: `${i.severity} severity incident detected`,
            description: [i.is_sample ? "Sample data" : null, i.short_label ?? i.location_label ?? "Open Incidents to review"]
              .filter(Boolean).join(" · "),
          }));
        if (fresh.length && soundOn.current) playAlertSound();
      }
    } catch (e) {
      if (!alive.current) return;
      setStatus("error");
      setError(e instanceof Error ? e.message : "Request failed");
    }
  }, [toast]);

  useEffect(() => {
    alive.current = true;
    const loop = async () => {
      if (document.visibilityState === "visible") await load();
      if (alive.current) timer.current = window.setTimeout(loop, POLL_MS);
    };
    loop();
    const refreshSound = () =>
      api.get<{ values: { notification_sound?: boolean } }>("/api/config")
        .then((c) => { soundOn.current = c.values.notification_sound !== false; })
        .catch(() => { /* keep the default */ });
    refreshSound();
    window.addEventListener("focus", refreshSound);
    return () => { alive.current = false; window.clearTimeout(timer.current); window.removeEventListener("focus", refreshSound); };
  }, [load]);

  const markAllRead = useCallback(() => {
    const now = Date.now();
    setSeenAt(now);
    try { localStorage.setItem(SEEN_KEY, String(now)); } catch { /* ignore */ }
  }, []);

  const unread = useMemo(
    () => items.filter((i) => (parseServerDate(i.created_at)?.getTime() ?? 0) > seenAt).length,
    [items, seenAt]
  );

  const value = useMemo<FeedValue>(
    () => ({ items, pendingTotal, status, error, unread, markAllRead, refresh: () => { void load(); } }),
    [items, pendingTotal, status, error, unread, markAllRead, load]
  );
  return <FeedContext.Provider value={value}>{children}</FeedContext.Provider>;
}

export function useIncidentFeed(): FeedValue {
  const ctx = useContext(FeedContext);
  if (!ctx) throw new Error("useIncidentFeed must be used inside <IncidentFeedProvider>");
  return ctx;
}

export function useOptionalIncidentFeed(): FeedValue | null {
  return useContext(FeedContext);
}
