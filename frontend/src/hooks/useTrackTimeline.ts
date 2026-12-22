import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { TrackFrame } from "@/lib/live";

export const CHUNK_SECONDS = 30;

interface TracksResponse { frames: TrackFrame[]; next_start: number | null; simulated: boolean }

/** Loads the box timeline of one analysed video in 30-second windows, on demand, as playback
 * moves (a 1-hour video is never downloaded whole). `frames` is always sorted by time. */
export function useTrackTimeline(uploadId: string | null) {
  const chunks = useRef(new Map<number, TrackFrame[]>());
  const inflight = useRef(new Set<number>());
  const [frames, setFrames] = useState<TrackFrame[]>([]);
  const [simulated, setSimulated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    chunks.current = new Map(); inflight.current = new Set();
    setFrames([]); setError(null); setSimulated(false);
  }, [uploadId]);

  const rebuild = () =>
    setFrames([...chunks.current.keys()].sort((a, b) => a - b).flatMap((k) => chunks.current.get(k)!));

  const load = useCallback(async (k: number) => {
    if (!uploadId || k < 0 || chunks.current.has(k) || inflight.current.has(k)) return;
    inflight.current.add(k);
    try {
      let start = k * CHUNK_SECONDS;
      const end = (k + 1) * CHUNK_SECONDS;
      const got: TrackFrame[] = [];
      for (;;) {                                           // follow next_start if a window was cut short
        const r = await api.get<TracksResponse>(`/api/uploads/${uploadId}/tracks?start=${start}&end=${end}`);
        got.push(...r.frames);
        setSimulated(r.simulated);
        if (r.next_start == null) break;
        start = r.next_start;
      }
      chunks.current.set(k, got);
      rebuild();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the boxes for this video.");
    } finally {
      inflight.current.delete(k);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadId]);

  /** Call as playback moves: loads the window around `t` and the next one. */
  const ensure = useCallback((t: number) => {
    const k = Math.floor(Math.max(0, t) / CHUNK_SECONDS);
    void load(k); void load(k + 1);
  }, [load]);

  return { frames, simulated, error, ensure, retry: () => { chunks.current.clear(); setFrames([]); ensure(0); } };
}
