"""
jobs.py — tracks background video-processing jobs and fans their events
out to any WebSocket clients subscribed to that job.

Why this exists: video processing is CPU-bound (YOLO + OpenCV), so it runs
in a worker thread, not in FastAPI's async event loop. But WebSocket sends
must happen on the event loop. JobManager is the thread-safe bridge: the
worker thread calls `publish()`, which schedules delivery onto the event
loop that was captured at startup via `asyncio.run_coroutine_threadsafe`.
"""

import asyncio
import threading
import uuid
from dataclasses import dataclass, field
from typing import Dict, List, Optional


@dataclass
class Job:
    job_id: str
    video_path: str
    status: str = "queued"          # queued / processing / completed / error
    progress: float = 0.0
    current_frame: int = 0
    total_frames: int = 0
    incidents_found: int = 0
    error: Optional[str] = None


# Messages a client that connects LATE must still receive (the browser opens
# the WebSocket right after the POST returns, by which time a fast job may
# already have produced events). Live video frames are never replayed.
REPLAY_TYPES = {"incident", "clip_ready", "done", "error"}
# Live-preview messages are dropped (not queued) for a slow client.
STREAM_TYPES = {"frame", "detections"}
MAX_STREAM_QUEUE = 30


class JobManager:
    def __init__(self):
        self.jobs: Dict[str, Job] = {}
        self._queues: Dict[str, List[asyncio.Queue]] = {}
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._backlog: Dict[str, List[dict]] = {}   # important events, for replay
        self._latest: Dict[str, dict] = {}          # newest "progress" message
        self._lock = threading.Lock()               # guards backlog/queues vs. threads

    def bind_event_loop(self, loop: asyncio.AbstractEventLoop):
        """Call once at FastAPI startup from inside the running event loop."""
        self._loop = loop

    def create_job(self, video_path: str, job_id: Optional[str] = None) -> Job:
        job_id = job_id or str(uuid.uuid4())[:10]
        job = Job(job_id=job_id, video_path=video_path)
        self.jobs[job_id] = job
        self._queues[job_id] = []
        self._backlog[job_id] = []
        self._latest.pop(job_id, None)
        return job

    def latest(self, job_id: str) -> Optional[dict]:
        """Newest progress message for a job (None if it never reported)."""
        return self._latest.get(job_id)

    def get_job(self, job_id: str) -> Optional[Job]:
        return self.jobs.get(job_id)

    def subscribe(self, job_id: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue()
        with self._lock:
            # Replay what this client missed, then register it for live events.
            latest = self._latest.get(job_id)
            if latest:
                q.put_nowait(latest)
            for message in self._backlog.get(job_id, []):
                q.put_nowait(message)
            self._queues.setdefault(job_id, []).append(q)
        return q

    def unsubscribe(self, job_id: str, q: asyncio.Queue):
        if job_id in self._queues and q in self._queues[job_id]:
            self._queues[job_id].remove(q)

    def publish(self, job_id: str, message: dict):
        """Thread-safe: call this from the worker thread."""
        msg_type = message.get("type")
        with self._lock:
            if msg_type in REPLAY_TYPES:
                self._backlog.setdefault(job_id, []).append(message)
            elif msg_type == "progress":
                self._latest[job_id] = message
            queues = list(self._queues.get(job_id, []))
        if not self._loop:
            return
        for q in queues:
            if msg_type in STREAM_TYPES and q.qsize() > MAX_STREAM_QUEUE:
                continue  # slow client: skip preview frames instead of piling up memory
            asyncio.run_coroutine_threadsafe(q.put(message), self._loop)


# single shared instance used across the app
job_manager = JobManager()
