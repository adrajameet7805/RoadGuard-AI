"""
RoadGuard AI — central configuration.

Every tunable threshold used by the detection pipeline lives here so that
(a) the Settings page can change sensitivity at runtime without touching
    detection code, and
(b) you have one place to point to in your viva when asked "how did you
    pick these numbers?" — they are explainable, not learned.
"""

import os
from pathlib import Path
from dotenv import load_dotenv

# Loads backend/.env (if present) into os.environ before anything below
# reads from it. This is what makes TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID
# below actually pick up a .env file — see the setup guide in README.md.
load_dotenv()

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent.parent.parent  # roadguard-ai/
# Overridable via env so tests (and deployments) can use a separate folder.
DATA_DIR = Path(os.getenv("ROADGUARD_DATA_DIR", str(BASE_DIR / "data")))
SAMPLE_VIDEOS_DIR = DATA_DIR / "sample_videos"
UPLOADS_DIR = DATA_DIR / "uploads"
SNAPSHOTS_DIR = DATA_DIR / "snapshots"
CLIPS_DIR = DATA_DIR / "clips"
TRACKS_DIR = DATA_DIR / "tracks"      # per-video box timeline (JSON lines), used to sync boxes to playback
REPORTS_DIR = DATA_DIR / "reports"    # generated PDF/CSV reports
DB_PATH = Path(os.getenv("ROADGUARD_DB_PATH", str(BASE_DIR / "backend" / "roadguard.db")))

for d in (SAMPLE_VIDEOS_DIR, UPLOADS_DIR, SNAPSHOTS_DIR, CLIPS_DIR, TRACKS_DIR, REPORTS_DIR):
    d.mkdir(parents=True, exist_ok=True)

# ---------------------------------------------------------------------------
# YOLO model
# ---------------------------------------------------------------------------
# yolov8n = "nano" — smallest/fastest Ultralytics model, runs fine on CPU.
# Downloaded automatically and FREE the first time Detector() is instantiated.
YOLO_MODEL_PATH = "yolov8n.pt"

# COCO class names we care about for road-accident detection.
# (Full COCO has 80 classes; we only keep road-relevant ones to cut noise.)
RELEVANT_CLASSES = {
    1: "bicycle",
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
    0: "person",
}

DETECTION_CONFIDENCE_THRESHOLD = 0.35   # YOLO box confidence cutoff
FRAME_SKIP = 1                           # process every Nth frame (raise to speed up on slow CPUs)

# ---------------------------------------------------------------------------
# Tracker (custom centroid + IoU tracker — see detection/tracker.py)
# ---------------------------------------------------------------------------
MAX_TRACK_DISTANCE_PX = 80       # max centroid movement between frames to still be "the same object"
MAX_FRAMES_MISSING = 15          # frames a track can go undetected before being dropped
TRACK_HISTORY_LENGTH = 30        # how many past (centroid, bbox, timestamp) points we keep per track

# ---------------------------------------------------------------------------
# Accident rule engine thresholds (all adjustable from the Settings page)
# ---------------------------------------------------------------------------
IOU_COLLISION_THRESHOLD = 0.15        # bbox overlap between two different tracks that suggests contact
SPEED_DROP_RATIO = 0.35               # "sudden" = new speed < 35% of recent average speed
MIN_SPEED_FOR_DROP_PX = 6.0           # ignore speed-drop rule for objects that were barely moving anyway
DIRECTION_CHANGE_DEGREES = 55         # heading change beyond this, in one step, looks abrupt
STOP_AFTER_HIGH_SPEED_PX = 5.0        # "stopped" threshold (px/frame) after having been fast
HIGH_SPEED_PX = 10.0                  # what counts as "fast" before a sudden stop

# Confidence scoring weights (sum of triggered rule weights -> 0-100 score)
RULE_WEIGHTS = {
    "collision_overlap": 45,
    "sudden_speed_drop": 25,
    "abrupt_direction_change": 15,
    "stopped_after_high_speed": 25,
}
# NOTE: weights can exceed 100 when stacked; score is clamped to 100.

SEVERITY_THRESHOLDS = {
    "Low": 0,
    "Medium": 45,
    "High": 75,
}

DEFAULT_SENSITIVITY = 1.0   # multiplier the Settings page can change (0.5 = less sensitive, 1.5 = more)

# ---------------------------------------------------------------------------
# Clip buffer
# ---------------------------------------------------------------------------
CLIP_FPS_FALLBACK = 20          # used if the source video doesn't report FPS
CLIP_PRE_SECONDS = 5            # seconds of footage BEFORE the trigger frame
CLIP_POST_SECONDS = 5           # seconds of footage AFTER the trigger frame
# -> total clip length ~= CLIP_PRE_SECONDS + CLIP_POST_SECONDS (~10s, as required)

# ---------------------------------------------------------------------------
# Telegram (optional, free — user supplies their own free BotFather token)
# ---------------------------------------------------------------------------
TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "")
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "")
TELEGRAM_ENABLED_DEFAULT = False
