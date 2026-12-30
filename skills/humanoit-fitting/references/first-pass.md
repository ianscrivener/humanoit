# Get evidence in the first ten minutes

For an editable match with a 30-minute target, run one end-to-end pass before building any new tooling. Check the time from the actual brief. Record the first usable render, first local discrepancy, first candidate surviving a second view, and reopen. Include setup, failed attempts and provider time in elapsed time. If a scan is pending, work from photographs in parallel. Report an unavailable dependency explicitly.

Start in the repo with dependencies installed. The browser commands need Chrome, a local **development** editor and the required Creator packages. Confirm its origin and checkout. Use a fresh, private study directory outside Git. These isolated comparisons leave the user's project untouched.

```sh
export HUMANOIT_URL=http://127.0.0.1:5848/editor
study=$(mktemp -d)
```

## Standing drawings

```sh
node scripts/fit/drawing.mjs --front "$front" --side "$side" --back "$back" --preset asian --out "$study/body"
```

Use actual source paths. Omit missing views. Choose `neutral` (default) or `asian` (Petite). The default uses an existing illustrated head. Use `--native` for the underlying head and `--fixed` to hold the cameras. A character that needs a new face rig is a separate scope.

Open `fit.png`, `before.png`, the two rear obliques and `report.json`. Compare original → old body under new cameras → shared pose → Side gesture. Check the weakest local crops and both hands, even with excellent overall overlap. Review signed edge differences where the arm may obscure the waist, intersections, sole support and the relief between the shoulder blades. An inferred back strip cannot establish unseen fidelity. Use the same starter and inputs in the delivery editor under **References → Drawings → Body + pose → Auto Align**. Verify the actual result. The command creates evidence only.

## Portrait with a private head mesh

```sh
node scripts/precision/fit-reference.mjs "$mesh" --out "$study/source"
# For a complete bald scan add --intensive to the second command.
# Open overview.png at original size. Fill the seven entries in marks.json.
node scripts/precision/fit-reference.mjs "$mesh" --marks "$study/source/marks.json" \
  --guard-motion --refine --out "$study/fit"
node scripts/fit/portrait-proof.mjs "$study/fit/candidate.face.json" \
  --reference "$front" --compare-front --out "$study/views"
```

- The overview is 900 × 900 px. Use `--turn 90`, 180 or 270 on the first command if necessary. Use pixel pairs from top left, reading the labels for each vertex. Verify the nose base and chin on the actual surface. Reuse a matching **Fit sliders → Report** instead of marking again. Check older reports without a file hash by sight. The editor also accepts `marks.json` via **Load marks**.
- The CLI starts on Petite. For a prior pass use `--baseline "$prior"` on the solve and proof commands. A binary Creator baseline produces `candidate.face`. Use the actual output filename. Do not start from a finished answer when testing a fresh run. Keep the same source, initial identity and marks to compare solve variants. A new baseline changes registration and sample eligibility.
- **Full head.** `--intensive` implies guarded motion and refinement. Check `detail.before`, `detail.after`, `detail.passes` and `detail.triangles` as described in the [face guide](../../humanoit-face/SKILL.md). For a fixed-registration comparison use the same marks and baseline with `--edited "$candidate" --inspect-edit` to measure volume and triangle centers without modifying the candidate.
- **Read the result before importing.** Exit 1 signals remaining motion flags. Inspect the failing pose. Exit 2 means setup or fitting failed. The first pass adjusts native sliders. `--guard-motion` tries backing out implicated eye edits if a blink triggers a warning. `--refine` tries a sparse, bounded layer of precision points on reliable broad skin. Either can decline. Review `guardMotion`, `points`, `motion` and any regional regressions. Check pupil placement, asymmetry and expression yourself.
- In `report.json` compare `history[0].validation`, the last slider step and `candidate`. Check the worst regional p90 and exclusions. `coverage` independently samples the crown, rear skull and ears against the uncut scan. `probes` measures individual trial sliders and peak displacement of reserved facial skin. These trials are independent and unapplied. Verify that the proxy actually has the relevant anatomy before using any difference. Hair, fused ears, missing regions and registration error can dominate.
- Inspect `views/sheet.png`. It shows the original separately and uses repeatable cameras for the bare head, neutral angles, half blink, open jaw and under-jaw shading. It does not register the photo, fit pigment, show the final groom or validate contacts. Load the candidate via the editor's face file controls. Recheck on the intended body. Solve the eyes, lips, skin and light with the [face guide](../../humanoit-face/SKILL.md). Keep a full project or face preset for appearance settings outside the interchange file.

For a clear, single frontal portrait, `--compare-front` adds `front.png` and `front.rows` to the proof report. It needs the local face landmark package. If detection fails the proof still exists and the command exits 1. Omit the flag for a non-frontal view.

Read candidate minus reference on a common grid with **180 px between eye-opening centers**. Left and right refer to the image. Positive inward means closer to the nose on that eye. Positive Y means lower. Check lid opening, mouth width, chin height and lip contact against the image. These estimates remove scale, tilt and translation. Yaw, expression, lighting and lens differences remain. Do not sculpt to a detector error.

## Fit geometry and scan detail in one command

Use the local [scan detail script](../../../scripts/precision/fit-scan-detail.mjs) for a private trial from an authorized GLB or OBJ. It fits the dense surface, bakes the remaining differences in surface direction into a Face 1001 tangent-space normal map and attaches the map to a separate project. The paired MCP dense fit handles geometry. The bake and Web conversion run in the development checkout.

Use Node 24, the original Creator packages and a fresh copy of the **same pre-pass checkpoint** for every trial. Set `$project` to an unrigged `.humanoit` file with Realistic Full, inherited materials and no Face normal attachment. Check that any existing texture overrides are active. Preserve prior work separately. Never run the fit repeatedly on its own outputs. Keep inputs, photos, reports and new output folders outside Git.

```sh
node scripts/precision/fit-scan-detail.mjs "$project" "$mesh" \
  --marks "$study/source/marks.json" --out "$study/detail"
```

- Use **one** registration input. For repeat runs replace the marks option with `--registration "$study/detail/geometry/registration.json"` and choose a new output folder. Start from the same source, mesh and turn. A saved dense MCP `frame` also supplies the frozen registration. With fresh marks use the overview's `--turn` if the file lacks it.
- For a reviewed [soft mask](#refine-a-saved-project-with-dense-offsets), add `--options "$study/options.json"`. The two stages use the same recipe. The combined command requires a scan and excludes supplied XYZ fields. Geometry `strength` belongs in that recipe. For the map, `--normal-strength` defaults to 1 (above 0 through 1), `--size` to 2048 (512, 1024, 2048 or 4096) and `--reach` to 2.25 mm (above 0 through 6). Only `--keep-references` retains the source photos in the private project copies.
- **Diffuse detail is optional.** Omitting `--scatter` preserves the stored setting, normally 0. A value from 0 to 100 controls how much broad normal-map relief affects skin diffusion. Use `--scatter 0` to turn off that contribution explicitly. Check the same lit pixels before increasing it. Neither the normal map nor this setting moves the silhouette or paints pigment.

Inspect `report.json` and `geometry/report.json` first. Exit 1 withholds the geometry fit. Exit 2 indicates setup, validation or a later stage failed. A partial directory can contain intermediate files. Only use the top-level `candidate.humanoit` after exit 0 and `accepted:true`. This means the automatic checks passed. The artist still decides likeness.

1. Compare the original checkpoint to `geometry/candidate.humanoit` in clay. Check registration, the four mask views, fixed triangle centers, blink, jaw, protected vertices and contacts. Geometry must reopen within 0.01 mm. Inspect the reported region and an untouched neighbor in both approved views.
2. Inspect `bake/normal.png` and `bake/report.json`. The script checks the source hashes, registration and mask recipe, requires matches on at least 20% of eligible texels and requires lower mean angular error after encoding. Coverage describes measured texels. Inspect missing regions and unwanted hair before trusting the map.
3. Compare `geometry/candidate.humanoit` with the top-level `candidate.humanoit` using the paired lighting check below. Keep that geometry fixed. A better angular score can still produce a worse lip edge or cheek shadow.

### Compare the same head with and without the map

For [render lab](../../../scripts/fit/render-lab/README.md), set `HUMANOIT_URL` to the original local development editor and use the approved bald `face-front` and `face-side` PNGs as `$front` and `$left`. Keep `lab.packet` beside its baseline report.

```sh
node scripts/fit/render-lab/index.mjs "$study/detail/geometry/candidate.humanoit" \
  --front "$front" --left "$left" --diagnostics --out "$study/light-base"
node scripts/fit/render-lab/index.mjs "$study/detail/candidate.humanoit" \
  --front "$front" --left "$left" --diagnostics --out "$study/light-map" \
  --replay "$study/light-base/report.json"
```

Replay freezes the cameras, visible pixels and lighting. Check `daylightParity`, `baselineParity` and `normal.affected` in the second report. Inspect both `scores.front` and `scores.left`, especially the reliable `baselineSupport` pixels. Positive `error.improvement` means closer luminance and positive `detail.improvement` means closer local contrast. Inspect the control and study sheets under daylight and calibrated light. Check the opposing keys and the profile light too. With scatter enabled, `scatterOnly` isolates the change in diffusion with the map present in both renders.

These sheets are diagnostic only. Use the wizard's matched capture for review. Replay cannot authorize pigment transfer. If the brow or beard still needs work, [measure coverage](../../humanoit-hair/references/beard.md#measure-brow-and-beard-coverage) and review length first. Recalibrate the chosen groomed project before measuring color.

### Check lips and transfer skin color

Use private paths outside Git and a fresh directory per run. Set `$project` to the reviewed original-chart project with its fitted normal active, final groom, no prior chroma and no replacement Face base color. Keep the same approved front and left PNGs. Use `--geometry-approved` **only after the artist accepts this exact shape**. It records the decision locally. It cannot approve a wizard step.

```sh
lab="$study/color-base"
node scripts/fit/render-lab/index.mjs "$project" --front "$front" --left "$left" \
  --fit-camera --portrait-shadows --geometry-approved --diagnostics --out "$lab"
```

The optional `--fit-camera` checks alignment. `--portrait-shadows` tests close directional shadows. Inspect `cameraFit`, `alignment` and `lighting.groom` in `report.json`. Proceed to color only when `ready` and every gate are true. Keep `lab.packet` beside that report. Any shape, normal, groom, material or reference change requires a new calibration. Never copy shadows, highlights, beard or brow color into skin.

```sh
node scripts/fit/render-lab/index.mjs "$project" --front "$front" --left "$left" \
  --replay "$lab/report.json" --lip-study --out "$study/lip-check"
```

Check `validation.upper.supported` and `validation.lower.supported` independently. Sparse or conflicting lip evidence means leave the lips alone. The default [skin study](../../../scripts/fit/skin-transfer/README.md) proposes skin only. To include supported lips use a private config such as `{"skin":true,"lips":true,"pairedOnly":true}` immediately before each chroma flag. `pairedOnly` limits skin to agreement across both views. To exclude detected hairs, include `"detectors":{"front":["brows","beard"]}` in the same config. Use the actual detector directories relative to that file.

```sh
node scripts/fit/skin-transfer/run.mjs "$HUMANOIT_URL" "$project" "$front" "$left" \
  "$lab/lab.packet" "$study/forecast" --check-chroma
# Inspect report.json and continue only when preflight passes.
node scripts/fit/skin-transfer/run.mjs "$HUMANOIT_URL" "$project" "$front" "$left" \
  "$lab/lab.packet" "$study/chroma" --propose-chroma
```

Require `validation.pass` after reopening. A report alone can indicate rejection. Keep the baseline if support is thin, the two views disagree, the saved result fails validation or a protected region changes. For a proposal that passes, run this independent check before review. Replay never refits the camera, grants approval or authorizes a further transfer.

```sh
node scripts/fit/render-lab/index.mjs "$study/chroma/candidate.humanoit" \
  --front "$front" --left "$left" --replay "$lab/report.json" \
  --chroma-study --diagnostics --out "$study/chroma-check"
```

Compare `allReliable` and `changedReliable` in each view under the fixed light, then inspect both relights and the wizard daylight control. For Petite Web use the two **pre-chroma** projects, each with its own normal and groom. The following command converts the verified color layer only.

```sh
node scripts/fit/skin-transfer/web-chroma.mjs "$WEB_URL" "$project" "$webProject" \
  "$lab/lab.packet" "$study/chroma" "$study/web-chroma"
```

Check `pass` in the Web report. Reopen each `candidate.humanoit` in its own editor. Compare [Face chroma strength](../../../docs/face-chroma.md#preview-disable-and-remove) at zero and at the intended setting under two lights, then check eyes, lips, beard and neck through expressions. Keep standard wizard evidence and user approval separate.

### Verify the original and Petite Web UV layouts

By default the combined command runs offline. Add `--verify-url "$ORIGINAL_URL"` to check the texture actually uploaded by the original editor in local Chrome. To produce a separate Web copy add **both** `--verify-url "$ORIGINAL_URL" --web-url "$WEB_URL"` to the same fit command. Follow [the local two-server setup](../../../scripts/fit/normal-study/README.md#prepare-a-petite-web-copy) with this checkout, original packs and a prepared Web preview home including the legacy conversion record. Use loopback development origins. Conversion requires the Face normal to be the only texture override.

Conversion rotates the tangent-space directions for the fitted surface, tags the map `petite-v1` and reopens `web/candidate.humanoit` without local migration records. Inspect `web/report.json` for geometry differences and signed normal direction checks. A sparse mask can leave insufficient evidence. Keep the original-chart candidate for the original editor. Check the Web copy again in its target renderer. None of these commands edits the paired tab, publishes a comparison or deploys the editor.

## Refine a saved project with dense offsets

Use a private copy of the fitted, unrigged `.humanoit` project for `$project`. Keep the original. Each output directory must be new and outside Git. With the Creator packages installed, first inspect the [soft mask](../../humanoit-face/SKILL.md#paint-a-soft-mask) and freeze the alignment for that wearer.

```sh
node scripts/precision/fit-dense.mjs "$project" "$mesh" \
  --marks "$study/source/marks.json" --preview --out "$study/mask"
```

Inspect `mask.png`, `mask-left.png`, `mask-right.png` and `mask-under.png` at 900 × 900. Check the last view for coverage under the chin up to the jaw-to-neck fold. Write `options.json` from the mask recipe, omitting the outer preview `view`. Use `weights` with 24,049 numbers from 0 to 1 for a local starting mask. Inspect the edited mask before fitting.

```sh
node scripts/precision/fit-dense.mjs "$project" --options "$study/options.json" \
  --preview --out "$study/painted"
# Continue only after inspecting all four painted views.
node scripts/precision/fit-dense.mjs "$project" "$mesh" \
  --registration "$study/mask/registration.json" \
  --options "$study/options.json" --out "$study/dense"
```

The scan takes a GLB or OBJ and seven or thirteen marks. A marks file can also contain `turn` and an ordered `marks` array. New registrations use landmarks alone. Reuse a verified `registration.json` only with the same scan, turn and wearer.

For supplied offsets, omit the scan, registration and marks. Use `--offsets "$study/offsets.json"` with the flat XYZ array described below. A mask-only preview needs neither source of displacement. Inspect `fit.before`, `fit.after`, `review`, `flags` and `accepted` in `report.json`. For the scan compare `review.initial` with `review.final` and the two `review.detail.triangles` measurements. For accepted fits check the four pairs of `before-*.png` and `after-*.png` clay views and `peakReplayMm`, the largest logged geometry difference after reopening.

Exit 0 means preview or accepted candidate, 1 means rejection and 2 means a setup or input error. Only accepted fits write `candidate.humanoit` and `candidate.face.json`. The study project omits attached reference photos and stale thumbnails by default. If you need the original references for private review, add `--keep-references` to the fit. It retains them only in `candidate.humanoit`. The face JSON always omits reference photos. Keep the source project intact. Verify the saved shape, assembled wearer, contact and matched portrait before transferring any change.

### Stage a dense field through MCP

Use a field only when you already have reliable displacements for **this exact head**. Supply 72,147 finite numbers, one XYZ vector per welded Humanoit head vertex from 0 to 24,048, in registered head millimetres relative to the current shape. Use zero for unchanged vertices. Scan vertex IDs, absolute positions and UV pixels cannot index this field. Each vector's length must fit `maxDistanceMm` (default 4, maximum 8). The mask and `strength` are applied during fitting.

Supplied fields work outside wizard-tracked scan fits. From the checkout with the existing paired MCP SDK client, obtain a fresh `maskId` from `humanoit_head_mask` and stage the field once.

```js
import {uploadHeadField} from './scripts/precision/dense-packets.mjs'
const fieldId = await uploadHeadField(client, maskId, offsetsMm, {maxDistanceMm: 4})
const preview = await client.callTool({
  name: 'humanoit_fit_dense_head',
  arguments: {maskId, fieldId, maxDistanceMm: 4}
})
```

For a custom client, `densePackets(maskId, offsetsMm, {maxDistanceMm: 4})` yields four packets for `humanoit_stage_head_field`. The payload is signed little-endian int16 in 0.001 mm units, encoded as standard base64. The first three packets each have 49,152 characters and the fourth has 44,936. Send parts 0 through 3 in order. Part 0 starts a new field. Add its returned `fieldId` to each later packet and check `complete` on the last receipt. After a rejected upload restart at part 0. Changing the mask requires staging again. Staging and preview leave the project unchanged. Follow [the dense review](../../humanoit-face/SKILL.md#refine-facial-skin-with-a-dense-mask) before applying and saving. A field-only preview provides no evidence of scan agreement.

## Get an editable portrait and compare the stages

For a realistic JSON face with a front photo, use this directly after the scan fit. It includes a front comparison, so the separate bare-head proof above is optional when you only need an appearance study.

```sh
node scripts/fit/portrait-style.mjs "$study/fit/candidate.face.json" \
  --reference "$front" --fit skin,brows,lighting,lips --compare-front --motion --out "$study/look"
```

Open `look/front.png` and `look/sheet.png`. Check the original and the weakest angle. Look for a lip tint that got stronger while the shape stayed fixed, a swapped cheek gradient, or a new gaze mismatch. Each row writes three files. Continue from the best **.recipe.json** to keep the maps, makeup and lighting. Use **.face.json** for precision and motion checks. Open **.humanoit** to inspect a private editable project on Petite. It excludes the reference images. A score or successful reopen cannot approve the result. See [stages, profile input, controlled alternatives and motion](../../humanoit-face/references/style.md).

## Recheck after hand edits

A polished still can introduce new blink failures. Keep the original JSON face, the edited JSON face and the same scan marks. This reruns the comparison on the changed face and skips fitting sliders from scratch.

```sh
node scripts/precision/fit-reference.mjs "$mesh" --marks "$study/source/marks.json" \
  --baseline "$original" --edited "$polished" --guard-motion --out "$study/check"
node scripts/fit/portrait-proof.mjs "$study/check/candidate.face.json" \
  --baseline "$polished" --reference "$front" --compare-front --out "$study/check-views"
```

Use the same underlying identity and neck placement. With no baseline the CLI assumes Neutral. Start with the existing project saved privately. The guard can back off deliberate eye edits such as iris height, either globe depth or eyelid opening. Compare both pupils, eyelid folds and the original expression before accepting any changes. Inspect `guardMotion.restored` for signed changes relative to the polished face. A clean sweep only checks the sampled skin triangles. Preserve appearance settings on the actual character when transferring an approved correction. Repeat after subsequent edits.

## At minute 10

Give a short progress update with a comparison the user can inspect privately, the largest **specific** miss, an unaffected neighbor and the next test. State what was actually started from and whether the delivery checks still fit. For example, “The front outline matches, but the rear fingers remain straight. A finger bend moved the wrist as well. I'll isolate arm clearance before changing hand proportions.” If the reference is unavailable or an expensive operation is running, report its state and the independent evidence already available.

- **On track** means an editable candidate or a reproducible fit, matched views, one revealing failure identified or tested, and a correction with a measurable expected effect. A mean score or a progress bar alone is insufficient.
- **Change course** if two attempts at the same miss neither improve it nor explain the failure, if a protected neighbor shifts, or if the gain comes only from the camera. Restore the best checkpoint. Check alignment, control locks, pose compensation, missing geometry and rendering separately. Avoid launching another broad sweep.
- **By minute 20** compare one corrected batch to the baseline with the same crops, views and motion. Select the better complete result. If a different expression, a new solver or a missing asset is required, name it and revise the estimate.
- **Reserve the last five minutes** for the requested saved result, reopen, assembled comparison, residual issues and handoff. Respect user approval gates. A deadline does not turn an unchecked draft into a match.
