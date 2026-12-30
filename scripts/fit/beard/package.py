import hashlib
import json
import sys
import zipfile
from pathlib import Path

import cv2

cv2.imwrite(
    "newthumb.jpg",
    cv2.resize(
        cv2.imread("preview-front.png"), (240, 240), interpolation=cv2.INTER_AREA
    ),
)
src = Path(sys.argv[1])
key = "bound"
cfg = json.loads(Path(key + ".json").read_bytes())
shadow = "--shadow" in sys.argv[2:]
if shadow:
    asset = Path("face-occlusion.png").read_bytes()
    digest = hashlib.sha256(asset).hexdigest()
    cfg.update(textureOverrides=True, mapFaceStrength=100)

with (
    zipfile.ZipFile(src) as old,
    zipfile.ZipFile(
        "trial.humanoit", "w", compression=zipfile.ZIP_DEFLATED, compresslevel=2
    ) as new,
):
    for file in old.namelist():
        b = old.read(file)
        if file == "project.json":
            s = json.loads(b)
            s["name"] = "Beard photo fit"
            s["look"].update(cfg)
            if shadow:
                s.setdefault("attachments", {})
                if "mapFaceOcclusion" in s["attachments"]:
                    raise ValueError("Refusing to replace face occlusion")
                s["attachments"]["mapFaceOcclusion"] = {
                    "id": digest,
                    "name": "Beard visibility.png",
                    "chart": "petite-v1",
                    "width": 1536,
                    "height": 1536,
                }
                if "assets/" + digest not in old.namelist():
                    new.writestr("assets/" + digest, asset)
            b = json.dumps(s, ensure_ascii=False, separators=(",", ":")).encode()
        elif file == "thumbnail.jpg":
            b = Path("newthumb.jpg").read_bytes()
        new.writestr(file, b)
with zipfile.ZipFile(src) as old, zipfile.ZipFile("trial.humanoit") as new:
    assert new.testzip() == None
    for k in old.namelist():
        if k not in ["project.json", "thumbnail.jpg"]:
            assert old.read(k) == new.read(k)
    t = json.loads(new.read("project.json"))
    s = json.loads(old.read("project.json"))
    if shadow:
        assert t["attachments"].pop("mapFaceOcclusion")["id"] == digest
        assert new.read("assets/" + digest) == asset
        s.setdefault("attachments", {})
    assert {k: v for k, v in t.items() if k not in ["name", "look"]} == {
        k: v for k, v in s.items() if k not in ["name", "look"]
    }
    assert {k: v for k, v in t["look"].items() if k not in cfg} == {
        k: v for k, v in s["look"].items() if k not in cfg
    }
    print(t["name"], len(t["look"]["faceGroom"]), t["look"]["fiberRecipe"])
