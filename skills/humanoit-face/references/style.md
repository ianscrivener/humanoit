# Compare editable portraits in one pass

Use [portrait-style](../../../scripts/fit/portrait-style.mjs) when the shape reads well enough to judge appearance, or when the same geometry looks wrong after changing the light. This comparison runs in an isolated local Chrome session on a Petite starter with the groom hidden. Every row has a private, importable project. The user's editor, project and library stay untouched.

For closed lips with a reviewed 3D patch, [fit geometry first](../SKILL.md#fit-a-closed-mouth-from-a-3d-patch) and leave `lip-shape` out of subsequent appearance passes.

Wizard `fitPortrait` separates `lip-shape` (only form) from `lips` (only surface). This private CLI captures both in the `lip-shape` experiment. Compare tint independently before carrying a winning shape forward.

## Pick the input

- For a new fit use the [first-pass candidate](../../humanoit-fitting/references/first-pass.md#portrait-with-a-private-head-mesh) in JSON. The editor needs the local Creator packages and a development URL. A camera-ready, single front crop is essential for automated fitting. Use a second photo to check the profile.
- For a revision use the last good `.recipe.json`. This preserves the portrait maps, eye and lash materials, makeup and scene lights. A Precision `.face.json` omits part of the appearance. This script accepts Creator JSON only. Keep a DNA-backed project in the editor.
- For a [post-edit motion correction](../../humanoit-fitting/references/first-pass.md#recheck-after-hand-edits) pass the polished recipe as input and add `--head corrected.face.json`. This replaces the entire head, including lash style and dental geometry. Use a correction from that exact pass. Matching preset names alone cannot establish that two recipes are interchangeable.

## Establish one repeatable baseline

Start with a front crop that contains only the subject. Set an existing private parent directory outside the repository. Every run creates a new output directory.

```sh
export HUMANOIT_URL=http://127.0.0.1:5848/editor
study=$(mktemp -d)
node scripts/fit/portrait-style.mjs "$face" --reference "$front" \
  --fit skin,brows,lighting,lips --compare-front --motion --out "$study/first"
```

**Check the light before shaping or coloring again.** The lighting stage tests multiple rigs as well as the current setup. If the baseline has a blue cast, a clipped forehead or a reversed cheek gradient, compare a neutral setup first. Use the alternatives command below with the original face and `{"neutralLight":{"lighting":{"light":"softbox","lightAngle":-15,"keyElevation":25}}}` as a test. Choose the row with consistent shadow direction and believable highlight color. Rerun the skin fit from that row's recipe. A broad lighting solve can preserve a poor choice of light color.

The automatic stages are cumulative, in the supplied order. Omit `--fit` for a controlled comparison without refitting. Each stage can be used as a new starting point.

| Stage | When to use it |
| --- | --- |
| `skin` | Start from bare geometry to estimate skin, iris, lashes and makeup. Existing lip charts are protected. |
| `complexion` | Preserve established eye and lip choices while fitting skin. Use instead of `skin`. |
| `lighting` | Test a lighting adjustment while protecting geometry. Inspect both cheeks, eye sockets, upper lip and under-chin. A better brightness score can introduce a color cast. |
| `lips` | Capture the lip surface with head shape held fixed. Check corners, the contact line, gloss and edge softness. For uncertain openings correct the trace in Fit lips. |
| `mark` | After solving skin, add `--mark x,y,radius,amount` for one verified spot in the original front crop. All coordinates and radius are in pixels. Strength is greater than zero and at most one. |
| `shape`, `eyes`, `brows`, `lip-shape` | These may change head geometry. Test separately, compare profile and motion. Use `lip-shape` instead of `lips` when form also needs correction. |

Inspect `report.json` for warnings, skipped stages and `headChanged`. Read `variants[].comparedTo` and `worsened` before choosing. For example, a lip chart can improve detail and still turn the mouth wider, redder or brighter than the reference. Compare lip color and opening at fixed exposure. Reduce the captured layer strength or return to the pre-lip row before reshaping the mouth. A stage can decline. Keep the last convincing row, even when a later one scores better.

## Test depth separately

A front-only fit leaves important depth controls out of the solve. Give `shape` the same unmirrored profile you would assign to the corresponding **Left** or **Right** slot. In a Left photo the nose points towards image left. Supply either or both. Leave out an additional angle to check the result. A missing profile edge stops the run.

```sh
node scripts/fit/portrait-style.mjs "$face" --reference "$front" --left "$left" \
  --fit shape --compare-front --motion --out "$study/depth"
```

Check the profile errors in `fit.stages[].info.results`, then inspect the front, the original profile and a withheld view at matched angles. In one replay, a profile gap fell from 11.8 to 5.2 px while the normalized front nose error rose from 4.6 to 11.4 px. Preserve the previous shape if that happens. The camera placement is in the report. The private project stores the face without the board.

## Compare alternatives from one checkpoint

Set absolute values, using the current recipe as the starting point. For example, if the image looks too contrasty and the lips look too glossy, isolate those two hypotheses. These numbers illustrate the format and carry no reference-specific recommendation.

```sh
cat > "$study/variants.json" <<'JSON'
{
  "fill": {"lighting":{"fillPower":110}},
  "matte": {"look":{"lipGloss":25}},
  "lash": {"look":{"creatorLashes":{"UpperLength":0.7,"Clumping":0.4}}}
}
JSON
node scripts/fit/portrait-style.mjs "$study/first/lips.recipe.json" \
  --reference "$front" --variants "$study/variants.json" \
  --compare-front --motion --out "$study/compare"
```

Use up to six short names beginning with a letter, followed by letters, digits, hyphens or underscores. Each alternative starts from the same final fitted row, or the input if no stages ran. To combine two changes, make a new variant with both values and compare it. A no-change warning means that the rendered images matched byte for byte. Check the active material path and whether the requested setting differs from the baseline.

- `look` accepts studio skin, brow, eye, lip and accent controls. Set `eyeSource` to `studio` to adjust procedural iris fields when Creator eyes are active. Shared iris changes clear the corresponding left and right overrides. Inspect both eyes.
- `look.creatorMakeup` updates named layers such as `{"Eyes":{"Type":"CatEye","Opacity":0.5}}`. Verify that the layer is enabled. Most lash and makeup controls range from 0 to 1.
- For lash cards, pair `"head":{"lashes":"LongCurl"}` with `"look":{"creatorLashes":{"bEnableGrooms":false}}`. Individual fibre controls require grooms. `"head":{"lashes":"default"}` restores the natural groom path.
- `head.values` changes shared shape sliders. `head.anatomy.left` and `.right` address the character's sides. Recheck motion after either. `lighting` accepts the scene mood under `light`, light rotation, elevation, exposure and scene gains. Avoid interpreting changes to detected landmarks under different lighting as proof of mesh movement.

With **one** named alternative containing eye geometry, add `--eye-steps` to try that edit and 75%, 50%, 25% and 0% of its eye-slider changes. It keeps the rest of the patch, including non-eye geometry, lashes and makeup. It enables `--motion`. Even 0% may fail if something else caused the issue. Try the smallest edit that convincingly fixes the problem. Add `--expressions` to see full smile, blink and jaw opening. Use `--size 1024` or `--size 1280` for a close final check. Keep the same resolution across measured comparisons.

## Choose and transfer

In `sheet.png`, compare the original, front, oblique, profile, partial blink and smile. Inspect full-sized crops. The source tile is unregistered. Optional `--compare-front` adds `front.png` and signed landmark deltas on the normalized grid, using the local face detector. Verify every proposed correction by eye in the target view. A changed PNG hash in `report.json` does not say how much better a result is.

Read `front.rows[].toneDelta` as candidate minus original in 8-bit display values. Cheek balance is screen-left minus screen-right brightness. Lip brightness and redness compare the lower lip with the average cheek, using brightness and red minus green respectively. Highlights measure the difference between the lower lip's 90th percentile and median. Inspect occlusions, face paint and reflected light. Absent readings are unknown. The script flags increases of at least 2 normalized pixels or 8 color levels in absolute error. These are review cues. Even changing the light can shift a detected mouth.

Use `--motion` after changes to shape. `cleanCandidates` lists the final stage and alternatives that cleared the sampled tests against the underlying preset. An empty list returns exit 1. A clean baseline alone cannot qualify a risky edit. Check each row’s `motion.flags` count and use its `motion.report` key to inspect the corresponding sweep in `report.json`. One safe variant can leave an overall successful exit status even if another variant fails. A clean sweep cannot detect likeness errors, contact between separate meshes or a stray shadow. Inspect the rendered transitions.

Open the selected `.humanoit` in an isolated project or use **Face → Shape → Face presets → Import face** on the target character when authorized. The archive contains the editable portrait on the starter, without the source photo, original body, wardrobe or groom. Confirm the lighting choice on application. Recheck the full assembled character under the required camera, light and expressions. Keep the files private.
