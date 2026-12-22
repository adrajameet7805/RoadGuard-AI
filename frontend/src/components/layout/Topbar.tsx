import { Menu, Search } from "lucide-react";
import { Breadcrumbs } from "./Breadcrumbs";
import { HealthIndicator } from "./HealthIndicator";
import { NotificationsMenu } from "./NotificationsMenu";
import { ProfileMenu } from "./ProfileMenu";
import { ThemeMenu } from "./ThemeMenu";
import { MOD } from "@/lib/shortcuts";

interface Props {
  onOpenMobileNav: () => void;
  onOpenSearch: () => void;
  onShowShortcuts: () => void;
}

export function Topbar({ onOpenMobileNav, onOpenSearch, onShowShortcuts }: Props) {
  return (
    <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line bg-bg px-4 sm:px-6">
      <button type="button" onClick={onOpenMobileNav} aria-label="Open navigation menu"
        className="flex size-9 items-center justify-center rounded-sm text-fg-2 hover:bg-hover hover:text-fg md:hidden">
        <Menu className="size-5" aria-hidden="true" />
      </button>

      <Breadcrumbs />

      {/* Icon-only until there is room (lg); then a wide box that may shrink but never wraps. */}
      <button type="button" onClick={onOpenSearch} aria-label={`Search incidents, cameras and pages (${MOD} K)`}
        className="ml-auto flex h-9 shrink-0 items-center gap-2 rounded-sm border border-line-strong bg-card px-2.5 text-sm text-muted hover:bg-hover lg:ml-6 lg:min-w-0 lg:max-w-sm lg:flex-1 lg:shrink lg:px-3">
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <span className="hidden min-w-0 flex-1 truncate whitespace-nowrap text-left lg:block">Search incidents, cameras, pages</span>
        <kbd className="hidden shrink-0 rounded-sm border border-line px-1.5 font-sans text-xs lg:block">{MOD} K</kbd>
      </button>

      <div className="flex shrink-0 items-center gap-1.5 lg:ml-auto">
        <HealthIndicator />
        <ThemeMenu />
        <NotificationsMenu />
        <ProfileMenu onShowShortcuts={onShowShortcuts} />
      </div>
    </header>
  );
}
