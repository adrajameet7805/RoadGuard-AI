import { ArrowDown, ArrowUp, ArrowUpDown, Check, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { SampleBadge } from "@/components/live/SourceBadge";
import { fromIncident } from "@/lib/alerts";
import type { IncidentQuery, SortKey } from "@/lib/incidentQuery";
import { parseServerDate } from "@/lib/time";
import type { Incident } from "@/lib/types";
import { cn } from "@/lib/cn";

interface Props {
  items: Incident[];
  query: IncidentQuery;
  busyId: string | null;
  onSort: (key: SortKey) => void;
  onOpen: (id: string) => void;
  onDecide: (id: string, status: "confirmed" | "false_alarm") => void;
}

function SortHeader({ label, k, query, onSort, className }: { label: string; k: SortKey; query: IncidentQuery; onSort: (k: SortKey) => void; className?: string }) {
  const active = query.sort === k;
  const Icon = !active ? ArrowUpDown : query.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" className={cn("px-4 py-3 font-medium", className)} aria-sort={active ? (query.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => onSort(k)} className={cn("-mx-2 flex items-center gap-1.5 rounded-sm px-2 py-1 hover:bg-hover", active ? "text-fg" : "text-muted")}>
        {label}<Icon className="size-3.5" aria-hidden="true" />
        <span className="sr-only">{active ? `, sorted ${query.dir === "asc" ? "ascending" : "descending"}. Activate to reverse.` : ". Activate to sort."}</span>
      </button>
    </th>
  );
}

export function IncidentsTable({ items, query, busyId, onSort, onOpen, onDecide }: Props) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-left text-sm">
        <caption className="sr-only">Incidents, {query.sort.replace("_", " ")} {query.dir === "asc" ? "ascending" : "descending"}</caption>
        <thead className="border-b border-line text-xs">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium text-muted"><span className="sr-only">Snapshot</span></th>
            <th scope="col" className="px-4 py-3 font-medium text-muted">Incident</th>
            <SortHeader label="Location" k="location" query={query} onSort={onSort} />
            <SortHeader label="Severity" k="severity" query={query} onSort={onSort} />
            <SortHeader label="Score" k="confidence" query={query} onSort={onSort} />
            <SortHeader label="Status" k="status" query={query} onSort={onSort} />
            <SortHeader label="Detected" k="created_at" query={query} onSort={onSort} />
            <th scope="col" className="px-4 py-3 text-right font-medium text-muted">Review</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.map((i) => {
            const a = fromIncident(i);
            const when = parseServerDate(i.created_at);
            const needsReview = i.status === "pending_review" || i.status === "unverified";
            return (
              <tr key={i.id} onClick={() => onOpen(i.id)} className="cursor-pointer hover:bg-hover/60">
                <td className="px-4 py-3">
                  {a.snapshotUrl ? <img src={a.snapshotUrl} alt="" width={64} height={40} loading="lazy" className="h-10 w-16 rounded-sm bg-elevated object-cover" />
                    : <span className="block h-10 w-16 rounded-sm bg-elevated" aria-hidden="true" />}
                </td>
                <td className="max-w-64 px-4 py-3">
                  <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(i.id); }}
                    aria-label={`Open incident ${i.id.slice(0, 8)}: ${a.shortLabel}`} className="block max-w-full truncate rounded-sm text-left font-medium text-fg hover:underline">{a.shortLabel}</button>
                  <span className="mt-0.5 flex items-center gap-2 text-xs text-muted"><span className="numeric">{i.id.slice(0, 8)}</span>{i.is_near_miss && <Badge className="!px-1.5 !py-0 border-warning/30 bg-warning/15 text-warning-text">Near-miss</Badge>}{a.isSample && <SampleBadge className="!px-1.5 !py-0" />}</span>
                </td>
                <td className="max-w-48 truncate px-4 py-3 text-fg-2" title={i.location_lat != null ? `${i.location_lat}, ${i.location_lng}` : undefined}>
                  {i.location_label || (i.location_lat != null ? `${i.location_lat.toFixed(4)}, ${i.location_lng?.toFixed(4)}` : <span className="text-muted">No location</span>)}
                </td>
                <td className="px-4 py-3"><Badge severity={i.severity}>{i.severity}</Badge></td>
                <td className="numeric px-4 py-3">{Math.round(i.confidence)}%</td>
                <td className="px-4 py-3"><Badge status={i.status} /></td>
                <td className="px-4 py-3 text-fg-2">
                  {when ? <time dateTime={when.toISOString()} title={when.toUTCString()}>{when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time> : "Not available"}
                </td>
                <td className="px-4 py-3">
                  {needsReview ? (
                    <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                      {!i.is_near_miss && (
                        <button type="button" disabled={busyId === i.id} onClick={() => onDecide(i.id, "confirmed")} aria-label={`Confirm incident ${i.id.slice(0, 8)}`}
                          className="rounded-sm p-2 text-danger-text hover:bg-danger/10 disabled:opacity-40"><Check className="size-4" aria-hidden="true" /></button>
                      )}
                      <button type="button" disabled={busyId === i.id} onClick={() => onDecide(i.id, "false_alarm")} aria-label={`Mark incident ${i.id.slice(0, 8)} as a false alarm`}
                        className="rounded-sm p-2 text-muted hover:bg-hover hover:text-fg disabled:opacity-40"><X className="size-4" aria-hidden="true" /></button>
                    </div>
                  ) : <span className="block text-right text-xs text-muted">Decided</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
