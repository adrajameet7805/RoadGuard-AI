import { NavLink } from "react-router-dom";
import { Lock } from "lucide-react";
import { NAV_GROUPS, NAV_ITEMS, NavItem } from "@/lib/nav";
import { useAuth } from "@/hooks/useAuth";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { useIncidentFeed } from "@/hooks/useIncidentFeed";
import { useSystemHealth } from "@/hooks/useSystemHealth";
import { cn } from "@/lib/cn";

interface Props {
  collapsed?: boolean;
  onNavigate?: () => void;
  /** Which groups to render (the sidebar puts System at the bottom). */
  groups: typeof NAV_GROUPS;
}

function Item({
  item,
  collapsed,
  pending,
  alertChannelProblem,
  disabledReason,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  pending: number;
  alertChannelProblem: boolean;
  disabledReason: string | null;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const showPendingBadge = (item.to === "/incidents" || item.to === "/review-queue") && pending > 0;
  const showAlertDot = item.to === "/alerts" && alertChannelProblem;

  if (disabledReason) {
    return (
      <div
        role="button"
        aria-disabled="true"
        tabIndex={0}
        title={disabledReason}
        className={cn(
          "group relative flex h-9 cursor-not-allowed items-center gap-3 rounded-sm px-3 text-sm font-medium text-muted opacity-55",
          collapsed && "justify-center px-0"
        )}
      >
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        <span className={cn("truncate", collapsed && "sr-only")}>{item.label}</span>
        {!collapsed && <Lock className="ml-auto size-3 shrink-0 text-muted" aria-hidden="true" />}
        <span
          role="tooltip"
          className="pointer-events-none absolute left-full z-50 ml-3 hidden whitespace-nowrap rounded-sm border border-line bg-elevated px-2 py-1 text-xs text-fg shadow-elevate group-hover:block group-focus-visible:block"
        >
          {disabledReason}
        </span>
      </div>
    );
  }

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
          {showPendingBadge && !collapsed && (
            <span className="ml-auto rounded-full bg-danger-solid px-1.5 text-xs font-semibold leading-5 text-on-solid numeric">
              {pending > 99 ? "99+" : pending}
              <span className="sr-only"> waiting for review</span>
            </span>
          )}
          {showPendingBadge && collapsed && (
            <>
              <span className="absolute right-2 top-1.5 size-2 rounded-full bg-danger" aria-hidden="true" />
              <span className="sr-only">{pending} waiting for review</span>
            </>
          )}
          {showAlertDot && (
            <span
              className={cn(
                "size-2 rounded-full bg-danger",
                collapsed ? "absolute right-2 top-1.5" : "ml-auto"
              )}
              aria-hidden="true"
              title="Alert channel attention needed"
            />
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
  const { flags } = useFeatureFlags();
  const { authEnabled, hasRole } = useAuth();
  const health = useSystemHealth();

  const flagsKnown = Object.keys(flags).length > 0;
  const alertChannelProblem = health.rows.some(
    (r) => (r.id === "discord" || r.id === "telegram") && (r.state === "warn" || r.state === "bad")
  );

  return (
    <>
      {groups.map((group) => {
        const visibleItems = NAV_ITEMS.filter((i) => {
          if (i.group !== group) return false;
          if (authEnabled && i.minRole && !hasRole(i.minRole)) return false;
          return true;
        });
        if (visibleItems.length === 0) return null;

        return (
          <div key={group} role="group" aria-label={group}>
            {!collapsed && <p className="px-3 pb-1.5 text-xs font-medium text-muted">{group}</p>}
            <div className="flex flex-col gap-0.5">
              {visibleItems.map((item) => {
                const isFlagOff = Boolean(
                  flagsKnown && item.flag && flags[item.flag] && flags[item.flag].enabled === false
                );
                const disabledReason = isFlagOff
                  ? `Enable ${item.flagEnv ?? item.flag} in backend/.env`
                  : null;
                return (
                  <Item
                    key={item.to}
                    item={item}
                    collapsed={collapsed}
                    pending={pendingTotal}
                    alertChannelProblem={alertChannelProblem}
                    disabledReason={disabledReason}
                    onNavigate={onNavigate}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}
