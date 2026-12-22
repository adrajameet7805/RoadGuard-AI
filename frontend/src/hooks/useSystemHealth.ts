import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { HealthPayload, HealthSummary, summarizeHealth } from "@/lib/health";

const INTERVAL_MS = 10_000;

/** Polls /api/system/health while the tab is visible. */
export function useSystemHealth(): HealthSummary {
  const [payload, setPayload] = useState<HealthPayload | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;

    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const h = await api.get<HealthPayload>("/api/system/health");
          if (alive) { setPayload(h); setFailed(false); }
        } catch {
          if (alive) setFailed(true);
        }
      }
      if (alive) timer = window.setTimeout(tick, INTERVAL_MS);
    };
    tick();
    const onVisible = () => { if (document.visibilityState === "visible") { window.clearTimeout(timer); tick(); } };
    document.addEventListener("visibilitychange", onVisible);
    return () => { alive = false; window.clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  return summarizeHealth(payload, failed);
}
