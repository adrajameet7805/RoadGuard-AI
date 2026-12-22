"""
download_datasets.py — license-checked dataset download & frame extraction helper.

Reads credentials exclusively from environment variables (ROBOFLOW_API_KEY and
standard ~/.kaggle/kaggle.json). Never downloads datasets whose license is
UNVERIFIED or excluded in DATASETS.md, and prints exact manual instructions
when keys or network access are unavailable.
"""

import argparse
import os
import sys
from pathlib import Path
from typing import Dict

import cv2

RAW_DIR = Path(__file__).resolve().parent / "data" / "raw"

APPROVED_DATASETS: Dict[str, dict] = {
    "cctv_accident": {
        "name": "cctv-accident",
        "source": "roboflow",
        "workspace": "tammy",
        "project": "cctv-accident",
        "version": 1,
        "url": "https://universe.roboflow.com/tammy/cctv-accident",
        "license": "CC BY 4.0",
    },
    "accidentdetection_9k": {
        "name": "AccidentDetection-9k",
        "source": "mendeley",
        "url": "https://data.mendeley.com/datasets/4x5my8gbcs/2",
        "license": "CC BY 4.0",
    },
}


def print_manual_instructions(dataset_key: str) -> None:
    meta = APPROVED_DATASETS[dataset_key]
    dest = RAW_DIR / dataset_key
    print(f"\n[Manual Download Required] {meta['name']} ({meta['license']})")
    print(f"  1. Visit: {meta['url']}")
    print("  2. Export/download in YOLOv8 format.")
    print(f"  3. Extract into: {dest}")


def download_roboflow(dataset_key: str) -> bool:
    api_key = os.getenv("ROBOFLOW_API_KEY", "").strip()
    if not api_key:
        print(f"[Skip] ROBOFLOW_API_KEY env var is not set for '{dataset_key}'.")
        print_manual_instructions(dataset_key)
        return False

    try:
        from roboflow import Roboflow
    except ImportError:
        print("[Skip] 'roboflow' Python package is not installed (`pip install roboflow`).")
        print_manual_instructions(dataset_key)
        return False

    meta = APPROVED_DATASETS[dataset_key]
    dest = RAW_DIR / dataset_key
    dest.mkdir(parents=True, exist_ok=True)
    rf = Roboflow(api_key=api_key)
    proj = rf.workspace(meta["workspace"]).project(meta["project"])
    proj.version(meta["version"]).download("yolov8", location=str(dest))
    print(f"[OK] Downloaded {meta['name']} to {dest}")
    return True


def extract_video_frames(video_path: Path, out_dir: Path, target_fps: float = 2.0) -> int:
    """Extract evenly spaced frames from a CCTV clip into `out_dir` for YOLO labeling."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise FileNotFoundError(f"Could not open video: {video_path}")
    src_fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
    step = max(1, int(round(src_fps / max(0.1, target_fps))))
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = video_path.stem.replace(" ", "_")
    idx = 0
    saved = 0
    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if idx % step == 0:
                out_file = out_dir / f"{stem}_f{idx:06d}.jpg"
                cv2.imwrite(str(out_file), frame)
                saved += 1
            idx += 1
    finally:
        cap.release()
    return saved


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Download approved RoadGuard training datasets.")
    parser.add_argument("--extract-frames", type=Path, default=None, help="Extract frames from a video clip.")
    parser.add_argument("--out-dir", type=Path, default=RAW_DIR / "custom_cctv" / "images")
    parser.add_argument("--fps", type=float, default=2.0)
    args = parser.parse_args(argv)

    if args.extract_frames is not None:
        count = extract_video_frames(args.extract_frames, args.out_dir, target_fps=args.fps)
        print(f"Extracted {count} frame(s) to {args.out_dir}")
        return 0

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    for key, meta in APPROVED_DATASETS.items():
        if meta["source"] == "roboflow":
            download_roboflow(key)
        else:
            print_manual_instructions(key)
    print("\nNote: Excluded/unverified datasets (see DATASETS.md) are intentionally skipped.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
