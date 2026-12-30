# Estimate beard and moustache density

Use a clear upright front view with both cheeks visible and an opaque image background. Keep the photos, annotations, projects, maps and reports outside Git. Install Chrome and the Face landmarks package in **Settings → Integrations → Packages**. The local estimator runs with the installed model and sends no images to a provider.

## Prepare the annotation

If the artist authorizes Nano Banana, give it the approved frontal reference. A lossless crop can save resolution for fine stubble. Keep the eyes, nose, lips, cheeks, chin and jaw inside the frame. Retain the full response so you can rerun measurements locally without another generation.

Suggested prompt

> Preserve the exact camera, expression, face shape, frame, landmark positions and texture. Return a grayscale copy of the original portrait. Overlay pure red only on individual observed beard and moustache hairs, including stubble and light strands. Use stronger red opacity where more hairs overlap. Keep sparse patches, gaps around the lower lip and differences between left and right. Leave skin, pores, folds, lip surfaces, shadows, scalp, eyebrows, eyelashes and background unmarked. No outlines, text or legend.

## Measure visible coverage

```sh
node scripts/fit/facial-hair/beard/index.mjs \
  --front "$front" --overlay "$annotation" --left "$noseLeftProfile" --out "$field"
```

Pass the original uncropped front photo and choose a fresh output directory. Omit `--left` to skip the optional profile check. Supply `--face "$modelFile"` if the installed package is in a different directory.

The script fits a single affine transform from the original to the annotation. It tests 18 withheld landmarks and the lower-face brightness pattern outside the red marks. It then looks for red coverage supported by short, narrow lines in the original, including light hairs on a darker background. Broad shadows, one-sided edges and long continuous folds provide less evidence. Curved masks protect lips and nostrils. Confidence fades toward the jaw silhouette and below the chin.

All PNG samples are linear bytes with the top left as origin. The first three files have the exact dimensions of the original front photo.

| File | Meaning |
| --- | --- |
| `density.png` | Relative visible amount shared by beard and moustache. Zero is bare and 255 represents the densest supported patches on this face. |
| `confidence.png` | Trust in that measurement. A zero means unknown even if density is black. Retain the existing groom in that case. |
| `veto.png` | Conservative hair exclusion for skin studies. Avoid pigment sampling where the value exceeds 5. |
| `left-support.png`, `left-confidence.png` | Optional measurements of line contrast and coverage in the profile camera. These include some other fine texture and serve as an independent check only. |
| `report.json` | Input and output hashes, registration quality, contrast calibration, pixel counts and optional profile checks. |

Inspect the measured amount alongside the source before fitting. A single front view cannot establish absolute follicle counts or unseen growth under the jaw. Leave occluded areas unchanged and keep the two sides independent.

## Audit a length trial

Run the [strand sampler](../sampling/index.mjs) first for density and then for length. Use the same two measured fields in both passes. Pair the original run with its original length trial and the Web run with its Web length trial.

```sh
node scripts/fit/facial-hair/beard/length-check.mjs "$baseline" "$lengthTrial" \
  --beard "$field" --brow "$browField" --out "$newAuditFolder"
```

The default checks beard and brow against `previous length × (1 − c + c × 1.8 × density)`, where `c` includes visibility at grazing angles. Moustache lengths must stay fixed by default. Match other sampler settings with `--mode`, `--gain` and `--layers beard,brow,mustache` as needed.

The audit independently samples the original rasters, reads the packed lengths, checks active root IDs and compares the reopened strand arcs in millimetres. It verifies that other project fields and asset bytes are unchanged. The report includes the largest absolute error, the 95th percentile and averages by observed density. Any measured arc error above 0.005 mm plus 0.1% of its baseline fails the audit. An unsupported strand changing by more than 0.0005 mm also fails.

Run the synthetic checks with `node --test tests/platform/beard-density.test.mjs`.
