import json

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import lsqr
from scipy.spatial import cKDTree


d = np.load("projected.npz")
X = d["X"]
m = d["merged"]
roots = d["roots"]
tot = d["tot"]
normal = d["n"]
config = json.load(open("settings.json"))
look = config["cut"]
if config.get("shadow"):
    # A bounded style estimate for short dark beards. Use the visible mask and
    # relative darkness to choose a fuller cut without planting more roots.
    visible = (roots[:, 6] == 0) & (tot > 0.45)
    if not visible.any():
        raise ValueError("No visible beard surface for the shadow fit")
    coverage, contrast = m[visible, 2].mean(), m[visible, 1].mean()
    fullness = float(np.clip((coverage + contrast - 0.7) / 0.45, 0, 1))
    look.update(
        beardLengthMm=round(3.2 + 1.8 * fullness, 1),
        beardJawLengthMm=round(3.8 + 1.3 * fullness, 1),
        beardDiameterMm=0.081,
        beardVariation=44,
        beardCurl=round(28 + 18 * fullness),
        beardTaper=73,
        mustacheLengthMm=3.25,
        mustacheDiameterMm=0.087,
        mustacheVariation=43,
        mustacheCurl=28,
        mustacheTaper=77,
    )
look["mustacheCenterFill"] = json.load(open("center.json"))
print("Center fill", look["mustacheCenterFill"])
# Reserve both lip trims and up to 16 photometric corrections.
budget = config["budget"]
if budget < 18:
    raise ValueError("Too many existing upper-face strokes to fit a beard.")
scale = min(1, (budget - 18) / 231)
sat = lambda x: np.clip(x, 0, 1)


def unit(x):
    return x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-9)


def smooth(t):
    t = sat(t)
    return t * t * (3 - 2 * t)


def mm(q):
    return np.round((q + [0, 1600, 0]) * 0.001, 7).tolist()


out = {}
strokes = []
for li, (layer, w, h, x1, y0, y1) in enumerate(
    [("beard", 13, 13, 66, -97, -25), ("mustache", 11, 5, 28, -61, -43)]
):
    ids = roots[:, 6] == li
    P = X[ids]
    x, y, z = P.T
    N = normal[ids]
    sign = np.sign(x)
    tree = cKDTree(P)
    cover = roots[ids, 7]
    conf = tot[ids]
    dark, sup, trace, qual, width = m[ids, 1:6].T
    dr = m[ids, 6:9]
    # Opacity combines contrast and visible structure. Use both as relative measurements.
    target = (
        dark**1.08 * 1.96 + 0.27 * sat(trace / 1.4) * sat(qual * 1.8) + 0.03 * sup
    ) * (0.5 + 0.5 * sat(conf / 0.43))

    target = np.minimum(1.99, target / np.maximum(0.68, cover) ** 0.56)
    if not li:
        target *= smooth((y + 122) / 13)
    trust = sat((qual - 0.12) * 1.32) * sat(conf * 2.5) * sup
    # Prefer a locally consistent direction on the neutral surface.
    dr = unit(dr)
    projected = unit(dr[:, :2]) * trust[:, None] * [0.85, 0.85]
    projected[:, 0] *= sign
    if li:
        # Resolve 2D flow from the frontal photo on the lip. Avoid using the distant opposite half of the profile.
        from geo import a as mesh
        from geo import idx, pf
        from lipmeasure import loop
        from lipmeasure import target as ang

        U, V = (mesh[idx[:, k]] - mesh[idx[:, 0]] for k in [1, 2])
        front = d["front"][ids]
        dark, sup, trace, qual, width0 = front[:, 1:6].T
        phi = np.radians(ang[ids])
        tgt = np.stack([np.sin(phi), np.cos(phi)], axis=1)
        J = idx[ids]
        e = pf[J[:, 1], :2] - pf[J[:, 0], :2]
        f = pf[J[:, 2], :2] - pf[J[:, 0], :2]
        cross = lambda p, q: p[:, 0] * q[:, 1] - p[:, 1] * q[:, 0]
        dr = unit(
            (cross(tgt, f)[:, None] * U[ids] + cross(e, tgt)[:, None] * V[ids])
            * np.sign(cross(e, f))[:, None]
        )
        trust = 0.62 + 0.26 * sat(qual * 1.6)
        projected = unit(dr[:, :2]) * trust[:, None]
        projected[:, 0] *= sign
        target = np.clip(
            (
                2.65 * dark**1.02
                + 0.36 * sat(trace / 1.4) * sat(qual * 1.8)
                + 0.075 * sup
            )
            / np.maximum(0.7, cover) ** 0.55,
            0,
            1.95,
        )
    fields = []
    pred = np.zeros((len(P), 3))
    for s in [-1, 1]:
        take = sign == s
        q = np.where(take)[0]
        r = np.arange(len(q))
        u = sat(abs(x[q]) / x1) * (w - 1)
        v = sat((y[q] - y0) / (y1 - y0)) * (h - 1)
        j = np.minimum(w - 2, u.astype(int))
        k = np.minimum(h - 2, v.astype(int))
        cols = []
        weights = []
        for da in range(2):
            for db in range(2):
                cols.extend((k + db) * w + j + da)
                weights.extend((1 - abs(u - j - da)) * (1 - abs(v - k - db)))
        B = coo_matrix((weights, (np.tile(r, 4), cols)), shape=(len(q), w * h)).tocsr()
        W = (0.25 + 0.75 * sat(conf[q] * 2)) * np.sqrt(sat(cover[q] * 2))
        data = np.c_[target[q], projected[q]]
        grid = np.stack(
            [lsqr(B.multiply(W[:, None]), t * W, damp=0.8)[0] for t in data.T], 1
        )
        grid[grid[:, 0] < 0.062, 0] = 0
        grid = np.clip(np.round(grid * 100), [0, -100, -100], [200, 100, 100]).astype(
            int
        )
        pred[take] = B @ grid * 0.01
        fields.append(grid.ravel().tolist())
    if config.get("shadow"):
        # Reduce the influence of low-confidence directions without changing density.
        for side in fields:
            grid = np.array(side).reshape(-1, 3)
            mag = np.maximum(0.01, np.linalg.norm(grid[:, 1:], axis=1) * 0.01)
            limit = 0.68 + 0.22 * (mag - 0.75) if li else 0.84 * mag
            grid[:, 1:] = np.rint(grid[:, 1:] * np.minimum(1, limit / mag)[:, None])
            side[:] = grid.ravel().tolist()
    out[layer] = fields

    def pick(score, lim, rad, cut, func):
        score = score.copy()
        for _ in range(int(lim * scale)):
            i = score.argmax()
            if score[i] < cut:
                return
            q = np.array(tree.query_ball_point(P[i], rad))
            dist = np.linalg.norm(P[q] - P[i], axis=1) / rad
            w = (1 - dist**2) ** 2
            func(i, q, w)
            score[q] *= smooth((dist - 0.52) / 0.46)

    def scalar(tool, values, score, lim, rad, cut, strength):
        def gen(i, q, w):
            weight = w * (0.25 + sat(conf[q] * 2))
            if tool == "diameter":
                weight *= width[q] > 0
            if weight.sum() == 0:
                return
            val = np.average(values[q], weights=weight)
            strokes.append(
                dict(
                    tool=tool,
                    region=layer,
                    radius=rad,
                    strength=strength,
                    softness=0.8,
                    value=round(float(val), 4),
                    points=[mm(P[i])],
                )
            )

        pick(score, lim, rad, cut, gen)

    # Spend the remaining 3D brush budget where the 2D groom chart misses the projected field.
    scalar(
        "density",
        target,
        abs(pred[:, 0] - target) * sat(cover * 2.2),
        60 if not li else 9,
        9 if not li else 4,
        0.17,
        0.88,
    )
    scalar(
        "diameter",
        np.clip(1 + 0.75 * (width / 1.64 - 1), 0.8, 1.22),
        abs(width - 1.64) * (width > 0) * sat(cover * 2),
        32 if not li else 4,
        8 if not li else 4,
        0.045,
        0.92,
    )
    scalar(
        "length",
        np.clip(0.78 + 0.42 * dark, 0.76, 1.2)
        if not li
        else np.clip(0.84 + 0.32 * dark, 0.85, 1.13),
        abs(dark - 0.52) * sat(target * 4) * sat(cover * 2),
        44 if not li else 6,
        13 if not li else 6,
        0.115,
        0.87,
    )

    def comb(i, q, w):
        weight = w * trust[q]
        v = (weight[:, None] * dr[q]).sum(0) / max(weight.sum(), 1.0e-9)
        if np.linalg.norm(v) < 0.25:
            return
        v /= np.linalg.norm(v)
        strokes.append(
            dict(
                tool="comb",
                region=layer,
                radius=10,
                strength=round(0.8 * float(trust[i]), 3),
                softness=0.83,
                points=[mm(P[i] - 1.8 * v), mm(P[i] + 1.8 * v)],
            )
        )

    if not li:
        pick(
            trust * sat(cover * 2) * sat(target * 4) * (0.5 + abs(dr[:, 2])),
            76,
            10,
            0.18,
            comb,
        )
    if li:
        # A soft trim follows the actual template's vermilion border and moves with the sculpt.
        for radius, value, soft in [(6, 0.43, 0.73), (3.7, 0.15, 0.8)]:
            strokes.append(
                dict(
                    tool="length",
                    region=layer,
                    radius=radius,
                    strength=1,
                    softness=soft,
                    value=value,
                    points=np.round(mesh[loop], 7).tolist(),
                )
            )
    print(
        layer,
        len(strokes),
        np.percentile(target, [0, 25, 50, 75, 95, 100]),
        np.percentile(pred[:, 0], [0, 25, 50, 75, 95, 100]),
    )
assert len(strokes) <= budget
look.update(faceGroomPhoto=out, faceGroom=strokes)
from collections import Counter

print(Counter(s["tool"] for s in strokes))
json.dump(look, open("data.json", "w"))
