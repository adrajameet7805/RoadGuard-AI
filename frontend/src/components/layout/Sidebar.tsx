import { motion } from "framer-motion";
import { PanelLeftClose, PanelLeftOpen, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { NavList } from "./NavList";
import { SidebarFooter } from "./SidebarFooter";
import { cn } from "@/lib/cn";

export function Brand({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <Link to="/dashboard" className="flex items-center gap-3 rounded-sm px-3 py-1" aria-label="RoadGuard AI, go to Overview">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary-solid">
        <ShieldCheck className="size-4 text-on-solid" aria-hidden="true" />
      </span>
      {!collapsed && (
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold leading-4 text-fg">RoadGuard AI</span>
          <span className="block truncate text-xs text-muted">Accident intelligence</span>
        </span>
      )}
    </Link>
  );
}

interface Props { collapsed: boolean; onToggle: () => void }

/** Desktop/tablet sidebar. Below the md breakpoint it is replaced by MobileNav. */
export function Sidebar({ collapsed, onToggle }: Props) {
  return (
    <motion.aside
      aria-label="Sidebar"
      initial={false}
      animate={{ width: collapsed ? 72 : 256 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className={cn(
        "hidden shrink-0 flex-col border-r border-line bg-sidebar py-4 md:flex",
        collapsed ? "w-[72px] px-2" : "w-64 px-3"
      )}
    >
      <div className={cn("pb-6", collapsed && "flex justify-center")}>
        <Brand collapsed={collapsed} />
      </div>

      <nav aria-label="Main navigation" className="flex flex-1 flex-col gap-5 overflow-y-auto">
        <NavList collapsed={collapsed} groups={["Monitor", "Review", "Analyze", "Manage"]} />
      </nav>

      <div className="mt-auto flex flex-col gap-2 border-t border-line pt-3">
        <nav aria-label="System navigation" className="flex flex-col gap-0.5">
          <NavList collapsed={collapsed} groups={["System"]} />
        </nav>
        <SidebarFooter collapsed={collapsed} />
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar ([)" : "Collapse sidebar ([)"}
          className={cn(
            "flex h-9 items-center gap-3 rounded-sm px-3 text-sm text-muted hover:bg-hover hover:text-fg",
            collapsed && "justify-center px-0"
          )}
        >
          {collapsed ? <PanelLeftOpen className="size-4" aria-hidden="true" /> : <PanelLeftClose className="size-4" aria-hidden="true" />}
          {!collapsed && <span>Collapse</span>}
        </button>
      </div>
    </motion.aside>
  );
}
