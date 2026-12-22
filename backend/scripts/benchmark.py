"""
benchmark.py — reproducible CPU benchmark for RoadGuard AI detection & tracking.

Measures per-frame overhead on synthetic video frames (no GPU or YOLO weights
required) so each Phase 10+ feature can be compared against the flags-OFF
baseline.

Usage (from backend/):
    python scripts/benchmark.py
    python scripts/benchmark.py --repeats 15 --json
"""

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

_BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from app import flags
from app.detection.signals import DetectorConfig, MultiSignalDetector
from app.detection.tracker import CentroidIoUTracker
from app.detection.types import Detection


def _synthetic_sequence(num_frames: int = 120) -> List[List[Detection]]:
    """Build deterministic two-car trajectories (normal motion followed by overlap + stop)."""
    seq: List[List[Detection]] = []
    for i in range(num_frames):
        if i < 60:
            ax1 = 60.0 + i * 5.0
            bx1 = 500.0 - i * 2.5
        elif i < 70:
            ax1 = 360.0 + (i - 60) * 0.5
            bx1 = 350.0 - (i - 60) * 0.5
        else:
            ax1 = 365.0
            bx1 = 345.0
        seq.append([
            Detection(bbox=(ax1, 150.0, ax1 + 60.0, 200.0), confidence=0.9, class_id=2, class_name="car"),
            Detection(bbox=(bx1, 150.0, bx1 + 60.0, 200.0), confidence=0.88, class_id=2, class_name="car"),
        ])
    return seq


def run_benchmark(repeats: int = 10, frames_per_run: int = 120) -> Dict[str, Any]:
    """Run tracker + MultiSignalDetector with flags OFF vs inspect_mode ON."""
    seq = _synthetic_sequence(frames_per_run)
    total_frames = repeats * len(seq)

    def _measure(inspect: bool) -> Dict[str, Any]:
        alerts_total = 0
        t0 = time.perf_counter()
        for _ in range(repeats):
            tracker = CentroidIoUTracker()
            engine = MultiSignalDetector(DetectorConfig(inspect=inspect))
            for idx, dets in enumerate(seq):
                ts = idx / 30.0
                tracks = tracker.update(dets, idx, ts)
                alerts = engine.update(tracks, idx, ts)
                alerts_total += len(alerts)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        ms_per_frame = elapsed_ms / total_frames
        fps = (total_frames / (elapsed_ms / 1000.0)) if elapsed_ms > 0 else 0.0
        return {
            "frames": total_frames,
            "elapsed_ms": round(elapsed_ms, 2),
            "ms_per_frame": round(ms_per_frame, 4),
            "throughput_fps": round(fps, 1),
            "alerts_total": alerts_total,
        }

    baseline = _measure(inspect=False)
    inspect_on = _measure(inspect=True)
    return {
        "flags_snapshot": {k: v["enabled"] for k, v in flags.all_flags().items()},
        "baseline_flags_off": baseline,
        "inspect_mode_on": inspect_on,
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Benchmark RoadGuard AI tracker + rule engine on CPU.")
    parser.add_argument("--repeats", type=int, default=10, help="Number of passes over the frame sequence.")
    parser.add_argument("--frames", type=int, default=120, help="Frames per synthetic pass.")
    parser.add_argument("--json", action="store_true", help="Print JSON output.")
    args = parser.parse_args(argv)

    result = run_benchmark(repeats=max(1, args.repeats), frames_per_run=max(20, args.frames))
    if args.json:
        print(json.dumps(result, indent=2))
    else:
        b = result["baseline_flags_off"]
        ins = result["inspect_mode_on"]
        print(f"RoadGuard AI CPU Benchmark ({b['frames']} frames)")
        print(f"  Baseline (flags OFF) : {b['elapsed_ms']} ms total | {b['ms_per_frame']} ms/frame | {b['throughput_fps']} FPS | alerts={b['alerts_total']}")
        print(f"  Inspect mode (ON)    : {ins['elapsed_ms']} ms total | {ins['ms_per_frame']} ms/frame | {ins['throughput_fps']} FPS | alerts={ins['alerts_total']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
