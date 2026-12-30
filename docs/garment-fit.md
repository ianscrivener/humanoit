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

## Missing data

Call `garmentSupport(body,model,item,engine)` before fitting a layer.
It returns a status and a reason. A missing package or mismatched project
uses the same response as foot contact. A missing measurement makes the
affected piece unsupported. The editor leaves the saved layer intact and
can still fit the other pieces.

Run `node --test tests/platform/garment-fit.test.mjs` to compare cuts after
reordering the dress form's vertices and joints and splitting its head.
