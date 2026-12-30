# Estimate eyebrow density

Use the approved, unobstructed front image and a single corresponding eyebrow annotation. Keep both inputs, all outputs and any aligned previews outside Git. The local command uses Chrome and the Face landmarks package installed through **Settings → Integrations → Packages**. It reads the images once and makes no provider requests.

## Prepare the annotation

When the artist authorizes a Nano Banana request, send only the approved front reference. A centered, lossless crop at the desired aspect ratio works if it preserves the eyes, brows, forehead, nose, lips and chin. Keep the uncropped original as the first input to the local command. Save the full result for all subsequent fits.

Suggested prompt

> Keep the face, gaze, expression, image frame, scale, rotation and every landmark fixed. Make a grayscale copy of this exact portrait with only the two visible eyebrows marked in pure red. Let the red opacity reflect actual visible hair density. Mark overlapping clusters more strongly and sparse hairs more softly. Trace the existing strands and preserve left and right differences, bare gaps, short inner hairs and wispy tails. Leave skin, wrinkles, eyelashes, eyelids, shadows, pores, other hair and background unmarked. Preserve facial detail for registration. No additional marks, graphics or text.

## Recover the sampling field

```sh
node scripts/fit/facial-hair/brows/index.mjs "$front" "$annotated" --out "$freshPrivateFolder"
```

The estimator aligns the annotation to eye and nose landmarks. It checks additional landmarks and the luminance pattern of each eye before measuring color. Red chroma is measured against the original and against unmarked skin in case the provider retained skin color. For each indicated hair the estimator looks for a persistent dark line flanked by lighter pixels on both sides. Local contrast reduces differences due to lighting.

The PNGs contain linear bytes at the **original** front resolution, with the origin at the top left. Only the flow map uses several channels. Check `report.json` for hashes, registration error, eye correlation and overlap between the annotation and source evidence.

| File | Use |
| --- | --- |
| `density.png` | Relative visible coverage on one common scale across both brows. The 99th percentile of supported coverage maps to 255. |
| `confidence.png` | Trust in the measurement, including confidently bare skin. Zero means unknown. Preserve the prior when certainty is low. |
| `guide.png` | Registered red annotation after suppressing skin color. |
| `evidence.png` | Candidate narrow dark lines in the original. Some may be folds or other edges. |
| `flow.png` | The red and green bytes encode a source hair axis. Subtract 128 and divide by 127. Positive X points right and positive Y points down. Blue is confidence from 0 to 255. Ignore a zero-confidence direction. The default outward sign may be reversed to align with a trusted projected direction. |
| `veto.png` | Conservative skin-color exclusion. Avoid sampling pigment where the byte exceeds 5. |

Check the white and sparse regions against the original. A frontal view cannot establish exact follicle counts, growth directions in depth or the hidden side of a hair. The estimator rejects a missing or unsupported brow, strong pose changes, poor framing and large registration errors. A front-facing image with two readable brows is required for this method.

Run the synthetic tests with `node --test tests/platform/brow-density.test.mjs`. They cover scale changes, unequal lighting, asymmetric gaps, red marks over smooth shading, missing evidence and a mismatched reference.
