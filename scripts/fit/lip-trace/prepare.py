"""Trace a centered, closed mouth in a private working directory."""

import json
from pathlib import Path

import cv2 as cv
import numpy as np
from scipy.ndimage import (
    gaussian_filter as blur,
)
from scipy.ndimage import (
    gaussian_filter1d as b1,
)
from scipy.ndimage import (
    label,
    map_coordinates,
)


def photo(image):
    R, G, B = image.transpose(2, 0, 1)
    L = (R + G + B) / 3
    V = (R + B - 2 * G) / (R + 35)
    u = cv.cvtColor(np.float32(image / 255), cv.COLOR_RGB2Lab)[:, :, 1]
    Y = np.arange(len(L))[:, None]
    return L, V, u, Y


def path(cost, penalty=0.7, r=3):
    n, h = cost.shape
    a = cost[0].copy()
    prev = np.zeros((n, h), int)
    offs = np.arange(-r, r + 1)
    base = np.arange(h)
    xx = (base[None, :] + offs[:, None]).clip(0, h - 1)
    for i in range(1, n):
        b = a[xx] + penalty * offs[:, None] ** 2
        prev[i] = xx[b.argmin(0), base]
        a = cost[i] + b.min(0)
    out = np.empty(n, int)
    out[-1] = a.argmin()
    for i in range(n - 1, 0, -1):
        out[i - 1] = prev[i, out[i]]
    return out


def trace(image):
    L, V, u, Y = photo(image)
    # Locate the uninterrupted dark and red mouth seam in the central strip.
    h, w = L.shape
    M = blur(L, 4)
    C = blur(V, 6)
    X0 = np.arange(w)
    valley = blur(L, (19, 7)) - M
    score = valley * 0.95 + np.minimum(C, 0.29) * 100 - 0.002 * (Y - h * 0.5) ** 2
    yc = score.argmax(0)
    hi = b1(score[yc, X0], 5)
    lab, _ = label(hi > 30)
    ii = np.where(lab == lab[w // 2])[0]
    if not lab[w // 2] or len(ii) < w // 6:
        raise ValueError("Missing central mouth seam")
    edgeLen = int(0.13 * len(ii))
    tone = M[yc[ii], ii]
    x0 = ii[tone[:edgeLen].argmin()]
    x1 = ii[-edgeLen + tone[-edgeLen:].argmin()]
    xs = np.arange(x0, x1 + 1)
    mid = int(np.median(yc[xs]))
    s = b1(path((-score[mid - 50 : mid + 50, xs]).T, 0.85).astype(float) + mid - 50, 5)
    # Color gradient normal to the seam, with local neutral skin as a reference.
    dist = np.arange(205)
    wid = x1 - x0
    xn = np.linspace(-1, 1, len(xs))
    U = blur(u, 7)

    def edge(sign):
        iy = np.rint(s[:, None] + sign * dist).astype(int)
        c = C[iy, xs[:, None]]
        r = U[iy, xs[:, None]]
        offset = (c[:, -45:].mean(1) + 0.08) * 0.5
        relative = (c - offset[:, None]) / 0.13 + (r - r[:, -45:].mean(1)[:, None]) / 12
        f = relative * 0.5
        transition = np.cumsum(np.clip(f - 0.54, -0.65, 0.55), axis=1)
        grad = -b1(f, 10, axis=1, order=1)
        center = (
            wid
            * (0.144 if sign < 0 else 0.205)
            * (1 - np.abs(xn) ** (1.26 if sign < 0 else 1.85))
        )
        score = (
            transition * 0.25
            + np.clip(grad * 125, -6, 6)
            - ((dist - center[:, None]) / 35) ** 2
        )
        score[:, 0] -= 0.01
        score[[0, -1], 1:] = -1e5
        off = b1(path(-score, 1.45).astype(float), 8)
        off = np.minimum(off, 1.3 * np.minimum(xs - x0, x1 - xs))
        return s + sign * off

    return np.array([xs, edge(-1), s, edge(1)])


def curves(lines, D):
    xx, top, avg, base = lines
    h, w = D.shape
    # continuous surface valley near horizontal center, normalized contrast in depth
    gap = blur(D, (24, 6)) - blur(D, (3, 4))
    u = np.arange(w // 6, 5 * w // 6)
    val = gap[round(h * 0.42) : round(h * 0.57), u]
    ys = round(h * 0.42) + path(-val.T, 0.5)
    strength = b1(gap[ys, u], 6)
    # commissure at outermost strong fall into seam
    threshold = 0.5 * np.median(strength[len(u) // 3 : 2 * len(u) // 3])
    ends = np.where(strength > threshold)[0]
    if threshold <= 0 or len(ends) < 2:
        raise ValueError("Missing 3D seam")
    dr = np.gradient(b1(strength, 8))

    def peak(i):
        return u[max(0, i - 28) + np.argmax(abs(dr[max(0, i - 28) : i + 29]))]

    x0 = peak(ends[0])
    x1 = peak(ends[-1])
    if x1 - x0 < w // 6:
        raise ValueError("Check patch orientation and corner visibility")
    xs = np.arange(x0, x1 + 1)
    # fine contact curve at depth minimum, in a search band around the groove
    dy = np.arange(-10, 11)
    valley = ys[xs - u[0]]
    pts = blur(D, (1.3, 1.5))[valley[:, None] + dy, xs[:, None]]
    seam = b1((valley + dy[np.argmin(pts + 0.037 * dy**2, axis=1)]).astype(float), 2.5)
    # Map color edge distances by relative position along mouth; no per-view edits
    scale = (x1 - x0) / np.ptp(xx)
    q = xx[0] + (xs - x0) / scale

    def prior(edge):
        return np.interp(q, xx, edge - avg) * scale

    # Surface turning angle of the vertical sections.
    z = blur(D, (9, 7))
    turn = -np.gradient(np.arctan(np.gradient(z, axis=0)), axis=0)
    taper = np.minimum(np.minimum(xs - x0, x1 - xs) * 1.1, 1e4)

    def bound(edge, sign):
        init = seam + prior(edge)
        rel = sign * (init - seam)
        steps = np.arange(round(0.34 * (x1 - x0)))
        j = np.rint(seam[:, None] + sign * steps).astype(int)
        curvature = np.clip(turn[j, xs[:, None]] / 0.022, -1, 1.7)
        # Encourage the convex roll nearest the pigment border, never snap to the chin.
        width = np.clip(rel * 0.15, 4, 20)
        cost = ((steps - rel[:, None]) / width[:, None]) ** 2 - 1.05 * curvature
        off = path(cost, 0.6)
        off = b1(off.astype(float), 6)
        return seam + sign * np.minimum(off, taper)

    upper = bound(top, -1)
    lower = bound(base, 1)
    return np.array([xs, upper, seam, lower])


if __name__ == "__main__":
    for output in ["target.json", "grid.json", "fit.npy", "trace.png"]:
        if Path(output).exists():
            raise FileExistsError(output)
    image = cv.imread("front.png")
    depth = np.load("D.npy", allow_pickle=False)
    if (
        image is None
        or image.shape[:2] != (1530, 1360)
        or depth.shape != image.shape[:2]
    ):
        raise ValueError(
            "Expected a centered 1360 by 1530 portrait patch and matching depth frame"
        )
    x, a, s, b = curves(trace(image[:, :, ::-1].astype(float)), depth)
    if not (
        np.all(a <= s) and np.all(s <= b) and a.min() >= 0 and b.max() < len(depth)
    ):
        raise ValueError("Check mouth visibility and trace order")
    ys = [
        (1 - t) * u + t * v for u, v in [(a, s), (s, b)] for t in np.arange(0, 1, 0.05)
    ] + [b]
    grid = map_coordinates(depth, [ys, np.array([x] * len(ys))], order=1)
    if not np.isfinite(grid).all() or np.any(grid <= -9999):
        raise ValueError("Missing depth on the lip surface")
    lines = [np.c_[x, -y, grid[i * 20]].tolist() for i, y in enumerate([a, s, b])]
    np.save("fit.npy", [x, a, s, b])
    Path("target.json").write_text(json.dumps(lines, allow_nan=False))
    Path("grid.json").write_text(json.dumps(grid.tolist(), allow_nan=False))

    # Show the computed contours on the uncut depth surface for review.
    dy, dx = np.gradient(blur(depth, 2.0))
    light = np.clip((1 - 0.5 * dx + 0.8 * dy) / np.sqrt(1 + dx * dx + dy * dy), -1, 1)
    view = cv.cvtColor((125 + 92 * light).astype(np.uint8), cv.COLOR_GRAY2BGR)
    for y, color in [(a, (30, 60, 220)), (s, (30, 190, 250)), (b, (215, 105, 30))]:
        points = np.rint(np.c_[x, y]).astype(np.int32)
        cv.polylines(view, [points], False, color, 2, cv.LINE_AA)
    if not cv.imwrite("trace.png", view):
        raise OSError("Cannot write review overlay")
