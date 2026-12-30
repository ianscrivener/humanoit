---
name: humanoit-hands
description: Fit or critique Humanoit hand identities, crossed fingers, wrist poses, raised fingernails and skin against a drawing, photograph or motion reference. Diagnose shape, contact, growth direction and shading.
---

# Fit hands to a reference

Use the [shared fitting workflow and comparison CLI](../humanoit-fitting/SKILL.md) to freeze the source view, preserve the project and compare at matched scale. Label anatomical left and right before assigning controls. A crossed left hand can fill the right side of the picture.

For a working example on a loaded MetaHuman, **Hands → Shape → Hand identity → Open crossed hands study** opens a separate project with paired pose, camera and lighting. Applying **Tapered almond** alone keeps the recipient's gesture by default. Use **Include finger pose** only when transferring the gesture.

## In the first ten minutes

Capture the matched pair and a side view. Get the tips **and** bends on the correct side of each crossing before fitting widths. Check the darkest finger gap and a nail end view now. A well-placed tip can still hide a missed knuckle or a plate poking through the next finger. Save the original settings privately.

For the first comparison run [hand-profile.mjs](../../scripts/fit/hand-profile.mjs) on registered PNGs at identical dimensions. Mark each visible long finger once on the reference. In a private `marks.json` give its PIP and DIP centers in pixels from top left, then approximate **half** the shaft width in pixels. Omitting the radius estimates 26% of projected segment length. For foreshortening, measure it yourself. Here is a two-finger example for transparent backgrounds.

```json
{"mask":"alpha","fingers":{"left.index":[[42,29],[39,72],10],"right.ring":[[92,31],[95,75],11]}}
```

```sh
node scripts/fit/hand-profile.mjs "$study/marks.json" "$ref" "$before" --overlay > "$study/start.json"
# After one targeted change, use the same pixels across all three frames.
node scripts/fit/hand-profile.mjs "$study/marks.json" "$ref" "$before" "$trial" --overlay > "$study/trial.json"
```

- Open the PNG at `overlay` in the report. Yellow marks the projected joint and midshaft widths. Cyan and pink sample opposite sides. Check that both strips lie on skin in every frame. Exclude nails, occluders and background in **all** inputs using transparency. For plain backdrops use `"mask":"light","threshold":40` for brighter skin over black, or `"mask":"dark"` for darker skin over white. Adjust the threshold by inspecting the overlay. Shadow and lighting changes can shift threshold edges. Confirm small width differences with alpha masks.
- Read `summary` first. Review missing widths, missing gradients and the named worst fingers. A missing measurement is unresolved. `pipDriftPx` measures transverse center displacement at the reference joint only. Check flexion and shifts along the finger visually. `ratioErrorPp` is projected PIP/shaft ratio minus reference in percentage points. A positive error can mean a wide joint **or** a narrow shaft. Check each width before changing one. If several controls interact use [measured probes](../humanoit-fitting/references/measure.md#turn-measured-control-responses-into-a-candidate).
- For photos check `skin.meanLuma` and `skin.redGreen` per digit. The latter is pink strip minus cyan in 8-bit R−G, measured right minus left or bottom minus top as shown by `axis`. `uncertainRedGreen` includes weak signals and signs sensitive to a one-pixel shift. If several fingers show `reversedRedGreen`, test **Style → Scene → Close-up lighting → Fill spotlight**. Aim at the centered hands, vary **Fill rotation** first, then **Fill color** in a separate pass. Hold exposure and anatomy fixed. Reject gains that damage wrist color, nail highlights or the contact shadow. For drawings judge line weight, taper and gap shapes directly.

## Find the first mismatch

1. **Place the wrists and palms.** Mark each wrist axis, thumb web, knuckle row, bend, pad tip and visible nail root. Identify which hand sits in front at each crossing. Compare the gaps between fingers as carefully as the outline. Check a side view for penetration or floating before changing dimensions.
2. **Separate pose from proportions.** If a tip lands correctly but the bend misses, check MCP, PIP and DIP flexion and axial rotation in **Hands → Pose**. If the bend stays misplaced across views, use **Shape → [finger] → PIP position** or **DIP position** to redistribute length. The thumb has one IP joint. Inspect its base, IP and nail axis together. A hidden thumbnail may need thumb roll before any nail edit.
3. **Measure each finger separately.** In **Hands → Measure**, compare both neutral hands and export the CSV if useful. The mirrored grid reads the left side. Guides follow the pose. For long fingers, divide PIP width by shaft width halfway to the DIP. A correct mean can hide a wide index and a narrow ring finger. Compare each ratio with its own reference section perpendicular to the finger, accounting for foreshortening. Investigate unexplained left/right differences in neutral before accepting the projection.
4. **Make a local correction.** Use Shaft width, PIP width, DIP width and joint bias independently. Try **Palm → Outer palm width** for a gap behind a crossing finger when the knuckles already align. Widening the whole palm moves every fingertip. Check the thumb web from both sides after changing its depth.

## Use the editor through MCP

With control permission, call these tools separately. Repeat the measurement for the right hand. Capture also requires viewport permission.

```js
humanoit_measure_extremity({area:'hands',side:'left'})
humanoit_list_controls({ids:['digits.left.indexPipPosition','digits.left.indexJointWidth','digits.left.indexShaftWidth','hand.left.veinPattern']})
humanoit_capture({focus:'handPair',angle:'triptych',width:1536,height:512})
```

Read `digits[].segmentsMm`, `pipWidthMm`, `midShaftWidthMm` and `pipToShaft`. The ratio is unitless. Null means inapplicable or unavailable. `widthMm` samples the distal segment. Use the slider's returned units and locks. Send a small `humanoit_set_controls` batch with each current value as `expected`, then remeasure. Editing `hand.left.*` enables detailed skin on that side. Use the triptych for alternate views and retain the original matched camera for the primary comparison.

## Inspect the nail before polishing it

- Under **Hands → Shape → Nails**, enable **Raised fingernails**. Exit Wireframe. In MCP, `digits.left.fingerPlates` or its right-side equivalent accepts 0 (off) or 100 (on). Plate adjustments require that side enabled. You can enable it and adjust the plate in one batch. Switching off preserves the settings. Check every plate along its own fingertip, in profile and from below. A convincing front outline can hide a sideways tip, hooked extension or lifted root.
- For short nails, start with the **Natural short** chip under **Nails**. It changes only the nails, and **Free edge** below zero ends the nail short of the fingertip.
- Check finger rotation and cuticle reach first. **Plate width adjustment** resizes the shell independently of the pad. **Side-to-side tilt** rolls the shell around the growth axis. Avoid steering a tip toward an image landmark with tilt. For one overlong thumbnail, use **Thumb → Free edge adjustment**. When the shared free edge reaches zero, negative adjustments stop at the fingertip. As the shared edge moves from 0 to −2 mm, the adjustment gradually takes full effect. Cuticle reach keeps the tip fixed. Lengthwise curve affects the entire side.
- Run **Hands → Measure → Check nail overlap** after changing the pose or extension. It checks other plates and skin in this pose only. It skips the plate's own finger. Inspect the attached bed separately at full detail for skin triangles poking through, daylight under the root and a stale painted rim. Recheck in flexion.
- For implementation work, reuse [the bed fitter](../../src/extremities/finger-nail-fit.js). It registers the terminal bone and fits a straight axis through seven fingertip sections using sidewalls and the dorsal crest. Sample triangle interiors for contact. Exercise [plate seating](../../tests/extremities/finger-plate-seat.test.mjs) and [decoded export](../../tests/extremities/finger-nail-export.test.mjs) when changing the mesh or finish.

## Judge the finish under a second light

For photographs, compare skin-only strips across each visible shaft, excluding borders, nails and occluders. Compare brightness and the change in red minus green from screen left to right. If most gradients run backwards, test fill direction and tint before repainting skin. Check shadow width across each bend. In **Hand surface → Detailed skin**, separate joint relief, pale crests, surrounding warmth and sheen. Reject repeated white tendon stripes, dark carved grooves and smoothness that erases the bends. For drawings, preserve intentional simplification, taper, line spacing and shadow shapes.

For motion, inspect changing contacts and the frames between keys. Reserve some visible nail tips for independent tracking checks. A small projection error leaves hidden depth uncertain. Reopen the saved result and compare the matched view and weakest close-up. **Save current** stores a hand identity. **Save project** retains the arms, camera, lights and full scene. Report any remaining visible discrepancy.
