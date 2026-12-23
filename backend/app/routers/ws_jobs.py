"""
ws_jobs.py — WebSockets for Phase 2.

/ws/jobs/{job_id}   live feed for one uploaded video. Safe to connect LATE:
                    the newest progress and every incident/clip/done/error
                    event so far are replayed first. After a server restart
                    (job no longer in memory) the final state is read from the DB.
/ws/webcam          the browser's webcam: client sends JPEG frames, server
                    answers each with detections (see protocol below).

Message types from /ws/jobs:
  progress    {phase, stages[], frames_total, frames_read, frames_processed,
               detections, incidents, fps, fps_avg, percent, eta_seconds, ...}
  detections  {frame_index, timestamp, width, height, tracks:[{id,class,confidence,box,flagged}]}
  frame       {frame_index, frame_b64}      (throttled live preview)
  incident    {incident_id, severity, confidence, short_label, explanation, snapshot_url, ...}
  clip_ready  {incident_id, clip_url}
  done | error

Webcam protocol (flow control: the client sends the next frame only after the
reply to the previous one, so latency can never build up):
  client -> {"type":"start","camera_id":"..."}  or  {"type":"start","lat":..,"lng":..,"label":".."}
  server -> {"type":"ready", ...}  or  {"type":"error","message":..}
  client -> <binary JPEG frame>
  server -> {"type":"result", frame_index, timestamp, width, height, fps, tracks[], events[]}
  client -> {"type":"stop"}
"""

import asyncio
import queue
import time

import cv2
import numpy as np
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.auth.policy import verify_websocket_access
from app.db import crud, settings_store
from app.db.database import SessionLocal
from app.db.models import Camera, Upload
from app.detection.analyzer import StreamAnalyzer
from app.detection.calibration import decode_calibration
from app.detection.evidence import EvidenceRecorder
from app.detection.pipeline import RateMeter
from app.jobs import job_manager
from app.services import analysis_service as svc
from app.services.alerts import AlertSink, SourceContext, discord_enabled, discord_webhook, telegram_credentials

router = APIRouter()


@router.websocket("/ws/jobs/{job_id}")
async def job_feed(websocket: WebSocket, job_id: str):
    allowed, subprotocol, _user = await verify_websocket_access(websocket, min_role="viewer")
    if not allowed:
        await websocket.close(code=1008)
        return
    await websocket.accept(subprotocol=subprotocol)
    if job_manager.get_job(job_id):
        queue_ = job_manager.subscribe(job_id)
        try:
            while True:
                message = await queue_.get()
                await websocket.send_json(message)
                if message.get("type") in ("done", "error"):
                    break
        except WebSocketDisconnect:
            pass
        finally:
            job_manager.unsubscribe(job_id, queue_)
        return

    # Not in memory (server restarted): answer from the database, then close.
    with SessionLocal() as db:
        row = db.get(Upload, job_id)
        if not row:
            await websocket.send_json({"type": "error", "message": "Unknown job."})
        elif row.status == "completed":
            await websocket.send_json({"type": "done", "upload_id": row.id, "status": "completed",
                                       "incidents_found": row.incidents_found,
                                       "frames_processed": row.frames_processed, "avg_fps": row.avg_fps})
        else:
            await websocket.send_json({"type": "error", "upload_id": row.id, "status": row.status,
                                       "message": row.error_message or f"Job is {row.status}."})
    await websocket.close()


@router.websocket("/ws/webcam")
async def webcam(websocket: WebSocket):
    allowed, subprotocol, _user = await verify_websocket_access(websocket, min_role="operator")
    if not allowed:
        await websocket.close(code=1008)
        return
    await websocket.accept(subprotocol=subprotocol)
    loop = asyncio.get_running_loop()
    try:
        start = await websocket.receive_json()
        if start.get("type") != "start":
            await websocket.send_json({"type": "error", "message": "Send a start message first."})
            return

        with SessionLocal() as db:
            camera = db.get(Camera, start["camera_id"]) if start.get("camera_id") else None
            if start.get("camera_id") and not camera:
                await websocket.send_json({"type": "error", "message": "Unknown camera."})
                return
            lat = camera.latitude if camera else start.get("lat")
            lng = camera.longitude if camera else start.get("lng")
            label = (camera.name if camera else start.get("label")) or "Webcam"
            if lat is None or lng is None or not -90 <= lat <= 90 or not -180 <= lng <= 180:
                await websocket.send_json({"type": "error", "message":
                    "A valid location is required for the webcam: choose a camera or enter latitude/longitude."})
                return
            values = settings_store.get_all(db)
            cfg = settings_store.build_detector_config(db)
            token, chat = telegram_credentials(db)
            tg_on = bool(crud.get_settings(db).telegram_enabled)
            dc_on = discord_enabled(db)
            dc_url = discord_webhook()
            cam_cal = decode_calibration(camera.calibration_json) if (camera and cfg.speed_calibration) else None

        # The browser already throttles to a few FPS, so every received frame is analysed.
        values = {**values, "process_every_nth_frame": 1}
        try:
            detector = await loop.run_in_executor(None, svc.get_detector)
        except Exception as exc:  # noqa: BLE001
            await websocket.send_json({"type": "error", "message": str(exc)})
            return

        events: "queue.SimpleQueue[dict]" = queue.SimpleQueue()
        ctx = SourceContext(source_type="webcam", filename=None, camera_id=camera.id if camera else None,
                            lat=lat, lng=lng, label=label)
        sink = AlertSink(
            ctx,
            events.put,
            tg_on,
            token,
            chat,
            discord_enabled=dc_on,
            discord_webhook_url=dc_url,
        )
        evidence = EvidenceRecorder()
        sec_det = svc.get_secondary_detector()[0] if cfg.dual_detector else None
        analyzer = StreamAnalyzer(
            detector,
            values,
            cfg,
            evidence,
            sink,
            secondary_detector=sec_det,
            camera_calibration=cam_cal,
        )
        meter, t0, index, sized = RateMeter(), time.monotonic(), 0, False
        await websocket.send_json({"type": "ready", "analysis_width": values["resize_width"]})

        while True:
            msg = await websocket.receive()
            if msg["type"] == "websocket.disconnect":
                break
            if msg.get("text"):
                if '"stop"' in msg["text"]:
                    break
                continue
            frame = cv2.imdecode(np.frombuffer(msg["bytes"], np.uint8), cv2.IMREAD_COLOR)
            if frame is None:
                await websocket.send_json({"type": "error", "message": "A frame could not be decoded."})
                continue
            if not sized:   # speeds are normalised by the real analysed width
                analyzer.engine.cfg.frame_width = min(int(values["resize_width"]), frame.shape[1])
                sized = True
            result = await loop.run_in_executor(
                None, analyzer.feed, frame, index, time.monotonic() - t0, False)
            index += 1
            meter.tick()
            drained = []
            while not events.empty():
                drained.append(events.get_nowait())
            await websocket.send_json({
                "type": "result", "frame_index": result.frame_index, "timestamp": result.timestamp,
                "width": result.width, "height": result.height,
                "fps": round(meter.fps, 1) if meter.fps else None,
                "tracks": [{"id": t.id, "class": t.cls, "confidence": t.confidence,
                            "box": list(t.box), "flagged": t.flagged} for t in result.tracks],
                "events": drained})
    except WebSocketDisconnect:
        pass
    finally:
        try:
            await loop.run_in_executor(None, evidence.flush)   # type: ignore[name-defined]
        except NameError:
            pass   # disconnected before the session started
