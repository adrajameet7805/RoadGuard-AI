import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Camera as CameraIcon, CornerDownLeft, Loader2, Search, TriangleAlert } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ModalLayer } from "@/components/ui/ModalLayer";
import { Badge } from "@/components/ui/Badge";
import { useGlobalSearch } from "@/hooks/useGlobalSearch";
import { timeAgo } from "@/lib/time";
import { cn } from "@/lib/cn";

interface Row {
  id: string;
  section: "Pages" | "Cameras" | "Incidents";
  label: string;
  hint?: string;
  to: string;
  icon?: LucideIcon;
  severity?: "Low" | "Medium" | "High";
  sample?: boolean;
}

/** Global search (Ctrl/⌘+K): pages, cameras and incidents in one box.
 *  ARIA combobox pattern: focus stays in the input, arrows move the highlighted
 *  option, Enter opens it. Every state (loading, empty, error) is shown. */
export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const { pages, cameras, incidents, loading, error, retry } = useGlobalSearch(query, open);

  useEffect(() => { if (!open) { setQuery(""); setActive(0); } }, [open]);
  useEffect(() => setActive(0), [query]);

  const rows = useMemo<Row[]>(() => [
    ...incidents.map((i): Row => ({
      id: `inc-${i.id}`, section: "Incidents", label: `${i.severity} · ${i.short_label ?? i.triggered_rules.join(", ")}`,
      hint: [i.location_label ?? i.video_source ?? "No location", timeAgo(i.created_at)].join(" · "),
      to: `/incidents?open=${encodeURIComponent(i.id)}`, severity: i.severity, sample: i.is_sample,
    })),
    ...cameras.map((c): Row => ({
      id: `cam-${c.id}`, section: "Cameras", label: c.name,
      hint: `${c.latitude.toFixed(4)}, ${c.longitude.toFixed(4)}${c.is_sample ? " · Sample data" : ""}`,
      to: `/map?camera=${encodeURIComponent(c.id)}`, icon: CameraIcon,
    })),
    ...pages.map((p): Row => ({ id: `page-${p.to}`, section: "Pages", label: p.label, hint: p.group, to: p.to, icon: p.icon })),
  ], [incidents, cameras, pages]);

  const go = (row: Row) => { onClose(); navigate(row.to); };
  const q = query.trim();
  const searching = q.length >= 2;
  const noResults = !loading && !error && rows.length === 0;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, rows.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter" && rows[active]) { e.preventDefault(); go(rows[active]); }
  };

  let lastSection = "";
  return (
    <ModalLayer open={open} onClose={onClose} label="Search" position="top" className="max-w-xl overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-4 shrink-0 text-muted" aria-hidden="true" />
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={rows[active] ? `${listId}-${rows[active].id}` : undefined}
          aria-label="Search incidents, cameras and pages"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search incidents, cameras and pages"
          className="h-12 w-full bg-transparent text-base text-fg placeholder:text-muted focus:outline-none"
        />
        {loading && <Loader2 className="size-4 shrink-0 animate-spin text-muted" aria-label="Searching" />}
      </div>

      <div id={listId} role="listbox" aria-label="Search results" className="max-h-[50vh] overflow-y-auto p-2">
        {rows.map((r, idx) => {
          const header = r.section !== lastSection ? r.section : null;
          lastSection = r.section;
          const Icon = r.icon;
          return (
            <div key={r.id}>
              {header && <p className="px-2 pb-1 pt-2 text-xs font-medium text-muted">{header}</p>}
              <div
                id={`${listId}-${r.id}`}
                role="option"
                aria-selected={idx === active}
                onMouseMove={() => setActive(idx)}
                onClick={() => go(r)}
                className={cn("flex cursor-pointer items-center gap-3 rounded-sm px-2 py-2 text-sm", idx === active ? "bg-elevated text-fg" : "text-fg-2")}
              >
                {r.severity ? <Badge severity={r.severity} className="shrink-0">{r.severity}</Badge>
                  : Icon ? <Icon className="size-4 shrink-0 text-muted" aria-hidden="true" /> : null}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{r.severity ? r.label.split(" · ").slice(1).join(" · ") : r.label}</span>
                  {r.hint && <span className="block truncate text-xs text-muted">{r.hint}</span>}
                </span>
                {r.sample && <span className="rounded-sm border border-warning/30 bg-warning/15 px-1.5 text-xs text-warning-text">Sample data</span>}
                {idx === active && <CornerDownLeft className="size-3.5 shrink-0 text-muted" aria-hidden="true" />}
              </div>
            </div>
          );
        })}

        {noResults && (
          <p role="status" className="px-3 py-8 text-center text-sm text-muted">
            No results for “{q}”. Try a location, an incident ID, or a page name.
          </p>
        )}
        {error && (
          <div role="alert" className="flex items-center gap-3 px-3 py-4 text-sm text-danger-text">
            <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
            <span className="flex-1">Incident search failed: {error}</span>
            <button type="button" onClick={retry} className="rounded-sm border border-line-strong px-2 py-1 text-fg hover:bg-hover">Retry</button>
          </div>
        )}
        {!searching && q.length === 1 && <p className="px-3 py-2 text-xs text-muted">Type at least 2 characters to search incidents.</p>}
      </div>

      <div className="flex items-center gap-4 border-t border-line px-4 py-2 text-xs text-muted">
        <span><kbd className="font-sans">↑↓</kbd> to move</span>
        <span><kbd className="font-sans">Enter</kbd> to open</span>
        <span><kbd className="font-sans">Esc</kbd> to close</span>
      </div>
    </ModalLayer>
  );
}
