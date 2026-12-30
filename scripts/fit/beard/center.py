"""Estimate center coverage on the photo, before the native root mask clips it."""

import numpy as np


def center_fill(maps, landmarks):
    nose, lip = landmarks[[2, 0]] - maps["origin_xy"]
    gap = lip[1] - nose[1]
    width = abs(landmarks[291, 0] - landmarks[61, 0])
    if gap < 4 or width < 12:
        raise ValueError(
            "Cannot resolve the upper lip. Check front photo scale and pose."
        )
    y, x = np.indices(maps["mask"].shape)
    patch = (
        (abs(x - (nose[0] + lip[0]) / 2) < 0.075 * width)
        & (y > nose[1] + 0.07 * gap)
        & (y < nose[1] + 0.47 * gap)
    )
    if not patch.any():
        return 0
    # Shadows alone cannot add hair. Require mask support and measured ridges.
    dark = np.mean(maps["relative_darkness"][patch] * maps["mask"][patch])
    flow = np.mean(maps["flow_valid"][patch] * maps["coherence_score"][patch])
    return round(
        100
        * float(
            np.clip((dark - 0.40) / 0.32, 0, 1) * np.clip((flow - 0.10) / 0.30, 0, 1)
        )
    )


if __name__ == "__main__":
    import json

    value = center_fill(np.load("maps/front.npz"), np.load("frontmarks.npz")["r"])
    json.dump(value, open("center.json", "w"))
