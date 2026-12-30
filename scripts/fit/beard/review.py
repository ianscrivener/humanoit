"""Check reopened root identities and render a private, matched camera audit."""

import json
from pathlib import Path

import cv2
import matplotlib
import numpy as np

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from geo import p, roots, screen, weighted

owner = np.load("ownership.npz")
sources = owner["owner"]
data = np.load("projected.npz")
expected = roots[roots[:, 8] < 2 * owner["probability"], 0].astype(int)


def ids(filename):
    return np.sort(
        np.concatenate(
            [layer["ids"] for layer in json.loads(Path(filename).read_text())]
        )
    )


actual = ids("reopened-hair.json")
if not np.array_equal(ids("hair.json"), actual):
    raise ValueError("Facial root IDs changed when the trial was reopened.")
selected = np.isin(roots[:, 0], actual)
bare = ((sources == 1) & ~owner["front_mask"]) | (
    (sources >= 2) & ~owner["profile_mask"]
)
if (selected & bare).any():
    raise ValueError("A selected root violates the visible skin mask.")
conflict = (
    owner["front_visible"]
    & owner["profile_visible"]
    & (owner["front_cosine"] > 0.42)
    & (owner["profile_cosine"] > 0.42)
    & (np.abs(data["front"][:, 1] - data["side"][:, 1]) > 0.35)
)
report = {
    "roots": int(actual.size),
    "bare_sites": int(bare.sum()),
    "roots_on_bare_skin": int((selected & bare).sum()),
    "by_source": {
        k: int(((sources == i) & selected).sum())
        for i, k in enumerate(["inferred", "front", "profile", "mirror"])
    },
    "conflicting_sites": int(conflict.sum()),
    "changed_from_prediction": len(np.setxor1d(expected, actual)),
}
print(report)
Path("root-metrics.json").write_text(json.dumps(report, indent=2))
if report["changed_from_prediction"]:
    raise ValueError(
        "Resolved roots differ from the editor. Check cut settings and cached editor version."
    )
colors = np.array(["#91abff", "#55ebcd", "#ffb95c", "#fa84b6"])
fig, axes = plt.subplots(2, 4, figsize=(16, 8.6), facecolor="#10171e")
fig.subplots_adjust(
    left=0.013, right=0.987, top=0.90, bottom=0.064, wspace=0.035, hspace=0.05
)
for i, (cam, tile) in enumerate(
    zip(["front", "left"], np.hsplit(cv2.imread("input.png")[:, :, ::-1], 2))
):
    row = axes[i]
    row[0].imshow(tile)
    xy = screen(weighted(p), cam)[:, :2]
    visible = owner["front_visible" if i == 0 else "profile_visible"]
    for j in range(1, 4):
        image = cv2.imread(("recheck-" if j == 3 else "clean-") + cam + ".png")[
            :, :, ::-1
        ]
        row[j].imshow(image)
        if j == 1:
            take = visible & selected
            row[j].scatter(*xy[take].T, c=colors[sources[take]], s=1.6, lw=0)
        if j == 2:
            row[j].scatter(*xy[visible & conflict].T, c="#ff634e", s=2, lw=0)
        x = 640 if i == 0 else 510
        row[j].set(xlim=(x - 385, x + 385), ylim=(1110, 340))
    for ax in row:
        ax.set_axis_off()
for ax, label in zip(
    axes[0], ["Reference", "Selected roots", "Views disagree", "Reopened trial"]
):
    ax.set_title(label, color="white", weight="bold", size=15, pad=9)
for j, text in enumerate(["Inferred", "Front", "Profile", "Mirrored profile"]):
    fig.text(0.06 + j * 0.245, 0.024, text, color=colors[j], size=13, weight="bold")
fig.savefig("root-review.png", dpi=135)
