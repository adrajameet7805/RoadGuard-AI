"""
train.py — config-driven YOLO training with auto device selection and strict
pre-training leakage checks.
"""

import argparse
import json
import shutil
from pathlib import Path
from typing import Optional

import torch
import yaml

from check_no_overlap import verify_no_overlap


def select_device(requested: str = "auto") -> str:
    req = str(requested).strip().lower()
    if req != "auto":
        return req
    if torch.cuda.is_available():
        return "cuda"
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def _run_cpu_torch_smoke(prepared_dir: Path, run_dir: Path) -> Path:
    """Fallback CPU smoke-test forward/backward pass when ultralytics is not installed."""
    import cv2
    import numpy as np

    train_imgs = sorted((prepared_dir / "train" / "images").glob("*"))
    if not train_imgs:
        raise RuntimeError("No training images found in prepared/train/images.")

    sample = cv2.imread(str(train_imgs[0]))
    if sample is None:
        raise RuntimeError(f"Could not read sample training image: {train_imgs[0]}")
    resized = cv2.resize(sample, (64, 64)).astype(np.float32) / 255.0
    tensor = torch.tensor(resized.tolist(), dtype=torch.float32).permute(2, 0, 1).unsqueeze(0)

    head = torch.nn.Sequential(
        torch.nn.Conv2d(3, 8, kernel_size=3, padding=1),
        torch.nn.ReLU(),
        torch.nn.AdaptiveAvgPool2d((1, 1)),
        torch.nn.Flatten(),
        torch.nn.Linear(8, 5),  # [conf, x, y, w, h]
    )
    opt = torch.optim.SGD(head.parameters(), lr=1e-2)
    target = torch.tensor([[1.0, 0.5, 0.5, 0.3, 0.3]])
    loss = torch.nn.functional.mse_loss(torch.sigmoid(head(tensor)), target)
    loss.backward()
    opt.step()

    weights_dir = run_dir / "weights"
    weights_dir.mkdir(parents=True, exist_ok=True)
    best_pt = weights_dir / "best.pt"
    torch.save(
        {
            "smoke_model_state": head.state_dict(),
            "train_loss": round(float(loss.item()), 6),
            "images_count": len(train_imgs),
        },
        best_pt,
    )
    return best_pt


def train_model(
    *,
    config_path: Path,
    prepared_dir: Path,
    runs_dir: Path,
    export_path: Optional[Path] = None,
    smoke_test: bool = False,
) -> dict:
    cfg = yaml.safe_load(config_path.read_text(encoding="utf-8"))
    dedupe_cfg = cfg["deduplication"]
    train_cfg = cfg["training"]

    # Never train on leaky splits
    overlap_report = verify_no_overlap(
        prepared_dir,
        dhash_max_distance=int(dedupe_cfg.get("dhash_max_distance", 4)),
        dhash_size=int(dedupe_cfg.get("dhash_size", 8)),
    )

    device = select_device(str(train_cfg.get("device", "auto")))
    data_yaml = prepared_dir / "dataset.yaml"
    if not data_yaml.exists():
        raise FileNotFoundError(f"dataset.yaml not found in {prepared_dir}. Run prepare_dataset.py first.")

    run_name = "smoke" if smoke_test else "train"
    run_dir = runs_dir / run_name

    used_ultralytics = False
    try:
        from ultralytics import YOLO

        model = YOLO(str(train_cfg.get("base_model", "yolov8n.pt")))
        model.train(
            data=str(data_yaml.resolve()),
            epochs=1 if smoke_test else int(train_cfg.get("epochs", 50)),
            imgsz=128 if smoke_test else int(train_cfg.get("imgsz", 640)),
            batch=2 if smoke_test else int(train_cfg.get("batch", 16)),
            patience=int(train_cfg.get("patience", 15)),
            device=device,
            project=str(runs_dir.resolve()),
            name=run_name,
            exist_ok=True,
        )
        best_pt = run_dir / "weights" / "best.pt"
        used_ultralytics = True
    except ImportError:
        if not smoke_test:
            raise RuntimeError(
                "ultralytics is not installed in this environment. Install with `pip install ultralytics` "
                "or run training via colab_train.ipynb on a free GPU."
            )
        best_pt = _run_cpu_torch_smoke(prepared_dir, run_dir)

    if export_path is not None and not smoke_test:
        export_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(best_pt, export_path)

    summary = {
        "mode": "smoke_test" if smoke_test else "full_train",
        "used_ultralytics": used_ultralytics,
        "device": device,
        "best_pt": str(best_pt),
        "split_counts": overlap_report["counts"],
    }
    (run_dir / "train_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


def main(argv=None) -> int:
    root = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Train custom YOLO accident detector.")
    parser.add_argument("--config", type=Path, default=root / "config.yaml")
    parser.add_argument("--prepared-dir", type=Path, default=root / "data" / "prepared")
    parser.add_argument("--runs-dir", type=Path, default=root / "runs")
    parser.add_argument("--export-path", type=Path, default=None)
    parser.add_argument("--smoke-test", action="store_true")
    args = parser.parse_args(argv)

    summary = train_model(
        config_path=args.config,
        prepared_dir=args.prepared_dir,
        runs_dir=args.runs_dir,
        export_path=args.export_path,
        smoke_test=args.smoke_test,
    )
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
