"""Shared reader for offline evaluation results produced by evaluate.py."""

import json
from typing import Any, Dict

from app.config import DATA_DIR

EVALUATION_FILE = DATA_DIR / "evaluation" / "latest.json"

UNAVAILABLE_REASON = (
    "No evaluation has been run. Precision, recall and F1 are only reported from evaluate.py "
    "run on a labelled test set; they cannot be measured from ordinary uploads."
)


def read_latest_evaluation() -> Dict[str, Any]:
    """Return the latest offline evaluation metrics, or an explicit unavailable payload."""
    if EVALUATION_FILE.exists():
        try:
            data = json.loads(EVALUATION_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return {"available": True, **data}
        except (OSError, ValueError):
            pass
    return {"available": False, "reason": UNAVAILABLE_REASON}
