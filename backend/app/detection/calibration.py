"""
calibration.py — per-camera 2-point and 4-point homography speed calibration.

Pure open-source geometry (OpenCV perspective transform + math). Any invalid,
collinear, zero-span, or uncalibrated configuration is either rejected with a
clear validation error or returns None ("Not available") instead of guessing.
"""

import json
import math
from typing import Any, Dict, Iterable, List, Optional, Tuple

import cv2
import numpy as np

SPEED_CALIBRATION_NOTE = "Estimated speed (+/- error), valid near the calibrated area only"


class CalibrationValidationError(ValueError):
    """Raised when user-supplied camera calibration parameters are invalid."""


def _is_finite_num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v))


def _parse_points(raw_points: Any, expected_count: int) -> List[Tuple[float, float]]:
    if not isinstance(raw_points, list) or len(raw_points) != expected_count:
        raise CalibrationValidationError(f"Expected exactly {expected_count} pixel coordinate points.")
    pts: List[Tuple[float, float]] = []
    for item in raw_points:
        if not isinstance(item, (list, tuple)) or len(item) != 2:
            raise CalibrationValidationError("Each calibration point must be an [x, y] pair.")
        x, y = item
        if not (_is_finite_num(x) and _is_finite_num(y)):
            raise CalibrationValidationError("Calibration point coordinates must be finite numbers.")
        xf, yf = float(x), float(y)
        if xf < 0.0 or yf < 0.0 or xf > 10000.0 or yf > 10000.0:
            raise CalibrationValidationError("Calibration point coordinates must be within 0..10000 px.")
        pts.append((xf, yf))
    return pts


def _polygon_area(pts: List[Tuple[float, float]]) -> float:
    s = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        s += x1 * y2 - x2 * y1
    return abs(s) * 0.5


def _has_collinear_triplet(pts: List[Tuple[float, float]]) -> bool:
    n = len(pts)
    for i in range(n):
        for j in range(i + 1, n):
            for k in range(j + 1, n):
                ax, ay = pts[i]
                bx, by = pts[j]
                cx, cy = pts[k]
                cross = abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax))
                if cross < 1e-2:
                    return True
    return False


def validate_calibration(raw: Any) -> Dict[str, Any]:
    """Validate and normalize 2-point or 4-point homography calibration spec."""
    if not isinstance(raw, dict):
        raise CalibrationValidationError("Calibration payload must be a JSON object.")

    mode = str(raw.get("mode", "")).strip()
    ref_w_raw = raw.get("reference_width_px", 640.0)
    if not _is_finite_num(ref_w_raw) or not (64.0 <= float(ref_w_raw) <= 7680.0):
        raise CalibrationValidationError("reference_width_px must be between 64 and 7680 pixels.")
    ref_w = float(ref_w_raw)

    if mode == "two_point":
        pts = _parse_points(raw.get("points"), 2)
        pixel_span = math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1])
        if pixel_span < 5.0:
            raise CalibrationValidationError("Calibration points must be at least 5 pixels apart.")
        dist = raw.get("distance_m")
        if not _is_finite_num(dist) or not (0.5 <= float(dist) <= 1000.0):
            raise CalibrationValidationError("distance_m must be between 0.5 and 1000 meters.")
        return {
            "mode": "two_point",
            "points": [[round(x, 2), round(y, 2)] for x, y in pts],
            "distance_m": round(float(dist), 3),
            "reference_width_px": round(ref_w, 1),
        }

    if mode == "homography":
        pts = _parse_points(raw.get("points"), 4)
        if _has_collinear_triplet(pts) or _polygon_area(pts) < 25.0:
            raise CalibrationValidationError(
                "4-point homography requires 4 non-collinear corners with non-zero area."
            )
        w_m = raw.get("width_m")
        l_m = raw.get("length_m")
        if not _is_finite_num(w_m) or not (0.5 <= float(w_m) <= 500.0):
            raise CalibrationValidationError("width_m must be between 0.5 and 500 meters.")
        if not _is_finite_num(l_m) or not (0.5 <= float(l_m) <= 1000.0):
            raise CalibrationValidationError("length_m must be between 0.5 and 1000 meters.")
        width_m, length_m = float(w_m), float(l_m)

        src = np.array(pts, dtype=np.float32)
        dst = np.array([[0.0, 0.0], [width_m, 0.0], [width_m, length_m], [0.0, length_m]], dtype=np.float32)
        mat = cv2.getPerspectiveTransform(src, dst)
        if not np.all(np.isfinite(mat)) or abs(float(np.linalg.det(mat))) < 1e-12:
            raise CalibrationValidationError("4-point homography matrix is singular; pick distinct quad corners.")
        return {
            "mode": "homography",
            "points": [[round(x, 2), round(y, 2)] for x, y in pts],
            "width_m": round(width_m, 3),
            "length_m": round(length_m, 3),
            "reference_width_px": round(ref_w, 1),
        }

    raise CalibrationValidationError("mode must be 'two_point' or 'homography'.")


def decode_calibration(raw_json: Optional[str]) -> Optional[Dict[str, Any]]:
    if not raw_json:
        return None
    try:
        data = json.loads(raw_json)
        return validate_calibration(data)
    except (ValueError, TypeError, CalibrationValidationError):
        return None


def _homography_matrix(cal: Dict[str, Any]) -> np.ndarray:
    src = np.array(cal["points"], dtype=np.float32)
    w_m, l_m = float(cal["width_m"]), float(cal["length_m"])
    dst = np.array([[0.0, 0.0], [w_m, 0.0], [w_m, l_m], [0.0, l_m]], dtype=np.float32)
    return cv2.getPerspectiveTransform(src, dst)


def estimate_track_speed_kmh(
    calibration: Optional[Dict[str, Any]],
    tracks: Dict[int, Any],
    track_ids: Iterable[int],
    frame_width: int,
) -> Optional[Tuple[float, float, str]]:
    """Return (estimated_kmh, error_kmh, note) for involved tracks, or None if uncalibrated."""
    if not calibration or frame_width <= 0:
        return None
    try:
        cal = validate_calibration(calibration)
    except CalibrationValidationError:
        return None

    scale = float(cal["reference_width_px"]) / float(frame_width)
    mode = cal["mode"]
    m_per_px = None
    homog_mat = None
    if mode == "two_point":
        (x1, y1), (x2, y2) = cal["points"]
        pixel_span = math.hypot(x2 - x1, y2 - y1)
        m_per_px = float(cal["distance_m"]) / pixel_span
        error_frac = 0.15
    else:
        homog_mat = _homography_matrix(cal)
        error_frac = 0.12

    speeds_kmh: List[float] = []
    for tid in track_ids:
        tr = tracks.get(tid)
        if not tr or not getattr(tr, "history", None) or len(tr.history) < 2:
            continue
        pts = list(tr.history)
        for prev, cur in zip(pts[:-1], pts[1:]):
            dt = float(cur.timestamp) - float(prev.timestamp)
            if dt <= 1e-3:
                continue
            p1 = (float(prev.centroid[0]) * scale, float(prev.centroid[1]) * scale)
            p2 = (float(cur.centroid[0]) * scale, float(cur.centroid[1]) * scale)
            if mode == "two_point":
                meters = math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * m_per_px
            else:
                arr = np.array([[p1, p2]], dtype=np.float32)
                mapped = cv2.perspectiveTransform(arr, homog_mat)[0]
                if not np.all(np.isfinite(mapped)):
                    continue
                meters = float(math.hypot(mapped[1][0] - mapped[0][0], mapped[1][1] - mapped[0][1]))
            kmh = (meters / dt) * 3.6
            if 0.0 <= kmh <= 250.0:
                speeds_kmh.append(kmh)

    if not speeds_kmh:
        return None

    speeds_kmh.sort(reverse=True)
    # Use median of top 3 steps (peak approach speed without single-frame jitter spike)
    top_slice = speeds_kmh[:3]
    est_kmh = round(sum(top_slice) / len(top_slice), 1)
    err_kmh = round(max(2.0, est_kmh * error_frac), 1)
    return est_kmh, err_kmh, SPEED_CALIBRATION_NOTE
