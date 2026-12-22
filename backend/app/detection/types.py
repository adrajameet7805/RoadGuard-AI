"""
types.py — plain-data types shared across the detection pipeline.

Deliberately has ZERO heavy imports (no ultralytics, no cv2 model loading).
tracker.py and accident_rules.py only need the *shape* of a detection, not
the YOLO model that produces one, so they import from here instead of from
detector.py. This is what lets `pytest tests/test_accident_rules.py` run
in seconds without installing PyTorch/Ultralytics at all — the rule engine
is genuinely pure logic over plain data, which is also the whole point of
choosing an explainable, rule-based design in the first place.
"""

from dataclasses import dataclass


@dataclass
class Detection:
    """One detected object in one frame."""
    bbox: tuple          # (x1, y1, x2, y2) in pixel coordinates
    confidence: float    # YOLO's own detection confidence, 0-1
    class_id: int
    class_name: str

    @property
    def centroid(self) -> tuple:
        x1, y1, x2, y2 = self.bbox
        return ((x1 + x2) / 2.0, (y1 + y2) / 2.0)

    @property
    def area(self) -> float:
        x1, y1, x2, y2 = self.bbox
        return max(0.0, x2 - x1) * max(0.0, y2 - y1)
