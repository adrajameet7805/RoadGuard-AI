import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { OverviewResponse } from "@/lib/overview";

const REFRESH_MS = 15_000;

/** The Overview page's data. Keeps showing the previous numbers while it refreshes (no flicker),
 * groups hours in the BROWSER's timezone, and refreshes while the tab is visible. */
export function useOverview(includeSample: boolean) {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number>();

  const load = useCallback(async () => {
    const tz = -new Date().getTimezoneOffset();            // minutes AHEAD of UTC (India: 330)
    try {
      setData(await api.get<OverviewResponse>(`/api/overview?include_sample=${includeSample}&tz_offset_minutes=${tz}`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the overview.");
    } finally {
      setLoading(false);
    }
  }, [includeSample]);

  useEffect(() => {
    let alive = true;
    const loop = async () => {
      if (document.visibilityState === "visible") await load();
      if (alive) timer.current = window.setTimeout(loop, REFRESH_MS);
    };
    loop();
    return () => { alive = false; window.clearTimeout(timer.current); };
  }, [load]);

  return { data, loading, error, refetch: load };
}
