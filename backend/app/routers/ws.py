"""
ws.py — WebSocket endpoint the frontend's Live Monitoring page connects to
right after starting an upload, to receive annotated frames and incident
events in real time as the video is processed.

Message shapes sent to the client (all JSON):
  {"type": "frame", "frame_hex": "<hex-encoded jpg>", "frame_index": N,
   "total_frames": N, "progress": 0-100}
  {"type": "incident", "incident_id": "...", "severity": "...", ...}
  {"type": "clip_ready", "incident_id": "...", "clip_path": "..."}
  {"type": "done", "incidents_found": N}
  {"type": "error", "message": "..."}
"""

import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.auth.policy import verify_websocket_access
from app.jobs import job_manager

router = APIRouter()


@router.websocket("/ws/live/{job_id}")
async def live_feed(websocket: WebSocket, job_id: str):
    allowed, subprotocol, _user = await verify_websocket_access(websocket, min_role="viewer")
    if not allowed:
        await websocket.close(code=1008)
        return
    await websocket.accept(subprotocol=subprotocol)

    job = job_manager.get_job(job_id)
    if not job:
        await websocket.send_json({"type": "error", "message": "Unknown job_id"})
        await websocket.close()
        return

    queue = job_manager.subscribe(job_id)
    try:
        while True:
            message = await queue.get()
            await websocket.send_json(message)
            if message.get("type") in ("done", "error"):
                break
    except WebSocketDisconnect:
        pass
    finally:
        job_manager.unsubscribe(job_id, queue)
