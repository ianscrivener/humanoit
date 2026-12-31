# Articulated accessories

Use **Clothing → Accessories** on an Epic character. Each piece follows an existing
joint. Its own bones, geometry and weights belong to the project. Editing the piece
does not refit the wearer or change the garment pipeline.

## Try it in the web editor

1. Save a new project copy. Under **Add a kit**, choose **Succubus** and add the kit.
   Or use **Attach original GLB** to select an anchor, side and clip index before
   choosing the file. Use metres and place the intended socket at the origin.
2. Select a piece. Adjust its offset in millimetres, rotation, scale or individual
   joint angles. Use **Mirror adjustments** for paired IDs ending in `_l` and `_r`
   or containing `left` and `right`. Disable it for independent folds.
3. Try **Preview**, scrub, then **Check contact** at several times. Inspect crossings
   at the mount separately from the rest of the body and garments. Near pairs and
   stretched or collapsed triangles need review. An incomplete scan is inconclusive.
   These checks do not constrain motion or guarantee clearance between samples.
4. Hide one piece, undo, redo, then save and reopen. Check its visibility and show
   it again before export. Keep a copy for older editors that do not know this field.
5. Use **Animation rig GLB** to retain the full facial rig and clips. Posed GLB uses
   the current fit. Hidden pieces stay in the project and are omitted from export.
   Visible pieces block game GLB, VRM and OBJ to avoid losing their local rigs.

The ten procedural kits are fitting aids. They need individual adjustment and
material work. Merfolk add fins and retain the original leg rig. Sway is procedural.
Arm link samples the matching clavicle and hand. Large imported rotations can stretch
a membrane. Reduce source motion and test the socket rotation and root clearance.

## Data and integration

`src/accessories/contract.mjs` is the version 1 validator. **Load set** accepts a
JSON array like `fixtures()` in `catalog.mjs`. A portable project with pieces
stores this array as `accessories.json` and its SHA-256 as `accessoriesHash` in
`project.json`. At most 64 pieces and 48,000,000 encoded bytes are allowed.
Existing overall project limits still apply.

| Field | Meaning |
| --- | --- |
| `version, id, label, kind, side, visible` | Version 1, unique ID, UI label, `rigid`, `chain` or `branch`, `left`, `right` or `center`, and visibility |
| `anchor, offset, rotation, scale` | Exact body bone name, translation in metres, rotation in degrees and positive XYZ scale in the socket frame |
| `source` | Display name and optional SHA-256. An optional attachment slot must match that digest. A standalone import embeds the supported mesh data and records the original digest. Keep the original file for reauthoring. |
| `joints` | Up to 256 named local bones. Root parent is −1. Every other parent precedes its child. Local position in metres, optional unit XYZW quaternion, Euler pose in degrees, role and gain. |
| `parts` | Indexed triangles with positions, optional normals, UVs and colors, and four joint indices and weights per vertex. Use zero padding. Positive influences must be distinct and sum to one within 0.00001. |
| `parts[].material` | Name, hex color, scalar properties and optional base color and normal images. A project source can reference embedded image indices. |
| `tracks, motion, mounts` | Local quaternion keys in seconds, motion controls and optional bounded socket contact regions. |

Import accepts a self-contained rigid assembly or one connected skin in bind pose.
Use indexed or ordinary triangle lists, UV0 and embedded PNG or JPEG images.
Select one linear joint rotation clip. Animated translations or scales, extra
influences, morphing accessories, external resources and unsupported material
channels fail explicitly. There is no fallback to body surface weights.

`mountAccessory` drives preview. `addAccessories` adds sockets and skins to the
temporary export scene, extends clips without modifying the originals and returns
a cleanup function. The exported skin palette includes the ancestor path and socket.
Use `node.extras.accessory.paletteOffset` for the first local bone. Positive joint
indices shift by that offset. Duplicate scene names are disambiguated while the
original labels remain in extras.

Run `node --test "tests/platform/accessory-*.test.mjs"` with the editor dependencies
installed. The fixtures generate their own geometry, poses and image samples.
The synthetic large-rig test exercises GLB compaction and re-import, independently
of any character package or native engine.
