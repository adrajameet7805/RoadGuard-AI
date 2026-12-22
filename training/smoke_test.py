"""
smoke_test.py — end-to-end CPU pipeline verification strictly inside /training/.

Generates deterministic synthetic scenes (including intentional exact/near
duplicates and unmappable labels), prepares train/val/test splits, asserts
zero overlap via check_no_overlap.py, runs CPU smoke training, and evaluates
strictly on the held-out test split.
"""

import json
import shutil
from pathlib import Path

import cv2
import numpy as np

from check_no_overlap import verify_no_overlap
from evaluate_model import evaluate_held_out_test
from prepare_dataset import prepare_dataset
from train import train_model


def _draw_scene_image(path: Path, seed: int, offset_x: int = 0) -> None:
    rng = np.random.default_rng(seed)
    img = rng.integers(20, 60, size=(128, 160, 3), dtype=np.uint8)
    # Draw two colliding rectangles + distinctive scene landmarks
    cv2.rectangle(img, (25 + offset_x, 40), (75 + offset_x, 85), (40, 200, 240), -1)
    cv2.rectangle(img, (65 + offset_x, 45), (115 + offset_x, 90), (50, 60, 230), -1)
    cv2.line(img, (0, 20 + (seed % 15) * 4), (160, 110), (200, 200, 200), 2)
    path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(path), img)


def run_smoke_test(base_dir: Path | None = None) -> dict:
    root = Path(base_dir) if base_dir else Path(__file__).resolve().parent
    raw_dir = root / "data" / "smoke_raw"
    prep_dir = root / "data" / "smoke_prepared"
    runs_dir = root / "runs"
    eval_out = runs_dir / "smoke" / "test_evaluation.json"

    for d in (raw_dir, prep_dir):
        if d.exists():
            shutil.rmtree(d)

    ds_dir = raw_dir / "smoke_synthetic"
    (ds_dir / "images").mkdir(parents=True, exist_ok=True)
    (ds_dir / "labels").mkdir(parents=True, exist_ok=True)

    # Create 8 distinct synthetic scenes (16 frames, 2 per scene) + 1 exact dup + 1 unmappable label
    for scene_idx in range(8):
        for frame_idx in range(2):
            stem = f"cctv_scene{scene_idx:02d}_f{frame_idx:02d}"
            _draw_scene_image(
                ds_dir / "images" / f"{stem}.png",
                seed=100 + scene_idx * 17,
                offset_x=frame_idx * 12,
            )
            (ds_dir / "labels" / f"{stem}.txt").write_text(
                "0 0.500000 0.500000 0.450000 0.350000\n",
                encoding="utf-8",
            )

    # Intentional exact duplicate (must be dropped by prepare_dataset)
    shutil.copy2(ds_dir / "images" / "cctv_scene00_f00.png", ds_dir / "images" / "dup_scene00.png")
    (ds_dir / "labels" / "dup_scene00.txt").write_text(
        "0 0.500000 0.500000 0.450000 0.350000\n",
        encoding="utf-8",
    )

    # Intentional unmapped class image (must be dropped by class mapping)
    _draw_scene_image(ds_dir / "images" / "unmapped_class.png", seed=999)
    (ds_dir / "labels" / "unmapped_class.txt").write_text(
        "unmapped_pedestrian 0.5 0.5 0.2 0.2\n",
        encoding="utf-8",
    )

    manifest = prepare_dataset(
        raw_dir=raw_dir,
        out_dir=prep_dir,
        config_path=root / "config.yaml",
        include_smoke=True,
    )
    overlap_report = verify_no_overlap(prep_dir)
    train_summary = train_model(
        config_path=root / "config.yaml",
        prepared_dir=prep_dir,
        runs_dir=runs_dir,
        smoke_test=True,
    )
    eval_payload = evaluate_held_out_test(
        prepared_dir=prep_dir,
        weights_path=Path(train_summary["best_pt"]),
        output_path=eval_out,
        dataset_name="smoke-synthetic",
        smoke_test=True,
    )
    return {
        "manifest": manifest,
        "overlap": overlap_report,
        "train": train_summary,
        "eval": eval_payload,
    }


if __name__ == "__main__":
    result = run_smoke_test()
    print(json.dumps(result["eval"], indent=2))
