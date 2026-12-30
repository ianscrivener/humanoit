---
name: humanoit-tripo
description: Use Tripo or another authorized 3D proxy to resolve ambiguous Humanoit shape, choose between editable fitting and topology preservation, register OBJ or GLB scans, recover missing limbs and validate correspondence.
---

# Use a reconstruction as a depth reference

**New Human wizard.** After approval of all ten views, follow [the wizard Head sequence](../humanoit-wizard/SKILL.md#lead-with-head-after-approval) or `humanoit://wizard`. When Tripo is enabled, lead with the approved head scan, recover the existing task or use the authorized mesh. Check `head.job` and `head.scanFile` before any submit. Finish the measured seven-landmark fit and the portrait, gaze, lip, motion and neck checks. With Tripo disabled, use authorized local evidence. The general choice of reconstruction below applies outside this explicit wizard workflow. For a wizard Head comparison use the approved `face-front` and `face-side` beside the fitted bald front and left profile via `fit-preview` or `review-sheet`. For a complete bald scan request `intensive:true` and review masked voxel overlap plus triangle centers. Check the crown and back separately. See `humanoit://face` for validation. Reserve the scan for surface measurements and source photographs for appearance details.

For a verified complete bald scan, use [360° head verification](../humanoit-face/SKILL.md#verify-a-registered-head-through-360-degrees). Inspect the intensive fit's `orbit` report, heatmap and volume validity. Use `humanoit_verify_head` after corrections in the same frame. The 42 projections reuse a single mesh. They cannot independently confirm features Tripo inferred from the two approved images. Keep uncertain regions unverified.

## Decide whether a proxy helps

Use original views directly when they already constrain the target. A 3D proxy helps when views leave a contour, skull depth, nape, heel or shoulder relationship ambiguous. Write down exactly which question it will answer. A generated head can seal nostrils and invent ear depth. A generated body can fuse fingers, merge fabric into skin and invent floor contact. Inspect the suspect geometry before trusting any measurement.

Respect [asset handling](../../AGENTS.md). Use an existing authorized private mesh or job first. Uploading a reference to a provider, spending credits and publishing a result each require appropriate authority. Respect requested model, source, prompt, attempt limit and approval gates. Keep copies, job identifiers and conversions out of the checkout. Avoid changing identity through a generated neutral redraw. If an alternate bald or unclothed study is explicitly requested, compare its landmarks against the original before using it. Never substitute guessed anatomy for observations.

For an authorized job, keep the exact source crop and settings, job ID and state. Check an existing job after a timeout. Recover the completed download before considering another generation. Verify the file decodes, contains the intended surfaces and has plausible extents, triangle count, orientation and pose. Separate accessories and hair only on a working copy. Inspect toes, thumbs, eyelids, nostrils and the jaw underside in profile. Mark unreliable areas and hold out original views.

For appearance, use [the calibrated portrait checks](../humanoit-fitting/references/first-pass.md#check-lips-and-transfer-skin-color) once the shape and groom are stable. Keep the reconstructed scan for geometry. Exclude hair, highlights and cast shadows from color transfer. Leave sparse or contradictory evidence unpainted.

## Prepare a mouth patch

For high-fidelity closed lips, reuse a verified local patch first. An additional Nano Banana or Tripo job needs its own authorization. Keep the whole-head task and the mouth study separate. Respect a disabled provider and any review stops.

- With authorized front and profile references, request the same neutral mouth, proportions, asymmetry, seam and camera views. Remove obstructing facial hair while retaining a narrow band of surrounding skin. Check the result against the originals before reconstruction. A generated mask can include skin.
- Reconstruct the checked patch with the approved provider. Use color transitions in the clean front image as an initial border estimate. On the registered 3D patch locate the recessed seam and both corners, then refine each outer border against nearby surface curvature. The outside of the mesh includes skin. Inspect the two cut surfaces and their boundary overlay before fitting.
- Use the [closed-mouth fit](../humanoit-face/SKILL.md#fit-a-closed-mouth-from-a-3d-patch) for this isolated target. Reserve seven-landmark registration for the complete head. Keep the source, depth frame, cut, result and comparisons private.

## Choose the target representation

- **Editable portrait** — Use [Face → Precision → Reference](../humanoit-face/SKILL.md) with seven landmarks and Fit sliders. Keep the transform and sample mask fixed. Follow surface fitting with real image contours and mid-expression checks.
- **Fine skin relief on an already fitted head** — Use [dense facial fitting](../humanoit-face/SKILL.md#refine-facial-skin-with-a-dense-mask) via `humanoit_head_mask` and `humanoit_fit_dense_head`. Trace trustworthy skin on the neutral wearer. Keep hair, fused eyelashes, false nostril closures and uncertain depth outside the mask. The fit preserves Humanoit vertex order and connectivity. Check both views before accepting it.
- **Fine detail left after surface fitting** — For a private [geometry and normal-map study](../humanoit-fitting/references/first-pass.md#fit-geometry-and-scan-detail-in-one-command), reuse the authorized mesh, reviewed mask and frozen registration. Inspect coverage and the same face with and without the map under matched lights. An unsupported fold in a generated scan can become a convincing false shadow.
- **Editable proportions from a full figure** — Use [the body workflow](../humanoit-body/SKILL.md). Retain native controls when the user wants an anatomical match. A dense vertex transfer can hide a missing or ineffective anatomical control.
- **Different topology** — Open **Presets → Conform mesh → Different topology**. Use Custom mesh to fit the editor's topology to a scan. For a head alone the dialog also supports a head fit onto the active body. Use the UI for head-only, separate head surfaces or camera constraints.
- **Identical indexed layout** — Check vertex order, connectivity and scope before using Conform. Visual similarity or equal counts alone cannot establish correspondence. If the exact input topology is the deliverable, retain the authorized original separately and disclose any conversion.

## Recover a failed body registration

1. Check up, units, turn, height and floor. GLB uses metres. Record any assumed scale. Inspect unposed reach, shoulder rotation, palms and soles. A T-pose and an A-pose need pose fitting.
2. Start with an automatic preview. In **Custom mesh → Review** compare the reconstructed fit to the scan **and** scan to fit for combined meshes. Frame the largest gap in each direction. The editor temporarily shows 100% Body delta for these checks. Verify the overlay at the actual Apply value too. A folded arm can sit close to the torso while leaving the scanned forearm completely uncovered. Look for stray geometry before interpreting a maximum.
3. For missed reach use **Points → Paired landmarks**. Distribute sparse correspondences over recognizable joints and extremities. Include an off-axis palm landmark to resolve twist. Dense anchors on a bad proxy can twist the wrist further. Save points for the exact registration, correct one failed region and compare again. Recheck joint orientation, skin crossings, fingers, sole clearance and a second pose.
4. If the joints are right and a local surface still misses, try **Refine vertices**. Its settings affect this step. Automatic **Run fit** uses its own schedule. A pending change requires a fresh solve or refinement before downloading the updated report.
5. Keep the best candidate only after checking the real rendered silhouette, internal relief, expression and protected neighbors. If the generated toes are fused, exclude them from identity judgments and follow [feet](../humanoit-feet/SKILL.md). Download the report privately.

## Repeat a preview through MCP

Use a paired MetaHuman editor with control and project file access, an authorized Projects folder, motion stopped and no animation rig. Use a separate candidate if the active project is rigged. Call `humanoit_fit_mesh` with e.g. `{"file":"study.glb","variant":"combined","axis":"y","turn":0,"fitFace":false}`. Omit `fitFace` to include a combined head. Use `"variant":"body"` for a headless scan. Use a filename within Projects, up to 256 MB.

When supported, pass the `keypoints` array from **Save points** directly. Each entry takes a unique template `index` or exact `name` and `position` as three numbers. These are registered Y-up **centimetres** after axis, units, height and turn, with zero offset for MCP. Re-register if any transform changed. Body-only excludes head landmarks. Inspect `keypointCount` and `pinRmsMm` when provided.

`gaps` measures fit vertices to scan triangles. For combined meshes `reverseGaps` measures up to 8,192 connected working scan vertices to fitted triangles. Compare p95, maximum, RMS and sample counts separately. These unsigned distances depend on vertex density, can miss thin features and cannot prove anatomical correspondence or absence of collisions. Do not translate them into a likeness percentage. Only apply a reviewed fit within the user's request via `humanoit_apply_fit` with the latest `fitId` on the unchanged character and folder. Recheck after applying. Undo restores the prior shape.
