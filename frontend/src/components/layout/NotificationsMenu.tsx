import { Link } from "react-router-dom";
import { Bell, Loader2 } from "lucide-react";
import { Popover } from "@/components/ui/Popover";
import { Badge } from "@/components/ui/Badge";
import { useIncidentFeed } from "@/hooks/useIncidentFeed";
import { parseServerDate, timeAgo } from "@/lib/time";

/** Bell with the incidents that are waiting for review. Real data, polled. */
export function NotificationsMenu() {
  const { items, pendingTotal, status, error, unread, markAllRead, refresh } = useIncidentFeed();
  const seenLabel = unread ? `, ${unread} new` : "";
  return (
    <Popover
      label="Notifications"
      triggerLabel={`Notifications${seenLabel}. ${pendingTotal} waiting for review`}
      triggerClassName="relative flex size-9 items-center justify-center rounded-sm text-fg-2 hover:bg-hover hover:text-fg"
      trigger={
        <>
          <Bell className="size-4" aria-hidden="true" />
          {unread > 0 && (
            <span className="absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-danger-solid px-1 text-[10px] font-semibold leading-4 text-on-solid numeric" aria-hidden="true">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </>
      }
      panelClassName="w-96 max-w-[calc(100vw-2rem)]"
    >
      {(close) => (
        <>
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <p className="text-sm font-medium text-fg">Waiting for review</p>
              <p className="text-xs text-muted">{pendingTotal} incident{pendingTotal === 1 ? "" : "s"}</p>
            </div>
            <button type="button" onClick={markAllRead} disabled={unread === 0}
              className="rounded-sm px-2 py-1 text-xs text-primary-text hover:bg-hover disabled:text-muted disabled:hover:bg-transparent">
              Mark all read
            </button>
          </div>

          {status === "loading" && (
            <div role="status" className="flex items-center justify-center gap-2 px-4 py-8 text-sm text-muted">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading incidents...
            </div>
          )}
          {status === "error" && (
            <div role="alert" className="px-4 py-6 text-center text-sm">
              <p className="text-danger-text">Could not load incidents.</p>
              <p className="mt-1 text-xs text-muted">{error}</p>
              <button type="button" onClick={refresh} className="mt-3 rounded-sm border border-line-strong px-3 py-1.5 text-fg hover:bg-hover">Try again</button>
            </div>
          )}
          {status === "ready" && items.length === 0 && (
            <p className="px-4 py-8 text-center text-sm text-muted">Nothing is waiting for review.</p>
          )}
          {status === "ready" && items.length > 0 && (
            <ul className="max-h-96 divide-y divide-line overflow-y-auto">
              {items.map((i) => {
                const isNew = (parseServerDate(i.created_at)?.getTime() ?? 0) > 0 && unread > 0 && items.indexOf(i) < unread;
                return (
                  <li key={i.id}>
                    <Link to={`/incidents?open=${encodeURIComponent(i.id)}`} onClick={close}
                      className="flex items-start gap-3 px-4 py-3 hover:bg-hover">
                      <Badge severity={i.severity} className="mt-0.5 shrink-0">{i.severity}</Badge>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-fg">
                          {i.short_label ?? i.triggered_rules.join(", ")}
                          {isNew && <span className="ml-2 text-xs font-medium text-primary-text">New</span>}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {i.is_sample ? "Sample data · " : ""}{i.location_label ?? i.video_source ?? "No location"} · {timeAgo(i.created_at)}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="border-t border-line px-4 py-2.5">
            <Link to="/incidents" onClick={close} className="text-sm text-primary-text hover:underline">View all incidents</Link>
          </div>
        </>
      )}
    </Popover>
  );
}
