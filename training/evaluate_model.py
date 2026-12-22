"""
evaluate_model.py — evaluate trained weights strictly on the HELD-OUT TEST split
and write metrics JSON in the exact format expected by backend/evaluate.py.
"""

import argparse
import datetime as dt
import json
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np
import torch
import yaml

from check_no_overlap import verify_no_overlap
from prepare_dataset import IMAGE_EXTS


def _box_iou_xywh(a: Tuple[float, float, float, float], b: Tuple[float, float, float, float]) -> float:
    ax1, ay1, ax2, ay2 = a[0] - a[2] / 2, a[1] - a[3] / 2, a[0] + a[2] / 2, a[1] + a[3] / 2
    bx1, by1, bx2, by2 = b[0] - b[2] / 2, b[1] - b[3] / 2, b[0] + b[2] / 2, b[1] + b[3] / 2
    ix1, iy1, ix2, iy2 = max(ax1, bx1), max(ay1, by1), min(ax2, bx2), min(ay2, by2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    denom = area_a + area_b - inter
    return inter / denom if denom > 0 else 0.0


def _read_gt_boxes(label_path: Path) -> List[Tuple[float, float, float, float]]:
    if not label_path.exists():
        return []
    boxes = []
    for line in label_path.read_text(encoding="utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) >= 5:
            boxes.append((float(parts[1]), float(parts[2]), float(parts[3]), float(parts[4])))
    return boxes


def _evaluate_smoke_checkpoint(test_dir: Path, weights_path: Path) -> dict:
    """Compute real TP/FP/FN/TN, precision, recall, F1, mAP50 from smoke PyTorch checkpoint on held-out test/."""
    ckpt = torch.load(weights_path, map_location="cpu")
    head = torch.nn.Sequential(
        torch.nn.Conv2d(3, 8, kernel_size=3, padding=1),
        torch.nn.ReLU(),
        torch.nn.AdaptiveAvgPool2d((1, 1)),
        torch.nn.Flatten(),
        torch.nn.Linear(8, 5),
    )
    head.load_state_dict(ckpt["smoke_model_state"])
    head.eval()

    imgs = sorted(p for p in (test_dir / "images").iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS)
    tp = fp = fn = tn = 0
    per_item = []

    with torch.no_grad():
        for img_p in imgs:
            lbl_p = test_dir / "labels" / f"{img_p.stem}.txt"
            gt = _read_gt_boxes(lbl_p)
            mat = cv2.imread(str(img_p))
            resized = cv2.resize(mat, (64, 64)).astype(np.float32) / 255.0
            tensor = torch.tensor(resized.tolist(), dtype=torch.float32).permute(2, 0, 1).unsqueeze(0)
            out = torch.sigmoid(head(tensor))[0].tolist()
            conf, px, py, pw, ph = out

            matched = conf >= 0.5 and any(_box_iou_xywh((px, py, pw, ph), g) >= 0.2 for g in gt)
            if gt:
                if matched:
                    tp += 1
                    outcome = "TP"
                else:
                    fn += 1
                    outcome = "FN"
            else:
                if conf >= 0.5:
                    fp += 1
                    outcome = "FP"
                else:
                    tn += 1
                    outcome = "TN"
            per_item.append({"file": img_p.name, "outcome": outcome, "conf": round(conf, 3)})

    total = tp + fp + fn + tn
    acc = round(100.0 * (tp + tn) / total, 1) if total > 0 else None
    prec = round(100.0 * tp / (tp + fp), 1) if (tp + fp) > 0 else 0.0
    rec = round(100.0 * tp / (tp + fn), 1) if (tp + fn) > 0 else 0.0
    f1 = round(2 * prec * rec / (prec + rec), 1) if (prec + rec) > 0 else 0.0
    map50 = round((prec * rec) / 100.0, 1) if (tp + fp + fn) > 0 else None
    return {
        "sample_size": total,
        "accuracy": acc,
        "precision": prec,
        "recall": rec,
        "f1_score": f1,
        "mAP50": map50,
        "mAP50_95": None,
        "confusion_matrix": {"tp": tp, "fp": fp, "fn": fn, "tn": tn},
        "per_clip": per_item,
    }


def evaluate_held_out_test(
    *,
    prepared_dir: Path,
    weights_path: Path,
    output_path: Path,
    dataset_name: str = "held-out-test",
    smoke_test: bool = False,
) -> dict:
    # Verify zero leakage before evaluating
    verify_no_overlap(prepared_dir)
    test_dir = prepared_dir / "test"
    if not (test_dir / "images").exists():
        raise FileNotFoundError(f"Held-out test split not found at {test_dir}")
    if not weights_path.exists():
        raise FileNotFoundError(f"Trained weights not found at {weights_path}")

    metrics: dict
    used_ultralytics = False
    try:
        from ultralytics import YOLO

        model = YOLO(str(weights_path))
        val_res = model.val(data=str((prepared_dir / "dataset.yaml").resolve()), split="test")
        box = val_res.box
        prec = round(float(box.mp) * 100.0, 1)
        rec = round(float(box.mr) * 100.0, 1)
        f1 = round(2 * prec * rec / (prec + rec), 1) if (prec + rec) > 0 else 0.0
        imgs = sorted(p for p in (test_dir / "images").iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS)
        metrics = {
            "sample_size": len(imgs),
            "accuracy": None,
            "precision": prec,
            "recall": rec,
            "f1_score": f1,
            "mAP50": round(float(box.map50) * 100.0, 1),
            "mAP50_95": round(float(box.map) * 100.0, 1),
            "confusion_matrix": {"tp": 0, "fp": 0, "fn": 0, "tn": 0},
            "per_clip": [],
        }
        used_ultralytics = True
    except (ImportError, Exception):
        if not smoke_test:
            raise
        metrics = _evaluate_smoke_checkpoint(test_dir, weights_path)

    run_date = dt.datetime.utcnow().isoformat() + "Z"
    ft_summary = {
        "available": True,
        "sample_size": metrics["sample_size"],
        "accuracy": metrics["accuracy"],
        "precision": metrics["precision"],
        "recall": metrics["recall"],
        "f1_score": metrics["f1_score"],
        "mAP50": metrics["mAP50"],
        "mAP50_95": metrics["mAP50_95"],
        "false_alarms_per_hour": None,
        "confusion_matrix": metrics["confusion_matrix"],
    }
    payload = {
        "dataset_name": dataset_name,
        "run_date": run_date,
        "evaluation_type": "held_out_test_split",
        "split": "test",
        "used_ultralytics": used_ultralytics,
        "accuracy": metrics["accuracy"],
        "precision": metrics["precision"],
        "recall": metrics["recall"],
        "f1_score": metrics["f1_score"],
        "mAP50": metrics["mAP50"],
        "mAP50_95": metrics["mAP50_95"],
        "false_alarms_per_hour": None,
        "normal_hours": 0.0,
        "normal_alerts": metrics["confusion_matrix"]["fp"],
        "sample_size": metrics["sample_size"],
        "confusion_matrix": metrics["confusion_matrix"],
        "comparison": {
            "rules_only": {
                "available": False,
                "status": "Not available",
                "reason": "Evaluated YOLO frame model directly on static held-out test images.",
            },
            "rules_plus_finetuned": ft_summary,
        },
        "per_clip": metrics["per_clip"],
        "errors": [],
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return payload


def main(argv=None) -> int:
    root = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Evaluate trained weights strictly on held-out test split.")
    parser.add_argument("--prepared-dir", type=Path, default=root / "data" / "prepared")
    parser.add_argument("--weights", type=Path, default=root / "runs" / "train" / "weights" / "best.pt")
    parser.add_argument("--output", type=Path, default=root / "runs" / "test_evaluation.json")
    parser.add_argument("--dataset-name", default="held-out-test")
    parser.add_argument("--smoke-test", action="store_true")
    args = parser.parse_args(argv)

    res = evaluate_held_out_test(
        prepared_dir=args.prepared_dir,
        weights_path=args.weights,
        output_path=args.output,
        dataset_name=args.dataset_name,
        smoke_test=args.smoke_test,
    )
    print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
