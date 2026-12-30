"""Resolve the first skin hit along continuous camera rays and sample ownership."""

import base64

import numpy as np
from scipy.spatial import cKDTree


def ray_hits(vertices, triangles, points):
    """Projected x,y,positive camera depth in mm. Interpolate reciprocal depth."""
    tree = cKDTree(points[:, :2])
    depth = np.full(len(points), np.inf)
    for start in range(0, len(triangles), 1024):
        faces = vertices[triangles[start : start + 1024]]
        xy = faces[:, :, :2]
        lo, hi = xy.min(1), xy.max(1)
        lists = tree.query_ball_point(
            (lo + hi) / 2, (hi - lo).max(1) / 2 + 1e-8, p=np.inf
        )
        keys = np.repeat(np.arange(len(faces)), [len(row) for row in lists])
        if not len(keys):
            continue
        sites = np.concatenate(lists).astype(int)
        a, b, c = faces[keys].transpose(1, 2, 0)
        x, y = points[sites, :2].T - a[:2]
        u, v = b[:2] - a[:2]
        r, s = c[:2] - a[:2]
        det = u * s - r * v
        det[abs(det) < 1e-12] = np.nan
        wb, wc = (x * s - y * r) / det, (y * u - x * v) / det
        wa = 1 - wb - wc
        ok = (wa >= -1e-9) & (wb >= -1e-9) & (wc >= -1e-9)
        z = 1 / (wa[ok] / a[2, ok] + wb[ok] / b[2, ok] + wc[ok] / c[2, ok])
        np.minimum.at(depth, sites[ok], z)
    return np.abs(depth - points[:, 2]) < 0.05


def ownership(front, side, fa, sa, opposite, mirror, distance):
    """Only two actual observations compete by angle. A mirror is a last resort."""
    use_front = front & (~side | (fa >= sa))
    owner = np.where(use_front, 1, np.where(side, 2, 0)).astype(np.uint8)
    fallback = (owner[opposite] == 0) & side[mirror] & (distance < 2.6)
    owner[opposite[fallback]] = 3
    return owner


def density(owner, front_mask, side_mask, front, side):
    """An observed negative is zero even if a neighbouring strand bleeds into it."""
    return np.where(
        owner == 1,
        np.where(front_mask, front, 0),
        np.where(owner >= 2, np.where(side_mask, side, 0), np.nan),
    )


def pack(roots, probability, variation):
    """Encode stable candidate IDs. Round towards the same side of the rank test."""
    if not np.isfinite(probability).all() or not np.isfinite(variation).all():
        raise ValueError("Non-finite beard fit")
    threshold = roots[:, 8] * 0.5
    scaled = np.clip(probability, 0, 1) * 65535
    quantized = np.where(probability > threshold, np.ceil(scaled), np.floor(scaled))
    keep = np.where(quantized > 0)[0]
    if not keep.size:
        raise ValueError("No facial hair sites in layer. Check alignment and masks.")
    keep = keep[np.argsort(roots[keep, 0])]
    data = np.empty(
        len(keep), dtype=[("id", "<u4"), ("density", "<u2"), ("variation", "u1")]
    )
    data["id"] = roots[keep, 0]
    data["density"] = quantized[keep]
    data["variation"] = np.rint(255 * np.clip(variation[keep], 0, 1))
    encoded = base64.b64encode(data.tobytes()).decode("ascii")
    # Project storage permits individual strings up to 2048 characters.
    return {
        "version": 1,
        "data": [encoded[i : i + 2048] for i in range(0, len(encoded), 2048)],
    }
