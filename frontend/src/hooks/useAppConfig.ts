import { useEffect, useState } from "react";
import { api } from "@/lib/api";

/** Review countdown from Settings (default 10 s while the setting is loading or unreachable). */
export function useAlertCountdownSeconds(): number {
  const [seconds, setSeconds] = useState(10);
  useEffect(() => {
    api.get<{ values: { false_alarm_countdown_seconds?: number } }>("/api/config")
      .then((c) => { const v = c.values.false_alarm_countdown_seconds; if (typeof v === "number" && v > 0) setSeconds(v); })
      .catch(() => { /* keep the default */ });
  }, []);
  return seconds;
}

/** Is the WebSocket server reachable? Opens /ws/jobs/healthcheck: the server answers an unknown job with
 * one error message and closes, which proves the WebSocket path works end to end. Re-checks every 30 s. */
export function useWebSocketHealth(): "checking" | "connected" | "unreachable" {
  const [state, setState] = useState<"checking" | "connected" | "unreachable">("checking");
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const probe = () => {
      let answered = false;
      const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/jobs/healthcheck`;
      let ws: WebSocket;
      try { ws = new WebSocket(url); } catch { setState("unreachable"); return; }
      ws.onmessage = () => { answered = true; if (alive) setState("connected"); ws.close(); };
      ws.onerror = () => { if (alive && !answered) setState("unreachable"); };
      ws.onclose = () => {
        if (alive && !answered) setState("unreachable");
        if (alive) timer = window.setTimeout(probe, 30_000);
      };
    };
    probe();
    return () => { alive = false; window.clearTimeout(timer); };
  }, []);
  return state;
}
