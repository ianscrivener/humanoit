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

## Inspect

Default 1280 px orthographic PNGs use the wearer's bounds alone. Positive yaw moves the camera from front toward +X. Use the same `--view=x,y,z,span` in mm for every detail comparison. Increase span to include oversized pieces. The report records each piece's bounds and triangle count plus the camera and angles.

Use these opaque flat-shaded cuts for geometry, registration and rough overlap checks. The tool omits stretch contact correction, drape, motion, base coverage, hair, material maps and Studio lighting. It cannot certify clearance, construction or photographic fidelity. Follow the clothing guide for final editor review.
