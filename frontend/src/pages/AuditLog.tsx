import { useCallback, useEffect, useState } from "react";
import { RefreshCw, ScrollText, Shield } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { ErrorState } from "@/components/ui/ErrorState";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { api } from "@/lib/api";

interface AuditEntry {
  id: number;
  incident_id: string;
  action: string;
  from_status: string | null;
  to_status: string | null;
  actor: string;
  note: string | null;
  created_at: string | null;
}

const ACTION_OPTIONS = [
  { value: "", label: "All actions" },
  { value: "confirmed", label: "Confirmed" },
  { value: "false_alarm", label: "False alarm" },
  { value: "telegram_sent", label: "Telegram sent" },
  { value: "telegram_failed", label: "Telegram failed" },
  { value: "discord_sent", label: "Discord sent" },
  { value: "discord_failed", label: "Discord failed" },
  { value: "anpr_detected", label: "ANPR detected" },
  { value: "anpr_purged", label: "ANPR purged" },
  { value: "anpr_unmasked", label: "ANPR unmasked" },
];

export function AuditLog() {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: "100" });
      if (actionFilter) qs.set("action", actionFilter);
      if (dateFrom) qs.set("date_from", dateFrom);
      if (dateTo) qs.set("date_to", dateTo);
      const res = await api.get<{ items: AuditEntry[] }>(`/api/ops/audit-log?${qs.toString()}`);
      setItems(res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load audit log.");
    } finally {
      setLoading(false);
    }
  }, [actionFilter, dateFrom, dateTo]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: DataColumn<AuditEntry>[] = [
    {
      key: "time",
      header: "Timestamp",
      sortValue: (r) => r.created_at || "",
      render: (r) => (
        <span className="font-mono text-xs text-text-secondary tabular-nums">
          {r.created_at ? r.created_at.slice(0, 19).replace("T", " ") : "Not available"}
        </span>
      ),
    },
    {
      key: "action",
      header: "Action",
      sortValue: (r) => r.action,
      render: (r) => <Badge>{r.action}</Badge>,
    },
    {
      key: "actor",
      header: "Actor",
      sortValue: (r) => r.actor,
      render: (r) => <span className="text-sm font-medium text-text-primary">{r.actor || "system"}</span>,
    },
    {
      key: "incident",
      header: "Incident",
      render: (r) => <span className="font-mono text-xs text-text-muted">{r.incident_id}</span>,
    },
    {
      key: "note",
      header: "Note (scrubbed)",
      render: (r) => <span className="text-xs text-text-secondary">{r.note || "—"}</span>,
    },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title="Audit Log"
        description="Chronological operator, alert, and privacy audit trail. Tokens, webhooks, and raw license plates are masked."
        breadcrumbs={[{ label: "Manage" }, { label: "Audit Log" }]}
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        }
      />

      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            <span>Action filter</span>
            <select
              aria-label="Action filter"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="h-9 rounded-sm border border-ink-border bg-ink-900 px-2.5 text-sm text-text-primary"
            >
              {ACTION_OPTIONS.map((opt) => (
                <option key={opt.value || "all"} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            <span>From date</span>
            <input
              type="date"
              aria-label="From date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-9 rounded-sm border border-ink-border bg-ink-900 px-2.5 text-sm text-text-primary"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-text-secondary">
            <span>To date</span>
            <input
              type="date"
              aria-label="To date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-9 rounded-sm border border-ink-border bg-ink-900 px-2.5 text-sm text-text-primary"
            />
          </label>
          {(actionFilter || dateFrom || dateTo) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setActionFilter("");
                setDateFrom("");
                setDateTo("");
              }}
            >
              Clear filters
            </Button>
          )}
          <div className="ml-auto flex items-center gap-1.5 text-xs text-text-muted">
            <Shield className="size-3.5 text-success-text" aria-hidden="true" />
            <span>Secrets & plates scrubbed server-side</span>
          </div>
        </div>
      </Card>

      {error && <ErrorState reason={error} onRetry={() => void load()} />}

      {loading && !error && (
        <Card className="p-5 space-y-3">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-44 w-full" />
        </Card>
      )}

      {!loading && !error && (
        <Card className="p-5">
          {items.length === 0 ? (
            <EmptyState
              icon={ScrollText}
              title="No audit entries found"
              description="No recorded actions match the current filters."
            />
          ) : (
            <DataTable
              rows={items}
              columns={columns}
              rowKey={(r) => String(r.id)}
              emptyTitle="No audit entries"
            />
          )}
        </Card>
      )}
    </div>
  );
}
