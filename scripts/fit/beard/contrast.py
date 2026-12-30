"""Compensate for lost mustache opacity on the rendered head, within the native brush limits."""

import json
import sys

import cv2
import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

from geo import pf, roots, weighted
from lipmeasure import data


def sample(image, points, sigma):
    return map_coordinates(
        gaussian_filter(image.astype(float), sigma), points.T[::-1], order=1
    )


def boost(look, P, darkness, deficit, mask):
    # Density has a hard 2x ceiling. Compensate thin local coverage only on supported hairs.
    residual = (
        np.clip((deficit - 0.035) * 3.4, 0, 1)
        * np.clip((darkness - 0.35) / 0.40, 0, 1)
        * mask
    )

    budget = json.load(open("settings.json"))["budget"]
    edits = look["faceGroom"]
    for _ in range(8):
        i = np.argmax(residual)
        if residual[i] < 0.16:
            break
        d = np.linalg.norm(P - P[i], axis=1)
        nearby = (d < 3.5) & (mask > 0)
        if not nearby.any():
            break
        w = np.exp(-0.5 * (d[nearby] / 1.9) ** 2)
        delta = np.average(deficit[nearby], weights=w)
        if delta > 0.065:
            for tool, value in [
                ("density", 2.0),
                ("diameter", 1 + min(0.92, delta * 3.6)),
            ]:
                if len(edits) >= budget:
                    break
                edits.append(
                    dict(
                        region="mustache",
                        tool=tool,
                        value=round(value, 4),
                        strength=0.98,
                        softness=0.85,
                        radius=5.6,
                        points=[np.round((P[i] + [0, 1600, 0]) * 0.001, 7).tolist()],
                    )
                )
        residual[d < 4.45] = 0


def correct(name, out):
    look = json.load(open(out + ".json"))
    sel = roots[:, 6] == 1
    f = data["front"][sel]
    px = weighted(pf)[sel, :2]
    gray = cv2.imread(name + "-front.png", 0)
    src = cv2.imread("input.png", 0)
    y = sample(gray, px, 3)
    ref = sample(src, f[:, 9:11], 2)
    # Estimate exposure from nearby upper lip skin, separately for the two images.
    if min(np.percentile(y, 95), np.percentile(ref, 95)) < 1:
        raise ValueError("Invalid upper lip alignment")
    scale = np.percentile(y, 95) / np.percentile(ref, 95)
    deficit = (y - scale * ref) / np.percentile(y, 95)
    boost(look, data["X"][sel], f[:, 1], deficit, (f[:, 2] > 0.62) & (f[:, 0] > 0.15))
    print("total", len(look["faceGroom"]))
    json.dump(look, open(out + ".json", "w"))


if __name__ == "__main__":
    correct(*sys.argv[1:3])
