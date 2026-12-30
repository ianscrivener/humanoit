import csv
import json
from itertools import product
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import gaussian_filter as g
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree

out = Path("maps")
out.mkdir(exist_ok=True)
img = cv2.imread("input.png", 0).astype("float32")
vote = cv2.imread("votes.png", 0) / 255.0
if img.shape != vote.shape:
    raise ValueError("Mask and photo dimensions must match.")
lip = cv2.imread("lip.png", 0) > 0


def sample(arr, y, x):
    return map_coordinates(arr, [y, x], order=1, mode="nearest")


def analyze(name, I, V, L, x0, y0):
    mask = (V > 0.49) & ~(cv2.dilate(L.astype("uint8"), np.ones((5, 5), np.uint8)) > 0)
    # Exclude the silhouette from line tracing to avoid mistaking a face edge for hair.
    interior = cv2.distanceTransform(mask.astype("uint8"), cv2.DIST_L2, 5) > 2.5
    if interior.sum() < 25:
        raise ValueError("Insufficient beard mask in " + name)
    # Narrow oriented dark-line filters. Balance positive and negative weights.
    y, x = np.mgrid[-7:8, -7:8]
    angles = np.linspace(0, np.pi, 24, endpoint=False)
    stack = []
    for a in angles:
        u = x * np.cos(a) + y * np.sin(a)
        v = y * np.cos(a) - x * np.sin(a)
        kernel = np.exp(-0.5 * (u / 1.65) ** 2) * (
            np.exp(-0.5 * ((abs(v) - 1.65) / 0.58) ** 2)
            - np.exp(-0.5 * (v / 0.53) ** 2) * 2
        )
        k = np.maximum(kernel, 0)
        q = np.maximum(-kernel, 0)
        stack.append(cv2.filter2D(I, -1, k / k.sum() - q / q.sum()))
    stack = np.stack(stack)
    a = angles[stack.argmax(0)]
    s = stack.max(0)
    # Keep dark line centers only. Reject one-sided step edges.
    y, x = np.indices(a.shape)
    nx = -np.sin(a)
    ny = np.cos(a)
    plus = sample(s, y + ny, x + nx)
    minus = sample(s, y - ny, x - nx)
    m = interior & (s >= plus) & (s > minus) & (s > 3.0)
    inds = np.where(m)
    r, c = inds
    offset = np.clip(
        0.5 * (plus[m] - minus[m]) / (2 * s[m] - plus[m] - minus[m] + 1e-6), -0.5, 0.5
    )
    b = a[m]
    r = r + offset * ny[m]
    c = c + offset * nx[m]
    # Profile along the normal, with mild smoothing along the tangent.
    d = np.arange(-3, 3.001, 0.125)[None, :]
    profile = sum(
        w
        * sample(
            I,
            r[:, None] + d * np.cos(b[:, None]) + t * np.sin(b[:, None]),
            c[:, None] - d * np.sin(b[:, None]) + t * np.cos(b[:, None]),
        )
        for w, t in [(0.25, -0.75), (0.5, 0), (0.25, 0.75)]
    )
    center = profile[:, 24]
    left = profile[:, :23].max(1) - center
    right = profile[:, 26:].max(1) - center
    prominence = np.minimum(left, right)
    half = center + 0.5 * prominence

    def crossing(p):
        j = (p >= half[:, None]).argmax(1)
        i = np.arange(len(j))
        prev = p[i, np.maximum(0, j - 1)]
        return (
            j - 1 + np.clip((half - prev) / np.maximum(p[i, j] - prev, 1e-5), 0, 1)
        ) * 0.125

    widths = crossing(profile[:, 24:]) + crossing(profile[:, 24::-1])
    good = (
        (prominence >= 6)
        & (widths > 0.6)
        & (widths < 4.0)
        & (prominence > np.maximum(left, right) * 0.2)
    )
    ids = np.where(good)[0]
    pos = np.stack([c, r], axis=1)
    tangent = np.stack([np.cos(b), np.sin(b)], axis=1)
    # Greedy two-ended ridge linking. No branches, no linking across gaps > 2.25 pixels.
    edges = []
    for i, j in cKDTree(pos[ids]).query_pairs(2.25):
        i, j = ids[i], ids[j]
        delta = pos[j] - pos[i]
        dist = np.linalg.norm(delta)
        if dist < 0.45:
            continue
        u = delta / dist
        ci = tangent[i] @ u
        cj = tangent[j] @ u
        if min(abs(ci), abs(cj)) < 0.74 or abs(tangent[i] @ tangent[j]) < 0.79:
            continue
        edges.append(
            (dist + 2 * (2 - abs(ci) - abs(cj)), i, j, int(ci > 0), int(cj < 0))
        )
    adj = np.full((len(b), 2), -1)
    for _, i, j, si, sj in sorted(edges):
        if adj[i, si] < 0 and adj[j, sj] < 0:
            adj[i, si] = j
            adj[j, sj] = i
    paths = []
    visited = set()
    for i in np.where((adj >= 0).sum(1) == 1)[0]:
        if i in visited:
            continue
        p = []
        while i >= 0 and i not in visited:
            visited.add(i)
            p.append(i)
            i = next((j for j in adj[i] if j >= 0 and j not in visited), -1)
        pts = pos[p]
        length = np.linalg.norm(np.diff(pts, axis=0), axis=1).sum()
        if length >= 2 and np.linalg.norm(pts[0] - pts[-1]) > 0.72 * length:
            paths.append((np.array(p), length))

    def valid(length, contrast):
        return [
            (p, l)
            for p, l in paths
            if l >= length and np.median(prominence[p]) >= contrast
        ]

    tracks = valid(4, 12)
    stats = dict(
        view=name,
        traces=len(tracks),
        sensitivity={
            f"length_{l}_contrast_{k}": len(valid(l, k))
            for l, k in product([3, 4, 5], [10, 12, 14])
        },
    )

    # Footprints and orientation from dark ridge evidence. Double-angle pooling is invariant to a 180-degree flip.
    def splat(indices, values):
        arr = np.zeros_like(I)
        np.add.at(arr, (inds[0][indices], inds[1][indices]), values)
        return arr

    wt = np.minimum(prominence[good], 32) ** 0.7
    w = splat(good, wt)
    xx = splat(good, wt * np.cos(2 * b[good]))
    yy = splat(good, wt * np.sin(2 * b[good]))
    xx = g(xx, 3.2)
    yy = g(yy, 3.2)
    alpha = 0.5 * np.arctan2(yy, xx) % np.pi
    coherence = np.hypot(xx, yy) / (g(w, 3.2) + 1.0e-5)
    conf = coherence * np.minimum(g(w, 3.2) / 0.65, 1) * mask
    # Positive y convention is only a grooming guess.
    flow = interior & (conf > 0.22)
    # Local sign inference. Smoothly propagate votes from steeper hair axes into horizontal regions.
    dx, dy = np.cos(alpha), np.sin(alpha)
    sign = np.ones_like(dx)
    for _ in range(14):
        amp = flow * conf
        support = dx * g(amp * sign * dx, 4) + dy * g(amp * sign * dy, 4)
        sign = np.where(support + 0.32 * dy**3 < 0, -1, 1)
    # Red-channel attenuation relative to the brighter skin in the detected region.
    # No physical units. Local pigment and shadows are confounded.
    red = cv2.imread("input.png")[y0 : y0 + I.shape[0], x0 : x0 + I.shape[1], 2].astype(
        float
    )
    light = np.percentile(red[interior], 95)
    dark = np.percentile(red[interior], 5)
    if light - dark < 3:
        raise ValueError("Too little beard contrast in " + name)
    shade = np.clip(((light - red) / (light - dark) - 0.10) / 0.9, 0, 1)
    coverage = (
        g(shade * mask, 2.15) / np.maximum(1e-6, g(mask.astype(float), 2.15)) * mask
    )

    data = {
        "mask": mask,
        "votes": V,
        "flow_valid": flow,
        "axis_cos2": np.cos(2 * alpha) * flow,
        "axis_sin2": np.sin(2 * alpha) * flow,
        "guess_dx": sign * dx * flow,
        "guess_dy": sign * dy * flow,
        "relative_darkness": coverage,
        "coherence_score": conf,
    }
    density = np.zeros_like(I)
    lengths = []
    sizes = []
    centers = []
    qualified = []
    with open(out / (name + "_traces.csv"), "w") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "trace",
                "point",
                "x_source_px",
                "y_source_px",
                "apparent_fwhm_px",
                "prominence",
                "length_px",
            ]
        )
        for k, (p, l) in enumerate(tracks):
            wi = widths[p]
            sizes.append(np.median(wi))
            lengths.append(l)
            centers.append(pos[p].mean(0))
            for j, i in enumerate(p):
                writer.writerow(
                    [
                        k + 1,
                        j,
                        *np.round(
                            [c[i] + x0, r[i] + y0, widths[i], prominence[i], l], 3
                        ),
                    ]
                )
            if (
                np.median(prominence[p]) >= 16
                and np.std(wi) < 0.52
                and (
                    np.minimum(left[p], right[p]) / np.maximum(left[p], right[p]) > 0.42
                ).mean()
                > 0.6
            ):
                qualified.append(k)
    if not tracks:
        raise ValueError("No visible traces in " + name + ". Use a sharper reference.")
    centers = np.array(centers)
    sizes = np.array(sizes)
    qualified = np.array(qualified, dtype=int)

    def smooth(points, weights, sig):
        arr = np.zeros_like(I)
        ix, iy = points.round().astype(int).T
        np.add.at(arr, (iy, ix), weights)
        return g(arr, sig)

    density = smooth(centers, 1, 6) * 100
    mass = smooth(centers[qualified], 1, 7)
    width = smooth(centers[qualified], sizes[qualified], 7) / np.maximum(mass, 1e-10)
    data["traces_per_100px2"] = density * mask
    data["apparent_width_px"] = np.where((mass > 0.0035) & mask, width, np.nan)
    data["origin_xy"] = np.array([x0, y0])
    data["trace_centers_xy"] = centers
    data["trace_widths_px"] = sizes
    data["width_filter_indices"] = qualified
    stats.update(
        reliable_profiles=len(qualified),
        apparent_width_quartiles_px=np.percentile(sizes[qualified], [25, 50, 75])
        .round(3)
        .tolist()
        if len(qualified)
        else [],
        median_trace_length=float(np.median(lengths)),
        mask_pixels=int(mask.sum()),
        valid_flow_pixels=int(flow.sum()),
    )
    np.savez_compressed(out / (name + ".npz"), **data)
    print(stats, flush=True)
    return stats


summary = []
for i, name in enumerate(["front", "profile"]):
    a, b = img.shape[1] * i // 2, img.shape[1] * (i + 1) // 2
    y, x = np.where(vote[:, a:b] > 0.49)
    x += a
    if not len(x):
        raise ValueError("No beard mask for " + name)
    x0, y0 = max(a, x.min() - 12), max(0, y.min() - 12)
    sl = np.s_[y0 : y.max() + 13, x0 : min(b, x.max() + 13)]
    summary.append(analyze(name, img[sl], vote[sl], lip[sl], int(x0), int(y0)))
(out / "metrics.json").write_text(json.dumps(summary, indent=2))
