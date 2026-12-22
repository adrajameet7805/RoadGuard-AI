import { useEffect, useRef, useState } from "react";
import { remainingSeconds } from "@/lib/live";

/** Seconds left until `deadline` (ms since epoch), or null when there is no countdown.
 *  Computed from the CLOCK, not by counting ticks, so a throttled background tab is still exact.
 *  `onExpire` runs exactly once per deadline. */
export function useCountdown(deadline: number | null, onExpire: () => void): number | null {
  const [now, setNow] = useState(() => Date.now());
  const fired = useRef<number | null>(null);
  const cb = useRef(onExpire);
  cb.current = onExpire;

  useEffect(() => {
    if (deadline == null) return;
    const tick = () => {
      const n = Date.now();
      setNow(n);
      if (n >= deadline && fired.current !== deadline) { fired.current = deadline; cb.current(); }
    };
    tick();
    const id = window.setInterval(tick, 250);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [deadline]);

  return deadline == null ? null : remainingSeconds(deadline, now);
}
