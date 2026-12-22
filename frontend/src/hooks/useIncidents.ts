import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Incident, IncidentListResponse, Severity, IncidentStatus } from "@/lib/types";

export interface IncidentFilters {
  severity?: Severity | "";
  status?: IncidentStatus | "";
  search?: string;
  page?: number;
  page_size?: number;
}

function buildQuery(filters: IncidentFilters): string {
  const params = new URLSearchParams();
  if (filters.severity) params.set("severity", filters.severity);
  if (filters.status) params.set("status", filters.status);
  if (filters.search) params.set("search", filters.search);
  params.set("page", String(filters.page ?? 1));
  params.set("page_size", String(filters.page_size ?? 10));
  return params.toString();
}

export function useIncidents(filters: IncidentFilters) {
  const [data, setData] = useState<IncidentListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .get<IncidentListResponse>(`/api/incidents?${buildQuery(filters)}`)
      .then(setData)
      .catch((e) => setError(e.message || "Failed to load incidents"))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(filters)]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  return { data, loading, error, refetch };
}

export function useIncident(incidentId: string | null) {
  const [incident, setIncident] = useState<Incident | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!incidentId) {
      setIncident(null);
      return;
    }
    setLoading(true);
    api
      .get<Incident>(`/api/incidents/${incidentId}`)
      .then(setIncident)
      .finally(() => setLoading(false));
  }, [incidentId]);

  return { incident, loading };
}

export async function updateIncidentStatus(id: string, status: IncidentStatus) {
  return api.patch<Incident>(`/api/incidents/${id}/status`, { status });
}
