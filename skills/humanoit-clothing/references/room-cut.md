# Draft a fitted panel with attached bands

Use this for close-fitting cloth supported by the torso or arm. The example makes a strapless top with a waistband and two separate arm sleeves with raised cuffs. The three panels belong to one removable garment. The shoulder is deliberately open. A set-in sleeve needs a real shared armhole. A loose coat needs sewn panels, seams and a drape solve.

## Cut and compare

Use Node 24.3+ in a matching Humanoit checkout. Start with the lead's approved spread-arm [wearer packet](../../../scripts/fit/room.md). Work in a private directory outside repositories and sync folders. Keep each output under a new name. Never upload body packets or cut recipes.

1. Record the wearer revision, intended layers and three identifying features. For example, take the opening height from the front, the standing depth from the profile and the cuff width from the nearest clear detail. Label hidden spans as estimates. Keep one view or pose aside for review.
2. Generate a starting recipe. Edit it in the private directory. Treat every default ease and band width as an example. Remove panels the design does not need. Give the garment a distinct ID and name.

```sh
work="$HOME/PrivateFit"
node scripts/fit/room-cut.mjs "$work/body.json" example "$work/cut.json"
```

3. Cut that recipe and inspect one small plain view before committing to detail. Both commands read local data only.

```sh
node scripts/fit/room-cut.mjs "$work/body.json" "$work/cut.json" "$work/top.garment.json"
node scripts/fit/room.mjs render "$work/body.json" "$work/draft" "$work/top.garment.json" --size=384 --angles=0
```

4. Check the [raw and fitted pair](../../../scripts/fit/room-compare.md) against the target under the same camera. Preserve the same angles and framing across edits. Include supporting pieces before outer layers when testing contact. If the raw panel matches but the fitted edge moves, inspect the projection and contacts before changing the pattern.

```sh
node scripts/fit/room.mjs render "$work/body.json" "$work/pair" "$work/top.garment.json" --size=384 --angles=0,90 --compare
```

5. Import the same validated `.garment.json` using the [project workflow](../../humanoit-wizard/SKILL.md#project-garments). Keep the early live preview. Check a bent elbow, relaxed arms and the withheld view before adding detail. Inspect the other layers and remove and rewear the garment. Complete [material review](materials.md) and [independent review](../SKILL.md#who-can-accept-the-work) on the current revision. Only the artist decides acceptance.

## Edit the parent shape

A recipe carries `version: 1`, the exact packet ID in `body`, the garment `id`, `name` and an array of `panels`. This example shows one panel. Substitute the measured distances for this arm.

```json
{
  "support": "arm_l",
  "region": "sleeves",
  "count": 32,
  "rows": [[110, 4], [245, 10], [483, 4]],
  "bands": [{"edge": "end", "region": "cuffs", "width": 25, "lift": 2}]
}
```

- Each row is `[level, ease]` in mm. Use increasing levels. Torso levels use world Y. On `arm_l` and `arm_r`, measure down each arm from its own shoulder toward the wrist. Check the [available levels](../../../scripts/fit/room.md#measure-a-fitted-panel-or-sleeve) first. For missing or ambiguous sections inspect the underlying triangles and author a custom panel, or use a sewn pattern. Do not substitute a guessed ellipse or splice across missing data.
- Ease is a 0–100 mm outward distance in the section plane. The builder interpolates between controls. It expands the sampled perimeter and takes the outermost point on each ray. Set `"bridge": true` on the torso to span the front hollow between the two forward peaks. The larger of that span and the skin support wins. Actual triangle gaps can differ between rays and between levels. Check them in the paired report.
- `count` sets 12–128 columns around the body, default 48. The UV seam runs down the back or under the arm. Keep density fixed while evaluating shape. All parts together must fit 24 parts, 40,000 vertices and 80,000 triangles.
- One optional band per `start` or `end` edge follows the corrected panel. `width` runs along the level axis. `lift` raises the middle of the band in mm along the panel normals. Both lips share the underlying edge positions. Separate region names let the editor dress the bands independently. These are surface details. Inspect their contact again after binding and motion.
- If the elbow measures 8 mm too wide across the front, try 6 instead of 10 mm ease at level 245. Leave both end rows alone. Check the signed width error, the wrist opening and profile again. A projection in pixels requires calibration before treating it as millimetres.
- The editable source is the private recipe. Recut after any change. For a new wearer regenerate the example, transfer the intended ease and remeasure the landmarks. The output is inert version 1 `projectGarment` geometry with millimetre UVs. It carries neither the recipe nor a live link to the wearer.
