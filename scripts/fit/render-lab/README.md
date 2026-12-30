# Private portrait lighting lab

A facial pixel can be dark because the geometry casts a shadow, a highlight has moved or the skin material differs. Measure those effects before proposing pigment. This script uses the local Humanoit editor and Creator packages. It does not edit the project, publish a wizard result, accept a fit or call a generation service.

## Run a diagnostic

Start a local development editor in this checkout. Keep the project, both approved wizard reference PNGs and the fresh output directory outside Git. Use the bald **face-front** and **face-side** views. Side means the subject’s left profile.

```sh
export HUMANOIT_URL=http://127.0.0.1:5848
node scripts/fit/render-lab/index.mjs "$project" \
  --front "$front" --left "$left" --out "$new_dir" --diagnostics
```

The command opens a disposable local Chrome context. Its network policy blocks requests outside the development origin and blocks writes. `--diagnostics` adds five private light studies. Each uses the editor’s own Head comparison sheet with both approved images and the measured daylight framing. The files show the daylight control, the calibrated hypothesis, two opposing keys and a higher key aimed across the profile. Use the official wizard capture for all approval decisions.

A run without `--geometry-approved` can measure lighting and visibility. It always blocks pigment transfer. After the artist accepts the precise shape, rerun on that same saved copy with `--geometry-approved` and a fresh output directory. That flag records an existing decision for this study only. It cannot approve anything in Humanoit. Check `report.ready` and every gate in `report.json` before handing `lab.packet` to the [skin study](../skin-transfer/). A different face, attachment, look or reference requires a new packet.

## Check a camera and light hypothesis

Add `--fit-camera` to a diagnostic run when the standard orthographic alignment leaves facial features or contours displaced. It accepts existing `--landmarks` measurements. The private lab tests a single bounded rotation, translation and magnification per camera against reserved landmarks and contours. It retains the original camera when the independent checks fail. A better silhouette alone cannot qualify skin for pigment transfer. Review the numerical proposal, reliability and measured errors under `cameraFit`, and the separate correspondence decision under `alignment`.

For fine shadow detail, add `--portrait-shadows` to calibration. It uses a separate 2048 px directional shadow map covering 620 mm around the portrait. It requires a close orthographic camera, directional shadow casters and PCF Soft shadows. Check the lit and shaded sides of folds under the opposing keys. A shadow that changes with the light must stay out of the color texture.

The lab fits light and material response on the same head with facial hair temporarily hidden. It restores the groom and retests reserved patches under the frozen rig. Check `lighting.groom` for regional or directional regressions. An improved average cannot override a failed check.

The wizard daylight images retain their original cameras and framing. Private measurements use the accepted projection. Every replay requires the original `report.json`, its adjacent `lab.packet`, the same reference images and the expected project. Omit `--landmarks`, `--fit-camera`, `--portrait-shadows` and `--geometry-approved` from replay. A changed shape, groom or material needs a fresh calibration before transfer.

## Reading the evidence

- **Camera.** Both views start with the wizard’s orthographic cameras, approved reference framing and actual fitted head. The reference in the private measurement buffer can shift up to 6 mm per axis or resize uniformly up to 3%. The optional camera solve rotates the viewing direction. The reference stays rigid and the wizard sheet stays unchanged. Check `alignment` for landmark errors, contour checks and the points kept out of the fit. If automatic gradient matches pick unrelated features, inspect the natural images and pass measured `--landmarks MARKS.json`. A hand-marked view replaces its automatic matches. Use rows of `{"vertex":17088,"x":412,"y":317}` in a `front` or `left` array. Coordinates are zero-based pixel centres on the original image from the upper left. The vertex must be a visible [head landmark](../../../src/precision/solve/surface.js). Include eyes, nose and mouth, with at least five points in front and four in profile.
- **Controls.** `parity` compares each detached 1024 × 1152 daylight image with a fresh `captureBranch` render. The same real skin shader, shadow map, curvature diffusion, transmission and optical textures operate in both. The wizard’s offscreen Head pass does not use a separate interactive screen-space postprocess. An anime or unverified material pass cannot substitute for the realistic control.
- **Light.** Only exposed patches of the upper cheeks, temples, forehead, bridge and glabella contribute. Patches use neutral mesh coordinates to keep the same sites out of training in both views. Review the held-out median and 90th percentile errors in exposure stops. A failing shared light allows a bounded test for different studio setups. `lighting.mode` identifies a retained per-view fit. It needs at least 15% held-out score improvement, no material split and no relaxation of the absolute error checks. Both views use the same pigment and shade controls. The rig settings are diagnostic and leave the saved scene unchanged. The separate `lighting.evidence` checks require both views to pass alignment and each to have at least two regions with two or more reserved patches. Every such region must stay within a median absolute error of 0.4 stops, even if the global fit is good.
- **Elevation.** `lighting.angular` compares the signed brightness difference between upward and downward facing skin inside each 9 mm patch. Samples with grooming, strong reflection, different pigment or mismatched color are rejected. The angle sweep records training scores. Each well-sampled region adds one capped vote after subtracting exposure, so small regions remain visible alongside a broad forehead. Only an improvement on held-out pairs with preserved global accuracy can replace the original fit. A shallow key also permits testing whether redirecting part of the ambient energy into an overhead lamp helps. Where regions disagree, the lab can try a finite source 60–140 cm from the original Head camera target. A wide, fixed cone keeps the entire face inside the beam. Look for `finite` under each study and `distanceCm` on a retained key. `directions` reports the recovered elevations and actual azimuths from +Z toward +X. Reaching an angle or exposure limit indicates uncertainty in the solution.
- **Exposure.** `lighting.exposure` measures the key and indirect contributions separately by disabling lamps on the detached copy. `medianBiasEV` is the reference minus the simulated brightness in stops. Positive values mean a brighter reference. `indirectTooBright`, `keyTooBright` and `directTooBright` count patches where the indirect pass, key alone or all direct lamps together exceed the reference by over 0.1 stop. `otherDirectFraction` estimates the share supplied by the fill, rim and backlight. These ratios are measured on rendered patches, so gloss, clipping and averaging can prevent the fractions from summing to one. Check for illumination, alignment and material conflicts before interpreting the residual as tint.
- **Material.** `response` compares neighbouring skin patches with different responses to shadow, scattering and reflection probes. The test can reject a setting that helps the fitting samples but hurts the reserved patches. Weak evidence preserves the authored setting and adds a conservative exclusion probe. A passing gate establishes that the model responded and enough usable areas remain. It cannot identify a unique physical scattering coefficient or recover unknown illumination from two images.
- **Mouth.** `profile` samples the displayed mesh along a 12 mm vertical line 4 mm behind and 8.6 mm below the projected left mouth corner. Positive `reliefMm` means the midpoint protrudes beyond the chord in the review camera. Compare the luminance drop from centre to bottom between the approved image, daylight, the fitted rig, side lights, the bare face and the material probes. A changing shadow warrants further shading work. A lip tint decision should use the separately protected lip bands. These camera-space samples can differ from a neutral scan section. Inspect `profile.strip.columns` to separate the mouth corner from a lower fold. Each column spans 0–30 mm below the corner, with 1 mm spacing and the centre ray’s exclusion and confidence. These diagnostics retain rejected pixels so a misleading shadow can be investigated without becoming pigment.
- **Masks.** The grayscale `*-confidence.png` is dark wherever the underlying measurement is blocked. Each byte in `*-exclude.png` is a bitfield with 1 for dim or empty pixels, 2 for shadow, 4 for specular light, 8 for scattering, 16 for alignment or depth risk, 32 for visible facial hair and 64 for other uncertainty. Require no exclusion and confidence of at least 128 before color analysis. Multiple reasons may apply. Cross-view agreement and relighting checks still belong to the skin study.

## Compare one saved Face normal

Choose one baseline study without a Face normal attachment. Keep its `report.json` beside its `lab.packet`. Use the same saved shape and reference files for each candidate. Add only the Face normal attachment, enable texture overrides, set Face detail to 100% and choose the normal strength. Preserve the green channel convention used by the baseline.

For a scan containing shape detail, optionally set `look.mapFaceScatter` between 0 and 100. The default 0 preserves the existing appearance. At 100, diffusion uses the normal map’s broader forms at the selected map strength. The shader samples the existing normal mipmaps once for a patch about 1.5 mm across, scaled by local UV density and pixel size. Only the diffusion lookup changes. Pores, transmission, specular light, fuzz, albedo and shadow geometry keep their original inputs. The extra sampling code is absent from the default material program.

```sh
node scripts/fit/render-lab/index.mjs "$candidate" \
  --front "$front" --left "$left" --replay "$baseline_dir/report.json" \
  --out "$new_dir" --diagnostics
```

Replay reuses the original registered pixels, both cameras, any per-view rigs, shared material, opposing keys, high profile light and two relights. It never refits any parameter. The native daylight render must agree with a fresh Head control. Disabling just the Face normal sampler must recover the baseline calibrated pixels. The report records both comparisons under `daylightParity` and `baselineParity`. Earlier study files without an appearance fingerprint use the same pixel checks and are marked `legacy pixel replay`.

- Inspect `normal` for the source asset ID, loaded tile size, green sign, blend, strength and affected pixels. `normal.scatter` is the fraction applied to diffuse scattering. A loaded neutral map can be valid yet have little visible effect.
- Compare `scores.front` and `scores.left`. Each group uses the same visible rays for both images. Positive `error.improvement` means a smaller mean absolute difference in luminance, measured in sRGB bytes. Positive `detail.improvement` means closer local contrast at 1.5 mm. Check both metrics. `baselineSupport` excludes initially flagged or low confidence pixels. `mouthCorner` covers the left corner through 30 mm below it, including uncertain areas. `profile.strip` records the same rows for every light with the normal off and on.
- When the map’s scatter control is active, `scatterOnly` repeats the calibrated comparison with the map enabled on both sides. Only its influence on diffusion changes. Measure changes in lighting with `meanLightChange` and check that `normalMeanByte` stays near zero. A better local fold can accompany worse detail elsewhere. Check the whole face and the daylight view.
- The optional `control-daylight` and `control-calibrated` sheets show the normal disabled. The five `study-*` sheets show it enabled. Use these files only for diagnosis. A comparison cannot supply a transfer packet or accept a fit, even when the source study previously passed all gates.

## Check lip color and a proposed chroma layer

Calibrate the final groomed project with the fitted Face normal active. Keep this baseline free of Face chroma. Only use `--geometry-approved` after the artist accepts that shape. Recheck `ready` and all seven gates. If any gate fails, diagnose the cause and keep uncertain pixels unpainted.

- **Lip diagnostic.** On the unchanged baseline add `--lip-study` to `--replay "$baseline_dir/report.json"`. Inspect `measured.seal`, excluded pixels and `validation.upper` and `validation.lower` separately. The diagnostic tests tint on a detached copy, reserves sections of the front and the entire profile, and restores the original. A locally supported tint does not authorize transfer.
- **Chroma readback.** After a verified [skin proposal](../skin-transfer/README.md), open its `candidate.humanoit` with `--replay "$baseline_dir/report.json" --chroma-study --diagnostics`. Compare `allReliable` and `changedReliable` for each view, along with the parity checks, relights and control sheets. Report whether the error fell across all reliable pixels as well as those that changed. Check the upper and lower lip edges, shadowed folds and unpainted neighbors.

Each mode needs a fresh output folder. Use one replay mode at a time. Both are read-only diagnostics. See [the command sequence](../../../skills/humanoit-fitting/references/first-pass.md#check-lips-and-transfer-skin-color) for the proposal and separate Web verification.

## Reproduce locally

```sh
node --test tests/platform/render-lab.test.mjs
HUMANOIT_URL=http://127.0.0.1:5848 node scripts/fit/render-lab/index.mjs --self-test
```

The browser check uses a disposable built-in head, an artificial change to the key light and a generated tangent normal texture. It checks camera recovery, mask responses, private sheet generation and packet round trip. It verifies that the normal changes real shading, that switching it off recovers the original image and that enabling it matches the editor’s daylight control. It also checks that diffuse scatter changes the response to light while preserving pigment, pore slopes, final normals and specular highlights. It never loads a user project.
