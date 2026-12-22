import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { localDayEndUtc, localDayStartUtc } from "@/lib/incidentQuery";
import type { AnalyticsDistributions, AnalyticsSummary, EvaluationResult, Incident, IncidentStatus, Severity } from "@/lib/types";

export type ReportType = "incident_summary" | "single_incident" | "analytics_summary";
export type ReportFormat = "pdf" | "csv";

export interface ReportFiltersInput {
  reportType: ReportType;
  from: string;
  to: string;
  severity: "" | Severity;
  status: "" | IncidentStatus;
  location: string;
  includeSample: boolean;
  incidentId: string;
}

export interface ReportActionRow {
  id: number;
  action: string;
  from_status: string | null;
  to_status: string | null;
  actor: string;
  note: string | null;
  created_at: string | null;
}

export interface ReportPreviewResponse {
  report_type: ReportType;
  filters: Record<string, unknown>;
  row_count: number;
  sample_count: number;
  includes_sample: boolean;
  data_source: string;
  generated_at: string;
  summary?: AnalyticsSummary;
  items?: Incident[];
  incident?: Incident;
  history?: ReportActionRow[];
  distributions?: AnalyticsDistributions & { hotspots?: { lat: number; lng: number; label: string | null; count: number }[]; unlocated_count?: number };
  evaluation?: EvaluationResult;
}

export interface ReportRecord {
  id: string;
  report_type: ReportType;
  format: ReportFormat;
  filters: Record<string, unknown>;
  row_count: number | null;
  data_source: string | null;
  includes_sample: boolean;
  created_at: string;
  file_exists: boolean;
  download_url: string;
}

export function buildReportPayload(f: ReportFiltersInput, format: ReportFormat = "pdf") {
  return {
    report_type: f.reportType,
    format,
    date_from: f.from ? localDayStartUtc(f.from) : null,
    date_to: f.to ? localDayEndUtc(f.to) : null,
    severity: f.severity || null,
    status: f.status || null,
    location: f.location.trim() || null,
    include_sample: f.includeSample,
    incident_id: f.incidentId.trim() || null,
  };
}

export function useReportHistory() {
  const [items, setItems] = useState<ReportRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ items: ReportRecord[] }>("/api/reports");
      setItems(res.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load report history");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  return { items, loading, error, refetch };
}
