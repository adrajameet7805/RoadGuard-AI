"""Tests for the isolated /training/ pipeline (Ph11b)."""
import json
import shutil
import sys
from pathlib import Path

import cv2
import numpy as np
import pytest

TRAINING_DIR = Path(__file__).resolve().parent.parent
if str(TRAINING_DIR) not in sys.path:
    sys.path.insert(0, str(TRAINING_DIR))

from check_no_overlap import OverlapError, main as overlap_cli, verify_no_overlap
from prepare_dataset import prepare_dataset
from smoke_test import _draw_scene_image, run_smoke_test


def _write_yolo(img_path: Path, lbl_path: Path, label_text: str, seed: int, offset_x: int = 0) -> None:
    _draw_scene_image(img_path, seed=seed, offset_x=offset_x)
    lbl_path.parent.mkdir(parents=True, exist_ok=True)
    lbl_path.write_text(label_text, encoding="utf-8")


def test_dedupe_class_mapping_scene_grouping_and_cctv_test_priority(tmp_path):
    raw = tmp_path / "raw"
    prep = tmp_path / "prepared"

    # Excluded unverified dataset must NEVER enter prepared splits
    _write_yolo(
        raw / "unverified_snegha" / "images" / "bad1.png",
        raw / "unverified_snegha" / "labels" / "bad1.txt",
        "0 0.5 0.5 0.4 0.4\n",
        seed=555,
    )

    # Approved CCTV dataset (prioritized for held-out test)
    for sc in range(4):
        for fr in range(2):
            stem = f"camA_scene{sc}_f{fr:02d}"
            _write_yolo(
                raw / "cctv_accident" / "images" / f"{stem}.png",
                raw / "cctv_accident" / "labels" / f"{stem}.txt",
                "accident 0.5 0.5 0.4 0.4\n",
                seed=10 + sc * 31,
                offset_x=fr * 15,
            )

    # Approved general dataset + exact duplicate + unmappable label image + Roboflow augmented near-dup
    for sc in range(6):
        stem = f"gen_scene{sc}_f00"
        _write_yolo(
            raw / "accidentdetection_9k" / "images" / f"{stem}.png",
            raw / "accidentdetection_9k" / "labels" / f"{stem}.txt",
            "crash 0.5 0.5 0.4 0.4\n",
            seed=200 + sc * 29,
        )
    # Near-duplicate (re-saved JPEG of gen_scene0_f00)
    src_img = cv2.imread(str(raw / "accidentdetection_9k" / "images" / "gen_scene0_f00.png"))
    cv2.imwrite(str(raw / "accidentdetection_9k" / "images" / "gen_scene0_f00.rf.abc123.jpg"), src_img)
    (raw / "accidentdetection_9k" / "labels" / "gen_scene0_f00.rf.abc123.txt").write_text(
        "crash 0.5 0.5 0.4 0.4\n", encoding="utf-8"
    )
    # Unmappable class image
    _write_yolo(
        raw / "accidentdetection_9k" / "images" / "ignore_me.png",
        raw / "accidentdetection_9k" / "labels" / "ignore_me.txt",
        "traffic_cone 0.2 0.2 0.1 0.1\n",
        seed=777,
    )

    manifest = prepare_dataset(
        raw_dir=raw,
        out_dir=prep,
        config_path=TRAINING_DIR / "config.yaml",
        include_smoke=False,
    )
    assert manifest["stats"]["dropped_unmapped_or_missing_label"] == 1
    assert manifest["stats"]["dropped_near_duplicate"] >= 1
    assert "unverified_snegha" not in manifest["stats"]["kept_per_dataset"]
    assert "cctv_accident" in manifest["test_datasets"]
    # Zero overlap across resulting splits
    rep = verify_no_overlap(prep)
    assert rep["total_overlaps"] == 0


def test_check_no_overlap_fails_loudly_on_exact_and_near_duplicate_leak(tmp_path):
    prep = tmp_path / "prepared"
    for sp in ("train", "val", "test"):
        (prep / sp / "images").mkdir(parents=True)
        (prep / sp / "labels").mkdir(parents=True)

    _draw_scene_image(prep / "train" / "images" / "tr0.png", seed=11)
    _draw_scene_image(prep / "val" / "images" / "va0.png", seed=22)
    _draw_scene_image(prep / "test" / "images" / "te0.png", seed=33)
    assert overlap_cli(["--prepared-dir", str(prep)]) == 0

    # Inject a re-encoded JPEG copy of train/tr0.png into test/ -> must FAIL loudly!
    img = cv2.imread(str(prep / "train" / "images" / "tr0.png"))
    cv2.imwrite(str(prep / "test" / "images" / "leaked_near.jpg"), img)
    assert overlap_cli(["--prepared-dir", str(prep)]) == 1
    with pytest.raises(OverlapError, match="DATA LEAKAGE DETECTED"):
        verify_no_overlap(prep)


def test_end_to_end_smoke_pipeline_isolated_inside_training(tmp_path):
    # Copy config.yaml into tmp workspace to keep workspace clean during test
    work = tmp_path / "training_ws"
    work.mkdir()
    shutil.copy2(TRAINING_DIR / "config.yaml", work / "config.yaml")

    res = run_smoke_test(base_dir=work)
    assert res["overlap"]["total_overlaps"] == 0
    assert res["manifest"]["split_counts"]["train"] >= 1
    assert res["manifest"]["split_counts"]["val"] >= 1
    assert res["manifest"]["split_counts"]["test"] >= 1
    assert Path(res["train"]["best_pt"]).exists()

    ev = res["eval"]
    assert ev["split"] == "test"
    assert ev["sample_size"] == res["manifest"]["split_counts"]["test"]
    assert "comparison" in ev and ev["comparison"]["rules_plus_finetuned"]["available"] is True
    assert set(ev["confusion_matrix"].keys()) == {"tp", "fp", "fn", "tn"}
    # Real output JSON written cleanly inside work dir
    saved = json.loads((work / "runs" / "smoke" / "test_evaluation.json").read_text(encoding="utf-8"))
    assert saved["evaluation_type"] == "held_out_test_split"
