"""
detector.py — thin wrapper around Ultralytics YOLOv8 for vehicle/pedestrian
detection.

Why YOLOv8n: it is pretrained on COCO (free, no training needed), small
enough to run at usable FPS on a CPU-only laptop, and well documented —
good for a final-year viva where you may be asked "why this model?".
"""

from typing import List

import numpy as np
from ultralytics import YOLO

from app.config import (
    YOLO_MODEL_PATH,
    RELEVANT_CLASSES,
    DETECTION_CONFIDENCE_THRESHOLD,
)
from app.detection.types import Detection


class VehicleDetector:
    """
    Loads a pretrained YOLOv8n model once and runs inference per frame.
    Only keeps detections for classes relevant to road accidents
    (car, bike, truck, bus, pedestrian) above a confidence threshold.
    """

    def __init__(self, model_path: str = YOLO_MODEL_PATH,
                 conf_threshold: float = DETECTION_CONFIDENCE_THRESHOLD):
        # First run downloads the weights automatically (free, one-time, ~6MB for nano).
        self.model = YOLO(model_path)
        self.conf_threshold = conf_threshold
        self.relevant_classes = RELEVANT_CLASSES

    def detect(self, frame: np.ndarray) -> List[Detection]:
        """
        Run one forward pass on a single BGR frame (as read by cv2.VideoCapture)
        and return a list of Detection objects for relevant classes only.
        """
        # verbose=False keeps stdout clean when processing hundreds of frames.
        results = self.model.predict(
            frame,
            conf=self.conf_threshold,
            verbose=False,
            classes=list(self.relevant_classes.keys()),
        )

        detections: List[Detection] = []
        if not results:
            return detections

        result = results[0]
        if result.boxes is None:
            return detections

        for box in result.boxes:
            cls_id = int(box.cls[0])
            conf = float(box.conf[0])
            x1, y1, x2, y2 = box.xyxy[0].tolist()

            detections.append(
                Detection(
                    bbox=(x1, y1, x2, y2),
                    confidence=conf,
                    class_id=cls_id,
                    class_name=self.relevant_classes.get(cls_id, "object"),
                )
            )

        return detections
