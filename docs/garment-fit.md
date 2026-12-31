# Garment measurements

A cutter reads the evaluated model and its body. Supply only the measurements
the character can provide. The [dress form](../scripts/clothing-cards/form.mjs)
shows a minimal example without character packages.

## Tapes

Put the waist and hip measurements on `model.tapes.waist` and
`model.tapes.hips`. Each tape has a circumference in centimetres (`cm`)
and ordered surface samples. A sample `[i,j,k,a,b,c]` describes the point
`a × positions[i] + b × positions[j] + c × positions[k]`, where each index
selects an XYZ vertex in metres. Use indices into the evaluated surface.

Measure the circumference on the shaped body. The same anchors follow the
pose. The cutter averages their heights in the fitting pose, while a
waistband uses their rest positions for pressure. The warm-up jacket and
track trousers use hip circumference for clearance.

## Head

Each engine maps [its own mesh](../src/epic/head-landmarks.js) to vertex
indices on `body.landmarks`. Pass them to `headFrame(positions,body.landmarks)`.
Left and right are the wearer's.
The cheeks define the lateral axis. The chin and forehead orient the frame.
Glasses also use the nose bridge and the eye, cheekbone, ear and hinge
on each side.

```js
const {forehead,chin,noseBridge,left,right}=body.landmarks
const {cheek,eyeOuter,cheekbone,earTop,hinge}=left
```

For the beanie supply a joint named `head` and `body.headRanges`, a list of
half-open vertex intervals `[start,end)` covering the crown and hat band.
Keep these bindings and tapes plain so fitting and motion workers can
receive them by structured clone.

## Garments with their own skin

A `projectGarment` may carry its own bone weights. It then moves by those
weights instead of by the nearest body surface.

The geometry is `version: 3` with exactly one part, a `skin` record and an
optional `wearer` record. `skin` names joints, their bind positions and the
weights of each vertex. It may name body vertices which the cloth covers.
They are not drawn while every region is opaque and none uses a sheer fabric
(sheer knit, silk hosiery or lace). Where the author sank the cloth into skin
which it covers, that skin shows once the cloth is made transparent. `wearer`
is the body its author made it on. With it the garment is refitted to a
character with the same vertices and skeleton. A wearer without a skin is
refused, and so is version 2. Version 1 is stored as before.

For an importer, use the existing single-item `.garment.json` envelope.
Set the item's `type` to `projectGarment`. In `geometry.parts[0]`, supply a
region name, XYZ `positions` in millimetres in the bind pose, and triangle
`indices`. Put the following fields in `geometry.skin`.

| Field | Value |
|---|---|
| `version` | `1` |
| `joints` | Unique joint names matching the destination skeleton |
| `bindJoints` | Flat XYZ triples **in metres**, one per joint, in the same space as the mesh |
| `influences` | Fixed number of slots per vertex, from 1 to 12 |
| `indices` | Base64 of little-endian unsigned 16-bit indices into `joints`, in vertex order |
| `weights` | Same encoding and count as `indices`. Fill unused slots with zero weight and a valid index. Each vertex needs a positive total. Weights are normalized on import. |

When refitting across builds, use [encodeWearer](../src/clothing/garment-wearer.js)
on the source body's frame in metres in the same bind pose. Set the result
as `geometry.wearer`. Keep this project data private. The
[synthetic sleeve test](../tests/clothing/wearer-fit.test.mjs) shows the
complete record and checks both arm poses after reopening. This input format
requires a conversion step for a loose FBX or GLB.

The live editor shows a joint-driven preview while a worker computes the
refit. Judge the fit once the garment settles. Repeated body changes supersede
older work and each finished fit follows the latest pose.

The refit moves cloth with the skin around it. Beside skin of another part of
the body, such as a wide skirt by the hands, cloth follows the nearest skin of
its own part. With none of that in reach, or far from all skin, it follows its
joints: it moves by the average movement of the skin on them, shifted, not
turned. Cloth farther than about 10 cm from the skin follows its joints more
than the skin near it. A narrow skirt can still fold or bunch visibly below the
hips on a body of another build, where the cloth passes from the skin of the
trunk to that of the thighs. Check such a garment on the target body.

A character which lacks a joint, or has another vertex count or skeleton than
the wearer, leaves the layer out and the panel names the reason.

The `wearer` record is the shape of a body. A `.garment.json` with one cannot
be saved, and the website keeps no outfit with one. Community presets take
neither record. Hide a garment with its own skin weights before exporting a
model. Visible weighted garments prevent model export. Even when they are
hidden, save the editable project separately. Local assembly omits the
editable project so it cannot include the original wearer.

The refit clears the skin in the rest pose only. A posed garment follows its
joints and nothing collides it with the body, so skin can show in wide poses
and layers can cross. The fitting room neither poses nor refits these
garments.

Humanoit 1.5.0 and older cannot open a project with such a garment.

### Stored maps and the look of the author

Besides embedded `data:` images, the maps of such a garment may stay in the
project's assets. A material names one by the SHA-256 of its PNG bytes, in
lowercase hex: `asset:<hash>` for the base colour and surface normal maps,
`asset:<hash>:orm` for roughness and occlusion. An ORM image is linear.
Occlusion is read from red, roughness from green, and metalness is not read.
The two ORM slots are independent: replacing or clearing one leaves the other.
No other slot takes a reference, and a malformed one is dropped. The panel
shows `Imported map` instead of a picture.

A garment uses up to 4 stored maps and a project up to 12, under 100 MB
together. Each is a PNG of 1 to 4096 pixels a side. The bytes are not part of
the 32 MB wardrobe file. Stored maps and embedded images share one 512 MiB
decoded texture budget, including mip levels. Identical texture and sampler
pairs count once, including the two slots of a shared ORM image. They are kept in the browser's
store and travel in the project archive under `assets/`, for as long as a slot
or the look of the author names them.

`author` is the look its author gave the garment: a `material` which names
stored maps only, and optionally a `baseCoverage`. Reset returns the garment or
one region to that material, and Reset of the whole garment also returns that
coverage.

A wardrobe with a stored map or an `author` is written as version 3. A garment
which names a stored map, in a slot or in its `author`, cannot be saved as a
`.garment.json` or imported from one: save or open the project instead.

## Missing data

Call `garmentSupport(body,model,item,engine)` before fitting a layer.
It returns a status and a reason. A missing package or mismatched project
uses the same response as foot contact. A missing measurement makes the
affected piece unsupported. The editor leaves the saved layer intact and
can still fit the other pieces.

Run `node --test tests/platform/garment-fit.test.mjs` to compare cuts after
reordering the dress form's vertices and joints and splitting its head.
