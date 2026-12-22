import { NAV_ITEMS } from "./nav";

/** Every keyboard shortcut in the app. The help dialog renders this list and
 * AppShell wires exactly this list, and a test checks each one works. */
export interface Shortcut { id: string; keys: string; description: string }

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? "⌘" : "Ctrl";

export const SHORTCUTS: Shortcut[] = [
  { id: "search", keys: `${MOD} K`, description: "Search incidents, cameras and pages" },
  { id: "sidebar", keys: "[", description: "Collapse or expand the sidebar" },
  { id: "shortcuts", keys: "?", description: "Show keyboard shortcuts" },
  ...NAV_ITEMS.map((i) => ({ id: `go:${i.to}`, keys: `G then ${i.key.toUpperCase()}`, description: `Go to ${i.label}` })),
  { id: "player-play", keys: "Space", description: "Play or pause (when the video player has focus)" },
  { id: "player-seek", keys: "← / →", description: "Skip back or forward 5 seconds (video player)" },
  { id: "player-fullscreen", keys: "F", description: "Full screen (video player)" },
  { id: "close", keys: "Esc", description: "Close a menu, dialog or search" },
];
