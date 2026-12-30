"""Data-only conversion of the pinned character rig into Humanoit's wire formats.

The caller owns acquisition, input validation, staging and publication. These
readers handle binary and JSON data only. Never execute a file from the pack.
"""
import gzip
import hashlib
import json
import struct
import sys
from collections import Counter
from pathlib import Path
from runpy import run_path

import numpy as np

# Isolated Python excludes local modules. Load only the bundled helper.
projection_product = run_path(str(Path(__file__).resolve().parents[1] / "character-tools" / "projection.py"))["projection_product"]


def require(condition):
    if not condition:
        raise ValueError("Unexpected rig data")


def json_line(value):
    return json.dumps(value, separators=(",", ":"), allow_nan=False)


def u32(*fields):
    return struct.pack("<" + "I" * len(fields), *fields)


def packed(data, level):
    # The installed archives record the Darwin OS code, even when we produce
    # the same byte stream on another host. Keep the header deterministic.
    data = gzip.compress(data, compresslevel=level, mtime=0)
    return data[:9] + b'\x13' + data[10:]


class Cursor:
    """Sequential, bounded binary reads. DNA and skin maps are big endian."""

    def __init__(self, data, endian="<"):
        self.data = memoryview(data)
        self.endian = endian
        self.offset = 0

    def take(self, n):
        pos = self.offset
        self.offset += n
        require(0 <= n and self.offset <= len(self.data))
        return self.data[pos:self.offset]

    def number(self, size=4):
        return int.from_bytes(self.take(size), "little" if self.endian == "<" else "big")

    def text(self):
        return self.take(self.number()).tobytes().decode("utf8")

    def vector(self, dtype, count=None):
        size = self.number() if count is None else count
        kind = np.dtype(self.endian + dtype)
        return np.frombuffer(self.take(kind.itemsize * size), kind).astype(dtype, copy=False)

    def end(self):
        require(self.offset == len(self.data))


def pair_keys(first, second):
    return (np.asarray(first, np.uint64) << np.uint64(32)) | np.asarray(second, np.uint64)


def member_lists(lists):
    sizes = np.fromiter((len(entry) for entry in lists), np.int64, len(lists))
    flat = np.concatenate(lists) if lists else np.zeros(0, np.uint32)
    starts = np.cumsum(sizes) - sizes

    def expand(groups):
        groups = np.asarray(groups, np.int64)
        counts = sizes[groups]
        within = np.arange(int(counts.sum())) - np.repeat(np.cumsum(counts) - counts, counts)
        return np.repeat(groups, counts), flat[np.repeat(starts[groups], counts) + within]

    return expand


def skin_map(data):
    src = Cursor(data, ">")
    require(src.text() == "0.0.2")
    joint_count, vertex_count = src.number(8), src.number(8)
    require((joint_count, vertex_count) == (342, 54412))
    vertices, joints = src.vector("u4"), src.vector("u4")
    rest = src.vector("f4")
    require(vertices.size == joints.size == rest.size and np.all(vertices[1:] >= vertices[:-1]))

    def matrix():
        cols, rows = src.number(8), src.number(8)
        return src.vector("f4").reshape(cols, rows).T

    transforms = [matrix() for _ in range(src.number(8))]
    regions = [src.vector("u4") for _ in range(src.number())]
    links = [src.vector("u4") for _ in range(src.number())]
    projection = matrix()
    src.end()
    require(projection.shape[1] == 15 and len(links) == vertex_count)

    # Project one region at a time into the global controls. The source stores
    # per-region links in a different order to the sparse skin weights.
    keys = pair_keys(vertices, joints)
    order = np.argsort(keys, kind="stable")
    ordered = keys[order]
    require(not np.any(ordered[1:] == ordered[:-1]))
    expand = member_lists(links)
    coefficients = np.zeros((len(rest), 16), dtype="<f4")
    coefficients[:, 0] = rest
    bases = np.split(projection, np.cumsum([m.shape[1] for m in transforms])[:-1])
    for region, local, basis in zip(regions, transforms, bases, strict=True):
        query = pair_keys(*expand(region))
        found = np.searchsorted(ordered, query)
        require(np.all(found < len(ordered)) and np.array_equal(ordered[np.minimum(found, len(ordered) - 1)], query))
        targets = order[found]
        coefficients[targets, 1:] += projection_product(local, basis)
    require(np.isfinite(coefficients).all())
    start = np.zeros(vertex_count + 1, dtype="<u4")
    np.cumsum(np.bincount(vertices, minlength=vertex_count), out=start[1:])
    header = b"SKN1" + u32(vertex_count, joint_count, len(rest))
    return packed(header + start.tobytes() + joints.astype("<u2").tobytes() + coefficients.tobytes(), 6)


def expression(data):
    src = Cursor(data)
    require((src.number(), src.number()) == (0x88770001, 1))
    count = src.number()

    def read_matrix(kind="f4"):
        height, width = src.number(), src.number()
        return src.vector(kind, height * width).reshape(width, height)

    center, patches = read_matrix(), {}
    for _ in range(count):
        name = src.text()
        basis = read_matrix()
        points = read_matrix("u4").ravel()
        influences = read_matrix().ravel()
        require(len(influences) == len(points) and basis.shape[1] == 3 * len(points))
        labels = src.number()
        require(src.number() == 0)
        for _ in range(labels):
            src.text()
        patches[name] = (basis, points, influences)
    src.end()
    require(len(patches) == count == 22)
    return center, patches


def conform(neutral, masks):
    points, patches = neutral
    require(points.shape == (30705, 3))
    mask = np.zeros(24049, dtype="<f4")
    for point, amount in masks["dna_estimator"]:
        mask[point] = amount
    data = bytearray(b"UFH1" + u32(len(points), len(patches)))
    data.extend(points.tobytes())
    data.extend(mask.tobytes())
    for name, (basis, ids, weights) in patches.items():
        label = name.encode("ascii")
        data.extend(u32(len(ids), len(basis), len(label)))
        data.extend(label + bytes(-len(label) % 4))
        for array in (ids, weights, basis):
            data.extend(array.tobytes())
    return packed(data, 2)


def dna(data):
    cursor = Cursor(data, ">")
    require(bytes(cursor.take(3)) == b"DNA" and cursor.number(2) == 2)
    require(cursor.number(2) in (4, 5))
    layers = {}
    for _ in range(cursor.number()):
        name, revision, start, size = struct.unpack(">4sIII", cursor.take(16))
        if name in (b"geom", b"desc", b"defn", b"bhvr"):
            require(revision == 0x10001 and start + size <= len(data))
            layers[name] = Cursor(cursor.data[start:start + size], ">")
    return layers


def body_info(data):
    layers = dna(data)
    desc = layers[b"desc"]
    desc.text()
    desc.take(6)
    model = None
    for _ in range(desc.number()):
        key, value = desc.text(), desc.text()
        if key == "pca_model":
            model = json.loads(value)
            break
    require(model is not None)
    definition = layers[b"defn"]
    controls = raw_controls(definition)
    count = definition.number()
    require(count == 342 and len(controls) == 429)

    behavior = layers[b"bhvr"]
    require(behavior.number(2) == 0)
    for dtype in ("u2", "u2", "f4", "f4", "f4", "f4", "u2", "u2", "f4"):
        behavior.vector(dtype)
    require(behavior.number(2) == 9 * count)
    behavior.number(2)
    influences = [set() for _ in controls]
    require(behavior.number() == 1)
    lengths = behavior.vector("u2")
    inputs, outputs = behavior.vector("u2"), behavior.vector("u2")
    values = behavior.vector("f4").reshape(len(outputs), len(inputs))
    for i, channel in enumerate(inputs):
        rows = np.flatnonzero(np.abs(values[:lengths[0], i]) > 1e-20)
        influences[channel].update(int(axis) // 9 for axis in outputs[rows])
    return model, controls, influences


def region_map(body, landmarks):
    model, controls, influences = body
    names = [label.rpartition("_")[0] for label in controls]
    table, vertices, weights = {}, [], []
    for part, entries in sorted(model["part_weights"].items()):
        joint = part.replace("bicep_", "upperarm_").replace("forearm_", "lowerarm_")
        shape_ids = [i for i, key in enumerate(names) if key == "local_" + part]
        valid = {"local_joint_" + s for s in (part, joint)}
        skel_ids = [i for i, key in enumerate(names) if key in valid]
        joint_ids = sorted(set().union(*(influences[i] for i in skel_ids)))
        table[part] = {"offset": len(vertices), "count": len(entries), "shape": shape_ids,
                       "skeleton": skel_ids, "joints": joint_ids, "landmark": landmarks.get(part, {}).get("vID", -1)}
        for vertex, weight in entries:
            vertices.append(vertex)
            weights.append(weight)
    header = json_line(table).encode()
    result = b"MIX1" + u32(len(header), len(vertices)) + header + bytes(-len(header) % 4)
    result += np.asarray(weights, "<f4").tobytes() + np.asarray(vertices, "<u2").tobytes()
    return packed(result, 6)


def mask_planes(data):
    src = Cursor(data)
    require((src.number(), src.number()) == (826428493, 1))
    planes = {}
    for _ in range(src.number()):
        key = src.text()
        require(src.number() == 54412 and key not in planes)
        planes[key] = src.take(54412 * 4)
    src.end()
    require(len(planes) == 6)
    return list(planes), b"".join(planes.values())


def frozen_rows(name, rows):
    # These are the existing literal-table formats, including their historical
    # header strings. The table loader decodes them without importing a module.
    lines = ["export const " + name + "=Object.freeze(["]
    lines.extend(f"  Object.freeze({json_line(value)})," for value in rows)
    lines.append("])")
    return "\n".join(lines) + "\n"


def face_points(items, kind):
    for key, item in items.items():
        if item["type"] == kind and item.get("mesh", "head_lod0_mesh") == "head_lod0_mesh":
            yield key, item


def presets(model, masks, landmarks, config, planes):
    seam_size = sum(float(weight) > 0 for _, weight in masks["neck_seam_0"])
    head_size = 54412 + seam_size - len(model["body_to_combined"][0])
    require(head_size == 24049)
    body_points, tracking = [], []
    for i, point in enumerate(model["keypoints"], 1):
        label = point["name"]
        body_points.append({"name": f"P{i}", "label": label, "index": point["index"],
                            "region": "head" if label.startswith("head") else "body"})
    for name, record in face_points(landmarks, "landmark"):
        words = name.removeprefix("pt_").replace("browmiddle", "brow_middle").split("_")
        words[-1] = {"l": "left", "r": "right"}.get(words[-1], words[-1])
        tracking.append({"name": name, "label": " ".join(words).capitalize(), "index": record["vID"]})

    group_map, sequences = {}, {}
    pipelines = config["pipelines"]["pipelines"]["pipelines"]
    variants = {"combined": "combined", "body": "body_only", "head_body": "head_body", "head": "head_only"}
    for name, source_id in variants.items():
        active = []
        for task in pipelines[source_id]:
            if not task["enabled"]:
                continue
            masks = task.get("maskNames", [])
            kind = task["kind"]
            require(len(masks) <= 1 and not task.get("initialControls"))
            entry = {"name": task["name"], "kind": kind, "slot": task["targetSlot"],
                     "mask": planes.index(masks[0]) if masks else -1}
            if kind == 0:
                control_sets = task["controlGroups"]
                group = "+".join(control_sets) if control_sets else None
                if group and group not in group_map:
                    values = (i for s in control_sets for i in config["controlGroups"][s])
                    group_map[group] = sorted({n for n in values if 0 <= n < 580})
                entry["active"] = group
                entry["lockScale"] = bool(task.get("lockScale"))
            if kind in (0, 1, 4):
                entry["settings"] = task["config"]
            elif kind == 3:
                for field in ("seamLaplacian", "seamIterations", "seamRings", "seamLockSide"):
                    entry[field] = task[field]
            active.append(entry)
        sequences[name] = active
    return (f"export const faceVertexCount={head_size}\n"
            + frozen_rows("customKeypoints", body_points) + frozen_rows("customFaceLandmarks", tracking)
            + f"export const maskNames={json_line(planes)}\n"
            + f"export const controlGroups={json_line(group_map)}\n"
            + f"export const pipelines={json_line(sequences)}\n").encode()


def neighbors(face):
    mesh = dna(face)[b"geom"]
    mesh.number()
    mesh.number()
    for _ in range(8):  # positions, UVs, normals
        mesh.vector("f4")
    vertex = mesh.vector("u4")
    for _ in range(2):  # texture and normal indices
        mesh.vector("u4")
    graph = {}
    for _ in range(mesh.number()):
        quad = vertex[mesh.vector("u4")].tolist()
        require(len(quad) == 4)
        for j, a in enumerate(quad):
            b = quad[(j + 1) % 4]
            graph.setdefault(a, {})[b] = None
            graph.setdefault(b, {})[a] = None
    return graph


def order_curve(ids, graph):
    # Both directions of an open curve use the first mesh edge connected to
    # its lowest numbered vertex to disambiguate orientation.
    allowed = set(ids)
    a = min(allowed)
    b = next(v for v in graph[a] if v in allowed)

    def walk(prev, point):
        result = []
        while len(result) < len(ids):
            result.append(point)
            options = [v for v in graph[point] if v != prev and v in allowed]
            if not options:
                return result
            require(len(options) == 1)
            prev, point = point, options[0]
            if (prev, point) == (a, b):
                return result
        raise ValueError("Invalid curve")

    forward = walk(a, b)
    if forward[-1] == a:
        result = [a] + forward
    else:
        result = walk(b, a)[::-1] + forward
    require(Counter(ids) == Counter(result))
    return result


def curves(face, landmarks):
    graph = neighbors(face)
    paths = []
    for name, spec in face_points(landmarks, "curve"):
        if name.startswith("crv_"):
            points = order_curve(spec["vIDs"], graph)
            paths.append({"name": name, "indices": points, "loop": points[0] == points[-1]})
    header = "// Generated by scripts/conform/custom/curves.py from the local licensed face mesh.\n"
    return (header + frozen_rows("customFaceCurves", paths)).encode()


def raw_controls(definition):
    for _ in range(4):  # Level-of-detail index tables
        definition.vector("u2")
        for _ in range(definition.number()):
            definition.vector("u2")
    for _ in range(definition.number()):  # UI control names
        definition.text()
    return [definition.text() for _ in range(definition.number())]


def pose_mapping(asset, face):
    """Read only the name table and three known arrays in the pinned pose asset."""
    require(asset[:8] == bytes.fromhex("c1832a9ef7ffffff"))
    header = Cursor(asset)
    header.take(48)
    header.take(20 * header.number())
    header.text()
    header.number()
    count = header.number()
    names = Cursor(asset[header.number():])
    labels = []
    for _ in range(count):
        labels.append(names.text().removesuffix("\0"))
        names.take(4)

    def decode(item):
        index, suffix = struct.unpack("<II", item)
        return labels[index] + (f"_{suffix - 1}" if suffix else "")

    def fields(key, kind, element=None):
        prefix = u32(labels.index(key), 0, labels.index(kind), 0, int(bool(element)))
        if element:
            prefix += u32(labels.index(element), 0, 0)
        offset = 0
        while True:
            tag = asset.find(prefix, offset)
            if tag < 0:
                return
            offset = tag + len(prefix)
            size, flags = struct.unpack_from("<IB", asset, offset)
            require(flags == 0 and offset + 5 + size <= len(asset))
            offset += 5
            item = Cursor(asset[offset:offset + size])
            if element:
                require(item.number() * (8 if element == "NameProperty" else 4) == size - 4)
            yield item.take(size - item.offset)
            offset += size

    poses, = fields("PoseFNames", "ArrayProperty", "NameProperty")
    names = [decode(poses[i:i + 8]) for i in range(0, len(poses), 8)]
    columns = {decode(field).casefold(): i for i, field in enumerate(fields("CurveName", "NameProperty"))}
    require(len(names) == 66 and len(columns) == 1172)
    controls = raw_controls(dna(face)[b"defn"])
    keys = [n.rsplit(".", 1)[-1] for n in controls[:251]]
    indices = [columns["ctrl_expressions_" + key.casefold()] for key in keys]

    result = []
    for name, values in zip(names, fields("CurveData", "ArrayProperty", "FloatProperty"), strict=True):
        if name == "Default" or name.startswith("Pose_"):
            continue
        changes = np.frombuffer(values, "<f4")[indices]
        channels = {key: float(value) for key, value in zip(keys, changes, strict=True) if value}
        result.append({"name": name[:1].lower() + name[1:], "channels": channels})
    require(len(result) == 51)
    return (json.dumps(result, indent=2) + "\n").encode()


def convert(inputs, outputs):
    def binary(name):
        # Verify the bytes being parsed, including when the caller has
        # already checked this file but another process can replace it.
        entry = inputs[name]
        data = Path(entry["path"]).read_bytes()
        require(hashlib.sha256(data).hexdigest() == entry["sha256"])
        return data

    def config(name):
        return json.loads(binary(name + ".json"))

    def save(key, data):
        with Path(outputs[key]).open("xb") as target:
            target.write(data)

    save("Runtime/posing/skin-v1.bin", skin_map(binary("skin_model.binary")))
    neutral = expression(binary("geo_and_bindpose.pca"))
    save("Runtime/head/conform-v1.bin", conform(neutral, config("masks_face")))
    del neutral
    body = body_info(binary("body_model.dna"))
    save("Runtime/presets/regions-v1.bin", region_map(body, config("region_landmarks")))
    names, planes = mask_planes(binary("pipeline_presets.masks.bin"))
    save("Runtime/epic/custom-masks.bin", planes)
    tracking = config("face_landmarks")
    table = presets(body[0], config("bodies_mask"), tracking, config("pipeline_presets"), names)
    save("Tables/conform/custom/presets.js", table)
    face = binary("SKM_Face.dna")
    save("Tables/conform/custom/curves.js", curves(face, tracking))
    save("Tables/rig/mapping.json", pose_mapping(binary("PA_MetaHuman_ARKit_Mapping.uasset"), face))


if __name__ == "__main__":
    job = json.load(sys.stdin)
    convert(job["sources"], job["outputs"])
