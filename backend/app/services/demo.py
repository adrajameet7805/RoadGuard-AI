"""
demo.py — the clearly-labelled SIMULATED DEMO.

You cannot always have a real accident video to hand (and you must never present
fake data as real). So the demo is an honest simulation:
  * a short synthetic video is drawn with OpenCV: coloured boxes drive along a plain
    road, with "SIMULATED DEMO - NOT REAL FOOTAGE" burned into every frame, so the
    snapshots and clips it produces carry the label too;
  * it is then analysed by the REAL pipeline (decoding, tracking, multi-signal engine,
    persistence, cooldown, evidence, database). Only the object detector differs:
    SimulationDetector reads the boxes back out of the picture by colour, instead of
    running YOLO, so it needs no model download;
  * everything it creates is flagged is_sample, shown with a "Sample data" label, and can
    be removed with "Clear demo data" (Settings).
The simulated detector has NO model confidence, so it reports None instead of inventing one.

The scenario (24 s, 30 FPS) deliberately contains three different things:
  1. ordinary traffic that must NOT raise an alert (tests check this),
  2. a head-on collision  -> High severity (overlap + speed drop + sudden stop),
  3. a car that swerves sharply and stops -> Medium severity (no overlap involved).
"""

import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Callable, List, Optional, Tuple

import cv2
import numpy as np

from app.detection.evidence import transcode_h264
from app.detection.types import Detection

W, H, FPS, SECONDS = 640, 360, 30, 24
TOTAL_FRAMES = FPS * SECONDS
BANNER = "SIMULATED DEMO - NOT REAL FOOTAGE"

# hue (OpenCV 0-179) -> BGR colour used to draw the vehicle outline, and class name
HUES = {0: ((0, 0, 255), "car"), 30: ((0, 255, 255), "car"), 60: ((0, 255, 0), "truck"),
        90: ((255, 255, 0), "car"), 120: ((255, 0, 0), "car"), 150: ((255, 0, 255), "car")}
SIZE = {"car": (64, 32), "truck": (96, 36)}
LANE_TOP, LANE_MID, LANE_BOT = 90, 180, 270

Position = Optional[Tuple[float, float]]


def _vehicles() -> List[Tuple[int, Callable[[int], Position]]]:
    """(hue, position-at-frame). None = not on screen."""
    def drive(x0, y, speed, f0):
        return lambda f: (x0 + speed * (f - f0), y) if f >= f0 else None

    def crash_a(f):             # red car, left -> right, stops dead at x=300 on frame 200
        return (300 - 10 * max(0, 200 - f), LANE_MID) if f >= 160 else None

    def crash_b(f):             # blue car, right -> left, stops dead at x=324 on frame 200
        return (324 + 10 * max(0, 200 - f), LANE_MID + 8) if f >= 160 else None   # 8 px off-centre, like a real head-on, so its edges do not hide the red car's edges

    def swerve(f):              # magenta car: drives right, swerves up 3 frames, then stops
        if f < 420: return None
        if f <= 450: return (100 + 12 * (f - 420), LANE_BOT)
        if f <= 453: return (460, LANE_BOT - 10 * (f - 450))
        return (460, LANE_BOT - 30)

    return [(60, drive(-60, LANE_TOP, 8, 30)),        # green truck, passes left -> right
            (90, drive(700, LANE_TOP, -9, 240)),      # cyan car, right -> left
            (30, drive(-60, LANE_TOP, 10, 480)),      # yellow car, left -> right
            (0, crash_a), (120, crash_b), (150, swerve)]


def _road() -> np.ndarray:
    img = np.full((H, W, 3), (46, 42, 38), np.uint8)
    for y in (135, 225):                                         # dashed lane separators (white = low saturation)
        for x in range(0, W, 48):
            cv2.line(img, (x, y), (x + 24, y), (200, 200, 200), 2)
    cv2.putText(img, BANNER, (10, H - 12), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (220, 220, 220), 1, cv2.LINE_AA)
    return img


def render_frame(f: int, road: np.ndarray) -> np.ndarray:
    img = road.copy()
    boxes = []
    for hue, pos_at in _vehicles():
        pos = pos_at(f)
        if pos is None:
            continue
        color, cls = HUES[hue]
        w, h = SIZE[cls]
        x1, y1, x2, y2 = int(pos[0] - w / 2), int(pos[1] - h / 2), int(pos[0] + w / 2), int(pos[1] + h / 2)
        if x2 >= 0 and x1 <= W:
            boxes.append((color, (x1, y1, x2, y2)))
    # Pass 1: soft fills. Pass 2: saturated outlines ON TOP of every fill, so a vehicle's outline
    # is never washed out by another vehicle's fill when they overlap (this is what the detector finds).
    overlay = img.copy()
    for color, (x1, y1, x2, y2) in boxes:
        cv2.rectangle(overlay, (x1, y1), (x2, y2), color, -1)
    img = cv2.addWeighted(overlay, 0.25, img, 0.75, 0)
    for color, (x1, y1, x2, y2) in boxes:
        cv2.rectangle(img, (x1, y1), (x2, y2), color, 3)
    return img


def _render_demo_file(path: Path) -> Path:
    tmp = path.with_suffix(".raw.mp4")
    writer = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"mp4v"), FPS, (W, H))
    if not writer.isOpened():
        raise RuntimeError("OpenCV could not create the demo video.")
    road = _road()
    for f in range(TOTAL_FRAMES):
        writer.write(render_frame(f, road))
    writer.release()
    if transcode_h264(tmp, path):          # H.264, so browsers can play it
        tmp.unlink(missing_ok=True)
    else:
        tmp.replace(path)                  # no ffmpeg: keep the OpenCV file
    return path


@lru_cache(maxsize=1)
def _demo_bytes() -> bytes:
    """The scenario never changes, so it is rendered once per server run and reused."""
    with tempfile.TemporaryDirectory() as d:
        return _render_demo_file(Path(d) / "demo.mp4").read_bytes()


def write_demo_video(path: Path) -> Path:
    path = Path(path)
    path.write_bytes(_demo_bytes())
    return path


class SimulationDetector:
    """Finds the coloured vehicle outlines in a frame. Stands in for YOLO for the demo only."""

    def detect(self, frame) -> List[Detection]:
        hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
        hue, sat, val = hsv[..., 0].astype(int), hsv[..., 1], hsv[..., 2]
        strong = (sat >= 110) & (val >= 110)
        out: List[Detection] = []
        kernel = np.ones((3, 3), np.uint8)
        for target, (_, cls) in HUES.items():
            near = (np.minimum(np.abs(hue - target), 180 - np.abs(hue - target)) <= 6) & strong
            mask = cv2.dilate(near.astype(np.uint8), kernel)          # bridge tiny compression gaps
            n, _labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
            # Every demo vehicle has its own colour. Keep only LARGE pieces of that colour (tiny blobs,
            # where two colours touch and blur into this hue, are not vehicles), then take their union:
            # another vehicle's outline can cut this one's ring in two, but it is still one vehicle.
            pieces = [stats[i] for i in range(1, n) if stats[i][4] >= 150 and max(stats[i][2], stats[i][3]) >= 20]
            if pieces:
                x1 = min(p[0] for p in pieces); y1 = min(p[1] for p in pieces)
                x2 = max(p[0] + p[2] for p in pieces); y2 = max(p[1] + p[3] for p in pieces)
                out.append(Detection((float(x1), float(y1), float(x2), float(y2)), None, 0, cls))  # type: ignore[arg-type]
        return out
