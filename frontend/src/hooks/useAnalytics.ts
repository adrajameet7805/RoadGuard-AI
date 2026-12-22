import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type {
  AnalyticsDistributions,
  AnalyticsSummary,
  EvaluationResult,
  HotspotLocation,
  NoisePoint,
  PeakHourPoint,
  TimeseriesPoint,
} from "@/lib/types";

function tzOffsetMinutes() {
  return -new Date().getTimezoneOffset();
}

function useFetchOnce<T>(path: string, fallback: T) {
  const [data, setData] = useState<T>(fallback);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.get<T>(path));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .get<T>(path)
      .then((res) => !cancelled && setData(res))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Failed to load"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [path]);

  return { data, loading, error, refetch };
}

export function useAnalyticsSummary(includeSample = true) {
  return useFetchOnce<AnalyticsSummary>(`/api/analytics/summary?include_sample=${includeSample}`, {
    total_incidents: 0,
    by_severity: { Low: 0, Medium: 0, High: 0 },
    by_status: { pending_review: 0, confirmed: 0, false_alarm: 0, unverified: 0 },
    average_confidence: null,
    average_response_time_seconds: null,
    active_sources: 0,
    sample_incidents: 0,
    include_sample: includeSample,
  });
}

export function useTimeseries(days = 14, includeSample = true) {
  const tz = tzOffsetMinutes();
  return useFetchOnce<{ days: TimeseriesPoint[]; basis?: string }>(
    `/api/analytics/timeseries?days=${days}&tz_offset_minutes=${tz}&include_sample=${includeSample}`,
    { days: [] }
  );
}

export function usePeakHours(includeSample = true) {
  const tz = tzOffsetMinutes();
  return useFetchOnce<{ hours: PeakHourPoint[]; basis?: string }>(
    `/api/analytics/peak-hours?tz_offset_minutes=${tz}&include_sample=${includeSample}`,
    { hours: [] }
  );
}

export function useHotspots(topN = 10, includeSample = true, includeNearMisses = false) {
  const nm = includeNearMisses ? "&include_near_misses=true" : "";
  return useFetchOnce<{
    locations: HotspotLocation[];
    unlocated_count?: number;
    noise?: NoisePoint[];
    noise_count?: number;
    clustering_method?: string;
    fallback_reason?: string | null;
    eps_meters?: number | null;
    min_samples?: number | null;
  }>(
    `/api/analytics/hotspots?top_n=${topN}&include_sample=${includeSample}${nm}`,
    { locations: [], unlocated_count: 0, noise: [], noise_count: 0 }
  );
}

export function useDistributions(includeSample = true) {
  return useFetchOnce<AnalyticsDistributions>(
    `/api/analytics/distributions?include_sample=${includeSample}`,
    {
      vehicle_classes: [],
      vehicle_classes_basis: "Number of incidents in which each detected vehicle or road-user class appeared.",
      confidence_buckets: [],
      confidence_note: "Rule score (0-100) from the multi-signal detector, not a probability.",
    }
  );
}

export function useEvaluation() {
  return useFetchOnce<EvaluationResult>("/api/analytics/evaluation", { available: false });
}
