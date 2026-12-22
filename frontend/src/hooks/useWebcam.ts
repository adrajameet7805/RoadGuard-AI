import { RefObject, useCallback, useEffect, useRef, useState } from "react";
import { wsUrl } from "@/lib/api";
import { LiveDetections, LiveIncident, toLive } from "./useUploadJob";

export interface WebcamLocation { cameraId?: string; lat?: number; lng?: number; label?: string }
export interface WebcamState {
  status: "idle" | "requesting" | "connecting" | "live" | "error";
  error: string | null;
  detections: LiveDetections | null;
  fps: number | null;
  incidents: LiveIncident[];
}

const MIN_INTERVAL_MS = 125;      // at most ~8 frames per second leave the browser
const SEND_WIDTH = 640;
const idle: WebcamState = { status: "idle", error: null, detections: null, fps: null, incidents: [] };

function cameraError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError") return "Camera permission was denied. Allow camera access for this site in the browser's address bar, then try again.";
  if (name === "NotFoundError") return "No camera was found on this device.";
  if (name === "NotReadableError") return "The camera is in use by another application. Close it and try again.";
  return "The camera could not be started.";
}

/** The browser's webcam, analysed live by the backend (/ws/webcam). Flow control: the next frame is
 * sent only after the reply to the previous one, so the picture can never fall behind. */
export function useWebcam(videoRef: RefObject<HTMLVideoElement>) {
  const [state, setState] = useState<WebcamState>(idle);
  const ws = useRef<WebSocket | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const running = useRef(false);
  const lastSent = useRef(0);

  const cleanup = useCallback((keepState = false) => {
    running.current = false;
    if (ws.current && ws.current.readyState === WebSocket.OPEN) { try { ws.current.send(JSON.stringify({ type: "stop" })); } catch { /* ignore */ } }
    ws.current?.close(); ws.current = null;
    stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (!keepState) setState(idle);
  }, [videoRef]);

  useEffect(() => () => cleanup(true), [cleanup]);

  const sendFrame = useCallback(() => {
    const video = videoRef.current, socket = ws.current;
    if (!running.current || !video || !socket || socket.readyState !== WebSocket.OPEN) return;
    if (!video.videoWidth) { window.setTimeout(sendFrame, 100); return; }
    const w = Math.min(SEND_WIDTH, video.videoWidth), h = Math.round((video.videoHeight * w) / video.videoWidth);
    const c = (canvas.current ??= document.createElement("canvas"));
    c.width = w; c.height = h;
    c.getContext("2d")?.drawImage(video, 0, 0, w, h);
    lastSent.current = performance.now();
    c.toBlob((blob) => { if (blob && ws.current?.readyState === WebSocket.OPEN) ws.current.send(blob); }, "image/jpeg", 0.7);
  }, [videoRef]);

  const start = useCallback(async (loc: WebcamLocation) => {
    cleanup(true);
    setState({ ...idle, status: "requesting" });
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 } }, audio: false });
    } catch (e) {
      setState({ ...idle, status: "error", error: cameraError(e) });
      return;
    }
    if (videoRef.current) { videoRef.current.srcObject = stream.current; void videoRef.current.play().catch(() => undefined); }
    setState((s) => ({ ...s, status: "connecting" }));

    const socket = new WebSocket(wsUrl("/ws/webcam"));
    ws.current = socket;
    socket.onopen = () => socket.send(JSON.stringify({
      type: "start", camera_id: loc.cameraId, lat: loc.lat, lng: loc.lng, label: loc.label }));
    socket.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === "ready") { running.current = true; setState((s) => ({ ...s, status: "live" })); sendFrame(); }
      else if (m.type === "result") {
        const events: any[] = m.events ?? [];
        setState((s) => {
          let incidents = s.incidents;
          for (const e of events) {
            if (e.type === "incident" && !incidents.some((i) => i.id === e.incident_id)) incidents = [toLive(e), ...incidents];
            else if (e.type === "clip_ready") incidents = incidents.map((i) => (i.id === e.incident_id ? { ...i, clip_url: e.clip_url } : i));
          }
          return { ...s, fps: m.fps, incidents, detections: {
            frame_index: m.frame_index, timestamp: m.timestamp, width: m.width, height: m.height, tracks: m.tracks } };
        });
        window.setTimeout(sendFrame, Math.max(0, MIN_INTERVAL_MS - (performance.now() - lastSent.current)));
      } else if (m.type === "error") {
        if (!running.current) { cleanup(true); setState((s) => ({ ...s, status: "error", error: m.message })); }   // refused at start
        else setState((s) => ({ ...s, error: m.message }));                                                         // one bad frame
        if (running.current) window.setTimeout(sendFrame, 200);
      }
    };
    socket.onerror = () => { if (running.current || ws.current === socket) { cleanup(true); setState((s) => ({ ...s, status: "error", error: "The connection to the analysis server was lost." })); } };
    socket.onclose = () => { if (running.current) { cleanup(true); setState((s) => ({ ...s, status: "error", error: "The connection to the analysis server was lost." })); } };
  }, [cleanup, sendFrame, videoRef]);

  return { state, start, stop: () => cleanup(false) };
}
