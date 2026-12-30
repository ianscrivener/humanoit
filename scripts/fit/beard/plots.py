import cv2
import matplotlib
import numpy as np
from matplotlib.colors import LinearSegmentedColormap

matplotlib.use("Agg")
import csv
import json
from pathlib import Path

import matplotlib.patheffects as pe
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
from matplotlib.colors import Normalize

out = Path("maps")
summary = json.loads((out / "metrics.json").read_text())
src = cv2.cvtColor(cv2.imread("input.png"), cv2.COLOR_BGR2RGB)
bg = "#10171e"
fg = "#f5f8f8"
muted = "#bbcad1"
teal = "#68f4da"


def put(x, y, s, n=13, c=fg, b=False, **kw):
    f.text(x, y, s, fontsize=n, color=c, weight="bold" if b else "normal", **kw)


def bar(x, y, cm, lo, hi, ticks):
    ax = f.add_axes([x, y, 0.152, 0.008])
    a = f.colorbar(
        matplotlib.cm.ScalarMappable(norm=Normalize(lo, hi), cmap=cm),
        cax=ax,
        orientation="horizontal",
        ticks=ticks,
    )
    a.outline.set_visible(False)
    a.ax.tick_params(colors=muted, labelsize=10, length=0, pad=4)


f = plt.figure(figsize=(13, 14), dpi=140, facecolor=bg)
put(0.032, 0.952, "Beard detail from two views", 24, fg, True)
put(
    0.033,
    0.922,
    "Automatic detection   /   Each view measured independently at the original resolution",
    12,
    muted,
)
put(0.418, 0.882, "FRONT", 11, teal, True, ha="center")
put(0.796, 0.882, "PROFILE", 11, teal, True, ha="center")
for j, (title, lines) in enumerate(
    [
        (
            "Comb direction",
            [
                "Local hair alignment",
                "over the source photo.",
                "Longer strokes mean",
                "stronger agreement.",
            ],
        ),
        (
            "Visible traces",
            [
                "Each colored line is",
                "one detected segment.",
                "A hair may split into",
                "several segments.",
            ],
        ),
        (
            "Trace density",
            [
                "Detected segments",
                "per 100 square pixels.",
                "Dark areas can also",
                "mean overlapping hair.",
            ],
        ),
        (
            "Apparent width",
            [
                "Line width in pixels.",
                "Dots mark samples.",
                "Gray means too little",
                "evidence to estimate.",
            ],
        ),
    ]
):
    top = 0.86 - 0.211 * j
    put(0.032, top - 0.019, "0" + str(j + 1), 11, teal, True)
    put(0.032, top - 0.046, title, 15, fg, True)
    put(0.032, top - 0.068, "\n".join(lines), 11, muted, linespacing=1.4, va="top")
    if j == 2:
        bar(0.033, top - 0.156, "inferno", 0, 2.4, [0, 1.2, 2.4])
    if j == 3:
        bar(0.033, top - 0.156, "viridis", 1.35, 2.05, [1.35, 1.7, 2.05])
    f.add_artist(
        plt.Line2D(
            [0.032, 0.968],
            [top + 0.009] * 2,
            color="#33414b",
            lw=0.7,
            transform=f.transFigure,
        )
    )
for i, name in enumerate(["front", "profile"]):
    d = np.load(out / (name + ".npz"))
    mask = d["mask"]
    h, w = mask.shape
    ox, oy = d["origin_xy"]
    img = src[oy : oy + h, ox : ox + w]
    traces = {}
    for row in list(csv.reader(open(out / (name + "_traces.csv"))))[1:]:
        k = int(row[0])
        traces.setdefault(k, []).append([float(row[2]) - ox, float(row[3]) - oy])
    cnt = len(traces)
    for j in range(4):
        top = 0.86 - 0.211 * j
        xx = 0.24 + 0.376 * i
        ax = f.add_axes([xx, top - 0.171, 0.355, 0.169])
        ax.axis("off")
        ax.set_facecolor(bg)
        if j < 2:
            ax.imshow(img, interpolation="bicubic")
        else:
            ax.imshow(
                np.where(mask, 1, 0),
                cmap=matplotlib.colors.ListedColormap([bg, "#34414b"]),
                interpolation="nearest",
            )
        if j == 0:
            y, x = np.where(
                d["flow_valid"]
                & (np.indices(mask.shape)[0] % 7 == 3)
                & (np.indices(mask.shape)[1] % 7 == 3)
            )
            ctr = np.stack([x, y], 1)
            vec = np.stack([d["guess_dx"][y, x], d["guess_dy"][y, x]], 1) * (
                1.1 + 2.3 * d["coherence_score"][y, x, None]
            )
            ln = LineCollection(
                np.stack([ctr - vec, ctr + vec], 1),
                colors=teal,
                linewidths=1.15,
                capstyle="round",
            )
            ln.set_path_effects(
                [
                    pe.Stroke(linewidth=2.15, foreground="#001217", alpha=0.8),
                    pe.Normal(),
                ]
            )
            ax.add_collection(ln)
            cap = "Axis only   /   Root and tip unresolved"
        elif j == 1:
            ln = LineCollection(
                list(traces.values()),
                colors=["#8afbee", "#ffdc64", "#f7a9f2", "#9dd3ff"],
                linewidths=1.0,
            )
            ln.set_path_effects(
                [pe.Stroke(linewidth=1.7, foreground="#102026", alpha=0.6), pe.Normal()]
            )
            ax.add_collection(ln)
            cap = f"{cnt} traces"
        elif j == 2:
            ax.imshow(
                np.ma.masked_where(~mask, d["traces_per_100px2"]),
                vmin=0,
                vmax=2.4,
                cmap="inferno",
            )
            cap = "Smoothed trace centers"
        else:
            ids = d["width_filter_indices"]
            pts = d["trace_centers_xy"][ids]
            ax.imshow(
                d["apparent_width_px"],
                cmap="viridis",
                vmin=1.35,
                vmax=2.05,
                interpolation="none",
            )
            ax.scatter(*pts.T, s=5, c="white", linewidths=0.35, edgecolors="#222")
            cap = (
                f"Median  {summary[i]['apparent_width_quartiles_px'][1]:.2f} px   /   {len(ids)} samples"
                if len(ids)
                else "No reliable width measurements"
            )
        ax.set_xlim(-0.5, w - 0.5)
        ax.set_ylim(h - 0.5, -0.5)
        put(xx + 0.177, top - 0.187, cap, 10.5, muted, ha="center")
put(
    0.032,
    0.016,
    "These measurements describe the photograph. They do not determine follicle counts or physical hair diameter.",
    11,
    fg,
)
f.savefig("beard-maps.png", facecolor=bg)
plt.close(f)

f = plt.figure(figsize=(12, 8.45), dpi=140, facecolor=bg)

put(0.035, 0.936, "Inferred combing field", 21, fg, True)
put(
    0.035,
    0.895,
    "The photo gives the tilt. A downward growth assumption and neighboring hairs set the arrowheads.",
    12,
    muted,
)
put(0.035, 0.433, "Visible beard coverage", 18, fg, True)
put(
    0.035,
    0.394,
    "Brighter areas show stronger darkening relative to skin. Shadows and hair color also affect this map.",
    12,
    muted,
)
cmap = LinearSegmentedColormap.from_list(
    "ink", ["#202d38", "#18505c", "#219085", "#6bdcc1", "#edffdc"]
)
for i, name in enumerate(["front", "profile"]):
    d = np.load(out / (name + ".npz"))
    m = d["mask"]
    h, w = m.shape
    ox, oy = d["origin_xy"]
    root = out / name
    root.mkdir(exist_ok=True)

    def write(key, z):
        if not cv2.imwrite(
            str(root / (key + ".png")),
            np.uint16(np.clip(np.nan_to_num(z), 0, 1) * 65535 + 0.5),
        ):
            raise IOError("Cannot write " + key)

    write("mask", m)
    write("coherence", d["coherence_score"])
    write("coverage", d["relative_darkness"])
    write("width_px_div4", d["apparent_width_px"] / 4)
    write("traces_per100px2_div4", d["traces_per_100px2"] / 4)
    write(
        "comb",
        np.dstack(
            [d["flow_valid"], 0.5 + 0.5 * d["guess_dy"], 0.5 + 0.5 * d["guess_dx"]]
        ),
    )
    write(
        "axis",
        np.dstack(
            [d["flow_valid"], 0.5 + 0.5 * d["axis_sin2"], 0.5 + 0.5 * d["axis_cos2"]]
        ),
    )
    for j in range(2):
        ax = f.add_axes([[0.03, 0.56][i], [0.53, 0.04][j], [0.51, 0.41][i], 0.33])
        ax.axis("off")
        if j == 0:
            ax.imshow(src[oy : oy + h, ox : ox + w], interpolation="bicubic")
            yy, xx = np.indices(m.shape)
            y, x = np.where(d["flow_valid"] & (yy % 9 == 4) & (xx % 9 == 4))
            vx = d["guess_dx"][y, x]
            vy = d["guess_dy"][y, x]
            ax.quiver(
                x,
                y,
                vx,
                vy,
                color=teal,
                edgecolors="#09272b",
                linewidths=0.42,
                units="xy",
                scale_units="xy",
                angles="xy",
                scale=1 / 8.1,
                pivot="middle",
                width=1.15,
                headwidth=3,
                headlength=3.15,
                headaxislength=2.7,
            )
            put([0.285, 0.765][i], 0.493, name.upper(), 10, teal, True, ha="center")
        else:
            ax.imshow(
                np.ma.masked_where(~m, d["relative_darkness"]),
                vmin=0,
                vmax=1,
                cmap=cmap,
            )
        ax.set_xlim(-0.5, w - 0.5)
        ax.set_ylim(h - 0.5, -0.5)
f.savefig("beard-flow.png", facecolor=bg)
