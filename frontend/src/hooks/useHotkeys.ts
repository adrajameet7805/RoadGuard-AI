import { useEffect, useRef } from "react";

export interface HotkeyHandlers {
  /** Ctrl/⌘ + K */
  onSearch: () => void;
  onToggleSidebar: () => void;
  onHelp: () => void;
  /** key pressed after "g", e.g. "o" for Overview */
  onGo: (key: string) => void;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

const SEQUENCE_MS = 1000;

/** Global shortcuts. Plain keys are ignored while typing in a field or when a
 * modifier is held; Ctrl/⌘+K works everywhere. */
export function useHotkeys(h: HotkeyHandlers, enabled = true) {
  const handlers = useRef(h);
  handlers.current = h;

  useEffect(() => {
    if (!enabled) return;
    let waitingForSecond = 0;

    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        handlers.current.onSearch();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;

      if (waitingForSecond && Date.now() - waitingForSecond < SEQUENCE_MS) {
        waitingForSecond = 0;
        e.preventDefault();
        handlers.current.onGo(e.key.toLowerCase());
        return;
      }
      waitingForSecond = 0;
      if (e.key === "g") waitingForSecond = Date.now();
      else if (e.key === "[") handlers.current.onToggleSidebar();
      else if (e.key === "?") handlers.current.onHelp();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
