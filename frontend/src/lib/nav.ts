import type { LucideIcon } from "lucide-react";
import { LayoutDashboard, Video, MapPinned, ListChecks, BarChart3, FileSpreadsheet, UploadCloud, Settings, LifeBuoy, Bot } from "lucide-react";

/**
 * nav.ts — the ONE list of pages. The sidebar, mobile drawer, breadcrumbs,
 * search palette and "g then key" shortcuts are all generated from it, so they
 * can never disagree.
 */
export type NavGroup = "Monitor" | "Manage" | "System";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  group: NavGroup;
  key: string;            // second key of the "g then <key>" shortcut
  keywords: string[];     // extra words the search palette matches
}

export const NAV_ITEMS: NavItem[] = [
  { to: "/dashboard", label: "Overview", icon: LayoutDashboard, group: "Monitor", key: "o", keywords: ["dashboard", "home", "kpi", "summary"] },
  { to: "/live", label: "Live Monitoring", icon: Video, group: "Monitor", key: "l", keywords: ["video", "camera", "webcam", "stream"] },
  { to: "/map", label: "Incident Map", icon: MapPinned, group: "Monitor", key: "m", keywords: ["location", "hotspot", "leaflet"] },
  { to: "/upload", label: "Upload & Analyze", icon: UploadCloud, group: "Manage", key: "u", keywords: ["video", "file", "analyse", "analyze"] },
  { to: "/incidents", label: "Incidents", icon: ListChecks, group: "Manage", key: "i", keywords: ["accidents", "alerts", "review"] },
  { to: "/analytics", label: "Analytics", icon: BarChart3, group: "Manage", key: "a", keywords: ["charts", "precision", "recall", "trends"] },
  { to: "/reports", label: "Reports", icon: FileSpreadsheet, group: "Manage", key: "r", keywords: ["pdf", "csv", "export", "summary", "history"] },
  { to: "/settings", label: "Settings", icon: Settings, group: "System", key: "s", keywords: ["threshold", "telegram", "cameras", "theme"] },
  { to: "/telegram-bot", label: "Telegram Bot", icon: Bot, group: "System", key: "t", keywords: ["telegram", "bot", "subscribers", "reports", "digest"] },
  { to: "/about", label: "Help & Documentation", icon: LifeBuoy, group: "System", key: "h", keywords: ["help", "docs", "faq", "about", "limitations"] },
];

export const NAV_GROUPS: NavGroup[] = ["Monitor", "Manage", "System"];

export function findNav(pathname: string): NavItem | undefined {
  return NAV_ITEMS.find((i) => pathname === i.to || pathname.startsWith(i.to + "/"));
}

export interface Crumb { label: string; to?: string }

/** Group › Page. The group has no page of its own, so it is plain text. */
export function breadcrumbsFor(pathname: string): Crumb[] {
  const item = findNav(pathname);
  return item ? [{ label: item.group }, { label: item.label, to: item.to }] : [{ label: "RoadGuard AI", to: "/dashboard" }];
}
