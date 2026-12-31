# Private fitting room

Run from the repository root in Node 24. The lead needs the installed local character packages used by the Epic body solver. Use a saved copy of the approved wearer. Keep the project, packet, pieces and outputs in a private directory outside every checkout and synced folder. The packet includes the wearer's full body geometry. Never commit, publish or upload it.

```sh
work="$HOME/PrivateFit"
node scripts/fit/room.mjs packet "$work/model.humanoit" "$work/body.json"
node scripts/fit/room.mjs render "$work/body.json" "$work/pass1" "$work/shirt.garment.json" "$work/belt.garment.json"
node scripts/fit/room.mjs render "$work/body.json" "$work/detail1" "$work/shirt.garment.json" --ids=shirt --angles=0,45,90,180 --view=0,1200,0,600
```

Create the private parent directory first. Each output must be new. The CLI reads local files without starting a server or contacting the editor. Generate one packet per wearer revision and point all local workers at that same file. Compare the packet `id` with `body` in each output's `inspection.json`. Regenerate after body or solver changes.

## Author against version 1

The packet uses the editor's neutral spread-arm fittingPose. Coordinates are world millimetres, +Y up, +Z forward, +X toward the wearer's left. `positions` is flat XYZ and `indices` contains zero-based triangle triples. Each joint has `name`, `xyz` and world quaternion `xyzw`. Dimensions include bounding-box `min`, `max`, `size`, solver `stature` and `waistY`. Each horizontal section every 20 mm stores `y` and flat `segments` in x1,z1,x2,z2 order. Segments are unsorted and include all intersecting limbs. Use triangles for finer measurements.

Provide one or more .garment.json wardrobe envelopes with unique item IDs. The command cuts projectGarment (absolute XYZ mm), projectShoes and projectProp (their usual local frames). It draws all supplied pieces regardless of visibility unless filtered by comma-separated IDs. For example, a tiny synthetic test panel uses

```json
{"version":1,"items":[{"id":"shirt","type":"projectGarment","geometry":{"version":1,"parts":[{"region":"panel","positions":[-100,1100,220,100,1100,220,0,1300,220],"indices":[0,1,2]}]}}]}
```

## Measure a fitted panel or sleeve

For an editable first cut and trim that follows its edge, start with [the fitted panel example](../../skills/humanoit-clothing/references/room-cut.md). For a custom recipe inspect the available cuts first. This prints a few measurements in your private terminal.

```sh
node --input-type=module - "$work/body.json" <<'JS'
import {readFileSync} from 'node:fs'
import {wearerSections} from './scripts/fit/room-packet.mjs'
const packet=JSON.parse(readFileSync(process.argv[2],'utf8'))
const {torso,arm_l,arm_r}=wearerSections(packet)
for(const [name,s] of Object.entries({torso,arm_l,arm_r})){
  if(!s){console.log(name,'unavailable');continue}
  console.log(name,s.min,s.max,'missing',s.missing)
  const d=s.waist??s.elbow
  if(s.levels.includes(d))console.log('front sample at',d,s.at(d)[0])
}
JS
```

New packets with valid neutral anchors and arm masks include `sectionLabels`, one character per vertex inside the packet hash. Labels identify candidate torso (`t`), left arm (`l`), right arm (`r`) and excluded (`-`) vertices. The reader uses the majority label on each triangle. Legacy packets can still render. Regenerate the packet from the approved project if the reader reports missing labels. Never copy labels between wearers.

- `torso.waist` and torso levels are absolute world Y in mm. Arm levels are distances in mm along the shoulder–elbow–wrist path. Each arm has its own `elbow` and `wrist` distances. The cutting plane turns with that arm.
- `levels` lists successful probes every 10 mm and at available landmarks. `min` and `max` bound those probes. Check `missing` for failed probes within the interval. A region with no usable probes is `null`. Do not connect across missing cuts.
- `at(d, count=48)` cuts the packet triangles at the requested level, including between probes. It returns 3–512 world XYZ triples in mm, equally spaced around the perimeter without a repeated endpoint. `frame(d)` gives the origin (torso section bounds center or arm joint path) and unit vectors. A ring starts on the positive `front` ray and travels toward `across`, with `front × across = axis` pointing up the torso or toward the wrist.
- Open, branched or multiple contours and ambiguous front crossings fail. Inspect the raw triangles or change construction near a shoulder join. Never treat missing body evidence as a circular limb. Use the same recipe for preview and export, then check the actual rest fit and the bent pose.

## Inspect

Default 1280 px orthographic PNGs use the wearer's bounds alone. Positive yaw moves the camera from front toward +X. Use the same `--view=x,y,z,span` in mm for every detail comparison. Increase span to include oversized pieces. The report records each piece's bounds and triangle count plus the camera and angles.

Default views show the raw cut. For a small paired review with the editor's initial stretch projection and [contact diagnostics](room-compare.md), use a fresh output directory.

```sh
node scripts/fit/room.mjs render "$work/body.json" "$work/fit1" "$work/shirt.garment.json" --size=384 --angles=0,90 --compare
```

Use these opaque flat-shaded cuts for geometry, registration and rough overlap checks. Both modes omit drape, motion, base coverage, hair, material maps and Studio lighting. They cannot certify clearance, construction or photographic fidelity. Follow the clothing guide for final editor review.
