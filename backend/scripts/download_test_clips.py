"""
download_test_clips.py — download and verify 3 free, open-license traffic/dashcam
clips into data/sample_videos/ before a live RoadGuard AI demo.

Usage (from backend/):
    python scripts/download_test_clips.py              # download all 3 + verify
    python scripts/download_test_clips.py --verify-only # verify clips already in data/sample_videos/
    python scripts/download_test_clips.py --small-only  # download only the ~270 KB traffic clip first
"""

import argparse
import sys
from pathlib import Path
from typing import Dict, List, Optional

import cv2
import requests

_BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from app.config import SAMPLE_VIDEOS_DIR

CLIPS: List[Dict[str, str]] = [
    {
        "filename": "ultralytics_traffic_demo.mp4",
        "url": "https://github.com/ultralytics/assets/releases/download/v0.0.0/solutions_ci_demo.mp4",
        "expected": "Normal multi-vehicle traffic (expects 0 accidents; tests YOLO detection & tracking)",
        "approx_size": "~0.3 MB",
    },
    {
        "filename": "dashcam_collision_lapd.webm",
        "url": "https://commons.wikimedia.org/wiki/Special:FilePath/LAPD_Patrol_Car_Collides_With_Civilian_Vehicle_During_Code-3_Response.webm",
        "expected": "Intersection collision dashcam footage (public domain; tests accident flagging)",
        "approx_size": "~124 MB",
    },
    {
        "filename": "dashcam_normal_driving.webm",
        "url": "https://commons.wikimedia.org/wiki/Special:FilePath/Dashcam_film.webm",
        "expected": "Ordinary dashcam driving (negative control; checks low false alarms)",
        "approx_size": "~76 MB",
    },
]


def verify_clip(path: Path) -> Dict[str, object]:
    """Open a video file with OpenCV and verify it has readable frames and valid metadata."""
    if not path.exists() or not path.is_file():
        return {"ok": False, "error": "File does not exist"}
    size_bytes = path.stat().st_size
    if size_bytes == 0:
        return {"ok": False, "error": "File is empty (0 bytes)"}

    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        return {"ok": False, "error": "OpenCV could not open video container"}

    try:
        ok, frame = cap.read()
        if not ok or frame is None:
            return {"ok": False, "error": "Could not decode first video frame"}
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        h, w = frame.shape[:2]
        duration = round(frame_count / fps, 1) if fps > 0 and frame_count > 0 else None
        return {
            "ok": True,
            "size_mb": round(size_bytes / (1024 * 1024), 2),
            "width": int(w),
            "height": int(h),
            "fps": round(fps, 2) if fps > 0 else None,
            "frames": frame_count if frame_count > 0 else None,
            "duration_seconds": duration,
        }
    finally:
        cap.release()


def download_file(url: str, dest: Path, timeout: int = 60) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    headers = {"User-Agent": "RoadGuard-AI-DemoSetup/1.0"}
    with requests.get(url, headers=headers, stream=True, timeout=timeout, allow_redirects=True) as resp:
        resp.raise_for_status()
        with tmp.open("wb") as fh:
            for chunk in resp.iter_content(chunk_size=1024 * 256):
                if chunk:
                    fh.write(chunk)
    tmp.replace(dest)


def print_checklist(results: List[Dict[str, object]]) -> None:
    print("\nPre-demo clip verification checklist")
    print("=" * 72)
    all_ok = True
    for item in results:
        v = item["verify"]
        mark = "[PASS]" if v["ok"] else "[FAIL]"
        if not v["ok"]:
            all_ok = False
        print(f"{mark} {item['filename']} ({item['approx_size']})")
        print(f"       Expected: {item['expected']}")
        if v["ok"]:
            print(
                f"       Verified: {v['width']}x{v['height']} @ {v['fps']} FPS, "
                f"{v['size_mb']} MB, duration={v['duration_seconds']}s"
            )
        else:
            print(f"       Error   : {v['error']}")
    print("\nNext steps before the live demo:")
    print("  1. Check http://localhost:8000/api/system/health -> model.loaded=true & clips_playable_in_browser.available=true")
    print("  2. Upload each verified clip on http://localhost:5173/upload with a real map pin")
    print("  3. Confirm real-time WebSocket progress, snapshot + ~10s H.264 clip playback, and review actions")
    print("  4. See docs/demo-checklist.md for the full walkthrough.")
    if not all_ok:
        print("\nNote: one or more clips failed verification — re-run without --verify-only or place your own clip in data/sample_videos/.")


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Download and verify 3 free RoadGuard AI test clips.")
    parser.add_argument("--dest-dir", default=str(SAMPLE_VIDEOS_DIR), help="Target folder (default: data/sample_videos)")
    parser.add_argument("--verify-only", action="store_true", help="Only verify existing files without downloading")
    parser.add_argument("--small-only", action="store_true", help="Download only the ~0.3 MB Ultralytics demo clip")
    parser.add_argument("--force", action="store_true", help="Re-download even if the file already exists")
    args = parser.parse_args(argv)

    dest_dir = Path(args.dest_dir)
    selected = CLIPS[:1] if args.small_only else CLIPS
    results: List[Dict[str, object]] = []

    for clip in selected:
        target = dest_dir / clip["filename"]
        if not args.verify_only and (args.force or not target.exists()):
            print(f"Downloading {clip['filename']} ({clip['approx_size']})...")
            try:
                download_file(clip["url"], target)
            except Exception as exc:  # noqa: BLE001
                print(f"  Download failed: {exc}")
        v = verify_clip(target)
        results.append({**clip, "verify": v})

    print_checklist(results)
    return 0 if all(r["verify"]["ok"] for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
