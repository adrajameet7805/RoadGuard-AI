"""
analyzer.py — the per-frame brain, shared by uploaded videos and the webcam.

feed(frame, index, timestamp) does, in order:
  1. resize to the analysis width (default 640 px) — speed on a CPU,
  2. push the frame to the evidence buffer (every frame, before skipping),
  3. skip frames that are not "every Nth" (configurable),
  4. YOLO detection  ->  tracker  ->  MultiSignalDetector (persistence+cooldown),
  5. for each alert: save an annotated snapshot, store the incident via the
     sink, and start the 10 s clip.

It knows nothing about FastAPI, SQL or WebSockets: the `sink` object it is
given decides what happens to an alert. That keeps it testable and reusable.
"""

import uuid
from dataclasses import dataclass, field
from typing import Dict, List, Optional

import cv2
import numpy as np

from app.detection.calibration import estimate_track_speed_kmh
from app.detection.dual import blend_confidences, probe_secondary_confidence
from app.detection.evidence import EvidenceRecorder
from app.detection.signals import AccidentAlert, DetectorConfig, MultiSignalDetector, severity_for_score
from app.detection.tracker import CentroidIoUTracker

COLOR_OK = (80, 200, 120)       # BGR green
COLOR_ALERT = (40, 40, 230)     # BGR red
FLAG_HOLD_SECONDS = 3.0         # keep a track highlighted this long after an alert
SNAPSHOT_MAX_WIDTH = 1280


@dataclass
class TrackView:
    id: int
    cls: str
    confidence: Optional[float]
    box: tuple              # (x1, y1, x2, y2) in ANALYSIS-frame pixels
    flagged: bool


@dataclass
class FrameResult:
    frame_index: int
    timestamp: float
    width: int              # analysis-frame size the boxes refer to
    height: int
    analysed: bool          # False if this frame was skipped (every Nth)
    detections: int = 0
    tracks: List[TrackView] = field(default_factory=list)
    alerts: List[AccidentAlert] = field(default_factory=list)
    preview_jpeg: Optional[bytes] = None
    inspection: Optional[dict] = None


class StreamAnalyzer:
    def __init__(self, detector, values: dict, detector_config: DetectorConfig,
                 evidence: EvidenceRecorder, sink, secondary_detector=None,
                 camera_calibration: Optional[dict] = None):
        self.detector = detector
        self.secondary_detector = secondary_detector
        self.camera_calibration = camera_calibration
        self.resize_width = int(values["resize_width"])
        self.every_nth = max(1, int(values["process_every_nth_frame"]))
        self.tracker = CentroidIoUTracker()
        self.engine = MultiSignalDetector(detector_config)
        self.evidence = evidence
        self.sink = sink                       # needs on_alert() and on_clip_ready()
        self.alert_count = 0
        self._flagged_until: Dict[int, float] = {}

    # ------------------------------------------------------------------
    def feed(self, frame: np.ndarray, frame_index: int, timestamp: float,
             preview: bool = False) -> FrameResult:
        oh, ow = frame.shape[:2]
        scale = min(1.0, self.resize_width / ow)          # never upscale
        small = frame if scale == 1.0 else cv2.resize(
            frame, (int(ow * scale), int(oh * scale)), interpolation=cv2.INTER_AREA)
        h, w = small.shape[:2]

        self.evidence.push(small, timestamp)               # every frame, before skipping
        if frame_index % self.every_nth != 0:
            return FrameResult(frame_index, timestamp, w, h, analysed=False)

        detections = self.detector.detect(small)
        confidence_by_box = {d.bbox: d.confidence for d in detections}
        tracks = self.tracker.update(detections, frame_index, timestamp)
        alerts = self.engine.update(tracks, frame_index, timestamp)

        model_conf: Optional[float] = None
        if alerts and self.engine.cfg.dual_detector:
            model_conf = probe_secondary_confidence(self.secondary_detector, small)

        for alert in alerts:
            if self.engine.cfg.dual_detector:
                alert.rule_confidence = round(float(alert.confidence), 1)
                alert.model_confidence = model_conf
                if model_conf is not None and not alert.is_near_miss:
                    alert.detector_mode = "dual"
                    alert.confidence = blend_confidences(
                        alert.rule_confidence,
                        model_conf,
                        self.engine.cfg.dual_detector_weight,
                    )
                    alert.severity = severity_for_score(alert.confidence)
                else:
                    alert.detector_mode = "single_fallback"
            if self.engine.cfg.speed_calibration and self.camera_calibration is not None:
                est = estimate_track_speed_kmh(
                    self.camera_calibration, tracks, alert.track_ids, w
                )
                if est is not None:
                    alert.estimated_speed_kmh, alert.speed_error_kmh, alert.speed_note = est
            for tid in alert.track_ids:
                self._flagged_until[tid] = timestamp + FLAG_HOLD_SECONDS
            self._handle_alert(alert, frame, small, scale, tracks)

        views = []
        for tid, tr in tracks.items():
            if not tr.history or not tr.is_active:
                continue
            box = tr.last_point.bbox
            views.append(TrackView(
                id=tid, cls=tr.class_name, confidence=confidence_by_box.get(box),
                box=tuple(round(v, 1) for v in box),
                flagged=self._flagged_until.get(tid, -1) >= timestamp))

        result = FrameResult(
            frame_index,
            timestamp,
            w,
            h,
            True,
            len(detections),
            views,
            alerts,
            inspection=self.engine.last_inspection if self.engine.cfg.inspect else None,
        )
        if preview:
            result.preview_jpeg = self._preview(small, views)
        return result

    # ------------------------------------------------------------------
    def _handle_alert(self, alert, frame, small, scale, tracks) -> None:
        incident_id = uuid.uuid4().hex[:12]
        snapshot = self._annotated_snapshot(frame, scale, tracks, alert)
        snapshot_path = self.evidence.save_snapshot(incident_id, snapshot)
        if not alert.is_near_miss:
            self.alert_count += 1
        self.sink.on_alert(alert, incident_id, snapshot_path)
        self.evidence.trigger(incident_id, alert.timestamp, self.sink.on_clip_ready)

    def _annotated_snapshot(self, frame, scale, tracks, alert) -> np.ndarray:
        """Original-resolution frame with every box drawn; the incident's tracks in red."""
        img = frame
        out_scale = 1.0 / scale
        if img.shape[1] > SNAPSHOT_MAX_WIDTH:
            k = SNAPSHOT_MAX_WIDTH / img.shape[1]
            img = cv2.resize(img, (SNAPSHOT_MAX_WIDTH, int(img.shape[0] * k)), interpolation=cv2.INTER_AREA)
            out_scale *= k
        img = img.copy()
        for tid, tr in tracks.items():
            if not tr.history or not tr.is_active:
                continue
            x1, y1, x2, y2 = [int(v * out_scale) for v in tr.last_point.bbox]
            hot = tid in alert.track_ids
            cv2.rectangle(img, (x1, y1), (x2, y2), COLOR_ALERT if hot else COLOR_OK, 3 if hot else 1)
            cv2.putText(img, f"#{tid} {tr.class_name}", (x1, max(14, y1 - 6)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.5, COLOR_ALERT if hot else COLOR_OK, 1, cv2.LINE_AA)
        tag = "NEAR-MISS" if alert.is_near_miss else alert.severity.upper()
        banner = f"{tag} {alert.confidence:.0f}%  |  {alert.short_label}  |  t={alert.timestamp:.1f}s"
        cv2.rectangle(img, (0, 0), (img.shape[1], 26), (20, 20, 20), -1)
        cv2.putText(img, banner, (8, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1, cv2.LINE_AA)
        return img

    @staticmethod
    def _preview(small: np.ndarray, views: List[TrackView]) -> Optional[bytes]:
        img = small.copy()
        for v in views:
            x1, y1, x2, y2 = [int(c) for c in v.box]
            color = COLOR_ALERT if v.flagged else COLOR_OK
            cv2.rectangle(img, (x1, y1), (x2, y2), color, 2)
            cv2.putText(img, f"#{v.id} {v.cls}", (x1, max(12, y1 - 5)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, color, 1, cv2.LINE_AA)
        ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 60])
        return buf.tobytes() if ok else None
