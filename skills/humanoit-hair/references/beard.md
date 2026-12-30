# Fit an editable short beard and mustache from photos

Start with a saved, fitted Epic character and a private folder outside the checkout. Match the neutral expression to the reference. Use measured coverage for patchy brow and beard work. The separate [two-view workflow](#run-locally) supports MCP import of just the lower facial groom on the same sculpt.

## Measure brow and beard coverage

For uneven density, start from a fitted unrigged Realistic project with Face fidelity enabled. Use a [render lab](../../../scripts/fit/render-lab/README.md) calibration of the same head and the same approved front and left PNGs. Install Face landmarks through Settings → Integrations → Packages. Check the camera alignment before projecting any roots. Keep this whole study outside Git and use a new folder at each step. This workflow writes private project copies. It cannot approve or publish a fit.

Use separate authorized [brow](../../../scripts/fit/facial-hair/brows/README.md) and [beard](../../../scripts/fit/facial-hair/beard/README.md) annotations registered to the original front. Reuse existing evidence. A new provider call needs authorization. Inspect `density.png` and `confidence.png` together. Confident black indicates bare skin. Zero confidence means unknown and preserves the existing groom. Reject unsupported marks, mismatched references and shadows mistaken for hair. The front supplies coverage. Use the left profile to check the result.

```sh
node scripts/fit/facial-hair/brows/index.mjs "$front" "$browOverlay" --out "$brows"
node scripts/fit/facial-hair/beard/index.mjs --front "$front" --overlay "$beardOverlay" \
  --left "$left" --out "$beard"
sampler=scripts/fit/facial-hair/sampling/index.mjs
node "$sampler" "$project" --url "$HUMANOIT_URL" --front "$front" --left "$left" \
  --lab "$lab" --brow "$brows" --beard "$beard" --diagnostics --out "$density"
```

Set `$lab` to the calibration folder containing `lab.packet`. Omit one detector and its field option to fit a single region. For a Web target add `--web-url "$WEB_URL" --web-project "$webProject"` to the sampler. Each runtime binds its own roots. Check `before.png`, `after.png`, `roots.json` and `report.json` for density bands, bare patches, eyelid or lip crossings and reopened root counts. Verify both targets separately.

### Measure or adjust length after density

Keep the selected `candidate.humanoit` beside its report. Use the same fields and calibration. Run the following command with `--measure` in place of `--length density --factor 1.8` for measurements only. For a length trial use a new output directory.

```sh
node "$sampler" "$density/candidate.humanoit" --url "$HUMANOIT_URL" \
  --front "$front" --left "$left" --lab "$lab" --brow "$brows" --beard "$beard" \
  --length density --factor 1.8 --out "$lengthRun"
```

For the paired Web run append `--web-url "$WEB_URL" --web-project "$density/web/candidate.humanoit"`. At full confidence, target strand length equals the saved length times the factor times the measured density. Use a positive factor up to 2. Confidence blends toward the original length where uncertain. This changes brow and beard lengths only. Density, direction, color and the separate mustache stay fixed. Compare the reopened arcs and root counts with the density pass. Inspect both profiles, blink, smile and jaw contact. Keep the density project if the length trial regresses. See [the sampling checks](../../../scripts/fit/facial-hair/sampling/README.md) and recalibrate the selected groom before [skin transfer](../../humanoit-fitting/references/first-pass.md#check-lips-and-transfer-skin-color).

## Run locally

Use a Humanoit development checkout with npm dependencies installed, Chrome and Python 3.12. Install **Face landmarks** in Settings → Integrations → Packages. For a custom private location pass `--face /path/to/face.task`. Start `npm run dev:petite` with the local character runtime. Use the actual loopback origin it prints.

Supply one upright PNG with two equal panels. Put the straight-on front on the left and the profile with the nose pointing left on the right. Include one complete face per panel with visible lips and chin. Use sharp, evenly lit views with a similar scale. The line filters target features about 1–4 pixels wide. This experimental fit expects dark short hair and a visible mustache in both views.

```sh
# Set PRIVATE to an existing private directory. Use a fresh output name per run.
python3.12 -m venv "$PRIVATE/env"
PY="$PRIVATE/env/bin/python"
"$PY" -m pip install -r scripts/fit/beard/requirements.txt
node scripts/fit/beard/run.mjs --python "$PY" --url http://127.0.0.1:5173 \
  --project "$PRIVATE/source.humanoit" --photo "$PRIVATE/pair.png" \
  --mask "$PRIVATE/mask.png" --out "$PRIVATE/fit-01"
```

The mask can come from any authorized segmentation tool. Use a grayscale PNG with the same pixel dimensions and layout, white for beard and mustache, black elsewhere. Exclude scalp, brows, nose and lips. This path needs no PyTorch or YOLO.

For automatic segmentation, review [the publisher's model](https://github.com/prashants975/Beard-Hair-Image-Segmentation/blob/main/models/best_hair_117_epoch_v4.pt) and [Ultralytics terms](https://www.ultralytics.com/license). Only use an authorized local copy. Install the extra dependencies with `"$PY" -m pip install -r scripts/fit/beard/detector.txt` and replace `--mask ...` with `--weights "$PRIVATE/best_hair_117_epoch_v4.pt"`. The adapter checks the file length and SHA-256 before loading tensors and combines three scales and their mirrors on CPU. It never fetches the checkpoint. Keep all inputs, model files, captures, arrays, project copies and the environment outside Git and release builds.

## Fit density on the saved head

Use the default run on a fresh save after fitting the cheeks, jaw and lips. Run the editor and script from the same revision. Both views must depict the same beard. A head that matches the subject can reduce registration errors. If a scan or Tripo mesh is available, fit the compatible Humanoit head first. An arbitrary mesh has different root IDs and lip landmarks.

The default fit uses the grids for comb direction and local strokes for cut and thickness. It tests each candidate against the first visible triangle in both cameras, with the front controlling the mustache. Where both cameras have usable evidence the more direct view wins. A hidden or out-of-frame view has no vote. The chosen view can explicitly exclude a root on bare skin. The unseen cheek can use a mirrored profile. Small gaps below the chin can use nearby 3D samples when both masks support hair. Calibration compares rendered coverage to each reference and accounts for where the strands land.

The trial stores per-root density and side variation alongside the editable grids. Use `--grid-only` only for comparison with the earlier grid method. It omits site maps and the root audit. Projects without site maps still use their original density grids.

## Add contact shadows across the beard

For short dark facial hair on a native Petite head, add `--shadow` to the same command. Use Studio shading, inherited materials and 100% face map strength. Keep a clean source. The command refuses an occupied Face Occlusion slot, hidden texture overrides or incompatible shading. Omit the flag for the standard strands-only fit. No renderer changes or extra models are required.

Never copy shadows from the photograph into a texture. This separate contact approximation starts from the rendered strands. The script estimates a short cut from visible coverage and contrast, allows variation around the comb field and renders the editable groom. It projects strand segments onto the head and estimates how much light reaches the skin from their width, projected length, overlap, color and distance from the surface. A comparison with the registered views increases this effect where the beard still looks too light. The skin pigment stays unchanged. This is an approximation for short hair. Check strong lighting, sparse edges, curls and the sideburn transition by eye. Long and light beards need separate evaluation.

- Compare `preview-{front,45,left}.png` with `recheck-{front,45,left}.png` for the same groom before and after the map. Also compare the whole face and profile against the references. Inspect the lip, center part, patch, cheeks, jaw and neck. A failed run can leave a partial or rejected trial. Only use outputs after a successful exit and visual review.
- `hair-visibility.png` is the neutral multiplier with white for unshaded areas. `face-occlusion.png` combines it with the original face occlusion for the editor. Only the combined map goes into the trial, in Face Occlusion.
- The shadow is static. After a significant trim, shave, recolor, new seed or sculpt change, clear the generated Face Occlusion slot or refit from the clean source. Do not stack shadows or paint skin color to fill gaps.

## Review before applying

1. Open `beard-maps.png` and `beard-flow.png` for the trace, density, width and flow previews. In `maps/front/` and `maps/profile/`, 16-bit RGB comb maps store (dx + 1)/2, (dy + 1)/2 and validity. Axis maps use the same encoding for cos(2θ) and sin(2θ). Multiply normalized width and trace PNGs by four. Check `votes.png` and `lip.png` against the pair. If the mask misses the mustache, correct the detector input and rerun. If landmarks miss the mouth, use clearer framing. Do not paint the answer into the project.
2. Compare `original-{front,45,left}.png` and `recheck-{front,45,left}.png` to the photos. Recheck images come from reopening `trial.humanoit`. Inspect the part under the nose, lip border, cheek cutoff, jaw and neck. Check `recheck-metrics.json` for tip crossings, roots inside the lip and median unsigned direction error. Reject lip intrusions or obvious mismatches even when median error is small.
3. `maps/{front,profile}.npz` holds cropped arrays with `origin_xy` in full photo pixels, x right and y down. Inspect mask, relative_darkness, traces_per_100px2, apparent_width_px, coherence_score, flow_valid, guess_dx and guess_dy. NaN width means insufficient evidence. `maps/metrics.json` and the CSVs count visible ridge fragments. Overlap and shadows make physical diameter, follicle counts and growth sign ambiguous. The opposite profile is inferred by symmetry.
4. The solver projects visible mesh triangles into each registered photo, converts directions to neutral surface tangents, fits two density/comb grids per layer and spends remaining brush slots on local corrections. Global lengths and diameters start from a short cut. The trim follows the mesh lip loop. The second pass compares rendered flow and brightness with the front photo. `center.json` records the 0–100 center fill derived from mask, darkness and coherent hair between nose and upper lip. Existing grooms retain their usual center part by default.

## Locate unexpected patches

Check `root-review.png` beside the original pair. Start with the mask, then the chosen camera and actual roots, then the reopened render. Red marks disagreement between well-exposed views. Check the mouth corners, gaps beside the soul patch and both sideburns. If the mask is right but a boundary moves, compare head shape, expression, landmarks and view alignment before changing density. Do not hand-fill a patch, increase hair everywhere or tint the skin. A clean numeric check can still leave a visible mismatch.

- `ownership.npz` follows the candidate order in `stock.json`. Owner 0 means no observation, 1 front, 2 profile and 3 mirrored profile. Inspect visibility, cosines, masks, observed density and final probability separately. The inferred flag marks interpolated sites. Missing observations have NaN observed density.
- `root-metrics.json` compares predicted and reopened IDs, counts roots by source and flags conflicting sites. Require zero changed IDs and zero roots on skin excluded by the selected mask. The fitter removes isolated lip crossings after the soft trim and records any excluded IDs in `lip_excluded`. More than 1% crossing, or any remaining intrusion on reopen, fails the default run. Check the sculpt and alignment before retrying.

## Import via MCP

The command runs locally in the checkout. MCP reads a project in the authorized Projects folder and cannot run Python or read arbitrary paths. If only MCP is available, use a prepared trial. Keep the original project and approval checkpoint.

1. With permission, copy the reviewed trial into Projects under a unique filename. Never overwrite an existing file. For the complete fit including its baked shadow, open that copy with `humanoit_open_project`. Verify the active filename and capture the front and profile. The file includes the rest of the character as it was at fit time. Refit on a fresh copy if the original changed.
2. To transfer only the editable groom, keep the matching source character active. Confirm the target with `humanoit_list_projects`. Call `humanoit_list_face_groom` and pass its `revision` as `expected` to `humanoit_import_beard_fit` with `source` set to the trial filename including .humanoit. This previews counts and settings without changing the character. It requires control and project files.
3. Expect `perRootDensity` to be true for the default fit. A false value indicates missing site maps or a grid-only trial. Inspect `sourceHasFaceOcclusion` and `targetHasFaceOcclusion`. The import leaves all texture attachments on their original projects. A target shadow can become stale. Prefer the complete trial for a shadow fit.
4. Verify the replacement count and whether fidelity will be enabled. Repeat with the same arguments plus the returned `confirm` token to apply one undoable edit when authorized. Re-preview after file or groom changes. Existing beard and mustache brushes and grids are replaced. Brow and fuzz edits, pigment, seed, sculpt and wardrobe stay local. Enabling fidelity can change overall appearance. Review again with `humanoit_capture` before a separately authorized save.
