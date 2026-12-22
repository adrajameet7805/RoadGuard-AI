"""
Test helpers: synthetic videos + a stand-in detector.

The videos are REAL files (written with OpenCV, decoded again by the pipeline,
compressed with a lossy codec). Only the object detector is replaced: it finds
the red/blue outlined boxes drawn in each frame instead of running YOLO.
That exercises everything except YOLO itself: decoding, resizing, frame skipping,
tracking, the multi-signal engine, persistence, cooldown, evidence files,
database, WebSocket and Telegram.
"""
import threading
import time
from pathlib import Path

import cv2
import numpy as np

from app.detection.types import Detection

W, H, BOX_W, BOX_H = 640, 360, 60, 30
RED, BLUE = (0, 0, 255), (255, 0, 0)       # BGR


def draw_scene(boxes) -> np.ndarray:
    """boxes: [(cx, cy, color)] -> frame with hollow rectangles (so overlaps stay detectable)."""
    img = np.full((H, W, 3), 90, np.uint8)
    for cx, cy, color in boxes:
        cv2.rectangle(img, (int(cx - BOX_W / 2), int(cy - BOX_H / 2)),
                      (int(cx + BOX_W / 2), int(cy + BOX_H / 2)), color, 4)
    return img


def crash_frames(lead_in=0, after=150, speed=12.0, approach=22, y=180.0, x_meet=320.0):
    """Two cars drive at each other, collide (boxes overlap by 40 px) and stop dead."""
    xa, xb = x_meet - approach * speed - 10, x_meet + approach * speed + 10
    frames = [draw_scene([(xa, y, RED), (xb, y, BLUE)]) for _ in range(lead_in)]
    for _ in range(approach):
        xa, xb = xa + speed, xb - speed
        frames.append(draw_scene([(xa, y, RED), (xb, y, BLUE)]))
    frames += [draw_scene([(xa, y, RED), (xb, y, BLUE)]) for _ in range(after)]
    return frames


def normal_frames(n=150, speed=10.0):
    """Two cars pass each other in separate lanes. Nothing happens."""
    return [draw_scene([(40 + speed * i, 120, RED), (600 - speed * i, 240, BLUE)]) for i in range(n)]


def write_video(path: Path, frames, fps=30.0) -> Path:
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), fps, (W, H))
    assert writer.isOpened(), "OpenCV cannot write mp4 here"
    for f in frames:
        writer.write(f)
    writer.release()
    return path


class FakeDetector:
    """Stands in for YOLO: returns the outlined red/blue boxes found in the frame."""

    def __init__(self, delay: float = 0.0):
        self.delay = delay
        self.calls = 0
        self._lock = threading.Lock()

    def detect(self, frame):
        with self._lock:
            self.calls += 1
        if self.delay:
            time.sleep(self.delay)
        b, g, r = frame[..., 0].astype(int), frame[..., 1].astype(int), frame[..., 2].astype(int)
        out = []
        for mask in ((r > 150) & (g < 110) & (b < 110), (b > 150) & (r < 110) & (g < 110)):
            m = mask.astype(np.uint8) * 255
            pts = cv2.findNonZero(m)
            if pts is None or len(pts) < 40:
                continue
            x, y, w, h = cv2.boundingRect(pts)
            out.append(Detection((float(x), float(y), float(x + w), float(y + h)), 0.9, 2, "car"))
        return out


def encode_jpeg(img) -> bytes:
    return cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 90])[1].tobytes()
