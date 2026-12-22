import { RefObject, useCallback, useEffect, useState } from "react";

/** Fullscreen for one element (so controls and box overlay stay on screen). Esc exits natively. */
export function useFullscreen(ref: RefObject<HTMLElement>) {
  const [active, setActive] = useState(false);
  const supported = typeof document !== "undefined" && !!document.fullscreenEnabled;
  useEffect(() => {
    const on = () => setActive(document.fullscreenElement === ref.current && !!ref.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, [ref]);
  const toggle = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await ref.current?.requestFullscreen();
    } catch { /* the browser refused (e.g. not triggered by a click): nothing to do */ }
  }, [ref]);
  return { active, supported, toggle };
}
