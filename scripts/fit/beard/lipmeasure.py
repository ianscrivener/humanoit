import json
import sys

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

from geo import a, m, pf, roots, screen

upper = m["upper"]
dists, other = cKDTree(a).query(a[upper] * [-1, 1, 1])
loop = np.r_[other[:0:-1], upper]
lp = pf[loop, :2]
order = np.argsort(lp[:, 0])
lp = lp[order]
loop = loop[order]


def distance(pt):
    x, y = pt.T
    return np.where(
        (x >= lp[0, 0]) & (x <= lp[-1, 0]), np.interp(x, lp[:, 0], lp[:, 1]) - y, 100.0
    )


data = np.load("projected.npz")
ix = {v[0]: i for i, v in enumerate(roots)}
maps = np.load("maps/front.npz")
refUV = data["front"][:, -2:] - maps["origin_xy"]


def estimate(key, r=4):
    weight = maps["coherence_score"] * maps["flow_valid"]
    yx = refUV.T[::-1]
    num = map_coordinates(gaussian_filter(maps[key] * weight, r), yx, order=1)
    den = map_coordinates(gaussian_filter(weight, r), yx, order=1)
    return num / (den + 1.0e-7)


# Estimate an unoriented line first to avoid angle wraparound near horizontal features.
phi = 0.5 * np.arctan2(estimate("axis_sin2"), estimate("axis_cos2")) % np.pi
target = 90 - np.degrees(phi)


def measure(name, pr=True):
    f = json.load(open(name + "-fibers.json"))
    ids = np.array([ix[i] for i in f["ids"]])
    if not len(ids):
        raise ValueError("No mustache roots. Check the reference, mask and alignment.")
    mat = np.array(f["mat"]).reshape(4, 4).T
    pts = np.reshape(f["points"], (-1, 3)) @ mat[:3, :3].T + mat[:3, 3]
    proj = screen(pts, "front").reshape(len(ids), -1, 3)[:, :, :2]
    start, end = proj[:, 0, :], proj[:, -1, :]
    diff = end - start
    angles = np.degrees(np.arctan2(diff[:, 0], diff[:, 1]))
    err = abs((angles - target[ids] + 90) % 180 - 90)
    delta = distance(end)
    cent = distance(start)
    valid = (data["front"][ids, 4] > 0.28) & (data["front"][ids, 2] > 0.5)
    if pr:
        report = dict(
            mustache_roots=len(ids),
            upper_lip_tip_crossings=int(sum(delta < 0)),
            roots_on_lip=int(sum(cent < 0)),
            angle_samples=int(sum(valid)),
            median_axis_error_deg=round(float(np.median(err[valid])), 2)
            if valid.any()
            else None,
        )
        print(report)
        json.dump(report, open(name + "-metrics.json", "w"), indent=2)
    return ids, delta, cent, angles, err, valid


if __name__ == "__main__":
    measure(sys.argv[1])
