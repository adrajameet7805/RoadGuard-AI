import { useEffect, useRef, useState } from "react";
import { wsUrl } from "@/lib/api";
import { WsMessage, Severity } from "@/lib/types";

export interface LiveIncidentEvent {
  incidentId: string;
  severity: Severity;
  confidence: number;
  explanation: string;
  snapshotPath: string;
  receivedAt: number;
}

/** Converts the hex-encoded JPEG the backend sends over the WebSocket into
 * a browser-displayable object URL, reusing (and revoking) the previous one
 * so we don't leak memory across hundreds of frames. */
function hexToObjectUrl(hex: string, previousUrl: string | null): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
  }
  const blob = new Blob([bytes], { type: "image/jpeg" });
  if (previousUrl) URL.revokeObjectURL(previousUrl);
  return URL.createObjectURL(blob);
}

export function useLiveJob(jobId: string | null) {
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [totalFrames, setTotalFrames] = useState(0);
  const [events, setEvents] = useState<LiveIncidentEvent[]>([]);
  const [status, setStatus] = useState<"idle" | "connecting" | "live" | "done" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const frameUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!jobId) return;
    setStatus("connecting");
    const socket = new WebSocket(wsUrl(`/ws/live/${jobId}`));

    socket.onopen = () => setStatus("live");

    socket.onmessage = (event) => {
      const message: WsMessage = JSON.parse(event.data);

      if (message.type === "frame") {
        setProgress(message.progress);
        setTotalFrames(message.total_frames);
        if (message.frame_hex) {
          const url = hexToObjectUrl(message.frame_hex, frameUrlRef.current);
          frameUrlRef.current = url;
          setFrameUrl(url);
        }
      } else if (message.type === "incident") {
        setEvents((prev) => [
          {
            incidentId: message.incident_id,
            severity: message.severity,
            confidence: message.confidence,
            explanation: message.explanation,
            snapshotPath: message.snapshot_path,
            receivedAt: Date.now(),
          },
          ...prev,
        ]);
      } else if (message.type === "done") {
        setStatus("done");
      } else if (message.type === "error") {
        setStatus("error");
        setErrorMessage(message.message);
      }
    };

    socket.onerror = () => setStatus("error");

    return () => {
      socket.close();
      if (frameUrlRef.current) URL.revokeObjectURL(frameUrlRef.current);
    };
  }, [jobId]);

  return { frameUrl, progress, totalFrames, events, status, errorMessage };
}
