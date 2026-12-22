"""
hotspots.py — Haversine DBSCAN clustering with grid fallback for accident hotspots.

Pure-Python (zero external ML dependencies) so RoadGuard AI runs cleanly from
requirements.txt on any laptop CPU. Coordinates are used verbatim; unlocated
points are filtered out before clustering and never guessed.
"""

from collections import Counter
from dataclasses import dataclass
from typing import Iterable, List, Optional, Tuple

from app.utils.geo import haversine_m

NOISE_LABEL = -1


@dataclass(frozen=True)
class GeoPoint:
    lat: float
    lng: float
    label: Optional[str] = None
    incident_id: Optional[str] = None


def build_grid_hotspots(
    points: Iterable[GeoPoint],
    grid_precision: int = 3,
    top_n: Optional[int] = None,
) -> List[dict]:
    """Group located points into a coarse lat/lng grid (baseline & small-sample fallback)."""
    buckets: dict = {}
    for pt in points:
        key = (round(pt.lat, grid_precision), round(pt.lng, grid_precision))
        if key not in buckets:
            buckets[key] = {"lat": key[0], "lng": key[1], "label": pt.label, "count": 0}
        elif not buckets[key]["label"] and pt.label:
            buckets[key]["label"] = pt.label
        buckets[key]["count"] += 1
    ordered = sorted(buckets.values(), key=lambda b: b["count"], reverse=True)
    return ordered[:top_n] if top_n is not None else ordered


def _most_common_label(labels: List[Optional[str]]) -> Optional[str]:
    clean = [lb.strip() for lb in labels if lb and lb.strip()]
    if not clean:
        return None
    counts = Counter(clean)
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]


def dbscan_haversine(
    points: List[GeoPoint],
    eps_meters: float = 200.0,
    min_samples: int = 3,
) -> Tuple[List[dict], List[dict]]:
    """Run density-based clustering using great-circle Haversine distance in meters.

    Returns (clusters, noise) where `clusters` are ordered by descending count and
    `noise` lists individual outlier points that did not belong to any dense cluster.
    """
    n = len(points)
    if n == 0:
        return [], []

    neighbors: List[List[int]] = []
    for i in range(n):
        pi = points[i]
        nbrs = [
            j
            for j in range(n)
            if haversine_m(pi.lat, pi.lng, points[j].lat, points[j].lng) <= eps_meters
        ]
        neighbors.append(nbrs)

    labels: List[Optional[int]] = [None] * n
    visited = [False] * n
    cluster_id = 0

    for i in range(n):
        if visited[i]:
            continue
        visited[i] = True
        nbrs = neighbors[i]
        if len(nbrs) < min_samples:
            labels[i] = NOISE_LABEL
            continue

        cid = cluster_id
        cluster_id += 1
        labels[i] = cid
        seeds = list(nbrs)
        idx = 0
        while idx < len(seeds):
            q = seeds[idx]
            idx += 1
            if not visited[q]:
                visited[q] = True
                q_nbrs = neighbors[q]
                if len(q_nbrs) >= min_samples:
                    for nxt in q_nbrs:
                        if nxt not in seeds:
                            seeds.append(nxt)
            if labels[q] is None or labels[q] == NOISE_LABEL:
                labels[q] = cid

    grouped: dict[int, List[GeoPoint]] = {}
    noise: List[dict] = []
    for pt, lab in zip(points, labels):
        if lab is None or lab == NOISE_LABEL:
            noise.append(
                {
                    "lat": round(pt.lat, 5),
                    "lng": round(pt.lng, 5),
                    "label": pt.label,
                    "count": 1,
                    "incident_id": pt.incident_id,
                }
            )
        else:
            grouped.setdefault(lab, []).append(pt)

    clusters: List[dict] = []
    for cid, members in grouped.items():
        clusters.append(
            {
                "lat": round(sum(m.lat for m in members) / len(members), 5),
                "lng": round(sum(m.lng for m in members) / len(members), 5),
                "label": _most_common_label([m.label for m in members]),
                "count": len(members),
                "cluster_id": cid,
            }
        )
    clusters.sort(key=lambda c: (-c["count"], c["cluster_id"]))
    return clusters, noise


def compute_hotspots(
    raw_points: Iterable[GeoPoint],
    *,
    use_dbscan: bool = False,
    eps_meters: float = 200.0,
    min_samples: int = 3,
    min_incidents_fallback: int = 5,
    grid_precision: int = 3,
    top_n: Optional[int] = None,
) -> dict:
    """Compute hotspots via Haversine DBSCAN (when enabled & enough points) or grid fallback."""
    valid = [
        p
        for p in raw_points
        if p.lat is not None and p.lng is not None and -90.0 <= p.lat <= 90.0 and -180.0 <= p.lng <= 180.0
    ]

    if not use_dbscan:
        return {
            "method": "grid",
            "fallback_reason": None,
            "hotspots": build_grid_hotspots(valid, grid_precision=grid_precision, top_n=top_n),
            "noise": [],
            "noise_count": 0,
            "eps_meters": None,
            "min_samples": None,
            "min_incidents_fallback": None,
        }

    if len(valid) < min_incidents_fallback:
        reason = (
            f"Fewer than {min_incidents_fallback} located incidents ({len(valid)}); "
            "using grid grouping fallback."
        )
        return {
            "method": "grid_fallback",
            "fallback_reason": reason,
            "hotspots": build_grid_hotspots(valid, grid_precision=grid_precision, top_n=top_n),
            "noise": [],
            "noise_count": 0,
            "eps_meters": float(eps_meters),
            "min_samples": int(min_samples),
            "min_incidents_fallback": int(min_incidents_fallback),
        }

    clusters, noise = dbscan_haversine(valid, eps_meters=eps_meters, min_samples=min_samples)
    if top_n is not None:
        clusters = clusters[:top_n]
    return {
        "method": "dbscan",
        "fallback_reason": None,
        "hotspots": clusters,
        "noise": noise,
        "noise_count": len(noise),
        "eps_meters": float(eps_meters),
        "min_samples": int(min_samples),
        "min_incidents_fallback": int(min_incidents_fallback),
    }
