"""Optional offline adapter. Accept just the reviewed legacy checkpoint."""

import hashlib
import io
import os
import sys
from pathlib import Path

weights = Path(sys.argv[1]).read_bytes()
if (
    len(weights) != 92276690
    or hashlib.sha256(weights).hexdigest()
    != "6cc66194fe2ab067cced94f9831ea4ac93961d8323ce541193d4eb0aaf9e2e6a"
):
    raise ValueError(
        "Unrecognized beard weights. Use the documented checkpoint or --mask."
    )
os.environ["YOLO_CONFIG_DIR"] = os.path.abspath("yolo-config")
os.environ["YOLO_OFFLINE"] = "true"
import cv2
import numpy as np
import torch
from ultralytics import YOLO
from ultralytics.nn.tasks import SegmentationModel

torch.set_num_threads(5)


# Read the old checkpoint into inert state holders, then build a fresh network.
class Holder:
    pass


def blank(*args):
    return None


aliases = [
    (Holder, "ultralytics.nn.modules." + k)
    for k in "Conv C2f Bottleneck SPPF Concat Segment DFL Proto Detect".split()
]
aliases += [
    (Holder, "torch.nn.modules." + k)
    for k in "container.Sequential conv.Conv2d batchnorm.BatchNorm2d activation.SiLU container.ModuleList pooling.MaxPool2d upsampling.Upsample conv.ConvTranspose2d".split()
]
aliases += [
    (blank, "__builtin__.getattr"),
    (blank, "builtins.getattr"),
    (Holder, "ultralytics.nn.tasks.SegmentationModel"),
    (Holder, "ultralytics.yolo.utils.IterableSimpleNamespace"),
    (set, "__builtin__.set"),
    set,
]
with torch.serialization.safe_globals(aliases):
    old = torch.load(io.BytesIO(weights), map_location="cpu", weights_only=True)[
        "model"
    ]

sd = {}


def collect(node, prefix=""):
    for key in ["_parameters", "_buffers"]:
        for k, v in getattr(node, key, {}).items():
            if v is not None:
                sd[prefix + k] = v.detach().float()
    for k, v in node._modules.items():
        collect(v, prefix + k + ".")


collect(old)
y = YOLO("yolov8l-seg.yaml", task="segment")
net = SegmentationModel("yolov8l-seg.yaml", nc=2, verbose=False)
net.load_state_dict(sd, strict=True)
net.names = old.names
y.model = net.eval()
img = cv2.imread("input.png")
xlist = np.array_split(img, 2, axis=1)
out = []
for i, x in enumerate(xlist):
    masks = []
    for size in [480, 640, 832]:
        for flip in [0, 1]:
            im = x[:, ::-1].copy() if flip else x
            r = y.predict(
                im,
                device="cpu",
                imgsz=size,
                conf=0.12,
                retina_masks=True,
                verbose=False,
            )[0]

            if r.masks is None:
                continue
            a = r.masks.data.numpy()[r.boxes.cls.numpy() == 0]
            if len(a):
                m = a.max(0)
                masks.append(m[:, ::-1] if flip else m)
    if not masks:
        raise ValueError("No beard")
    a = np.mean(masks, axis=0)
    out.append(a)
cv2.imwrite("votes.png", (np.hstack(out) * 255).round().astype("uint8"))
