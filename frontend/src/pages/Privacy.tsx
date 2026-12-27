import { useCallback, useEffect, useState } from "react";
import { Lock, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorState } from "@/components/ui/ErrorState";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useToast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import type { Incident, IncidentListResponse } from "@/lib/types";

interface FlagsPayload {
  flags: Record<string, { enabled: boolean; env_var: string }>;
}

export function Privacy() {
  const { push } = useToast();
  const [flagEnabled, setFlagEnabled] = useState<boolean | null>(null);
  const [items, setItems] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmMode, setConfirmMode] = useState<"expired" | "all" | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [flagsRes, incRes] = await Promise.all([
        api.get<FlagsPayload>("/api/flags").catch((): FlagsPayload => ({ flags: {} })),
        api.get<IncidentListResponse>("/api/incidents?page_size=50"),
      ]);
      const enabled = flagsRes.flags?.anpr_privacy?.enabled ?? false;
      setFlagEnabled(enabled);
      const withPlate = (incRes.items || []).filter(
        (inc) => Boolean(inc.plate_masked) || Boolean(inc.plate_status && inc.plate_status !== "Not applicable")
      );
      setItems(withPlate);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load ANPR privacy data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePurge = async () => {
    if (!confirmMode) return;
    setBusy(true);
    try {
      const endpoint = confirmMode === "all" ? "/api/anpr/purge" : "/api/anpr/purge-expired";
      const res = await api.post<{ ok: boolean; purged_count: number }>(endpoint);
      push({ title: `Purged ${res.purged_count} plate record(s)`, tone: "success" });
      setConfirmMode(null);
      await load();
    } catch (err) {
      push({ title: err instanceof Error ? err.message : "Purge failed", tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const columns: DataColumn<Incident>[] = [
    {
      key: "incident",
      header: "Incident ID",
      render: (r) => <span className="font-mono text-xs text-text-primary">{r.id}</span>,
    },
    {
      key: "plate",
      header: "Masked Plate",
      render: (r) => (
        <span className="font-mono text-xs text-text-primary">
          {r.plate_masked || "Not available"}
        </span>
      ),
    },
    {
      key: "status",
      header: "OCR Status",
      render: (r) => <Badge>{r.plate_status || "Not available"}</Badge>,
    },
    {
      key: "conf",
      header: "OCR Confidence",
      render: (r) => (
        <span className="text-xs tabular-nums text-text-secondary">
          {r.plate_confidence != null ? `${Math.round(r.plate_confidence * 100)}%` : "Not available"}
        </span>
      ),
    },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title="Privacy & ANPR Controls"
        description="Retention management and masked license plate governance for confirmed incidents. Plates are never included in alerts or unmasked exports by default."
        breadcrumbs={[{ label: "Manage" }, { label: "Privacy" }]}
        badge={flagEnabled === false ? <StatusBadge kind="flag_off" label="ROADGUARD_FLAG_ANPR_PRIVACY OFF" /> : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfirmMode("expired")}
              disabled={busy}
            >
              Purge expired
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setConfirmMode("all")}
              disabled={busy || flagEnabled === false}
            >
              <Trash2 className="size-3.5" /> Purge all plates
            </Button>
          </div>
        }
      />

      {flagEnabled === false && (
        <Card className="border-warning/40 bg-warning/10 p-4 flex items-start gap-3">
          <Lock className="size-4 shrink-0 text-warning-text mt-0.5" aria-hidden="true" />
          <div className="text-xs text-text-secondary">
            <p className="font-medium text-warning-text">ANPR & privacy extraction is disabled</p>
            <p className="mt-1">
              Set <code>ROADGUARD_FLAG_ANPR_PRIVACY=true</code> in <code>backend/.env</code> to run confirmed-incident plate extraction and retention purges.
            </p>
          </div>
        </Card>
      )}

      {error && <ErrorState reason={error} onRetry={() => void load()} />}

      {loading && !error && (
        <Card className="p-5 space-y-3">
          <Skeleton className="h-6 w-44" />
          <Skeleton className="h-36 w-full" />
        </Card>
      )}

      {!loading && !error && (
        <Card className="p-5">
          <h2 className="text-sm font-medium text-text-primary mb-3">Recorded Plate Metadata (Masked Only)</h2>
          {items.length === 0 ? (
            <EmptyState
              icon={ShieldAlert}
              title="No masked plate records stored"
              description="License plate recognition runs on confirmed incidents only when enabled and passes confidence & format checks."
            />
          ) : (
            <DataTable
              rows={items}
              columns={columns}
              rowKey={(r) => r.id}
              emptyTitle="No plate records"
            />
          )}
        </Card>
      )}

      <Card className="p-4 text-xs text-text-secondary space-y-1">
        <p className="font-medium text-text-primary">Privacy safeguards</p>
        <p>
          Vehicle license plates can constitute personal data (e.g. under India&apos;s DPDP framework). RoadGuard AI restricts OCR to confirmed incidents, masks strings by default, excludes plates from Telegram/Discord dispatches, and logs purge/unmask actions to the audit trail.
        </p>
      </Card>

      <ConfirmDialog
        open={confirmMode !== null}
        title={confirmMode === "all" ? "Purge all stored plate records?" : "Purge expired plate records?"}
        description={
          confirmMode === "all"
            ? "This permanently clears stored plate numbers across all incidents and records an audit entry. This cannot be undone."
            : "This removes stored plate strings whose configured retention window has expired."
        }
        confirmLabel={confirmMode === "all" ? "Purge all plates" : "Purge expired"}
        tone="danger"
        loading={busy}
        onConfirm={() => void handlePurge()}
        onClose={() => setConfirmMode(null)}
      />
    </div>
  );
}
