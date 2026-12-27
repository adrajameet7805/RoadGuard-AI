import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard,
  Video,
  MapPinned,
  ListChecks,
  BarChart3,
  FileSpreadsheet,
  UploadCloud,
  Settings,
  LifeBuoy,
  Bot,
  ClipboardCheck,
  AlertTriangle,
  Layers,
  Camera,
  Bell,
  Activity,
  FlaskConical,
  ScrollText,
  Lock,
  Users as UsersIcon,
} from "lucide-react";
import type { UserRole } from "./auth";

/**
 * nav.ts — single source of truth for navigation items, grouped sections,
 * shortcuts, breadcrumbs, optional feature flags, and minimum role visibility.
 */
export type NavGroup = "Monitor" | "Review" | "Analyze" | "Manage" | "System";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  group: NavGroup;
  key: string;            // second key of "g then <key>"
  keywords: string[];     // words matched by Cmd/Ctrl+K palette
  flag?: string;          // optional /api/flags key; grayed out when explicitly false
  flagEnv?: string;       // env var hint shown on disabled items
  minRole?: UserRole;     // role gate when ROADGUARD_FLAG_AUTH=true
}

export const NAV_ITEMS: NavItem[] = [
  { to: "/dashboard", label: "Overview", icon: LayoutDashboard, group: "Monitor", key: "o", keywords: ["dashboard", "home", "kpi", "summary"] },
  { to: "/live", label: "Live Monitoring", icon: Video, group: "Monitor", key: "l", keywords: ["video", "camera", "webcam", "stream"] },
  { to: "/review-queue", label: "Review Queue", icon: ClipboardCheck, group: "Review", key: "q", keywords: ["pending", "triage", "confirm", "unverified"] },
  {
    to: "/near-misses",
    label: "Near-Misses",
    icon: AlertTriangle,
    group: "Review",
    key: "n",
    keywords: ["close", "near", "miss", "sub-accident"],
    flag: "near_miss",
    flagEnv: "ROADGUARD_FLAG_NEAR_MISS",
  },
  { to: "/map", label: "Incident Map", icon: MapPinned, group: "Analyze", key: "m", keywords: ["location", "hotspot", "leaflet"] },
  {
    to: "/hotspots",
    label: "Hotspots",
    icon: Layers,
    group: "Analyze",
    key: "d",
    keywords: ["cluster", "dbscan", "zone", "noise"],
  },
  { to: "/analytics", label: "Analytics", icon: BarChart3, group: "Analyze", key: "a", keywords: ["charts", "precision", "recall", "trends"] },
  { to: "/evaluation", label: "Evaluation", icon: FlaskConical, group: "Analyze", key: "e", keywords: ["precision", "recall", "f1", "metrics", "benchmark"] },
  { to: "/upload", label: "Upload & Analyze", icon: UploadCloud, group: "Manage", key: "u", keywords: ["video", "file", "analyse", "analyze"] },
  { to: "/incidents", label: "Incidents", icon: ListChecks, group: "Manage", key: "i", keywords: ["accidents", "alerts", "review"] },
  { to: "/reports", label: "Reports", icon: FileSpreadsheet, group: "Manage", key: "r", keywords: ["pdf", "csv", "export", "summary", "history"] },
  { to: "/cameras", label: "Cameras", icon: Camera, group: "Manage", key: "c", keywords: ["streams", "calibration", "speed", "cctv"] },
  { to: "/alerts", label: "Alerts Center", icon: Bell, group: "Manage", key: "b", keywords: ["telegram", "discord", "notifications", "webhook"] },
  { to: "/system-health", label: "System Health", icon: Activity, group: "Manage", key: "y", keywords: ["cpu", "memory", "queue", "storage", "diagnostics"] },
  { to: "/audit-log", label: "Audit Log", icon: ScrollText, group: "Manage", key: "g", keywords: ["history", "actions", "trail", "security"] },
  {
    to: "/privacy",
    label: "Privacy",
    icon: Lock,
    group: "Manage",
    key: "p",
    keywords: ["anpr", "plates", "purge", "retention"],
    flag: "anpr_privacy",
    flagEnv: "ROADGUARD_FLAG_ANPR_PRIVACY",
    minRole: "admin",
  },
  {
    to: "/users",
    label: "Users",
    icon: UsersIcon,
    group: "Manage",
    key: "k",
    keywords: ["accounts", "roles", "admin", "operators"],
    flag: "auth",
    flagEnv: "ROADGUARD_FLAG_AUTH",
    minRole: "admin",
  },
  { to: "/settings", label: "Settings", icon: Settings, group: "System", key: "s", keywords: ["threshold", "telegram", "cameras", "theme"] },
  {
    to: "/telegram-bot",
    label: "Telegram Bot",
    icon: Bot,
    group: "System",
    key: "t",
    keywords: ["telegram", "bot", "subscribers", "reports", "digest"],
    minRole: "admin",
  },
  { to: "/about", label: "Help & Documentation", icon: LifeBuoy, group: "System", key: "h", keywords: ["help", "docs", "faq", "about", "limitations"] },
];

export const NAV_GROUPS: NavGroup[] = ["Monitor", "Review", "Analyze", "Manage", "System"];

export function findNav(pathname: string): NavItem | undefined {
  return NAV_ITEMS.find((i) => pathname === i.to || pathname.startsWith(i.to + "/"));
}

export interface Crumb { label: string; to?: string }

/** Group › Page. The group has no page of its own, so it is plain text. */
export function breadcrumbsFor(pathname: string): Crumb[] {
  const item = findNav(pathname);
  return item ? [{ label: item.group }, { label: item.label, to: item.to }] : [{ label: "RoadGuard AI", to: "/dashboard" }];
}
