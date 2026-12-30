"""Per-site short-beard fitting. Run in a private fit directory via run.mjs."""

import json
import sys
from pathlib import Path

import cv2
import numpy as np
from geo import idx, p, pf, ps, roots, screen, tri, weighted
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree
from visibility import density, ownership, pack, ray_hits

data = np.load("projected.npz")
front, side, X = data["front"], data["side"], data["X"]
lip = roots[:, 6] == 1
sites = weighted(p)
neck = roots[:, 9]
mode = sys.argv[1]


def smooth(t):
    t = t.clip(0, 1)
    return t * t * (3 - 2 * t)


def sample(image, xy):
    return map_coordinates(
        gaussian_filter(image.astype(float), 4.1), xy.T[::-1], order=1
    )


def red(name):
    return cv2.imread(name + ".png")[:, :, 2]


def unit(v):
    return v / np.maximum(1.0e-9, np.linalg.norm(v, axis=1, keepdims=True))


def measure(panel, cam, view, projected):
    # Mask crops have full-photo origins. Padding outside the source image
    # is unknown, whereas skin inside the panel can be a real negative.
    rows = np.flatnonzero(np.ptp(panel, axis=1) > 0)
    if not len(rows):
        raise ValueError("Empty reference panel")
    x, y = projected[:, 9:11].T
    frame = (x >= 0) & (x < panel.shape[1]) & (y >= rows.min()) & (y <= rows.max())
    maps = np.load("maps/" + view + ".npz")
    uv = projected[:, 9:11] - maps["origin_xy"] + [panel.shape[1] * (cam == "left"), 0]
    mask = map_coordinates(maps["mask"].astype(float), uv.T[::-1], order=1) > 0.5
    hit = ray_hits(screen(p, cam), tri, screen(sites, cam))
    eye = np.array(json.loads(Path("clean-" + cam + ".json").read_text())["eye"])
    normal = unit(np.cross(p[idx[:, 1]] - p[idx[:, 0]], p[idx[:, 2]] - p[idx[:, 0]]))
    cosine = np.sum(normal * unit(eye - sites), axis=1)
    if cam == "left":
        hit &= (X[:, 0] > 0) & ~lip
    return hit & frame & (cosine > 0), cosine, mask


def save(prob, variation):
    # Density paint generated for the coarse pilot would double count contrast.
    # Keep its flow, diameter, lip trim, and length. Artists can still paint
    # over the new base density, erase, guide or restore it.
    fit = json.loads(Path("corrected.json").read_text())
    fit["faceGroom"] = [s for s in fit["faceGroom"] if s["tool"] != "density"]
    for name, take in [("beard", ~lip), ("mustache", lip)]:
        fit["faceGroomPhoto"][name + "Sites"] = pack(
            roots[take], prob[take], variation[take]
        )
    Path(mode + ".json").write_text(json.dumps(fit, separators=(",", ":")))


def calibrate_front():
    # Project the midpoint of each rendered strand, including lean. Nearby
    # candidate sites borrow the mean displacement on the same layer.
    xy = weighted(pf)[:, :2]
    seen = front[:, 0] > 0.025
    disp = np.zeros_like(xy)
    order = np.argsort(roots[:, 0])
    for h in json.loads(Path("pilot-hair.json").read_text()):
        ids = order[np.searchsorted(roots[order, 0], h["ids"])]
        mat = np.array(h["mat"]).reshape(4, 4).T
        xyz = np.array(h["points"]).reshape(-1, 3) @ mat[:3, :3].T + mat[:3, 3]
        paths = screen(xyz, "front")[:, :2].reshape(len(ids), -1, 2)
        movement = paths.mean(1) - paths[:, 0]
        keep = seen[ids]
        if keep.sum() < 8:
            continue
        take = (lip == lip[ids[0]]) & seen
        near = cKDTree(X[ids[keep]]).query(X[take], k=8)[1]
        disp[take] = movement[keep][near].mean(1)
    bare = red("clean-front")
    preview = red("pilot-front")
    visible = np.flatnonzero(seen)
    if len(visible) < 6:
        raise ValueError("Insufficient front observations")
    tree = cKDTree(xy[visible])

    def error(points):
        ratio = sample(preview, points) / np.maximum(28, sample(bare, points))
        near = tree.query(points, k=6)[1]
        target = front[visible[near], 1].mean(1)
        return 0.78 * target - np.clip(1 - ratio, 0, 1)

    residual = 0.34 * error(xy) + 0.66 * error(xy + disp)
    return np.clip(
        front[:, 1] * np.exp(np.clip(2.75 * residual, -0.95, 0.48)) * neck, 0, 1
    )


def solve():
    opposite = np.flatnonzero(X[:, 0] < 0)
    direct = np.flatnonzero(X[:, 0] > 0)
    distance, nearest = cKDTree(X[direct]).query(X[opposite] * [-1, 1, 1])
    mirror = direct[nearest]
    first, second = np.hsplit(cv2.imread("input.png", 0), 2)
    fv, fa, fmask = measure(first, "front", "front", front)
    sv, sa, smask = measure(second, "left", "profile", side)
    oblique = (
        fv
        & (fa > 0.20)
        & (fa <= 0.42)
        & (front[:, 0] > 0.025)
        & ~lip
        & (neck >= 0.99)
        & (X[:, 0] < 0)
    )
    available = fv & ((fa > 0.42) | oblique)
    owner = ownership(available, sv & (sa > 0.42), fa, sa, opposite, mirror, distance)
    smask[opposite] = smask[mirror]
    # Calibration has no effect on ownership or known bare skin.
    frontal = calibrate_front() if mode == "profile" else np.load("frontal.npy")
    if mode == "profile":
        frontal[oblique] *= fa[oblique] / 0.42
    _x, y, z = X.T
    rim = smooth((z - 8) / 13) * np.where(z < 32, smooth((-y - 48) / 12), 1.0)
    rim *= 1.0 - 0.36 * (1 - smooth((z - 32) / 6)) * (1 - smooth((-y - 43) / 15))
    lateral = side[:, 1] * np.maximum(neck, 0.16) * rim
    variation = (owner >= 2) * np.clip((1 - side[:, 4]) * 1.65, 0.25, 1)
    if mode == "profile":
        # Side pilot uses the same visibility exclusions as the final groom.
        np.save("frontal.npy", frontal)
    else:

        def attenuation(name):
            return map_coordinates(
                gaussian_filter(red(name).astype(float), 5),
                weighted(ps)[:, :2].T[::-1],
                order=1,
            )

        drop = 1 - attenuation("calibrated-left") / np.maximum(
            30, attenuation("clean-left")
        )
        gain = np.exp(np.clip(2.3 * (0.74 * side[:, 1] - drop), -0.58, 0.42))
        gain[opposite] = gain[mirror]
        lateral = np.clip(lateral * gain, 0, 1)
    values = density(owner, fmask, smask, frontal, lateral)
    # Interpolate short holes under the chin in 3D, only where neither
    # camera gives an observation and both masks support continuing hair.
    observed = np.flatnonzero(owner > 0)
    missing = np.flatnonzero(
        (owner == 0) & (front[:, 2] > 0.65) & (side[:, 2] > 0.65) & (y < -70) & ~lip
    )
    prob = np.nan_to_num(values)
    if observed.size >= 16 and missing.size:
        d, k = cKDTree(X[observed]).query(X[missing], k=16)
        prob[missing] = np.median(values[observed[k]], axis=1) * smooth(
            1 - d[:, 0] / 7.5
        )
    if mode == "resolved":
        np.savez_compressed(
            "ownership.npz",
            owner=owner,
            front_visible=fv,
            profile_visible=sv,
            front_mask=fmask,
            profile_mask=smask,
            observed_density=values,
            probability=prob,
            inferred=(owner == 0) & (prob > 0),
            front_cosine=fa,
            profile_cosine=sa,
        )
        print(
            "Root sites (unknown, front, profile, mirror)",
            np.bincount(owner, minlength=4),
        )
    save(prob, variation)


if mode == "pilot":
    initial = np.where(
        (front[:, 0] > 0.025) | lip,
        front[:, 1],
        np.where(side[:, 0] > 0.025, side[:, 1], 0),
    )
    initial[lip & (front[:, 0] <= 0.025)] = 0
    save(initial, np.zeros(len(roots)))
elif mode in ["profile", "resolved"]:
    solve()
elif mode == "clearance":
    # A few outlier fibers can still cross the border after the soft trim.
    # Check the actual styled tips, then re-render before baking any shadow.
    from lipmeasure import measure as lip_clearance

    ids, delta, base, *_ = lip_clearance("preview", pr=False)
    bad = ids[(delta < 0) | (base < 0)]
    if len(bad) > 0.01 * len(ids):
        raise ValueError(
            "Excessive lip crossings. Check the fitted head and photo alignment."
        )
    if len(bad):
        with np.load("ownership.npz") as saved:
            fields = dict(saved)
        fields["probability"][bad] = 0
        fields["lip_excluded"] = roots[bad, 0].astype(int)
        np.savez_compressed("ownership.npz", **fields)
        fit = json.loads(Path("resolved.json").read_text())
        fit["faceGroomPhoto"]["mustacheSites"] = pack(
            roots[lip], fields["probability"][lip], np.zeros(lip.sum())
        )
        Path("clearance.json").write_text(json.dumps(fit, separators=(",", ":")))
        print("Excluded lip outliers", len(bad))
else:
    raise ValueError("Expected pilot, profile, resolved or clearance")
