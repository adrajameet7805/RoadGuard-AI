import { useEffect, useState } from "react";
import { Download, Eye, FileSpreadsheet, FileText, TriangleAlert } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { SampleBadge } from "@/components/live/SourceBadge";
import { api, downloadUrl } from "@/lib/api";
import {
  buildReportPayload,
  type ReportFiltersInput,
  type ReportFormat,
  type ReportPreviewResponse,
  type ReportRecord,
  type ReportType,
  useReportHistory,
} from "@/hooks/useReports";
import type { Incident, IncidentStatus, Severity } from "@/lib/types";

const field =
  "h-10 rounded-sm border border-line-strong bg-card px-3 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none";

const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  incident_summary: "Incident summary",
  single_incident: "Single incident report",
  analytics_summary: "Analytics summary",
};

function formatFiltersLabel(filters: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(filters)) {
    if (v === null || v === undefined || v === "") continue;
    if (k === "include_sample") parts.push(v ? "sample included" : "real only");
    else parts.push(`${k}: ${String(v)}`);
  }
  return parts.length ? parts.join(" · ") : "No filters";
}

function triggerDownload(url: string, filename: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function Reports() {
  const toast = useToast();
  const history = useReportHistory();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [incidentsError, setIncidentsError] = useState<string | null>(null);

  const [filters, setFilters] = useState<ReportFiltersInput>({
    reportType: "incident_summary",
    from: "",
    to: "",
    severity: "",
    status: "",
    location: "",
    includeSample: true,
    incidentId: "",
  });

  const [preview, setPreview] = useState<ReportPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [generating, setGenerating] = useState<ReportFormat | null>(null);

  useEffect(() => {
    api
      .get<{ items: Incident[] }>("/api/incidents?page_size=100")
      .then((res) => setIncidents(res.items))
      .catch((e) => setIncidentsError(e instanceof Error ? e.message : "Could not load incidents"));
  }, []);

  const rangeError =
    filters.from && filters.to && filters.from > filters.to ? "The start date is after the end date." : null;

  const updateFilter = <K extends keyof ReportFiltersInput>(key: K, value: ReportFiltersInput[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPreview(null);
    setPreviewError(null);
  };

  const runPreview = async () => {
    if (rangeError) return;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await api.post<ReportPreviewResponse>("/api/reports/preview", buildReportPayload(filters));
      setPreview(res);
    } catch (e) {
      setPreview(null);
      setPreviewError(e instanceof Error ? e.message : "Could not generate preview");
    } finally {
      setPreviewLoading(false);
    }
  };

  const runExport = async (format: ReportFormat) => {
    if (!preview) return;
    setGenerating(format);
    try {
      const saved = await api.post<ReportRecord>("/api/reports/generate", buildReportPayload(filters, format));
      toast.push({
        tone: "success",
        title: `${format.toUpperCase()} report generated`,
        description: `Saved to report history (${saved.row_count ?? 0} row(s)).`,
      });
      triggerDownload(downloadUrl(saved.download_url), `roadguard_${saved.report_type}_${saved.id}.${saved.format}`);
      void history.refetch();
    } catch (e) {
      toast.push({
        tone: "danger",
        title: "Report export failed",
        description: e instanceof Error ? e.message : "Could not generate report",
      });
    } finally {
      setGenerating(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Reports</h1>
        <p className="mt-1 text-sm text-fg-2">
          Build PDF and CSV reports from real database records, preview the exact contents, and re-download past exports.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Configure report</CardTitle>
        </CardHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-52">
              <label htmlFor="rep-type" className="mb-1 block text-xs text-muted">
                Report type
              </label>
              <select
                id="rep-type"
                className={`${field} w-full`}
                value={filters.reportType}
                onChange={(e) => updateFilter("reportType", e.target.value as ReportType)}
              >
                <option value="incident_summary">Incident summary</option>
                <option value="single_incident">Single incident report</option>
                <option value="analytics_summary">Analytics summary</option>
              </select>
            </div>

            {filters.reportType === "single_incident" ? (
              <div className="min-w-64 flex-1">
                <label htmlFor="rep-incident" className="mb-1 block text-xs text-muted">
                  Incident
                </label>
                <select
                  id="rep-incident"
                  className={`${field} w-full`}
                  value={filters.incidentId}
                  onChange={(e) => updateFilter("incidentId", e.target.value)}
                >
                  <option value="">Choose an incident</option>
                  {incidents.map((inc) => (
                    <option key={inc.id} value={inc.id}>
                      {inc.id} — {inc.severity} — {inc.short_label || inc.location_label || "Incident"}
                      {inc.is_sample ? " (Sample data)" : ""}
                    </option>
                  ))}
                </select>
                {incidentsError && (
                  <p className="mt-1 text-xs text-warning-text">Incident list unavailable ({incidentsError}).</p>
                )}
              </div>
            ) : (
              <>
                <div className="min-w-44 flex-1">
                  <label htmlFor="rep-location" className="mb-1 block text-xs text-muted">
                    Location or source
                  </label>
                  <input
                    id="rep-location"
                    type="search"
                    className={`${field} w-full`}
                    placeholder="Filter by place or file"
                    value={filters.location}
                    onChange={(e) => updateFilter("location", e.target.value)}
                  />
                </div>

                <div>
                  <label htmlFor="rep-severity" className="mb-1 block text-xs text-muted">
                    Severity
                  </label>
                  <select
                    id="rep-severity"
                    className={field}
                    value={filters.severity}
                    onChange={(e) => updateFilter("severity", e.target.value as "" | Severity)}
                  >
                    <option value="">All severities</option>
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="rep-status" className="mb-1 block text-xs text-muted">
                    Status
                  </label>
                  <select
                    id="rep-status"
                    className={field}
                    value={filters.status}
                    onChange={(e) => updateFilter("status", e.target.value as "" | IncidentStatus)}
                  >
                    <option value="">All statuses</option>
                    <option value="pending_review">Pending review</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="false_alarm">False alarm</option>
                    <option value="unverified">Unverified</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="rep-from" className="mb-1 block text-xs text-muted">
                    From
                  </label>
                  <input
                    id="rep-from"
                    type="date"
                    className={field}
                    value={filters.from}
                    max={filters.to || undefined}
                    onChange={(e) => updateFilter("from", e.target.value)}
                  />
                </div>

                <div>
                  <label htmlFor="rep-to" className="mb-1 block text-xs text-muted">
                    To
                  </label>
                  <input
                    id="rep-to"
                    type="date"
                    className={field}
                    value={filters.to}
                    min={filters.from || undefined}
                    onChange={(e) => updateFilter("to", e.target.value)}
                  />
                </div>

                <label className="flex h-10 cursor-pointer items-center gap-2 px-1 text-sm text-fg-2">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={filters.includeSample}
                    onChange={(e) => updateFilter("includeSample", e.target.checked)}
                  />
                  Include sample data
                </label>
              </>
            )}
          </div>

          {rangeError && (
            <p role="alert" className="text-sm text-danger-text">
              {rangeError} Swap them before previewing.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => void runPreview()}
              disabled={previewLoading || Boolean(rangeError)}
            >
              <Eye className="size-4" aria-hidden="true" />
              {previewLoading ? "Building preview..." : "Preview report"}
            </Button>
            <span className="text-xs text-muted">
              Preview shows exact database records, data source, and any sample data before export.
            </span>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Report preview</CardTitle>
          {preview && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={generating !== null}
                onClick={() => void runExport("csv")}
              >
                <FileSpreadsheet className="size-4" aria-hidden="true" />
                {generating === "csv" ? "Generating CSV..." : "Export CSV"}
              </Button>
              <Button
                size="sm"
                disabled={generating !== null}
                onClick={() => void runExport("pdf")}
              >
                <FileText className="size-4" aria-hidden="true" />
                {generating === "pdf" ? "Generating PDF..." : "Export PDF"}
              </Button>
            </div>
          )}
        </CardHeader>

        {previewLoading ? (
          <div aria-busy="true" aria-label="Loading report preview" className="flex flex-col gap-2">
            <Skeleton className="h-10" />
            <Skeleton className="h-32" />
          </div>
        ) : previewError ? (
          <div role="alert" className="flex items-start gap-2 rounded-sm border border-danger/40 bg-danger/10 p-3 text-sm text-danger-text">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{previewError}</span>
          </div>
        ) : !preview ? (
          <p className="py-8 text-center text-sm text-muted">
            Click &ldquo;Preview report&rdquo; to inspect rows and verify the data source before exporting PDF or CSV.
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-line bg-elevated px-3 py-2 text-xs text-fg-2">
              <span>
                <strong className="text-fg">Data source:</strong> {preview.data_source}
              </span>
              {preview.includes_sample ? (
                <span className="flex items-center gap-1.5 text-warning-text">
                  <SampleBadge /> Includes {preview.sample_count} sample row(s)
                </span>
              ) : (
                <span>Real detections only (0 sample rows)</span>
              )}
            </div>

            {preview.report_type === "incident_summary" && (
              preview.items && preview.items.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-line text-xs text-muted">
                      <tr>
                        <th className="py-2 pr-3">ID</th>
                        <th className="py-2 pr-3">Detected</th>
                        <th className="py-2 pr-3">Severity</th>
                        <th className="py-2 pr-3">Rule score</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">Location</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {preview.items.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2 pr-3 font-mono text-xs text-fg">
                            {item.id} {item.is_sample && <SampleBadge className="ml-1" />}
                          </td>
                          <td className="py-2 pr-3 text-xs text-fg-2">
                            {new Date(item.created_at).toLocaleString()}
                          </td>
                          <td className="py-2 pr-3">
                            <Badge severity={item.severity}>{item.severity}</Badge>
                          </td>
                          <td className="numeric py-2 pr-3 text-fg">{Math.round(item.confidence)}%</td>
                          <td className="py-2 pr-3">
                            <Badge status={item.status} />
                          </td>
                          <td className="py-2 pr-3 text-xs text-fg-2">{item.location_label || "Not recorded"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="py-6 text-center text-sm text-muted">No incidents match these filters.</p>
              )
            )}

            {preview.report_type === "single_incident" && preview.incident && (
              <div className="flex flex-col gap-3 rounded-sm border border-line bg-elevated/40 p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge severity={preview.incident.severity}>{preview.incident.severity}</Badge>
                  <Badge status={preview.incident.status} />
                  {preview.incident.is_sample && <SampleBadge />}
                  <span className="font-mono text-xs text-muted">{preview.incident.id}</span>
                </div>
                <p className="text-fg">
                  {preview.incident.plain_explanation || preview.incident.explanation || preview.incident.short_label || "Incident recorded."}
                </p>
                <dl className="grid gap-2 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-muted">Rule score</dt>
                    <dd className="text-fg">{Math.round(preview.incident.confidence)}% (not a probability)</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Location</dt>
                    <dd className="text-fg">{preview.incident.location_label || "Not recorded"}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Action history</dt>
                    <dd className="text-fg">{preview.history?.length ?? 0} event(s)</dd>
                  </div>
                </dl>
              </div>
            )}

            {preview.report_type === "analytics_summary" && preview.summary && (
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-sm border border-line bg-elevated/40 p-3">
                  <p className="text-xs text-muted">Total incidents</p>
                  <p className="numeric mt-1 text-lg font-semibold text-fg">{preview.summary.total_incidents}</p>
                </div>
                <div className="rounded-sm border border-line bg-elevated/40 p-3">
                  <p className="text-xs text-muted">Avg rule score</p>
                  <p className="numeric mt-1 text-lg font-semibold text-fg">
                    {preview.summary.average_confidence == null ? "Not available" : `${preview.summary.average_confidence}%`}
                  </p>
                </div>
                <div className="rounded-sm border border-line bg-elevated/40 p-3">
                  <p className="text-xs text-muted">Unverified</p>
                  <p className="numeric mt-1 text-lg font-semibold text-fg">{preview.summary.by_status.unverified ?? 0}</p>
                </div>
                <div className="rounded-sm border border-line bg-elevated/40 p-3">
                  <p className="text-xs text-muted">Offline accuracy</p>
                  <p className="mt-1 text-sm font-medium text-fg">
                    {preview.evaluation?.available ? `${preview.evaluation.f1_score}% F1` : "Not available"}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Report history</CardTitle>
        </CardHeader>
        {history.loading ? (
          <Skeleton className="h-28" />
        ) : history.error ? (
          <div role="alert" className="flex items-center justify-between gap-3 text-sm text-danger-text">
            <span>Could not load report history ({history.error}).</span>
            <Button variant="secondary" size="sm" onClick={() => void history.refetch()}>
              Try again
            </Button>
          </div>
        ) : history.items.length === 0 ? (
          <EmptyState
            icon={FileSpreadsheet}
            title="No reports generated yet"
            description="Preview a report above and export PDF or CSV to build an audit trail here."
          />
        ) : (
          <ul className="divide-y divide-line">
            {history.items.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-fg">{REPORT_TYPE_LABELS[r.report_type] ?? r.report_type}</span>
                    <span className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] uppercase text-fg-2">
                      {r.format}
                    </span>
                    {r.includes_sample && <SampleBadge />}
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {new Date(r.created_at).toLocaleString()} · {r.row_count ?? 0} row(s) · Filters: {formatFiltersLabel(r.filters)}
                  </p>
                  {r.data_source && <p className="text-xs text-fg-2">Source: {r.data_source}</p>}
                </div>
                {r.file_exists ? (
                  <a
                    href={downloadUrl(r.download_url)}
                    download
                    className="inline-flex h-9 items-center gap-1.5 rounded-sm border border-line-strong bg-elevated px-3 text-xs font-medium text-fg hover:bg-hover"
                  >
                    <Download className="size-3.5" aria-hidden="true" /> Re-download
                  </a>
                ) : (
                  <span className="text-xs text-muted">File unavailable</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
