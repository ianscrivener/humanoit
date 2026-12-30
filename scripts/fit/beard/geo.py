import json

import numpy as np

m = json.load(open("stock.json"))
p = np.array(m["positions"]).reshape(-1, 3)
a = np.array(m["anchor"]).reshape(-1, 3)
tri = np.array(m["triangles"]).reshape(-1, 3)
tri = tri[(tri < 24049).all(1)]
roots = np.array(m["roots"])
idx = roots[:, 1:4].astype(int)
bary = np.c_[1 - roots[:, 4:6].sum(1), roots[:, 4:6]]


def screen(v, angle):
    cam = json.load(open("clean-" + angle + ".json"))
    mat = np.array(cam["matrix"]).reshape(4, 4).T
    t = v @ mat[:, :3].T + mat[:, 3]
    return np.c_[
        (t[:, :2] / t[:, 3, None] * [1, -1] + 1) * cam["n"] / 2, t[:, 3] * 1000
    ]


def weighted(v):
    return (v[idx] * bary[:, :, None]).sum(1)


pf, ps = [screen(p, k) for k in ["front", "left"]]
M = np.load("frontmarks.npz")
S = np.load("leftmarks.npz")
