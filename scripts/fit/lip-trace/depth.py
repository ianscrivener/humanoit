"""Rasterize a centered, axis-aligned single-mesh mouth patch for prepare.py."""

import argparse
import json
import struct
from pathlib import Path

import numpy as np


def geometry(source):
    # The supported export has one embedded buffer, no external resources
    # and no node transforms. Reject variants rather than guess their frame.
    magic, version, length, count, kind = struct.unpack_from("<4sIII4s", source)
    if (magic, version, length, kind) != (b"glTF", 2, len(source), b"JSON"):
        raise ValueError("Expected a GLB 2.0 file")
    doc = json.loads(source[20 : 20 + count])
    size, kind = struct.unpack_from("<I4s", source, 20 + count)
    offset = 28 + count
    if kind != b"BIN\0" or offset + size != length:
        raise ValueError("Expected one embedded buffer")
    (node,) = doc["nodes"]
    (mesh,) = doc["meshes"]
    (prim,) = mesh["primitives"]
    if (
        node["mesh"] != 0
        or prim.get("mode", 4) != 4
        or any(
            key in node
            for key in ("matrix", "rotation", "scale", "translation", "skin")
        )
    ):
        raise ValueError("Bake transforms and export one indexed triangle mesh")

    def read(index, shape, formats):
        acc = doc["accessors"][index]
        view = doc["bufferViews"][acc["bufferView"]]
        if (
            acc["type"] != shape
            or "sparse" in acc
            or "byteStride" in view
            or view["buffer"] != 0
        ):
            raise ValueError("Expected tightly packed attributes")
        dtype = np.dtype(formats[acc["componentType"]])
        start = view.get("byteOffset", 0)
        skip = acc.get("byteOffset", 0)
        n = acc["count"] * (3 if shape == "VEC3" else 1)
        if (
            min(start, skip, n) < 0
            or not skip + n * dtype.itemsize <= view["byteLength"] <= size - start
        ):
            raise ValueError("Invalid attribute range")
        return np.frombuffer(source, dtype, n, offset + start + skip).reshape(-1, 3)

    vertices = read(prim["attributes"]["POSITION"], "VEC3", {5126: "<f4"})
    triangles = read(prim["indices"], "SCALAR", {5125: "<u4", 5123: "<u2"})
    if triangles.max() >= len(vertices) or not np.isfinite(vertices).all():
        raise ValueError("Invalid patch geometry")
    return vertices, triangles


def raster(vertices, triangles, front):
    pts = vertices[:, [2, 1, 0] if front == "+X" else [0, 1, 2]].copy()
    if front == "+X":
        pts[:, 0] *= -1
    pts[:, 1] *= -1
    pts -= 0.5 * (pts.max(0) + pts.min(0))
    span = max(np.ptp(pts[:, :2], axis=0))
    if span <= 0:
        raise ValueError("Empty projection")
    pts *= 1280 / span
    pts += np.array([680, 765, 0])
    depth = np.full((1530, 1360), -10000, np.float32)
    for start in range(0, len(triangles), 32768):
        tri = pts[triangles[start : start + 32768]]
        lo = np.ceil(tri[:, :, :2].min(1)).astype(int)
        hi = np.floor(tri[:, :, :2].max(1)).astype(int)
        extent = hi - lo + 1
        counts = extent.prod(1)
        if counts.sum() > 8_000_000:
            raise ValueError(
                "Excessive triangle overlap. Check patch orientation and scale."
            )
        idx = np.repeat(np.arange(len(tri)), counts)
        delta = np.arange(len(idx)) - (counts.cumsum() - counts)[idx]
        x = lo[idx, 0] + delta % extent[idx, 0]
        y = lo[idx, 1] + delta // extent[idx, 0]
        f, g, h = tri[idx].transpose(1, 2, 0)
        a, c, dz = g - f
        b, d, ez = h - f
        det = a * d - b * c
        valid = np.abs(det) >= 1e-10
        det[~valid] = 1
        dx, dy = x.astype(np.float32) - f[0], y.astype(np.float32) - f[1]
        u, v = (dx * d - dy * b) / det, (dy * a - dx * c) / det
        hit = valid & (u >= 0) & (v >= 0) & (u + v <= 1)
        np.maximum.at(depth, (y[hit], x[hit]), (f[2] + u * dz + v * ez)[hit])
    return depth


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--front", required=True, choices=["+X", "+Z"])
    frame = parser.parse_args().front
    image = raster(*geometry(Path("raw.glb").read_bytes()), frame)
    with open("D.npy", "xb") as out:
        np.save(out, image)
