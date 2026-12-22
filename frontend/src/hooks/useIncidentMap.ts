import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { localDayEndUtc, localDayStartUtc } from "@/lib/incidentQuery";
import type { Camera, IncidentMapResponse, IncidentStatus, Severity } from "@/lib/types";

export interface MapFiltersState {
  location: string;
  severity: "" | Severity;
  status: "" | IncidentStatus;
  cameraId: string;
  from: string;
  to: string;
  includeSample: boolean;
  includeNearMisses?: boolean;
}

export function mapDateRangeError(f: Pick<MapFiltersState, "from" | "to">): string | null {
  return f.from && f.to && f.from > f.to ? "The start date is after the end date." : null;
}

function buildMapQuery(f: MapFiltersState): string {
  const p = new URLSearchParams();
  if (f.location.trim()) p.set("location", f.location.trim());
  if (f.severity) p.set("severity", f.severity);
  if (f.status) p.set("status", f.status);
  if (f.cameraId) p.set("camera_id", f.cameraId);
  if (f.from) p.set("date_from", localDayStartUtc(f.from));
  if (f.to) p.set("date_to", localDayEndUtc(f.to));
  p.set("include_sample", String(f.includeSample));
  if (f.includeNearMisses) p.set("include_near_misses", "true");
  return p.toString();
}

export function useIncidentMap(filters: MapFiltersState, enabled = true) {
  const [data, setData] = useState<IncidentMapResponse | null>(null);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [camerasError, setCamerasError] = useState<string | null>(null);

  const query = buildMapQuery(filters);

  const refetch = useCallback(async () => {
    if (!enabled) return;
    setRefreshing(true);
    setError(null);
    setCamerasError(null);
    const [mapRes, camRes] = await Promise.allSettled([
      api.get<IncidentMapResponse>(`/api/incidents/map?${query}`),
      api.get<Camera[]>("/api/cameras"),
    ]);

    if (mapRes.status === "fulfilled") {
      setData(mapRes.value);
    } else {
      setError(mapRes.reason instanceof Error ? mapRes.reason.message : "Could not load incident map");
    }

    if (camRes.status === "fulfilled") {
      setCameras(camRes.value);
    } else {
      setCamerasError(camRes.reason instanceof Error ? camRes.reason.message : "Could not load cameras");
    }

    setLoading(false);
    setRefreshing(false);
  }, [query, enabled]);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    void refetch();
  }, [refetch, enabled]);

  return { data, cameras, loading, refreshing, error, camerasError, refetch };
}
