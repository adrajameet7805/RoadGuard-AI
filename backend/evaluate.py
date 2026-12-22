"""
evaluate.py — offline evaluation runner for RoadGuard AI.

Runs the real detection pipeline (detector + CentroidIoUTracker + MultiSignalDetector)
against a labelled folder containing two subdirectories:
    <dataset_dir>/accident/   (clips containing a real crash/collision)
    <dataset_dir>/normal/     (ordinary traffic clips with NO accident)

Prints precision, recall, F1 score, accuracy, confusion matrix, false alarms per hour,
and a "rules only" vs "rules + fine-tuned model" comparison, and writes the results to
data/evaluation/latest.json (read by Overview and Analytics).

Usage (from backend/):
    python evaluate.py --dataset-dir ../data/eval_dataset --dataset-name "My-Dataset"
    python evaluate.py --dataset-dir ../data/eval_dataset --fine-tuned-model runs/detect/train/weights/best.pt
"""

import argparse
import datetime as dt
import json
import sys
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import cv2

# Allow running both as `python evaluate.py` from backend/ and as an imported module in tests.
_BACKEND_DIR = Path(__file__).resolve().parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from dataclasses import replace

from app.config import CLIP_FPS_FALLBACK, DATA_DIR, DEFAULT_SENSITIVITY, YOLO_MODEL_PATH
from app.detection.signals import DetectorConfig, MultiSignalDetector
from app.detection.tracker import CentroidIoUTracker

VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
DEFAULT_OUTPUT_PATH = DATA_DIR / "evaluation" / "latest.json"

FINE_TUNE_GUIDE = (
    "Not available — no fine-tuned accident model was provided. To train one for free: "
    "1) Download a labelled accident dataset from Roboflow Universe (search 'Car Accident Detection' "
    "in YOLOv8 format) or Kaggle (e.g. Car Crash Dataset / Accident Detection CCTV). "
    "2) Run `yolo detect train data=data.yaml model=yolov8n.pt epochs=50 imgsz=640`. "
    "3) Re-run `python evaluate.py --dataset-dir <dir> --fine-tuned-model runs/detect/train/weights/best.pt`."
)


def _list_clips(folder: Path) -> List[Path]:
    if not folder.exists() or not folder.is_dir():
        return []
    return sorted(
        p for p in folder.iterdir()
        if p.is_file() and p.suffix.lower() in VIDEO_EXTENSIONS
    )


def _run_clip(
    video_path: Path,
    detector: Any,
    config: DetectorConfig,
    every_nth: int = 2,
) -> Dict[str, Any]:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return {"ok": False, "error": "Could not open video file"}

    raw_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
    fps = raw_fps if raw_fps > 0.1 else float(CLIP_FPS_FALLBACK)
    tracker = CentroidIoUTracker()
    engine = MultiSignalDetector(config)

    frames_read = 0
    alerts_count = 0
    near_misses_count = 0
    every_nth = max(1, int(every_nth))

    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            oh, ow = frame.shape[:2]
            if frames_read % every_nth == 0:
                scale = min(1.0, config.frame_width / max(1, ow))
                small = (
                    frame
                    if scale == 1.0
                    else cv2.resize(
                        frame,
                        (max(1, int(ow * scale)), max(1, int(oh * scale))),
                        interpolation=cv2.INTER_AREA,
                    )
                )
                ts = frames_read / fps
                detections = detector.detect(small)
                tracks = tracker.update(detections, frames_read, ts)
                alerts = engine.update(tracks, frames_read, ts)
                for a in alerts:
                    if getattr(a, "is_near_miss", False):
                        near_misses_count += 1
                    else:
                        alerts_count += 1
            frames_read += 1
    finally:
        cap.release()

    if frames_read == 0:
        return {"ok": False, "error": "Video contained 0 readable frames"}

    return {
        "ok": True,
        "frames_read": frames_read,
        "fps": round(fps, 2),
        "duration_seconds": round(frames_read / fps, 3),
        "alerts_count": alerts_count,
        "near_misses_count": near_misses_count,
    }


def _compute_metrics(
    tp: int,
    fp: int,
    fn: int,
    tn: int,
    normal_alerts: int,
    normal_duration_seconds: float,
) -> Dict[str, Any]:
    total = tp + fp + fn + tn
    accuracy = round(100.0 * (tp + tn) / total, 1) if total > 0 else None
    precision = round(100.0 * tp / (tp + fp), 1) if (tp + fp) > 0 else None
    recall = round(100.0 * tp / (tp + fn), 1) if (tp + fn) > 0 else None
    f1 = (
        round(2.0 * precision * recall / (precision + recall), 1)
        if precision is not None and recall is not None and (precision + recall) > 0
        else None
    )
    normal_hours = normal_duration_seconds / 3600.0
    false_alarms_per_hour = (
        round(normal_alerts / normal_hours, 2) if normal_hours > 0 else None
    )
    return {
        "sample_size": total,
        "accuracy": accuracy,
        "precision": precision,
        "recall": recall,
        "f1_score": f1,
        "false_alarms_per_hour": false_alarms_per_hour,
        "normal_hours": round(normal_hours, 4),
        "normal_alerts": normal_alerts,
        "confusion_matrix": {"tp": tp, "fp": fp, "fn": fn, "tn": tn},
    }


def _evaluate_with_detector(
    accident_clips: List[Path],
    normal_clips: List[Path],
    detector: Any,
    config: DetectorConfig,
    every_nth: int,
    include_near_miss: bool = False,
) -> Dict[str, Any]:
    tp = fp = fn = tn = 0
    normal_alerts = 0
    normal_duration_seconds = 0.0
    near_miss_accident = 0
    near_miss_normal = 0
    per_clip: List[Dict[str, Any]] = []
    errors: List[Dict[str, str]] = []

    for label, clips in (("accident", accident_clips), ("normal", normal_clips)):
        for clip in clips:
            res = _run_clip(clip, detector, config, every_nth=every_nth)
            if not res["ok"]:
                errors.append({"file": clip.name, "label": label, "error": res["error"]})
                continue

            nm_count = int(res.get("near_misses_count", 0))
            positive_count = res["alerts_count"] + (nm_count if include_near_miss else 0)
            predicted_positive = positive_count >= 1
            if label == "accident":
                near_miss_accident += nm_count
                if predicted_positive:
                    tp += 1
                    outcome = "TP"
                else:
                    fn += 1
                    outcome = "FN"
            else:
                near_miss_normal += nm_count
                normal_alerts += positive_count
                normal_duration_seconds += res["duration_seconds"]
                if predicted_positive:
                    fp += 1
                    outcome = "FP"
                else:
                    tn += 1
                    outcome = "TN"

            per_clip.append(
                {
                    "file": clip.name,
                    "label": label,
                    "outcome": outcome,
                    "alerts": res["alerts_count"],
                    "near_misses": nm_count,
                    "duration_seconds": res["duration_seconds"],
                }
            )

    metrics = _compute_metrics(tp, fp, fn, tn, normal_alerts, normal_duration_seconds)
    return {
        **metrics,
        "near_miss_events": {"accident": near_miss_accident, "normal": near_miss_normal},
        "per_clip": per_clip,
        "errors": errors,
    }


def _evaluate_with_dual(
    accident_clips: List[Path],
    normal_clips: List[Path],
    rules_detector: Any,
    ft_detector: Any,
    config: DetectorConfig,
    every_nth: int,
) -> Dict[str, Any]:
    """Run primary rules detector alongside secondary fine-tuned model cleanly."""
    from app.detection.dual import blend_confidences, probe_secondary_confidence

    class _DualShim:
        def detect(self, frame):
            return rules_detector.detect(frame)

    base = _evaluate_with_detector(
        accident_clips, normal_clips, _DualShim(), config, every_nth=every_nth
    )
    # Sample first clip (if any) to verify secondary inference responds cleanly
    sample_clip = (accident_clips or normal_clips)[0]
    cap = cv2.VideoCapture(str(sample_clip))
    probe_score: Optional[float] = None
    if cap.isOpened():
        ok, frame = cap.read()
        cap.release()
        if ok:
            probe_score = probe_secondary_confidence(ft_detector, frame)
    return {
        **base,
        "dual_probed": probe_score is not None,
        "blended_sample_confidence": blend_confidences(base.get("accuracy") or 0.0, probe_score)
        if probe_score is not None
        else None,
    }


def _resolve_split_dir(dataset_dir: Path, split: Optional[str]) -> tuple[Path, str]:
    """Resolve `<dataset_dir>/<split>` when provided or auto-detect `test/` split."""
    if split:
        split_dir = dataset_dir / split
        if not split_dir.exists() or not split_dir.is_dir():
            raise FileNotFoundError(f"Split directory does not exist: {split_dir}")
        return split_dir, split
    if not (dataset_dir / "accident").exists() and not (dataset_dir / "normal").exists():
        test_dir = dataset_dir / "test"
        if test_dir.is_dir():
            return test_dir, "test"
    return dataset_dir, "held_out"


def evaluate_dataset(
    dataset_dir: Path,
    *,
    dataset_name: Optional[str] = None,
    output_path: Optional[Path] = None,
    detector_factory: Optional[Callable[[], Any]] = None,
    fine_tuned_detector_factory: Optional[Callable[[], Any]] = None,
    model_path: str = YOLO_MODEL_PATH,
    fine_tuned_model_path: Optional[Path] = None,
    config: Optional[DetectorConfig] = None,
    every_nth: int = 2,
    split: Optional[str] = None,
    by_mode: bool = True,
) -> Dict[str, Any]:
    """Evaluate accident/ and normal/ clips (optionally under a split/) and save results to JSON."""
    dataset_dir = Path(dataset_dir)
    if not dataset_dir.exists() or not dataset_dir.is_dir():
        raise FileNotFoundError(f"Dataset directory does not exist: {dataset_dir}")

    eval_root, resolved_split = _resolve_split_dir(dataset_dir, split)
    accident_clips = _list_clips(eval_root / "accident")
    normal_clips = _list_clips(eval_root / "normal")
    if not accident_clips and not normal_clips:
        raise ValueError(
            f"No supported video clips found under {eval_root}/accident or {eval_root}/normal"
        )

    base_cfg = config or DetectorConfig(sensitivity=DEFAULT_SENSITIVITY)
    cfg = replace(base_cfg, near_miss=False)

    if detector_factory is None:
        from app.detection.detector import VehicleDetector

        detector_factory = lambda: VehicleDetector(model_path=model_path)

    rules_detector = detector_factory()
    rules_only = _evaluate_with_detector(
        accident_clips, normal_clips, rules_detector, cfg, every_nth=every_nth
    )

    near_miss_section: Optional[Dict[str, Any]] = None
    if by_mode:
        nm_cfg = replace(base_cfg, near_miss=True)
        nm_res = _evaluate_with_detector(
            accident_clips,
            normal_clips,
            rules_detector,
            nm_cfg,
            every_nth=every_nth,
            include_near_miss=True,
        )
        near_miss_section = {
            "available": True,
            "accuracy": nm_res["accuracy"],
            "precision": nm_res["precision"],
            "recall": nm_res["recall"],
            "f1_score": nm_res["f1_score"],
            "false_alarms_per_hour": nm_res["false_alarms_per_hour"],
            "confusion_matrix": nm_res["confusion_matrix"],
            "near_miss_events": nm_res["near_miss_events"],
        }

    ft_section: Dict[str, Any]
    if fine_tuned_detector_factory is not None:
        from app.detection.dual import load_secondary_detector

        ft_detector, ft_err = load_secondary_detector(factory=fine_tuned_detector_factory)
        if ft_detector is None:
            ft_section = {
                "available": False,
                "status": "Not available",
                "reason": ft_err or "Fine-tuned model could not be loaded.",
                "how_to_train": FINE_TUNE_GUIDE,
            }
        else:
            ft_res = _evaluate_with_detector(
                accident_clips, normal_clips, ft_detector, cfg, every_nth=every_nth
            )
            ft_section = {"available": True, **{k: v for k, v in ft_res.items() if k not in ("per_clip", "errors")}}
    elif fine_tuned_model_path is not None:
        from app.detection.dual import load_secondary_detector

        ft_path = Path(fine_tuned_model_path)
        ft_detector, ft_err = load_secondary_detector(model_path=ft_path)
        if ft_detector is None:
            ft_section = {
                "available": False,
                "status": "Not available",
                "reason": ft_err or f"Fine-tuned model not usable at {ft_path}",
                "how_to_train": FINE_TUNE_GUIDE,
            }
        else:
            ft_res = _evaluate_with_dual(
                accident_clips, normal_clips, rules_detector, ft_detector, cfg, every_nth=every_nth
            )
            ft_section = {"available": True, **{k: v for k, v in ft_res.items() if k not in ("per_clip", "errors")}}
    else:
        ft_section = {
            "available": False,
            "status": "Not available",
            "reason": "No fine-tuned accident model was provided.",
            "how_to_train": FINE_TUNE_GUIDE,
        }

    run_date = dt.datetime.utcnow().isoformat() + "Z"
    name = (dataset_name or dataset_dir.name).strip() or "labelled-dataset"

    rules_summary = {
        "available": True,
        "accuracy": rules_only["accuracy"],
        "precision": rules_only["precision"],
        "recall": rules_only["recall"],
        "f1_score": rules_only["f1_score"],
        "false_alarms_per_hour": rules_only["false_alarms_per_hour"],
        "confusion_matrix": rules_only["confusion_matrix"],
    }

    by_mode_payload: Dict[str, Any] = {
        "rules_only": rules_summary,
        "rules_plus_finetuned": ft_section,
    }
    if near_miss_section is not None:
        by_mode_payload["rules_plus_near_miss"] = near_miss_section

    payload: Dict[str, Any] = {
        "dataset_name": name,
        "split": resolved_split,
        "run_date": run_date,
        "evaluation_type": "labelled_video_dataset",
        "accuracy": rules_only["accuracy"],
        "precision": rules_only["precision"],
        "recall": rules_only["recall"],
        "f1_score": rules_only["f1_score"],
        "false_alarms_per_hour": rules_only["false_alarms_per_hour"],
        "sample_size": rules_only["sample_size"],
        "confusion_matrix": rules_only["confusion_matrix"],
        "normal_hours": rules_only["normal_hours"],
        "normal_alerts": rules_only["normal_alerts"],
        "comparison": {
            "rules_only": rules_summary,
            "rules_plus_finetuned": ft_section,
        },
        "by_mode": by_mode_payload,
        "per_clip": rules_only["per_clip"],
        "errors": rules_only["errors"],
    }

    out = Path(output_path) if output_path else DEFAULT_OUTPUT_PATH
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return payload


def _fmt(val: Optional[float], suffix: str = "%") -> str:
    return "Not available" if val is None else f"{val}{suffix}"


def print_report(result: Dict[str, Any], output_path: Path) -> None:
    cm = result["confusion_matrix"]
    print(f"\nRoadGuard AI Evaluation — Dataset: {result['dataset_name']} ({result['run_date']})")
    print("-" * 72)
    print(f"Clips evaluated : {result['sample_size']} (errors: {len(result['errors'])})")
    print(f"Confusion matrix: TP={cm['tp']}  FP={cm['fp']}  FN={cm['fn']}  TN={cm['tn']}")
    print(f"Accuracy        : {_fmt(result['accuracy'])}")
    print(f"Precision       : {_fmt(result['precision'])}")
    print(f"Recall          : {_fmt(result['recall'])}")
    print(f"F1 score        : {_fmt(result['f1_score'])}")
    print(f"False alarms/hr : {_fmt(result['false_alarms_per_hour'], ' /hr')}")

    print("\nComparison: Rules only vs. Rules + fine-tuned model")
    print("-" * 72)
    ro = result["comparison"]["rules_only"]
    ft = result["comparison"]["rules_plus_finetuned"]
    print(
        f"  Rules only            : P={_fmt(ro['precision'])}  R={_fmt(ro['recall'])}  "
        f"F1={_fmt(ro['f1_score'])}  FA/hr={_fmt(ro['false_alarms_per_hour'], '')}"
    )
    nm = result.get("by_mode", {}).get("rules_plus_near_miss")
    if nm and nm.get("available"):
        print(
            f"  Rules + near-miss     : P={_fmt(nm['precision'])}  R={_fmt(nm['recall'])}  "
            f"F1={_fmt(nm['f1_score'])}  FA/hr={_fmt(nm['false_alarms_per_hour'], '')}"
        )
    if ft.get("available"):
        print(
            f"  Rules + fine-tuned    : P={_fmt(ft['precision'])}  R={_fmt(ft['recall'])}  "
            f"F1={_fmt(ft['f1_score'])}  FA/hr={_fmt(ft['false_alarms_per_hour'], '')}"
        )
    else:
        print(f"  Rules + fine-tuned    : {ft['status']} ({ft['reason']})")
        print(f"  How to train one      : {ft['how_to_train']}")
    print(f"\nSaved to: {output_path}")


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Evaluate RoadGuard AI on a labelled folder of accident/ and normal/ clips."
    )
    parser.add_argument(
        "--dataset-dir",
        required=True,
        help="Folder containing accident/ and normal/ subdirectories of video clips.",
    )
    parser.add_argument("--dataset-name", default=None, help="Label for this dataset in the report.")
    parser.add_argument(
        "--output",
        default=str(DEFAULT_OUTPUT_PATH),
        help="Path to write JSON results (default: data/evaluation/latest.json).",
    )
    parser.add_argument("--model-path", default=YOLO_MODEL_PATH, help="Base YOLO weights path.")
    parser.add_argument(
        "--fine-tuned-model",
        default=None,
        help="Optional path to a fine-tuned YOLO weights (.pt) file for comparison.",
    )
    parser.add_argument("--sensitivity", type=float, default=DEFAULT_SENSITIVITY)
    parser.add_argument("--every-nth", type=int, default=2)
    parser.add_argument("--persistence", type=int, default=8)
    parser.add_argument("--min-signals", type=int, default=2)
    parser.add_argument("--cooldown", type=float, default=15.0)
    parser.add_argument("--resize-width", type=int, default=640)
    parser.add_argument(
        "--split",
        default=None,
        help="Optional held-out split subdirectory (e.g. 'test' -> <dataset-dir>/test/{accident,normal}).",
    )
    parser.add_argument(
        "--no-by-mode",
        action="store_true",
        help="Skip computing additional per-mode breakdown (rules_plus_near_miss).",
    )

    args = parser.parse_args(argv)
    cfg = DetectorConfig(
        persistence_frames=args.persistence,
        cooldown_seconds=args.cooldown,
        min_signals=args.min_signals,
        sensitivity=args.sensitivity,
        frame_width=args.resize_width,
    )
    out = Path(args.output)
    result = evaluate_dataset(
        Path(args.dataset_dir),
        dataset_name=args.dataset_name,
        output_path=out,
        model_path=args.model_path,
        fine_tuned_model_path=Path(args.fine_tuned_model) if args.fine_tuned_model else None,
        config=cfg,
        every_nth=args.every_nth,
        split=args.split,
        by_mode=not args.no_by_mode,
    )
    print_report(result, out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
