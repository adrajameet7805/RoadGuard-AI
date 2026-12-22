import { useCallback, useState } from "react";
import { Outlet, useNavigate } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { MobileNav } from "./MobileNav";
import { SearchPalette } from "./SearchPalette";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { ThemeProvider } from "./ThemeProvider";
import { ToastProvider } from "@/components/ui/Toast";
import { IncidentFeedProvider } from "@/hooks/useIncidentFeed";
import { useHotkeys } from "@/hooks/useHotkeys";
import { NAV_ITEMS } from "@/lib/nav";

const SIDEBAR_KEY = "roadguard-sidebar-collapsed";

function readCollapsed(): boolean {
  try { return localStorage.getItem(SIDEBAR_KEY) === "1"; } catch { return false; }
}

function Shell() {
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const toggleSidebar = useCallback(() => {
    setCollapsed((c) => {
      try { localStorage.setItem(SIDEBAR_KEY, c ? "0" : "1"); } catch { /* ignore */ }
      return !c;
    });
  }, []);

  useHotkeys({
    onSearch: () => setSearchOpen(true),
    onToggleSidebar: toggleSidebar,
    onHelp: () => setShortcutsOpen(true),
    onGo: (key) => { const item = NAV_ITEMS.find((i) => i.key === key); if (item) navigate(item.to); },
  });

  return (
    <div className="flex h-screen overflow-hidden bg-bg">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-sm focus:bg-primary-solid focus:px-3 focus:py-2 focus:text-sm focus:text-on-solid">
        Skip to main content
      </a>
      <Sidebar collapsed={collapsed} onToggle={toggleSidebar} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onOpenMobileNav={() => setMobileOpen(true)} onOpenSearch={() => setSearchOpen(true)} onShowShortcuts={() => setShortcutsOpen(true)} />
        <main id="main" tabIndex={-1} className="flex-1 overflow-y-auto px-4 py-6 focus:outline-none sm:px-6">
          <Outlet />
        </main>
      </div>
      <MobileNav open={mobileOpen} onClose={() => setMobileOpen(false)} />
      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}

/** Shell for every internal page. The marketing landing page does NOT use it.
 *
 * Providers live HERE (not at the app root) on purpose: the landing page's JS
 * bundle then never downloads framer-motion, the theme/notification code or the
 * shell, because this whole file is lazy-loaded (see App.tsx). */
export function AppShell() {
  return (
    <ThemeProvider>
      <MotionConfig reducedMotion="user">
        <ToastProvider>
          <IncidentFeedProvider>
            <Shell />
          </IncidentFeedProvider>
        </ToastProvider>
      </MotionConfig>
    </ThemeProvider>
  );
}
