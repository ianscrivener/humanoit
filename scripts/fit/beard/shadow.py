"""Bake a short groom's local light attenuation into the native face AO tile."""

import json
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates
from scipy.spatial import cKDTree


def atlas(chart, anchor, size):
    """Interpolate neutral positions (mm) and native visibility at texel centers."""
    uv = np.reshape(chart["uv"], (-1, 2)) * [2, -1] + [0, 1]
    tri = np.reshape(chart["tri"], (-1, 3))
    tri = tri[uv[tri, 0].mean(1) < 1]
    uv = uv * size - 0.5
    # Body UV indices can refer to vertices outside the fitted head.
    used = np.unique(tri)
    info = np.zeros((len(uv), 4))
    info[used, :3] = anchor[np.asarray(chart["base"])[used]] * 1000
    info[used, 3] = np.asarray(chart["shade"])[used]
    out = np.zeros((size, size, 4), "f")
    valid = np.zeros((size, size), bool)
    for ids in np.array_split(tri, min(len(tri), 100)):
        q = uv[ids]
        origin = q[:, 0]
        e, f = q[:, 1] - origin, q[:, 2] - origin
        lo = np.maximum(0, np.floor(q.min(1))).astype(int)
        hi = np.minimum(size - 1, np.ceil(q.max(1))).astype(int)
        w, h = np.maximum(0, hi - lo + 1).T
        k = np.repeat(np.arange(len(ids)), w * h)
        n = np.arange(len(k)) - (np.cumsum(w * h) - w * h)[k]
        x, y = lo[k, 0] + n % w[k], lo[k, 1] + n // w[k]
        u, v = x - origin[k, 0], y - origin[k, 1]
        d = e[k, 0] * f[k, 1] - f[k, 0] * e[k, 1]
        b = (u * f[k, 1] - v * f[k, 0]) / (d + 1e-16)
        c = (v * e[k, 0] - u * e[k, 1]) / (d + 1e-16)
        ok = (b >= 0) & (c >= 0) & (b + c <= 1) & (abs(d) > 1e-9)
        valid[y[ok], x[ok]] = True
        out[y[ok], x[ok]] = (
            np.c_[1 - b - c, b, c][ok, :, None] * info[ids[k[ok]]]
        ).sum(1)
    if not valid.any():
        raise ValueError("No face UV coverage")
    # Extend the islands after shading to keep mip filtering off the seams.
    return out, valid


def samples(grooms):
    from geo import a, idx, p, roots, weighted

    lookup = {int(t): i for i, t in enumerate(roots[:, 0])}
    for groom in grooms:
        ids = np.array([lookup[i] for i in groom["ids"]])
        mat = np.array(groom["mat"]).reshape(4, 4).T
        pos = (
            np.array(groom["points"]).reshape(len(ids), -1, 3) @ mat[:3, :3].T
            + mat[:3, 3]
        )
        widths = np.array(groom["widths"]).reshape(len(ids), -1) * 1000
        j, k, l = idx[ids].T
        e, f = p[k] - p[j], p[l] - p[j]
        normal = np.cross(e, f)
        normal /= np.maximum(1e-9, np.linalg.norm(normal, axis=1, keepdims=True))
        # Unpose each strand in its root triangle, retaining height above skin.
        basis = np.stack([e, f, normal], axis=-1)
        local = (pos - weighted(p)[ids, None, :]) @ np.linalg.pinv(basis).transpose(
            0, 2, 1
        )
        tangent = local[:, :, :2] @ np.stack([a[k] - a[j], a[l] - a[j]], 1)
        support = (weighted(a)[ids, None, :] + tangent) * 1000
        albedo = np.array(groom["colors"]).reshape(-1, 3) @ [0.21, 0.72, 0.07]
        absorption = 1 - np.sqrt(albedo.clip(0, 1))
        span = np.linalg.norm(np.diff(support, axis=1), axis=2)
        for t in [0.25, 0.75]:

            def at(x, t=t):
                return (1 - t) * x[:, :-1] + t * x[:, 1:]

            height = np.abs(at(local[:, :, 2])) * 1000
            sigma = 0.71 + 0.45 * height
            mass = span * 0.5 * at(widths) * absorption[:, None] * np.exp(-height / 2.9)
            yield np.c_[at(support).reshape(-1, 3), sigma.ravel(), mass.ravel()]


def residual():
    """Compare rendered and photo luminance at registered, visible candidate roots."""
    from geo import a, pf, ps, roots, weighted

    data = np.load("projected.npz")
    src = cv2.imread("input.png", 0).astype(float)
    X = weighted(a) * 1000
    side = np.where(X[:, 0] > 0)[0]
    mirror = side[cKDTree(X[side]).query(X * [-1, 1, 1])[1]]
    errors = np.zeros(len(X))
    weight = np.zeros(len(X))
    for view in ["front", "left"]:
        front = view == "front"
        q = data["front" if front else "side"]
        px = weighted(pf if front else ps)[:, :2]
        xy = q[:, 9:11].copy()
        w = q[:, 0] ** 1.5
        if not front:
            px[X[:, 0] < 0] = px[mirror[X[:, 0] < 0]]
            xy[:, 0] += src.shape[1] // 2
            w[roots[:, 6] == 1] = 0
        render = cv2.imread("preview-" + view + ".png", 0).astype(float)
        seen = map_coordinates(gaussian_filter(render, 1.45), px.T[::-1], order=1)
        target = map_coordinates(gaussian_filter(src, 0.95), xy.T[::-1], order=1)
        skin = (q[:, 2] < 0.07) & (q[:, 0] > 0.42) & (target > 100) & (seen > 90)
        gain = (
            np.clip(np.median(seen[skin] / target[skin]), 0.91, 1.1)
            if skin.sum() > 100
            else 1
        )
        errors += w * np.log((seen + 12) / (12 + gain * target)) * q[:, 2]
        weight += w
    return X, errors / np.maximum(0.01, weight), np.clip(weight * 3, 0, 1)


def visibility(skin, field, reference):
    """Integrate nearby strand footprints in 3D so UV neighbors cannot bleed."""
    X, error, confidence = reference
    tree = cKDTree(field[:, :3])
    root_tree = cKDTree(X)
    result = np.ones(len(skin))
    for offset in range(0, len(skin), 8192):
        part = skin[offset : offset + 8192]
        # Bound the cost of dense overlaps. A missing neighbor has zero weight.
        d, k = tree.query(part, k=72, workers=3, distance_upper_bound=6)
        k = np.minimum(k, len(field) - 1)
        var = field[k, 3] ** 2
        tau = np.sum(
            np.exp(-0.5 * d * d / var) * field[k, 4] / (2 * np.pi * var), axis=1
        )
        d, k = root_tree.query(part, k=list(range(1, min(32, len(X)) + 1)), workers=3)
        w = np.exp(-0.5 * (d / 1.04) ** 2) * confidence[k]
        gap = (w * error[k]).sum(1) / np.maximum(1.2, w.sum(1))
        # A mild base contribution. Increase only where the groom renders too light.
        gain = 0.54 + 6.3 * np.clip((gap - 0.006) / 0.29, 0, 1)
        result[offset : offset + len(part)] = np.exp(-tau * gain)
    return result


def bake():
    from geo import a, m

    chart, valid = atlas(json.loads(Path("chart.json").read_bytes()), a, 1536)
    field = np.vstack(list(samples(json.loads(Path("hair.json").read_bytes()))))
    xyz = chart[:, :, :3]
    take = valid & np.all(
        (xyz > field[:, :3].min(0) - 6) & (xyz < field[:, :3].max(0) + 6), axis=2
    )
    alpha = np.ones(valid.shape)
    alpha[take] = visibility(xyz[take], field, residual())
    x, y, z = xyz.transpose(2, 0, 1)
    upper = a[m["upper"]] * 1000
    edge = np.interp(abs(x), upper[:, 0], upper[:, 1])
    lip = (abs(x) <= upper[:, 0].max()) & (y > edge - 14) & (z > upper[:, 2].min() - 5)
    alpha[lip] = 1 - (1 - alpha[lip]) * np.clip((y[lip] - edge[lip] + 0.2) / 1.1, 0, 1)
    nearest = distance_transform_edt(
        ~valid, return_indices=True, return_distances=False
    )
    for name, image in [
        ("hair-visibility", alpha),
        ("face-occlusion", chart[:, :, 3] * alpha),
    ]:
        if not np.isfinite(image).all() or not cv2.imwrite(
            name + ".png",
            np.rint(np.clip(image[tuple(nearest)], 0, 1) * 255).astype("uint8"),
        ):
            raise ValueError("Invalid shadow map: " + name)


if __name__ == "__main__":
    bake()
