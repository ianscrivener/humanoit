# Inspect a private cut before importing it

This workflow covers version 1 project meshes. Inspect weighted version 3 garments in the editor with their own binding.

Use [one approved wearer packet](room.md) for every version of a cut. Keep all paths private. Begin with the cheapest view that shows the feature. Turn on contact diagnostics when reviewing a new cut, altered fit or supporting layer.

```sh
work="$HOME/PrivateFit"
node scripts/fit/room.mjs render "$work/body.json" "$work/rough" "$work/top.garment.json" --angles=0 --size=384
node scripts/fit/room.mjs render "$work/body.json" "$work/fit1" "$work/top.garment.json" --angles=0,90 --size=384 --compare
```

Add files in wear order, inside out. Include the actual lower layers. Use a fresh output directory for each comparison. Keep the wearer, item IDs, layer order, angles, size and view fixed. For a tighter elbow view use the reported XYZ in mm and a span, for example `--view=325,1150,30,240`. Pixel size ranges from 128 to 1280. A smaller picture reduces raster work. The optional triangle checks still use the full cut.

## Which change will help?

Look at the raw cut in `0.png` and the initial skin projection in `0-fitted.png`. Check the same feature from the side. Read `pieces[].comparison` in `inspection.json`.

- If both versions miss the same silhouette, change the controlling section, ease or path in the private recipe. Regenerate tape from the finished edge. Protect the opening and check the neighboring section.
- If only the fitted view changes, inspect `moved`, `maxMoveMm`, `region` and the zero-based `vertex` of the largest shift. Check skin intersection and binding before moving the whole pattern. Rigid pieces retain their authored shape.
- Under `raw` and `fitted`, each region records skin samples. `inside` counts vertices with both a negative nearest-face sign and outward exits on opposite Z rays. A negative `minGapMm` means penetration. `worstVertex` and `xyzMm` locate the minimum among classified samples. Disagreement or ambiguous normals increment `unknown`. Null means there was no classified sample. Inspect openings and folded or intersecting surfaces directly.
- Read `surfaces` even when no vertex was inside. It compares the piece with the body and each earlier piece. Crossings, touches and gaps below 2 mm count **triangle pairs**. `minDistanceMm` is unsigned. `samples` identifies the affected region and triangle. Review intentional joins separately. A collapsed triangle or `complete:false` needs investigation. A pair limit can leave checks incomplete.
- If a layer crosses a lower garment, revise the spacing or support in the cut. Initial skin projection does not resolve layer contact. Recheck the support alone and with the layer worn.

Record the affected feature, source view, target, actual minus target in mm or px, controlling parameter, attached parts and a neighboring feature to preserve. Distinguish guessed geometry from visible measurements. Repeat a held-out angle or motion once the cut is stable.

The preview runs the editor's initial body projection in the spread-arm fitting pose. It omits subsequent adjustments, drape and animation. It does not modify the import file. Use the same recipe for export. Show the actual editor draft early and follow [the wizard's worn outfit checks](../../skills/humanoit-wizard/SKILL.md#verify-the-worn-outfit) for approval.
