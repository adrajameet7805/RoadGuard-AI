"""
prepare_dataset.py — pool approved raw YOLO datasets, deduplicate exact &
perceptual near-duplicates, group by source scene/video, and re-split cleanly
into train / val / held-out test (prioritizing CCTV imagery in test).
"""

import argparse
import hashlib
import json
import random
import re
import shutil
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Set, Tuple

import numpy as np
import yaml
from PIL import Image

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}

# Explicit per-dataset mapping to unified single target class {0: "accident"}.
# Datasets omitted here (unverified or restrictive licenses) are NEVER pooled.
CLASS_MAPS: Dict[str, Dict[str, int]] = {
    "cctv_accident": {
        "0": 0,
        "accident": 0,
        "crash": 0,
        "collision": 0,
        "car_accident": 0,
        "car-accident": 0,
    },
    "accidentdetection_9k": {
        "0": 0,
        "accident": 0,
        "crash": 0,
        "collision": 0,
        "car_accident": 0,
    },
    "smoke_synthetic": {
        "0": 0,
        "accident": 0,
        "crash": 0,
    },
}

_RF_SUFFIX_RE = re.compile(r"(?:_jpg|_jpeg|_png)?\.rf\.[0-9a-f]+$", re.IGNORECASE)
_FRAME_SUFFIX_RE = re.compile(r"(?:_f|_frame_?)\d+$", re.IGNORECASE)


@dataclass
class SampleRecord:
    dataset: str
    image_path: Path
    label_path: Path
    sha256: str
    dhash: int
    scene_key: str
    mapped_lines: List[str]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def compute_dhash(path: Path, size: int = 8) -> int:
    """Compute a 64-bit difference hash (pure Pillow + NumPy, no extra deps)."""
    with Image.open(path) as img:
        gray = img.convert("L").resize((size + 1, size), Image.Resampling.BILINEAR)
        arr = np.asarray(gray, dtype=np.int16)
    diff = arr[:, 1:] > arr[:, :-1]
    bits = 0
    for bit in diff.flatten():
        bits = (bits << 1) | int(bool(bit))
    return bits


def hamming_distance(h1: int, h2: int) -> int:
    return (h1 ^ h2).bit_count()


def extract_scene_key(dataset: str, stem: str) -> str:
    """Normalize Roboflow/augmentation and video-frame suffixes to keep same-scene frames together."""
    clean = _RF_SUFFIX_RE.sub("", stem)
    clean = _FRAME_SUFFIX_RE.sub("", clean)
    return f"{dataset}:{clean.lower()}"


def _load_dataset_names(dataset_dir: Path) -> Dict[int, str]:
    for cand in ("data.yaml", "dataset.yaml"):
        yml = dataset_dir / cand
        if yml.exists():
            try:
                loaded = yaml.safe_load(yml.read_text(encoding="utf-8")) or {}
                names = loaded.get("names")
                if isinstance(names, list):
                    return {i: str(n).strip().lower() for i, n in enumerate(names)}
                if isinstance(names, dict):
                    return {int(k): str(v).strip().lower() for k, v in names.items()}
            except (OSError, ValueError, yaml.YAMLError):
                pass
    return {}


def _map_label_file(
    label_path: Path,
    class_map: Dict[str, int],
    id_to_name: Dict[int, str],
) -> Optional[List[str]]:
    if not label_path.exists():
        return None
    out_lines: List[str] = []
    for raw_line in label_path.read_text(encoding="utf-8").splitlines():
        parts = raw_line.strip().split()
        if len(parts) < 5:
            continue
        raw_cls = parts[0]
        resolved_name: Optional[str] = None
        if raw_cls.isdigit():
            idx = int(raw_cls)
            if idx in id_to_name:
                resolved_name = id_to_name[idx]
            elif str(idx) in class_map:
                resolved_name = str(idx)
        else:
            resolved_name = raw_cls.lower()

        if resolved_name is None or resolved_name not in class_map:
            continue  # unmapped label dropped
        target_id = class_map[resolved_name]
        try:
            coords = [float(v) for v in parts[1:5]]
        except ValueError:
            continue
        if any(not (0.0 <= c <= 1.0) for c in coords):
            continue
        out_lines.append(f"{target_id} " + " ".join(f"{c:.6f}" for c in coords))
    return out_lines if out_lines else None


def _find_label_for_image(img_path: Path, dataset_dir: Path) -> Optional[Path]:
    direct = img_path.with_suffix(".txt")
    if direct.exists():
        return direct
    if img_path.parent.name.lower() == "images":
        sib = img_path.parent.parent / "labels" / f"{img_path.stem}.txt"
        if sib.exists():
            return sib
    for cand in dataset_dir.rglob(f"{img_path.stem}.txt"):
        if cand.is_file():
            return cand
    return None


def pool_raw_datasets(
    raw_dir: Path,
    allowed_datasets: Iterable[str],
    *,
    dhash_max_distance: int = 4,
    dhash_size: int = 8,
) -> Tuple[List[SampleRecord], dict]:
    """Pool raw images from approved datasets only, filtering unmapped labels & deduping."""
    stats = {
        "scanned": 0,
        "dropped_unmapped_or_missing_label": 0,
        "dropped_exact_duplicate": 0,
        "dropped_near_duplicate": 0,
        "kept_per_dataset": {},
    }
    seen_sha: Set[str] = set()
    seen_dhashes: List[int] = []
    kept: List[SampleRecord] = []

    for ds_name in sorted(set(allowed_datasets)):
        ds_dir = raw_dir / ds_name
        if not ds_dir.exists() or not ds_dir.is_dir():
            continue
        if ds_name not in CLASS_MAPS:
            continue
        cmap = CLASS_MAPS[ds_name]
        id_names = _load_dataset_names(ds_dir)
        imgs = sorted(p for p in ds_dir.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_EXTS)

        for img_p in imgs:
            stats["scanned"] += 1
            lbl_p = _find_label_for_image(img_p, ds_dir)
            mapped = _map_label_file(lbl_p, cmap, id_names) if lbl_p else None
            if not mapped:
                stats["dropped_unmapped_or_missing_label"] += 1
                continue

            digest = sha256_file(img_p)
            if digest in seen_sha:
                stats["dropped_exact_duplicate"] += 1
                continue

            dh = compute_dhash(img_p, size=dhash_size)
            if any(hamming_distance(dh, prev) <= dhash_max_distance for prev in seen_dhashes):
                stats["dropped_near_duplicate"] += 1
                continue

            seen_sha.add(digest)
            seen_dhashes.append(dh)
            kept.append(
                SampleRecord(
                    dataset=ds_name,
                    image_path=img_p,
                    label_path=lbl_p,  # type: ignore[arg-type]
                    sha256=digest,
                    dhash=dh,
                    scene_key=extract_scene_key(ds_name, img_p.stem),
                    mapped_lines=mapped,
                )
            )
            stats["kept_per_dataset"][ds_name] = stats["kept_per_dataset"].get(ds_name, 0) + 1

    return kept, stats


def split_scenes(
    records: List[SampleRecord],
    *,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    test_ratio: float = 0.15,
    seed: int = 42,
    prefer_test_datasets: Iterable[str] = ("cctv_accident",),
) -> Dict[str, List[SampleRecord]]:
    """Assign entire scene groups into train / val / held-out test, prioritizing CCTV in test."""
    scenes: Dict[str, List[SampleRecord]] = defaultdict(list)
    for r in records:
        scenes[r.scene_key].append(r)

    total = len(records)
    if total == 0:
        return {"train": [], "val": [], "test": []}

    prefer_set = set(prefer_test_datasets)
    rng = random.Random(seed)
    cctv_keys = sorted(k for k, grp in scenes.items() if grp[0].dataset in prefer_set)
    other_keys = sorted(k for k, grp in scenes.items() if grp[0].dataset not in prefer_set)
    rng.shuffle(cctv_keys)
    rng.shuffle(other_keys)

    target_test = max(1, int(round(total * test_ratio))) if total >= 3 else 0
    target_val = max(1, int(round(total * val_ratio))) if total >= 3 else 0

    buckets: Dict[str, List[SampleRecord]] = {"train": [], "val": [], "test": []}
    ordered = cctv_keys + other_keys

    # Fill test split first from CCTV-preferred scenes, then val, then train.
    # Always guarantee train keeps at least 1 scene if >= 3 scenes exist.
    n_scenes = len(ordered)
    remaining_scenes = list(ordered)

    for key in list(remaining_scenes):
        if len(buckets["test"]) >= target_test:
            break
        if n_scenes >= 3 and len(remaining_scenes) <= 2:
            break
        buckets["test"].extend(scenes[key])
        remaining_scenes.remove(key)

    for key in list(remaining_scenes):
        if len(buckets["val"]) >= target_val:
            break
        if n_scenes >= 2 and len(remaining_scenes) <= 1:
            break
        buckets["val"].extend(scenes[key])
        remaining_scenes.remove(key)

    for key in remaining_scenes:
        buckets["train"].extend(scenes[key])

    return buckets


def prepare_dataset(
    *,
    raw_dir: Path,
    out_dir: Path,
    config_path: Path,
    include_smoke: bool = False,
) -> dict:
    cfg = yaml.safe_load(config_path.read_text(encoding="utf-8"))
    splits_cfg = cfg["splits"]
    dedupe_cfg = cfg["deduplication"]

    allowed = [k for k in CLASS_MAPS if include_smoke or k != "smoke_synthetic"]
    if include_smoke:
        allowed = ["smoke_synthetic"] + [k for k in allowed if k != "smoke_synthetic"]

    records, stats = pool_raw_datasets(
        raw_dir,
        allowed,
        dhash_max_distance=int(dedupe_cfg.get("dhash_max_distance", 4)),
        dhash_size=int(dedupe_cfg.get("dhash_size", 8)),
    )
    if not records:
        raise RuntimeError(
            f"No valid approved images found in {raw_dir}. See DATASETS.md and README.md."
        )

    prefer_test = list(splits_cfg.get("prefer_test_datasets", []))
    if include_smoke:
        prefer_test.append("smoke_synthetic")

    buckets = split_scenes(
        records,
        train_ratio=float(splits_cfg["train"]),
        val_ratio=float(splits_cfg["val"]),
        test_ratio=float(splits_cfg["test"]),
        seed=int(splits_cfg["seed"]),
        prefer_test_datasets=prefer_test,
    )

    if out_dir.exists():
        shutil.rmtree(out_dir)
    for split_name, grp in buckets.items():
        img_out = out_dir / split_name / "images"
        lbl_out = out_dir / split_name / "labels"
        img_out.mkdir(parents=True, exist_ok=True)
        lbl_out.mkdir(parents=True, exist_ok=True)
        for idx, rec in enumerate(grp):
            dst_stem = f"{rec.dataset}_{idx:05d}_{rec.sha256[:8]}"
            dst_img = img_out / f"{dst_stem}{rec.image_path.suffix.lower()}"
            dst_lbl = lbl_out / f"{dst_stem}.txt"
            shutil.copy2(rec.image_path, dst_img)
            dst_lbl.write_text("\n".join(rec.mapped_lines) + "\n", encoding="utf-8")

    ds_yaml = {
        "path": str(out_dir.resolve()),
        "train": "train/images",
        "val": "val/images",
        "test": "test/images",
        "names": cfg["target_classes"],
    }
    (out_dir / "dataset.yaml").write_text(yaml.safe_dump(ds_yaml, sort_keys=False), encoding="utf-8")

    manifest = {
        "stats": stats,
        "split_counts": {k: len(v) for k, v in buckets.items()},
        "test_datasets": sorted({r.dataset for r in buckets["test"]}),
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def main(argv=None) -> int:
    root = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Deduplicate and split RoadGuard training dataset.")
    parser.add_argument("--config", type=Path, default=root / "config.yaml")
    parser.add_argument("--raw-dir", type=Path, default=root / "data" / "raw")
    parser.add_argument("--out-dir", type=Path, default=root / "data" / "prepared")
    parser.add_argument("--include-smoke", action="store_true", help="Include smoke_synthetic frames.")
    args = parser.parse_args(argv)

    manifest = prepare_dataset(
        raw_dir=args.raw_dir,
        out_dir=args.out_dir,
        config_path=args.config,
        include_smoke=args.include_smoke,
    )
    print(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
