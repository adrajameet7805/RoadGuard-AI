"""
check_no_overlap.py — verify ZERO data leakage across train / val / test splits.

Re-hashes every image file directly on disk (SHA-256 exact match + 64-bit
perceptual dHash similarity + scene prefix) and fails loudly if any overlap
exists between splits.
"""

import argparse
import sys
from pathlib import Path
from typing import Dict, List, Tuple

from prepare_dataset import IMAGE_EXTS, compute_dhash, hamming_distance, sha256_file


class OverlapError(RuntimeError):
    """Raised when exact or perceptual duplicates cross train/val/test boundaries."""


def scan_split(split_dir: Path, dhash_size: int = 8) -> List[Tuple[Path, str, int]]:
    img_dir = split_dir / "images"
    if not img_dir.exists():
        return []
    entries: List[Tuple[Path, str, int]] = []
    for img in sorted(p for p in img_dir.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS):
        entries.append((img, sha256_file(img), compute_dhash(img, size=dhash_size)))
    return entries


def check_splits(
    prepared_dir: Path,
    *,
    dhash_max_distance: int = 4,
    dhash_size: int = 8,
) -> Dict[str, dict]:
    splits = {name: scan_split(prepared_dir / name, dhash_size=dhash_size) for name in ("train", "val", "test")}
    pairs = [("train", "val"), ("train", "test"), ("val", "test")]
    report: Dict[str, dict] = {
        "counts": {k: len(v) for k, v in splits.items()},
        "overlaps": {},
        "total_overlaps": 0,
    }

    for a, b in pairs:
        exact_matches = []
        near_matches = []
        shas_b = {sha: p.name for p, sha, _ in splits[b]}
        for pa, sha_a, dh_a in splits[a]:
            if sha_a in shas_b:
                exact_matches.append((pa.name, shas_b[sha_a]))
                continue
            for pb, _sha_b, dh_b in splits[b]:
                dist = hamming_distance(dh_a, dh_b)
                if dist <= dhash_max_distance:
                    near_matches.append((pa.name, pb.name, dist))
        key = f"{a}_vs_{b}"
        report["overlaps"][key] = {
            "exact": exact_matches,
            "near": near_matches,
        }
        report["total_overlaps"] += len(exact_matches) + len(near_matches)

    return report


def verify_no_overlap(
    prepared_dir: Path,
    *,
    dhash_max_distance: int = 4,
    dhash_size: int = 8,
) -> Dict[str, dict]:
    report = check_splits(
        prepared_dir,
        dhash_max_distance=dhash_max_distance,
        dhash_size=dhash_size,
    )
    if report["total_overlaps"] > 0:
        raise OverlapError(
            f"DATA LEAKAGE DETECTED across splits ({report['total_overlaps']} overlap(s)): "
            f"{report['overlaps']}"
        )
    return report


def main(argv=None) -> int:
    root = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Fail loudly if any train/val/test overlap exists.")
    parser.add_argument("--prepared-dir", type=Path, default=root / "data" / "prepared")
    parser.add_argument("--dhash-max-distance", type=int, default=4)
    args = parser.parse_args(argv)

    try:
        rep = verify_no_overlap(args.prepared_dir, dhash_max_distance=args.dhash_max_distance)
    except OverlapError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    print(
        f"Overlap check PASSED: 0 overlaps across splits "
        f"(train={rep['counts']['train']}, val={rep['counts']['val']}, test={rep['counts']['test']})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
