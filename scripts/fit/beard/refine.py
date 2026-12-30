import json
import sys

import numpy as np
from scipy.spatial.distance import cdist

from lipmeasure import data, measure, target

start, out = sys.argv[1:3]
look = json.load(open(start + ".json"))
ids, delta, cent, angles, err, valid = measure(start, False)
pos = data["X"][ids]
axis = (target[ids] - angles + 90) % 180 - 90
for side, g in enumerate(look["faceGroomPhoto"]["mustache"]):
    sign = 2 * side - 1
    grid = np.array(g).reshape(-1, 3)
    xy = np.array(
        [
            [sign * x, y]
            for y in np.linspace(-61, -43, 5)
            for x in np.linspace(0, 28, 11)
        ]
    )
    weight = (
        np.exp(-0.5 * cdist(xy / [2.85, 2.9], pos[:, :2] / [2.85, 2.9]) ** 2)
        * valid[None, :]
        * (pos[:, 0] * sign > 0)
    )
    residual = (weight @ np.clip(axis, -24, 24)) / (weight.sum(1) + 3)
    alpha = np.arctan2(grid[:, 1], -grid[:, 2]) + np.radians(residual) * sign * 1.16
    mag = np.minimum(91, np.linalg.norm(grid[:, 1:], axis=1))
    grid[:, 1:] = np.rint(np.c_[np.sin(alpha), -np.cos(alpha)] * mag[:, None]).astype(
        int
    )
    look["faceGroomPhoto"]["mustache"][side] = grid.ravel().tolist()
json.dump(look, open(out + ".json", "w"))
