import { Badge } from "@/components/ui/Badge";
import { AlertData } from "@/lib/alerts";
import { formatClock } from "@/lib/live";
import type { IncidentStatus } from "@/lib/types";
import { cn } from "@/lib/cn";

interface Props {
  items: AlertData[];
  statusOf: (a: AlertData) => IncidentStatus;
  selectedId: string | null;
  onSelect: (a: AlertData) => void;
  /** Shown when there are no events; differs between "still analysing" and "finished". */
  emptyText: string;
}

/** Incidents of this video in video-time order. Choosing one jumps the player to it. */
export function EventTimeline({ items, statusOf, selectedId, onSelect, emptyText }: Props) {
  if (items.length === 0) return <p role="status" className="px-1 py-6 text-center text-sm text-muted">{emptyText}</p>;
  const sorted = [...items].sort((a, b) => (a.onsetSeconds ?? 0) - (b.onsetSeconds ?? 0));
  return (
    <ol aria-label="Event timeline" className="flex flex-col gap-1">
      {sorted.map((a) => (
        <li key={a.id}>
          <button type="button" onClick={() => onSelect(a)} aria-current={a.id === selectedId ? "true" : undefined}
            className={cn("flex w-full items-start gap-3 rounded-sm px-2.5 py-2 text-left hover:bg-hover", a.id === selectedId && "bg-elevated")}>
            <span className="numeric mt-0.5 w-10 shrink-0 text-xs text-muted">{a.onsetSeconds == null ? "—" : formatClock(a.onsetSeconds)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-fg">{a.shortLabel}</span>
              <span className="mt-1 flex flex-wrap items-center gap-1.5">
                <Badge severity={a.severity}>{a.severity}</Badge>
                <Badge status={statusOf(a)} />
              </span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
