import { useCallback, useEffect, useState } from "react";
import { Activity, CheckCircle2, FlaskConical, Gauge, Info, RefreshCw, ShieldAlert, Target } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { StatCard } from "@/components/ui/StatCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { ErrorState } from "@/components/ui/ErrorState";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { HonestLabel } from "@/components/ui/HonestLabel";
import { api } from "@/lib/api";
import type { EvaluationModeMetrics, EvaluationResult } from "@/lib/types";

interface ModeRow {
  id: string;
  label: string;
  available: boolean;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  faPerHour: number | null;
  note: string;
}

function fmtPct(v: number | null | undefined): string {
  return v == null ? "Not available" : `${v}%`;
}

export function Evaluation() {
  const [data, setData] = useState<EvaluationResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<EvaluationResult>("/api/analytics/evaluation");
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load evaluation results.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const modeRows: ModeRow[] = [];
  if (data?.available) {
    const pushMode = (id: string, label: string, m?: EvaluationModeMetrics) => {
      if (!m) return;
      const avail = m.available !== false;
      modeRows.push({
        id,
        label,
        available: avail,
        precision: avail ? (m.precision ?? null) : null,
        recall: avail ? (m.recall ?? null) : null,
        f1: avail ? (m.f1_score ?? null) : null,
        faPerHour: avail ? (m.false_alarms_per_hour ?? null) : null,
        note: avail ? "Measured on labelled held-out split" : m.reason || m.status || "Not available",
      });
    };
    pushMode("rules_only", "Rules only", data.comparison?.rules_only);
    if (data.by_mode) {
      for (const [key, m] of Object.entries(data.by_mode)) {
        const pretty = key.replace(/_/g, " ");
        pushMode(key, pretty.charAt(0).toUpperCase() + pretty.slice(1), m);
      }
    }
    pushMode("rules_plus_finetuned", "Rules + fine-tuned model", data.comparison?.rules_plus_finetuned);
  }

  const columns: DataColumn<ModeRow>[] = [
    { key: "mode", header: "Detector mode", render: (r) => <span className="font-medium text-text-primary">{r.label}</span> },
    { key: "p", header: "Precision", render: (r) => <span className="tabular-nums text-sm">{fmtPct(r.precision)}</span> },
    { key: "r", header: "Recall", render: (r) => <span className="tabular-nums text-sm">{fmtPct(r.recall)}</span> },
    { key: "f1", header: "F1 score", render: (r) => <span className="tabular-nums text-sm">{fmtPct(r.f1)}</span> },
    {
      key: "fa",
      header: "False alarms / hr",
      render: (r) => <span className="tabular-nums text-sm">{r.faPerHour == null ? "Not available" : `${r.faPerHour} /hr`}</span>,
    },
    { key: "note", header: "Notes", render: (r) => <span className="text-xs text-text-secondary">{r.note}</span> },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title="Model Evaluation"
        description="Offline precision, recall, F1, and false-alarm metrics from evaluate.py on a labelled held-out split."
        breadcrumbs={[{ label: "Analyze" }, { label: "Evaluation" }]}
        badge={data && !data.available ? <StatusBadge kind="flag_off" label="Not measured" /> : undefined}
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        }
      />

      {error && <ErrorState reason={error} onRetry={() => void load()} />}

      {loading && !error && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-20 w-full" />
            </Card>
          ))}
        </div>
      )}

      {!loading && !error && data && !data.available && (
        <Card className="p-6">
          <EmptyState
            icon={FlaskConical}
            title="Not measured"
            description={data.reason || "No offline evaluation file (data/evaluation/latest.json) exists yet."}
          />
          <div className="mt-4 rounded-sm border border-ink-border bg-ink-900 p-3 text-xs text-text-secondary">
            <p className="font-medium text-text-primary mb-1">How to generate held-out metrics:</p>
            <code className="block font-mono text-text-primary">
              python backend/evaluate.py --dataset-dir data/eval_dataset --split test
            </code>
          </div>
        </Card>
      )}

      {!loading && !error && data?.available && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
            <Badge>Dataset: {data.dataset_name || "Unknown"}</Badge>
            {data.run_date && <Badge>Run: {data.run_date}</Badge>}
            {data.sample_size != null && <Badge>{data.sample_size} clips</Badge>}
            <HonestLabel variant="estimated" reason="Offline benchmark on held-out split; not a live CCTV accuracy guarantee" />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Precision" value={data.precision} suffix="%" icon={Target} tone="info" />
            <StatCard label="Recall" value={data.recall} suffix="%" icon={CheckCircle2} tone="success" />
            <StatCard label="F1 score" value={data.f1_score} suffix="%" icon={Activity} tone="neutral" />
            <StatCard label="False alarms / hr" value={data.false_alarms_per_hour} suffix=" /hr" icon={Gauge} tone="warning" />
          </div>

          {data.confusion_matrix && (
            <Card className="p-5">
              <h2 className="text-sm font-medium text-text-primary mb-3">Confusion Matrix (Held-out Split)</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-center">
                <div className="rounded-sm border border-ink-border bg-ink-900 p-3">
                  <div className="text-xs text-text-muted">True Positive</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-success-text">{data.confusion_matrix.tp}</div>
                </div>
                <div className="rounded-sm border border-ink-border bg-ink-900 p-3">
                  <div className="text-xs text-text-muted">False Positive</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-danger-text">{data.confusion_matrix.fp}</div>
                </div>
                <div className="rounded-sm border border-ink-border bg-ink-900 p-3">
                  <div className="text-xs text-text-muted">False Negative</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-warning-text">{data.confusion_matrix.fn}</div>
                </div>
                <div className="rounded-sm border border-ink-border bg-ink-900 p-3">
                  <div className="text-xs text-text-muted">True Negative</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-text-primary">{data.confusion_matrix.tn}</div>
                </div>
              </div>
            </Card>
          )}

          {modeRows.length > 0 && (
            <Card className="p-5">
              <h2 className="text-sm font-medium text-text-primary mb-3">Per-mode Comparison</h2>
              <DataTable rows={modeRows} columns={columns} rowKey={(r) => r.id} emptyTitle="No mode comparisons" />
            </Card>
          )}
        </>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card className="p-4 flex items-start gap-3">
          <Info className="size-4 shrink-0 text-primary-text mt-0.5" aria-hidden="true" />
          <div className="text-xs text-text-secondary space-y-1">
            <p className="font-medium text-text-primary">Dataset license & attribution note</p>
            <p>
              Training datasets use CC BY 4.0 sources listed in <code>training/DATASETS.md</code>. Datasets with unverified or non-commercial licenses are excluded until verified, and duplicate/augmented frames are filtered with hash checks prior to splitting.
            </p>
          </div>
        </Card>
        <Card className="p-4 flex items-start gap-3">
          <ShieldAlert className="size-4 shrink-0 text-warning-text mt-0.5" aria-hidden="true" />
          <div className="text-xs text-text-secondary space-y-1">
            <p className="font-medium text-text-primary">Domain-shift note</p>
            <p>
              Public dashcam and web clips differ in camera angle, night lighting, weather, and traffic density from stationary Indian intersection CCTV. Evaluate against a local labelled held-out split before tuning thresholds.
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
