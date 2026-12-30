"""Register the front and nose-left profile panels and exclude the lips."""

import sys

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import vision

options = vision.FaceLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(model_asset_path=sys.argv[1]),
    min_face_detection_confidence=0.08,
    min_face_presence_confidence=0.12,
)
lipids = list(
    {
        i
        for c in vision.FaceLandmarksConnections.FACE_LANDMARKS_LIPS
        for i in (c.start, c.end)
    }
)


def detect(tile, scale=1.0, dx=0.0, cy=0.5, flip=False):
    h, w = tile.shape[:2]
    x = round(w * (0.5 + dx - 0.5 * scale))
    y = round(h * (cy - 0.5 * scale))
    clip = cv2.warpAffine(
        tile, np.float32([[1, 0, -x], [0, 1, -y]]), (round(w * scale), round(h * scale))
    )
    rgb = cv2.cvtColor(clip[:, ::-1] if flip else clip, cv2.COLOR_BGR2RGB)
    pred = finder.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
    if not pred.face_landmarks:
        return None
    q = np.array(
        [
            ((1 - v.x if flip else v.x) * clip.shape[1] + x, v.y * clip.shape[0] + y)
            for v in pred.face_landmarks[0]
        ]
    )
    if flip:
        for left, right in [(33, 263), (291, 61), (234, 454), (172, 397)]:
            q[[left, right]] = q[[right, left]]
    return q


def marks(tile, label):
    for scale in [1.0, 0.76, 0.68, 0.89, 0.61, 1.12]:
        for dx in [0, -0.08, -0.15]:
            q = detect(tile, scale, dx, 0.5 if scale == 1.0 else 0.39)
            if q is not None:
                return q
    raise ValueError(
        "No face landmarks for "
        + label
        + ". Check framing and use a neutral expression."
    )


def profile(tile):
    # Strong profiles are unstable. Use the median of plausible crops, with
    # front landmarks transferred across the mesh as a fallback.
    h, w = tile.shape[:2]
    values = []
    for scale in [0.8, 1.0, 0.7, 0.62, 0.9, 1.18, 0.53]:
        for dx in [-0.08, -0.15, 0]:
            for flip in [False, True]:
                q = detect(tile, scale, dx, 0.36, flip)
                if (
                    q is not None
                    and q[152, 1] > 0.55 * h
                    and q[1, 0] < 0.30 * w
                    and q[1, 1] > 0.39 * h
                    and q[152, 0] < 0.4 * w
                ):
                    values.append(q)
    if values:
        np.save("profilemarks.npy", np.median(values, 0))


im = cv2.imread("input.png")
if im is None or im.shape[1] % 2:
    raise ValueError("Expected two equal panels, front then profile.")
masks = []
with vision.FaceLandmarker.create_from_options(options) as finder:
    for tile, view in zip(np.hsplit(im, 2), ["front", "left"]):
        r = marks(tile, "photo " + view)
        if view == "left" and r[1, 0] >= r[263, 0]:
            raise ValueError("The second panel must have the nose pointing left.")
        lip = np.zeros(tile.shape[:2], np.uint8)
        cv2.fillConvexPoly(lip, cv2.convexHull(r[lipids].round().astype("int32")), 255)
        masks.append(lip)
        render = cv2.imread("clean-" + view + ".png")
        if view == "left":
            profile(render)
        else:
            np.savez("frontmarks.npz", r=r, m=marks(render, "render"))
        if view == "left":
            np.savez("leftmarks.npz", r=r)
cv2.imwrite("lip.png", np.hstack(masks))
