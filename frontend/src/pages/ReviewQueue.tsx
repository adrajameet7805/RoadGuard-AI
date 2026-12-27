import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, CheckCircle2, ClipboardCheck, ExternalLink, Film, Image as ImageIcon, RefreshCw, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { HonestLabel } from "@/components/ui/HonestLabel";
import { Kbd } from "@/components/ui/Kbd";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";
import { StatCard } from "@/components/ui/StatCard";
import { useToast } from "@/components/ui/Toast";
import { SampleBadge } from "@/components/live/SourceBadge";
import { useAuth } from "@/hooks/useAuth";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { useOptionalIncidentFeed } from "@/hooks/useIncidentFeed";
import { fromIncident } from "@/lib/alerts";
import { api, mediaUrl } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatClock } from "@/lib/live";
import { timeAgo } from "@/lib/time";
import type { Incident, IncidentListResponse, Severity } from "@/lib/types";

type QueueTab = "all" | "pending_review" | "unverified";

const selectCls =
  "h-9 rounded-sm border border-line-strong bg-card px-2.5 text-sm text-fg focus:border-primary focus:outline-none";

export function ReviewQueue() {
  const toast = useToast();
  const { authEnabled, hasRole } = useAuth();
  const { flags } = useFeatureFlags();
  const feed = useOptionalIncidentFeed();
  const refreshFeed = feed?.refresh;
  const canDecide = !authEnabled || hasRole("operator");

  const [tab, setTab] = useState<QueueTab>("all");
  const [severity, setSeverity] = useState<"" | Severity>("");
  const [items, setItems] = useState<Incident[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{ inc: Incident; next: "confirmed" | "false_alarm" } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sevParam = severity ? `&severity=${encodeURIComponent(severity)}` : "";
      if (tab === "pending_review" || tab === "unverified") {
        const res = await api.get<IncidentListResponse>(
          `/api/incidents?status=${tab}&sort_by=created_at&sort_dir=desc&page_size=25${sevParam}`
        );
        setItems(res.items ?? []);
      } else {
        const [pend, unv] = await Promise.all([
          api.get<IncidentListResponse>(`/api/incidents?status=pending_review&sort_by=created_at&sort_dir=desc&page_size=25${sevParam}`),
          api.get<IncidentListResponse>(`/api/incidents?status=unverified&sort_by=created_at&sort_dir=desc&page_size=25${sevParam}`),
        ]);
        const merged = [...(pend.items ?? []), ...(unv.items ?? [])].sort((a, b) =>
          b.created_at.localeCompare(a.created_at)
        );
        setItems(merged);
      }
      setSelectedIdx(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load review queue.");
    } finally {
      setLoading(false);
    }
  }, [tab, severity]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = items[selectedIdx] ?? null;

  const submitDecision = useCallback(
    async (inc: Incident, next: "confirmed" | "false_alarm") => {
      if (!canDecide) return;
      setBusyId(inc.id);
      try {
        await api.patch(`/api/incidents/${inc.id}/status`, { status: next });
        toast.push({
          tone: next === "confirmed" ? "danger" : "info",
          title: next === "confirmed" ? "Incident confirmed" : "Marked false alarm",
          description: `Saved decision for ${inc.id.slice(0, 8)}.`,
        });
        setConfirmTarget(null);
        refreshFeed?.();
        await load();
      } catch (e) {
        toast.push({
          tone: "danger",
          title: "Decision not saved",
          description: e instanceof Error ? e.message : "Request failed.",
        });
      } finally {
        setBusyId(null);
      }
    },
    [canDecide, load, refreshFeed, toast]
  );

  // Keyboard triage: J/ArrowDown next, K/ArrowUp prev, C confirm, X false alarm
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (confirmTarget || items.length === 0) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(items.length - 1, i + 1));
      } else if (key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (key === "c" && selected && canDecide) {
        e.preventDefault();
        setConfirmTarget({ inc: selected, next: "confirmed" });
      } else if (key === "x" && selected && canDecide) {
        e.preventDefault();
        setConfirmTarget({ inc: selected, next: "false_alarm" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canDecide, confirmTarget, items.length, selected]);

  const pendingCount = items.filter((i) => i.status === "pending_review").length;
  const unverifiedCount = items.filter((i) => i.status === "unverified").length;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title="Review Queue"
        description="Unreviewed and expired incidents awaiting an operator decision. Expired alerts become Unverified and are never auto-confirmed."
        breadcrumbs={[{ label: "Review" }, { label: "Review Queue" }]}
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Awaiting triage" value={loading ? undefined : items.length} icon={ClipboardCheck} loading={loading} />
        <StatCard label="Active countdown" value={loading ? undefined : pendingCount} icon={CheckCircle2} tone="info" loading={loading} />
        <StatCard label="Expired (Unverified)" value={loading ? undefined : unverifiedCount} icon={X} tone="warning" loading={loading} />
      </div>

      <Card className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Queue status filter">
          {(
            [
              ["all", "All unreviewed"],
              ["pending_review", "Pending review"],
              ["unverified", "Unverified"],
            ] as const
          ).map(([val, lbl]) => (
            <Button
              key={val}
              type="button"
              role="tab"
              aria-selected={tab === val}
              size="sm"
              variant={tab === val ? "primary" : "secondary"}
              onClick={() => setTab(val)}
            >
              {lbl}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-fg-2">
            <span>Severity</span>
            <select
              aria-label="Filter by severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as "" | Severity)}
              className={selectCls}
            >
              <option value="">All severities</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </label>
          <span className="hidden items-center gap-1.5 text-xs text-muted lg:inline-flex">
            <Kbd>J</Kbd>/<Kbd>K</Kbd> select · <Kbd>C</Kbd> confirm · <Kbd>X</Kbd> false alarm
          </span>
        </div>
      </Card>

      {!canDecide && (
        <p className="rounded-sm border border-line bg-elevated px-3 py-2 text-xs text-fg-2">
          Signed in as viewer (read-only): operator or admin role is required to confirm or dismiss incidents.
        </p>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5" aria-busy="true" aria-label="Loading review queue">
          <div className="space-y-3 lg:col-span-2">
            <SkeletonCard />
            <SkeletonCard />
          </div>
          <Skeleton className="h-80 lg:col-span-3" />
        </div>
      ) : error ? (
        <ErrorState title="Could not load review queue" reason={error} onRetry={() => void load()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="No incidents awaiting review"
          description="Pending and expired unverified detections appear here for human verification."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <div className="space-y-2 lg:col-span-2" role="listbox" aria-label="Queued incidents">
            {items.map((inc, idx) => {
              const info = fromIncident(inc);
              const isSelected = idx === selectedIdx;
              return (
                <button
                  key={inc.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => setSelectedIdx(idx)}
                  className={cn(
                    "w-full rounded-md border p-3.5 text-left transition-colors",
                    isSelected
                      ? "border-primary bg-elevated"
                      : "border-line bg-card hover:bg-hover/60"
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Badge severity={inc.severity}>{inc.severity}</Badge>
                      <Badge status={inc.status} />
                      {inc.is_sample && <SampleBadge className="!px-1.5 !py-0" />}
                    </div>
                    <span className="numeric text-xs text-muted">{timeAgo(inc.created_at)}</span>
                  </div>
                  <p className="mt-2 truncate text-sm font-medium text-fg">{info.shortLabel}</p>
                  <p className="mt-0.5 truncate text-xs text-fg-2">
                    {inc.location_label ?? (inc.location_lat != null ? `${inc.location_lat.toFixed(4)}, ${inc.location_lng?.toFixed(4)}` : "Not on the map")} · {inc.confidence.toFixed(0)}% rule score
                  </p>
                </button>
              );
            })}
          </div>

          {selected && (
            <Card className="lg:col-span-3 flex flex-col gap-4">
              <CardHeader className="mb-0">
                <div>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    <span>{fromIncident(selected).shortLabel}</span>
                    <Badge severity={selected.severity} />
                    <Badge status={selected.status} />
                  </CardTitle>
                  <p className="mt-1 text-xs text-muted numeric">
                    ID {selected.id} · Frame {selected.frame_index ?? "N/A"} ({selected.video_timestamp_seconds != null ? formatClock(selected.video_timestamp_seconds) : "N/A"})
                  </p>
                </div>
                <Link
                  to={`/incidents?open=${encodeURIComponent(selected.id)}`}
                  className="inline-flex items-center gap-1 text-xs text-primary-text hover:underline"
                >
                  Full details <ExternalLink className="size-3" aria-hidden="true" />
                </Link>
              </CardHeader>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="overflow-hidden rounded-sm border border-line bg-bg">
                  <div className="flex items-center gap-1.5 border-b border-line px-2.5 py-1.5 text-xs text-muted">
                    <ImageIcon className="size-3.5" aria-hidden="true" /> Snapshot
                  </div>
                  {selected.snapshot_url ? (
                    <img
                      src={mediaUrl(selected.snapshot_url) ?? ""}
                      alt={`Snapshot for incident ${selected.id}`}
                      className="aspect-video w-full object-cover"
                    />
                  ) : (
                    <div className="flex aspect-video items-center justify-center text-xs text-muted">
                      Not available
                    </div>
                  )}
                </div>

                <div className="overflow-hidden rounded-sm border border-line bg-bg">
                  <div className="flex items-center gap-1.5 border-b border-line px-2.5 py-1.5 text-xs text-muted">
                    <Film className="size-3.5" aria-hidden="true" /> Evidence clip
                  </div>
                  {selected.clip_url ? (
                    <video
                      key={selected.id}
                      controls
                      preload="metadata"
                      src={mediaUrl(selected.clip_url) ?? ""}
                      className="aspect-video w-full bg-black"
                    />
                  ) : (
                    <div className="flex aspect-video items-center justify-center text-xs text-muted">
                      Not available
                    </div>
                  )}
                </div>
              </div>

              {selected.plain_explanation && (
                <p className="text-sm text-fg-2 leading-relaxed">{selected.plain_explanation}</p>
              )}

              {flags.probable_cause?.enabled && selected.probable_causes && selected.probable_causes.length > 0 && (
                <div className="flex flex-col gap-1.5 rounded-sm border border-line bg-elevated/60 p-3">
                  <div className="text-xs font-medium text-fg">
                    Probable cause: {selected.probable_causes.join(", ")}
                  </div>
                  <HonestLabel variant="unverified_auto" compact />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <span className="text-xs text-muted">
                  Location: {selected.location_label ?? "Not on the map"}
                </span>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!canDecide || busyId === selected.id}
                    onClick={() => void submitDecision(selected, "false_alarm")}
                  >
                    <X className="size-4" aria-hidden="true" /> False alarm
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={!canDecide || busyId === selected.id}
                    onClick={() => void submitDecision(selected, "confirmed")}
                  >
                    <Check className="size-4" aria-hidden="true" /> Confirm incident
                  </Button>
                </div>
              </div>
            </Card>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmTarget !== null}
        onClose={() => setConfirmTarget(null)}
        onConfirm={() =>
          confirmTarget ? submitDecision(confirmTarget.inc, confirmTarget.next) : undefined
        }
        loading={confirmTarget ? busyId === confirmTarget.inc.id : false}
        tone={confirmTarget?.next === "confirmed" ? "danger" : "primary"}
        title={confirmTarget?.next === "confirmed" ? "Confirm incident?" : "Mark as false alarm?"}
        description={
          confirmTarget
            ? `Record "${confirmTarget.next}" for incident ${confirmTarget.inc.id.slice(0, 8)} in the audit history.`
            : ""
        }
        confirmLabel={confirmTarget?.next === "confirmed" ? "Confirm incident" : "Mark false alarm"}
      />
    </div>
  );
}
