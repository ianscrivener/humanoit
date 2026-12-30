import json
from pathlib import Path

import cv2
import numpy as np
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

from geo import M, S, a, idx, p, pf, ps, roots, tri, weighted


def unit(v):
    return v / np.maximum(1e-9, np.linalg.norm(v, axis=-1, keepdims=True))


def sat(x):
    return np.clip(x, 0, 1)


def smooth(t):
    t = sat(t)
    return t * t * (3 - 2 * t)


def surface(P):
    e, f = (P[idx[:, k]] - P[idx[:, 0]] for k in [1, 2])
    return e, f, unit(np.cross(e, f))


E, F, N = surface(p)
U, V, n = surface(a)
A = weighted(a)
X = A * 1e3
X[:, 1] -= 1600


def depthbuffer(q):
    # Project the original triangles to a depth buffer. Test skin visibility at the projected roots.
    z = np.full((1280, 1280), 1e4)
    t = q[tri]
    for v in np.array_split(t, 40):
        origin = v[:, 0]
        j = v[:, 1] - origin
        k = v[:, 2] - origin
        det = j[:, 0] * k[:, 1] - j[:, 1] * k[:, 0]
        lo = np.maximum(0, np.floor(v[:, :, :2].min(1))).astype(int)
        high = np.minimum(1279, np.ceil(v[:, :, :2].max(1))).astype(int)
        w, h = np.maximum(0, high - lo + 1).T
        idx = np.repeat(np.arange(len(w)), w * h)
        cell = np.arange(len(idx)) - (np.cumsum(w * h) - w * h)[idx]
        x = lo[idx, 0] + cell % w[idx]
        y = lo[idx, 1] + cell // w[idx]
        d = x - origin[idx, 0]
        b = y - origin[idx, 1]
        s = (d * k[idx, 1] - b * k[idx, 0]) / (det[idx] + 1e-15)
        r = (b * j[idx, 0] - d * j[idx, 1]) / (det[idx] + 1e-15)
        ok = (s >= 0) & (r >= 0) & (s + r <= 1)
        zz = origin[idx, 2] + s * j[idx, 2] + r * k[idx, 2]
        np.minimum.at(z, (y[ok], x[ok]), zz[ok])
    return z


def reg(view):
    if view == "front":
        xx = M["m"][:468]
        yy = M["r"][:468]
        take = np.arange(0, 468, 3)
        return RBFInterpolator(xx[take], yy[take], smoothing=1500)
    else:
        # Profile detector is less stable on a studio portrait. Pin vertical scale to the mesh projected from front landmarks.
        mm = np.load("profilemarks.npy") if Path("profilemarks.npy").exists() else None
        rr = S["r"]
        ids = [
            1,
            152,
            0,
            17,
            291,
            454,
            263,
            13,
            14,
            10,
            2,
            4,
            5,
            6,
            8,
            9,
            168,
            175,
            199,
            200,
        ]
        corr = []
        for i in ids:
            q = (
                np.linalg.norm(pf[:, :2] - M["m"][i], axis=1) + pf[:, 2] * 0.13
            ).argmin()
            corr.append(ps[q, :2])
        xx = np.array(corr)
        if mm is not None:
            xx[:, 0] = np.where(
                np.abs(xx[:, 0] - mm[ids, 0]) < 30, xx[:, 0], mm[ids, 0]
            )
        yy = rr[ids]
        mat = np.linalg.lstsq(np.c_[xx, np.ones(len(xx))], yy, rcond=None)[0]
        print("profile fit", mat)
        return lambda q: q @ mat[:2] + mat[2]


def getData(view, q, eye):
    data = np.load("maps/" + view + ".npz")
    fit = reg(view)
    uv = fit(q[:, :2])
    pt = weighted(uv)
    xy = pt - data["origin_xy"]
    xy[:, 0] += (cv2.imread("input.png", 0).shape[1] // 2) * (view == "profile")

    def read(key, sig=0):
        m = data[key].astype(float)
        return map_coordinates(
            gaussian_filter(np.nan_to_num(m), sig), xy.T[::-1], order=1
        )

    vis = depthbuffer(q)
    loc = weighted(q)
    delta = loc[:, 2] - map_coordinates(vis, loc[:, [1, 0]].T, order=1)
    facing = (unit(eye - weighted(p)) * N).sum(1)
    weight = sat((facing - 0.025) / 0.91) ** 1.55 * sat((3 - delta) / 2)
    dark = read("relative_darkness", 1.4)
    sup = read("mask", 2)
    detail = read("traces_per_100px2", 2)
    qual = read("coherence_score", 1)
    w = read("apparent_width_px")
    dx = read("guess_dx", 2)
    dy = read("guess_dy", 2)
    i, j = uv[idx[:, 1]] - uv[idx[:, 0]], uv[idx[:, 2]] - uv[idx[:, 0]]
    cross = lambda a, b: a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]
    det = cross(i, j)
    v = np.stack([dx, dy], 1)
    dr = unit(
        (cross(v, j)[:, None] * U + cross(i, v)[:, None] * V) * np.sign(det)[:, None]
    )
    return np.c_[weight, dark, sup, detail, qual, w, dr, pt]


front = getData("front", pf, np.array(json.load(open("clean-front.json"))["eye"]))
side = getData("profile", ps, np.array(json.load(open("clean-left.json"))["eye"]))
# Infer *only* the hidden side from the measured side in neutral coordinates.
ia = np.where(X[:, 0] > 0)[0]
ib = np.where(X[:, 0] < 0)[0]
dist, mirror = cKDTree(X[ia]).query(X[ib] * [-1, 1, 1])
side[ib] = side[ia[mirror]]
side[ib, 6] *= -1
side[ib, 0] *= 0.71
tot = front[:, 0] + side[:, 0]
wf = front[:, 0] / (tot + 1e-9)
merged = front * wf[:, None] + side * (1 - wf[:, None])
merged[:, 5] = np.where(
    front[:, 5] * side[:, 5] > 0, merged[:, 5], np.maximum(front[:, 5], side[:, 5])
)
merged[:, 6:9] = unit(merged[:, 6:9])
np.savez(
    "projected.npz",
    front=front,
    side=side,
    merged=merged,
    tot=tot,
    X=X,
    roots=roots,
    n=n,
)
print("totals", np.percentile(tot, [0, 10, 25, 50, 75, 90, 100]))
