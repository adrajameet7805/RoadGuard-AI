import { useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { SampleBadge, SourceBadge } from "@/components/live/SourceBadge";
import { useRecentUploads } from "@/hooks/useUploadIncidents";
import { api } from "@/lib/api";
import { timeAgo } from "@/lib/time";

const STATUS: Record<string, string> = { queued: "Queued", processing: "Analysing", completed: "Completed", failed: "Failed", cancelled: "Cancelled" };

/** Earlier analyses: reopen, retry a failed one, or cancel one that is still running. */
export function RecentUploads({ refreshKey, onChanged }: { refreshKey: unknown; onChanged: () => void }) {
  const toast = useToast();
  const [bump, setBump] = useState(0);
  const { items, error } = useRecentUploads(5, `${refreshKey}-${bump}`);
  const act = async (path: string, ok: string) => {
    try { await api.post(path); toast.push({ tone: "info", title: ok }); setBump((b) => b + 1); onChanged(); }
    catch (e) { toast.push({ tone: "danger", title: "That did not work", description: e instanceof Error ? e.message : "Request failed" }); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>Recent analyses</CardTitle></CardHeader>
      {error ? <p role="alert" className="text-sm text-danger-text">{error}</p>
        : items == null ? <p role="status" className="text-sm text-muted">Loading...</p>
        : items.length === 0 ? <p className="text-sm text-muted">Nothing has been uploaded yet.</p>
        : (
          <ul className="divide-y divide-line">
            {items.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 py-3">
                <Link to={`/live?job=${u.id}`} className="min-w-0 flex-1 hover:underline">
                  <span className="block truncate text-sm text-fg">{u.original_filename}</span>
                  <span className="text-xs text-muted">{u.location_label ?? "No place name"} · {timeAgo(u.created_at)}</span>
                </Link>
                <SourceBadge source={u.source_type ?? "uploaded_video"} />
                {u.is_sample && <SampleBadge />}
                <span className="w-28 text-right text-xs text-fg-2">{STATUS[u.status] ?? u.status}{u.status === "completed" ? ` · ${u.incidents_found ?? 0} incident(s)` : ""}</span>
                {(u.status === "queued" || u.status === "processing") && <Button size="sm" variant="ghost" onClick={() => act(`/api/uploads/${u.id}/cancel`, "Cancelling the analysis")}>Cancel</Button>}
                {u.retryable && <Button size="sm" variant="secondary" onClick={() => act(`/api/uploads/${u.id}/retry`, "Analysis restarted")}>Retry</Button>}
              </li>
            ))}
          </ul>
        )}
    </Card>
  );
}
