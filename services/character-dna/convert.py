"""Convert pinned DNA 2.5 inputs to Humanoit's private interchange tables.

Only accept the exact input family in recipe.json. Mesh indices and record
layouts below are version-specific. No Unreal runtime or native reader needed.
"""
import base64
import hashlib
import json
from pathlib import Path
from runpy import run_path
import struct
import sys
import zlib

import numpy as np

# Isolated Python excludes local modules. Load only the bundled helper.
projection_product = run_path(str(Path(__file__).resolve().parents[1] / "character-tools" / "projection.py"))["projection_product"]


def require(ok):
    if not ok:
        raise ValueError("Incompatible character input")


class Cursor:
    """Length-prefixed big-endian DNA or little-endian transfer records."""

    def __init__(self, data, order=">"):
        self.buf = data
        self.pos = 0
        self.order = order

    def skip(self, n):
        begin = self.pos
        self.pos += n
        require(0 <= n and self.pos <= len(self.buf))
        return begin

    def word(self, size=4):
        return struct.unpack_from(self.order + {2: "H", 4: "I", 8: "Q"}[size],
                                  self.buf, self.skip(size))[0]

    def string(self):
        count = self.word()
        return self.buf[self.skip(count):self.pos].decode()

    def array(self, dtype, count=None):
        if count is None:
            count = self.word()
        t = np.dtype(self.order + dtype)
        return np.frombuffer(self.buf, t, count, self.skip(count * t.itemsize))

    def vectors(self):
        return np.column_stack([self.array("f4") for _ in range(3)])

    def lods(self):
        lookup = self.array("u2")
        rows = [self.array("u2") for _ in range(self.word())]
        return [rows[i] for i in lookup]

    def matrix(self, dtype="i4"):
        columns, rows = self.word(), self.word()
        return self.array(dtype, columns * rows).reshape(rows, columns)


def layers(blob):
    require(blob[:6] == b"DNA\x00\x02\x00" and blob[6] in (4, 5))
    count, = struct.unpack_from(">I", blob, 7)
    index = struct.iter_unpack(">4sIII", blob[11:11 + 16 * count])
    return {key.decode(): (version, blob[start:start + size]) for key, version, start, size in index}


class Rig:
    def __init__(self, data):
        self.layers = layers(data)
        stream = Cursor(self.layers["defn"][1])
        self.levels = stream.lods()
        self.shapes_start = stream.pos
        stream.lods()
        self.shapes_end = stream.pos
        stream.lods()
        self.mesh_lods = stream.lods()
        _, self.controls, self.joints, _, _, self.names = [
            [stream.string() for _ in range(stream.word())] for _ in range(6)]
        require(stream.word() == stream.word() == 0)
        self.parents = stream.array("u2")
        self.prefix = stream.buf[:stream.pos]
        stream.vectors()
        self.rotations = stream.vectors()
        require(stream.pos == len(stream.buf))
        self.meshes = {}
        geometry = Cursor(self.layers["geom"][1])
        require(geometry.word() == len(self.names))
        for name in self.names:
            length = geometry.word()
            end = geometry.pos + length
            positions = geometry.vectors()
            uv = geometry.pos
            geometry.array("f4")
            geometry.array("f4")
            coordinates = geometry.buf[uv:geometry.pos]
            geometry.vectors()
            layout = geometry.pos
            # The face template retains skinning and weights in the topology
            # section. The body template ends its topology before these fields.
            for _ in range(3):
                geometry.array("u4")
            for _ in range(geometry.word()):
                geometry.skip(4 * geometry.word())
            topology = geometry.buf[layout:geometry.pos]
            limit = geometry.word(2)
            require(geometry.word() == len(positions))
            geometry.skip(end - geometry.pos)
            self.meshes[name] = (positions, coordinates, topology, limit,
                                 geometry.buf[layout:end], length)

    def faces(self, name):
        cursor = Cursor(self.meshes[name][2])
        vertices = cursor.array("u4")
        cursor.array("u4")
        cursor.array("u4")
        for _ in range(cursor.word()):
            yield vertices[cursor.array("u4")]


def compact(obj):
    return json.dumps(obj, separators=(",", ":"), allow_nan=False)


def compress(data, level=7):
    # Stabilize the gzip header, including mtime and the producer OS field.
    codec = zlib.compressobj(level, wbits=-15)
    contents = codec.compress(data) + codec.flush()
    return (struct.pack("<BBBBIBB", 31, 139, 8, 0, 0, 2 if level == 9 else 0, 19)
            + contents + struct.pack("<II", zlib.crc32(data), len(data)))


class Archive:
    def __init__(self, rig):
        self.data = bytearray()
        self.index = {}
        self.version = {}
        for field, (revision, payload) in rig.layers.items():
            self.version[field] = revision
            if field not in ("geom", "defn"):
                self.put(field, payload)

    def put(self, key, data, dtype="u1"):
        require(key not in self.index)
        self.data += bytes(-len(self.data) % 4)
        blob = data if isinstance(data, bytes) else np.asarray(data, dtype="<" + dtype).tobytes()
        self.index[key] = [dtype, len(self.data), len(blob) // np.dtype(dtype).itemsize]
        self.data += blob

    def encode(self, magic, **attributes):
        header = compact(dict(version=1, parts=self.version, arrays=self.index, **attributes)).encode()
        return compress(struct.pack("<4sI", magic, len(header)) + header
                        + bytes(-len(header) % 4) + self.data)


def weights(cursor):
    rows = cursor.array("i4", cursor.word(8) * 20).reshape(-1, 20)
    require(np.all(rows[:, :6] == [1, 0, 1, 1, 3, 1]))
    return rows[:, 6:9], rows[:, 11:14].view("<f4"), rows[:, 17:20].view("<f4")


def body_archive(rig, inputs):
    body = Rig(inputs["SKM_Body.dna"])
    require(rig.joints == body.joints)
    artifact = Archive(rig)
    for tag, model in (("combined", rig), ("body", body)):
        artifact.put(tag + "Def", model.prefix)
        for i, (_, uv, topology, *_) in enumerate(model.meshes.values()):
            artifact.put(f"{tag}{i}UV", uv)
            artifact.put(f"{tag}{i}Topology", topology)

    # Read the vertex-index correspondence directly from the body DNA descriptor.
    metadata = Cursor(layers(inputs["body_model.dna"])["desc"][1])
    metadata.string()
    metadata.skip(6)
    require(metadata.word() == 2 and metadata.string() == "pca_model")
    for lod, indices in enumerate(json.loads(metadata.string())["body_to_combined"]):
        require(len(indices) == len(body.meshes[body.names[lod]][0]))
        artifact.put(f"bodyIndex{lod}", indices, "u2")

    overrides = json.loads(inputs["body_joint_mapping.json"])["JointPropagationMap"]
    seam = [i for i, value in json.loads(inputs["bodies_mask.json"])["neck_seam_0"] if value]
    vertices = [m[0] for m in rig.meshes.values()]
    routes = []
    records = Cursor(inputs["combined_lod_generation.binary"], "<")
    # Each body level has one fixed-size triangle transfer record per vertex.
    for level, offset in enumerate((202, 1086268, 1454094), 1):
        records.pos = offset
        indices, blend, delta = weights(records)
        require(len(indices) == len(vertices[level]))
        artifact.put(f"ids{level}", indices, "u2")
        artifact.put(f"w{level}", blend, "f4")
        artifact.put(f"delta{level}", delta, "f4")
        active = set(rig.levels[level])
        routes.append([
            [[rig.joints.index(target), value] for target, value in
             overrides[level - 1].get(name, {}).items()] or ([[j, 1]] if j in active else [])
            for j, name in enumerate(rig.joints)])
        edges = []
        for source in seam:
            delta = vertices[level] - vertices[0][source]
            distances = np.sum(delta * delta, axis=1)
            nearest = np.argmin(distances)
            if distances[nearest] < 1e-6:
                edges.append((nearest, source))
        artifact.put(f"seam{level}", edges, "u2")
    return artifact.encode(b"FBA1", jointRules=routes, counts=list(map(len, vertices)),
                           limits=[m[3] for m in rig.meshes.values()])


def split_mesh(positions, faces):
    triangles = []
    quads = []
    for face in faces:
        require(len(face) in (3, 4))
        (triangles if len(face) == 3 else quads).append(face)
    indices = np.asarray(quads)
    corners = positions[indices].transpose(1, 0, 2)

    def triangle(a, b, c):
        edges = np.stack([b - a, c - b, a - c])
        normal = np.cross(edges[0], edges[1])
        area = np.linalg.norm(normal, axis=1)
        sides = np.linalg.norm(edges, axis=2)
        score = np.full_like(area, np.finfo(np.float32).max)
        np.divide(sides.prod(axis=0), area, where=area > 0, out=score)
        np.divide(score, sides.min(axis=0), where=area > 0, out=score)
        return normal, score

    def diagonal(a, b, c, d):
        first, quality = triangle(a, b, c)
        second, other = triangle(a, c, d)
        return np.sum(first * second, axis=1) < 0, np.maximum(quality, other)

    flipped, quality = diagonal(*corners)
    opposite, alternate = diagonal(*np.roll(corners, -1, axis=0))
    choose_bd = np.where(flipped == opposite, alternate < quality, flipped)
    order = np.where(choose_bd[:, None], [0, 1, 3, 1, 2, 3], [0, 1, 2, 0, 2, 3])
    result = np.take_along_axis(indices, order, axis=1)
    return np.concatenate((np.asarray(triangles).ravel(), result.ravel())).astype("<u2")


def state_archive(rig):
    blocks = bytearray()
    for name in rig.names[1:]:
        cells = split_mesh(rig.meshes[name][0], rig.faces(name))
        blocks += struct.pack("<I", cells.size) + cells.tobytes()
    return compress(blocks)


def decimal(value):
    # The interchange table stores ten significant decimal digits from float32.
    number = float(format(float(value), ".10g"))
    return int(number) if number.is_integer() else number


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


def regression(data):
    model = Cursor(data)
    require(model.string() == "0.0.2")
    width, height = model.word(8), model.word(8)
    rows = model.array("u4").astype(np.int64)
    cols = model.array("u4").astype(np.int64)
    intercept = model.array("f4")

    def basis():
        n, m = model.word(8), model.word(8)
        return model.array("f4").reshape(n, m).T.astype(np.float32)

    regions = [basis() for _ in range(model.word(8))]
    axes = [model.array("u4") for _ in range(model.word())]
    sparsity = [model.array("u4") for _ in range(model.word())]
    projection = basis()
    require(model.pos == len(data) and (height, width) == (342 * 9, 215))
    require(len(axes) == len(regions) and len(rows) == len(intercept))
    # Each region contributes a reduced matrix into a shared sparse basis.
    # Accumulate in file order to preserve the original single precision.
    keys = pair_keys(rows, cols)
    order = np.argsort(keys, kind="stable")
    ordered = keys[order]
    expand = member_lists(sparsity)
    values = np.zeros((len(rows), projection.shape[1] + 1), np.float32)
    values[:, 0] = intercept
    first = 0
    for region, identifiers in zip(regions, axes):
        query = pair_keys(*expand(identifiers))
        found = np.searchsorted(ordered, query, side="right") - 1
        require(np.all(found >= 0) and np.array_equal(ordered[np.maximum(found, 0)], query))
        targets = order[found]
        last = first + region.shape[1]
        values[targets, 1:] += projection_product(region, projection[first:last])
        first = last
    require(first == len(projection))
    values[rows % 9 < 3] *= 0.01
    packed = b"".join([rows.astype("<u2").tobytes(), cols.astype("<u2").tobytes(),
                       values.astype("<f4").tobytes()])
    return len(rows), base64.b64encode(compress(packed, 9)).decode()


def solver(rig, inputs):
    joint = {name: i for i, name in enumerate(rig.joints)}
    by_control = [joint[text.partition(".")[0]] for text in rig.controls]
    record = Cursor(rig.layers["rbfb"][1])
    record.lods()
    solvers = []
    for _ in range(record.word()):
        length = record.word()
        end = record.pos + length
        record.string()
        controls = record.array("u2")
        ids = record.array("u2")
        quaternions = record.array("f4")
        require(len(controls) == 4 and len(quaternions) == len(ids) * 4)
        radius, cut = map(decimal, record.array("f4", 2))
        kind, auto, metric, normalize, kernel, axis = record.array("u2", 6).tolist()
        require(record.pos == end and kind == auto == 1)
        solvers.append([by_control[controls[0]], round(radius * np.pi / 180, 11), cut,
                        normalize, axis, ids.tolist(), list(map(decimal, quaternions))])
    twists = {}
    record = Cursor(rig.layers["twsw"][1])
    for mode in ("twist", "swing"):
        for _ in range(record.word()):
            weights = record.array("f4")
            targets = record.array("u2")
            controls = record.array("u2")
            require(record.word(2) == 0 and len(weights) == len(targets))
            driver = by_control[controls[0]]
            twists.setdefault(driver, {})[mode] = [targets.tolist(), list(map(decimal, weights))]
    require(record.pos == len(record.buf))
    count, packed = regression(inputs["rbf_model.binary"])
    fields = dict(drivers=solvers, twists=twists, count=count, packed=packed)
    return "".join(f"export const {key}={compact(value)}\n"
                   for key, value in fields.items()).encode()


def face_transfer(cursor):
    require(cursor.word() == 2 and cursor.word(2) == 0)
    indices, blend, offsets = weights(cursor)
    cursor.skip(18)
    adjustment = cursor.array("f4", 1)[0]
    require(not cursor.matrix().size)
    displacement = offsets.copy()
    displacement[:, 2] += adjustment
    return indices, blend, displacement


def eye_contacts(data, marker, count):
    cursor = Cursor(data, "<")
    # Two disjoint eye regions each have a weight matrix before their shared
    # transfer map. The color-independent contact data follows that map.
    cursor.pos = marker - (24 + 4 * count)
    require(cursor.word() == 1 and cursor.word() == 0)
    influence = [cursor.matrix("f4").ravel() for _ in range(2)]
    require(cursor.pos == marker)
    face_transfer(cursor)
    require(cursor.word() == 2)
    cursor.skip(30)
    offset = float(cursor.array("f4", 4)[0])
    cursor.skip(13)
    locks = cursor.matrix()
    regularity, alignment, contact = cursor.array("f4", 3).tolist()
    ducts = cursor.matrix()
    factor = float(cursor.array("f4", 1)[0])
    params = dict(tear=factor, offset=offset, regularity=regularity, alignment=alignment, contact=contact)
    result = [("locks", locks, "u2"), ("tear", ducts, "u2")]
    for side in range(2):
        result.extend([
            ("side", cursor.matrix(), "u2"), ("points", cursor.matrix("f4"), "f4"),
            ("tris", cursor.matrix(), "u2"), ("match", cursor.matrix(), "u2"),
            ("weight", influence[1 - side], "f4")])
    return params, result


def triangulated_eye(rig, name):
    cells = []
    positions = rig.meshes[name][0]
    for face in rig.faces(name):
        if len(face) == 3:
            cells.append(face)
        else:
            a, b, c, d = face
            if np.linalg.norm(positions[a] - positions[c]) > np.linalg.norm(positions[b] - positions[d]):
                face = np.roll(face, -1)
            cells.extend((face[[0, 1, 2]], face[[0, 2, 3]]))
    return np.asarray(cells)


def face_archive(rig, inputs):
    # The export format uses explicit empty shape sets at each level and
    # three default behavior flags per joint. Preserve the short source
    # records separately so a round-trip can retain either representation.
    short = rig.layers["jbmd"][1]
    joints = len(rig.joints)
    require(short == bytes(4) and rig.shapes_end - rig.shapes_start == 8)
    rig.layers["jbmd"] = rig.layers["jbmd"][0], struct.pack(">I", joints) + bytes(joints * 6)
    result = Archive(rig)
    level_count = len(rig.levels)
    empty = struct.pack(">I", level_count) + bytes(2 * level_count) + struct.pack(">II", 1, 0)
    result.put("definition", rig.prefix[:rig.shapes_start] + empty + rig.prefix[rig.shapes_end:])
    result.put("originalPrefix", rig.prefix)
    result.put("shortJbmd", short)
    result.put("rotation", rig.rotations, "f4")
    result.put("parents", rig.parents, "u2")
    meshes = []
    index = {name: i for i, name in enumerate(rig.names)}
    for name, (positions, uv, _, _, topology, length) in rig.meshes.items():
        i = index[name]
        lod = next(j for j, ids in enumerate(rig.mesh_lods) if i in ids)
        meshes.append(dict(name=name, lod=lod, count=len(positions), bytes=length))
        result.put(f"uv{i}", uv)
        result.put(f"topology{i}", topology)

    def correspondence(target, source, cursor):
        i = index[target]
        meshes[i]["driver"] = index[source]
        indices, blend, offsets = face_transfer(cursor)
        require(len(indices) == meshes[i]["count"])
        result.put(f"ids{i}", indices, "u2")
        result.put(f"w{i}", blend, "f4")
        result.put(f"delta{i}", offsets, "f4")

    levels = Cursor(inputs["face_lod_generation.binary"], "<")
    require(levels.word() == 2)
    for _ in range(levels.word(8)):
        levels.string()
    drivers = {levels.string(): levels.string() for _ in range(levels.word())}
    for _ in range(levels.word()):
        target = levels.string()
        correspondence(target, drivers[target], levels)
    # Four LOD0 meshes originate in the expression asset rather than the
    # regular LOD graph. Locate each by its validated unique vertex count.
    source = Cursor(inputs["asset_generation.binary"], "<")
    eye_regions = {}
    for base in ("saliva", "cartilage", "eyeEdge", "eyeshell"):
        target = base + "_lod0_mesh"
        count = meshes[index[target]]["count"]
        source.pos = source.buf.index(struct.pack("<IHQ", 2, 0, count))
        if base in ("eyeEdge", "eyeshell"):
            eye_regions[index[target]] = eye_contacts(source.buf, source.pos, count)
        parent = "teeth" if base == "saliva" else "head"
        correspondence(target, parent + "_lod0_mesh", source)

    for _ in range(levels.word()):
        i = index[levels.string()]
        require(levels.word() == 1)
        meshes[i]["snap"] = index[levels.string()]
        seam = np.column_stack([levels.array("i4", levels.word(8)) for _ in range(2)])
        result.put(f"pair{i}", seam, "u2")

    for i, (params, fields) in eye_regions.items():
        meshes[i]["eye"] = params
        for j, (name, data, dtype) in enumerate(fields):
            suffix = "" if j < 2 else f"_{(j - 2) // 5}"
            result.put(f"{name}{i}{suffix}", data, dtype)
    for i, name in enumerate(("eyeRight_lod0_mesh", "eyeLeft_lod0_mesh")):
        tag = name.encode() + struct.pack("<BI", 1, 1)
        source.pos = source.buf.rindex(tag) + len(tag)
        result.put(f"eye{i}", source.matrix("f4"), "f4")
        result.put(f"faces{i}", triangulated_eye(rig, name), "u2")
    return result.encode(b"FFA1", meshes=meshes)


def verified(entry):
    # Hash exactly the bytes that will be parsed, even if the source cache
    # changes between the host's verification and launching this process.
    with Path(entry["path"]).open("rb") as stream:
        data = stream.read(entry["bytes"] + 1)
    require(len(data) == entry["bytes"] and hashlib.sha256(data).hexdigest() == entry["sha256"])
    return data


def main():
    require(sys.version_info >= (3, 10))
    require(sys.argv[1:] in ([], ["--check"]))
    if sys.argv[1:]:
        return
    inputs = {name: verified(record) for name, record in json.load(sys.stdin.buffer).items()}
    combined = Rig(inputs["body_head_combined.dna"])
    Path("0").write_bytes(body_archive(combined, inputs))
    Path("1").write_bytes(face_archive(Rig(inputs["SKM_Face.dna"]), inputs))
    Path("2").write_bytes(state_archive(combined))
    Path("3").write_bytes(solver(combined, inputs))


if __name__ == "__main__":
    main()
