# Regional character fit recipes

Fit checks should be local, opt-in, and measured in the posed 3D geometry.
A reproducible recipe identifies its garment or accessory region, explicit
correspondences, required poses, physical units, authored limits, and
measured pass/fail result. A single straight-on screenshot is not a fit test.

`src/clothing/regional-fit-recipes.js` provides eight starter recipe families.
They share five local measurements:

| Family | Measurements to author |
| --- | --- |
| Elastic cuffs, arm bands, stocking welts | Signed surface gap and tangential offset; ring axial spread; seam join |
| Necklaces and collars | Local contact, closure/attachment distance |
| Belts and linked straps | Belt-to-body gap and connector join |
| Headwear and trims | Head-relative surface contact and frill/band join |
| Bows and fasteners | Anchored knot/fastener join and selected layer clearance |
| Layered hems | Explicit lining overlap/contact samples and seam join |
| Rigid shoes | Uniform scale and preserved source edges/orientation; foot clearance; support plane |
| Rigid accessories | Authored uniform scale, preserved source edges, attachment/contact |

Pierced jewelry is separately covered by #205's two-point piercing and
hardware-link primitives; do not duplicate those or the existing finger,
toe, wrist and pose-corrective solvers. Other relevant regional contact
work includes #198, #196 and #192.

Example: a band recipe could include two checks, each with a local input
key and required poses:

```js
const recipe = {checks:[
  {id:'band-seating',kind:'contact',input:'cuffPatch',poses:['rest','arm-down','arm-raised'],
   limits:{minGap:0,maxGap:0.002,maxTangent:0.001}},
  {id:'band-shape',kind:'band',input:'cuffRing',poses:['rest','arm-down','arm-raised'],
   limits:{maxAxialSpread:0.001}}
]}
const result = evaluateRegionalFit(recipe, localFrames)
```

The example limits are illustrative, not human anatomical or garment
standards. Contact samples are explicit `{surface,part,normal}` triples;
seams use paired `{a,b}` points; band inputs contain a local origin, axis
and ring points; rigid scale inputs declare source/fitted points, edges,
scale and an optional non-coplanar orientation witness; floor samples
are signed distances to the authored support plane. Coordinates and
distances are metres. Scale is dimensionless. Do not infer sampling
coverage from an arbitrary set of points. Missing or invalid required
samples and poses cannot yield a passing result.

The evaluator is non-mutating; it reports each check per pose and can
be called by import/build QA without a whole-avatar render. Add a new
synthetic test using the `tests/clothing/*-fit-qa.test.mjs` naming pattern.
The existing `npm run test:public` command (already required before the
CI web build) discovers these tests. Run only fit recipe tests with
`node --test "tests/clothing/*-fit-qa.test.mjs"`.

These fixtures exercise regional measurement logic, not automatic
fitting, actual mesh intersection, garment material or physics simulation.
Production acceptance still requires correctly scoped correspondence
generation, full-mesh/layer collision tests, multi-angle close-up visual
review, and actual motion or cloth/hardware sweep validation. Preserve
private character geometry and per-asset tolerances locally. No schema
change, new runtime defaults or private fixture data is introduced.
