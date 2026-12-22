import { NavLink } from "react-router-dom";
import { NAV_GROUPS, NAV_ITEMS, NavItem } from "@/lib/nav";
import { useIncidentFeed } from "@/hooks/useIncidentFeed";
import { cn } from "@/lib/cn";

interface Props {
  collapsed?: boolean;
  onNavigate?: () => void;
  /** Which groups to render (the sidebar puts System at the bottom). */
  groups: typeof NAV_GROUPS;
}

function Item({ item, collapsed, pending, onNavigate }: { item: NavItem; collapsed: boolean; pending: number; onNavigate?: () => void }) {
  const Icon = item.icon;
  const showBadge = item.to === "/incidents" && pending > 0;
  return (
    <NavLink
      to={item.to}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          "group relative flex h-9 items-center gap-3 rounded-sm px-3 text-sm font-medium text-fg-2 transition-colors",
          "hover:bg-hover hover:text-fg",
          isActive && "bg-elevated text-fg",
          collapsed && "justify-center px-0"
        )
      }
    >
      {({ isActive }) => (
        <>
          <span
            aria-hidden="true"
            className={cn("absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-primary transition-opacity", isActive ? "opacity-100" : "opacity-0")}
          />
          <Icon className="size-4 shrink-0" aria-hidden="true" />
          <span className={cn("truncate", collapsed && "sr-only")}>{item.label}</span>
          {showBadge && !collapsed && (
            <span className="ml-auto rounded-full bg-danger-solid px-1.5 text-xs font-semibold leading-5 text-on-solid numeric">
              {pending > 99 ? "99+" : pending}
              <span className="sr-only"> waiting for review</span>
            </span>
          )}
          {showBadge && collapsed && (
            <>
              <span className="absolute right-2 top-1.5 size-2 rounded-full bg-danger" aria-hidden="true" />
              <span className="sr-only">{pending} waiting for review</span>
            </>
          )}
          {collapsed && (
            <span
              role="tooltip"
              className="pointer-events-none absolute left-full z-50 ml-3 hidden whitespace-nowrap rounded-sm border border-line bg-elevated px-2 py-1 text-xs text-fg shadow-elevate group-hover:block group-focus-visible:block"
            >
              {item.label}
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}

export function NavList({ collapsed = false, onNavigate, groups }: Props) {
  const { pendingTotal } = useIncidentFeed();
  return (
    <>
      {groups.map((group) => (
        <div key={group} role="group" aria-label={group}>
          {!collapsed && <p className="px-3 pb-1.5 text-xs font-medium text-muted">{group}</p>}
          <div className="flex flex-col gap-0.5">
            {NAV_ITEMS.filter((i) => i.group === group).map((item) => (
              <Item key={item.to} item={item} collapsed={collapsed} pending={pendingTotal} onNavigate={onNavigate} />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
