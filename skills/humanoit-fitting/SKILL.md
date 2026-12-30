---
name: humanoit-fitting
description: Plan, fit, troubleshoot and judge Humanoit character likeness across photos, drawings, scans, poses and motion. Use to choose an editable workflow, isolate a visual miss and run matched comparisons. For garments use humanoit-clothing.
---

# Match this exact character

**New Human wizard.** After approval of all ten views, follow [the wizard Head sequence](../humanoit-wizard/SKILL.md#lead-with-head-after-approval) or `humanoit://wizard`. When Tripo is enabled, lead with the approved head scan, recover the existing task or use the authorized mesh. Check `head.job` and `head.scanFile` before any submit. Finish the measured seven-landmark fit and the portrait, gaze, lip, motion and neck checks. With Tripo disabled, use authorized local evidence. The general choice of reconstruction below applies outside this explicit wizard workflow.

For every wizard comparison, including work in progress and chat, use the [approved Preview assets and matching editor captures](../humanoit-wizard/SKILL.md#show-a-matched-comparison). For Head pair `face-front` with the fitted bald front and `face-side` with the fitted bald left profile. Use `fit-preview` while working and `review-sheet` for the decision. Original photographs guide identity and appearance details only. This takes precedence over general advice below to compare with originals.

Could a viewer pick the original from a lineup by the same few distinctive details? Inspect the original beside the actual assembled Humanoit result, at normal scale and on the weakest crop. If you can still point to a mismatch, name it and work on it. A convincing stranger, a small residual, a successful load and a flattering angle all fall short.

For a new fit start with [the first ten minutes](references/first-pass.md). It gives runnable drawing and head fits, camera comparisons and the criteria for changing course before spending an hour on the wrong area.

## Start with the evidence

1. Identify the requested result. A still, an editable identity, a posed project, a moving rig and a library item have different acceptance tests. Record the exact origin, project, preset and revision. Preserve a recoverable copy before editing. Rigging locks neutral shape edits, including Face Precision. For shape work use an authorized unrigged copy, preserve the original rig, and rebuild and verify the rig when required. Browser presets and project files can include attached references. Check a clean copy before sharing. Keep references, intermediates, reports and renders private outside the checkout. Respect [asset rules](../../AGENTS.md), upload permissions and explicit preview or stop requests.
2. Open every relevant original. Assign each a job such as shape, pose, gaze, pigment or motion. Specify what must stay. Treat occlusion as missing evidence. A mirrored crop or a second crop of the same image adds no depth. Check whether the apparent left side is the subject's right.
3. Reproduce the complaint on the assembled character first. Describe it as a location and a visible difference, e.g. “viewer left, two hard steps between chin and throat where the original has a soft transition.” When two areas could fit a markup, inspect both before touching the mesh.
4. Match lens, projection, framing, lighting and pose. Align on several independent anchors outside the defect. Save the unedited view. Reserve another revealing view or mid-motion frame. If only one view exists, label other angles as plausibility checks. For a drawing judge line rhythm, grouped planes, negative space and deliberate exaggeration. For a photograph check material, gradients, pressure, anatomy and contact under the same conditions.

## Choose the shortest route

| Evidence or symptom | First move |
| --- | --- |
| Standing figure, proportions or multiple body views | [Body](../humanoit-body/SKILL.md). Check front, profile and rear oblique together. |
| Beard, mustache, stubble or facial hair gaps | [Photo beard fit](../humanoit-hair/references/beard.md). Fit the head and lips first. Compare the root sources and reopened groom in both views. |
| Uneven brow lengths or sparse facial hair | [Measure coverage and strand length](../humanoit-hair/references/beard.md#measure-brow-and-beard-coverage) after settling the lips. Keep existing hair where confidence is low. |
| Lip tint, pigmentation or a shadow mistaken for a skin mark | [Check lips and skin color](references/first-pass.md#check-lips-and-transfer-skin-color). Calibrate the final groomed head. Compare relights and leave unsupported pixels untouched. |
| Hairstyle, hairline, part, lock direction, dye or hair motion | [Hair](../humanoit-hair/SKILL.md). Check overall size, silhouette and shoulder fall in front and profile before individual locks or finish. |
| Stylized proportions, illustrated head or Realistic / Anime preview | [Stylization](../humanoit-stylization/SKILL.md) or `humanoit://stylization`. Choose shape, head and fill independently. |
| Line art, mismatched turnaround poses, ink or illustrated hair rendering | [Anime](../humanoit-anime/SKILL.md). Separate drawing calibration, face rig and viewport fill. |
| Ambiguous depth, reconstruction or custom scan | [Tripo and scan fitting](../humanoit-tripo/SKILL.md). Choose the native target and check both directions. |
| Small contour errors across many facial vertices after the editable fit | [Dense skin offsets](../humanoit-face/SKILL.md#refine-facial-skin-with-a-dense-mask). Paint a soft mask on the current head, preview the remaining scan correction or supply a displacement field. |
| Scan relief or shadow missing after a close surface fit | [Fit geometry and scan detail](references/first-pass.md#fit-geometry-and-scan-detail-in-one-command). Compare the same wearer with and without the normal map under fixed lights. |
| Closed lips with a reviewed 3D mouth patch | [Fit the lip surface](../humanoit-face/SKILL.md#fit-a-closed-mouth-from-a-3d-patch). Match front contours, side silhouette and curvature together. Verify on the full face. |
| Portrait, gaze, isolated head or neck join | [Face](../humanoit-face/SKILL.md). Check profile, underside and partial expressions early. |
| Dent, harsh break, cheek or under-jaw shadow | [Smoothing](../humanoit-smoothing/SKILL.md). Isolate the caster, material and surface first. |
| Fingers, crossings, knuckles or nails | [Hands](../humanoit-hands/SKILL.md). Compare individual bends, neutral sections and end views. |
| Toes, arch, standing balance, heel or lift | [Feet](../humanoit-feet/SKILL.md). Include knees, sole and partial load. |
| Clothing, footwear and accessories | [Clothing](../humanoit-clothing/SKILL.md). Check final contact and drape. |

## Run one repeatable comparison

Use [the private measurement recipes](references/measure.md) for paired PNGs, gap widths, gradients, physical sections, coupled controls and expression sweeps. The [MCP guide](../../mcp/SKILL.md) covers permissions. Only use advertised tools.

- For exploration, use `humanoit_capture` with `{"angle":"triptych","focus":"head","width":1536,"height":512}`. Named views refit against landmarks. Hair or shape changes can move the frame.
- For a controlled comparison, exit References, pause motion and spin, settle the camera and use `{"angle":"current","width":1024,"height":1024}` at a consistent output aspect. It skips automatic focus. Compare returned `cameraKey` values before comparing pixels. They cover dimensions and rounded camera matrices. Pose, lighting, renderer and subject placement need independent checks.
- A miss shared by distant features suggests camera, scale or pose. A miss in one moving joint suggests articulation. Inspect neutral anatomy separately. Toggle one suspect layer while keeping geometry fixed, then inspect a different angle with light fixed, then move the light alone. Confirm the diagnostic mode still draws the same geometry. A line that moves with lighting can still come from bad normals.
- Choose one signed measurement for the defect and another for a feature that must stay put. Probe one native control on a copy. Read limits, units and locks via `humanoit_list_controls`. Restore the **whole checkpoint** between probes. Writing back a slider can leave a pin, detail layer or sculpt enabled. Use `expected` values in one small `humanoit_set_controls` batch. If an edit is uncertain, inspect before retrying.
- When the effect is below repeatability, a protected neighbor regresses or the picture gets worse as the score improves, restore and change the hypothesis. Check control coverage and the actual draw path before adding any feature. Fix the smallest missing editable capability only when implementation is in scope.

For a complete registered bald scan, follow [360° head verification](../humanoit-face/SKILL.md#verify-a-registered-head-through-360-degrees). Inspect both surface distance directions and the worst projected contour from the intensive fit. After edits, use `humanoit_verify_head` with the same overview ID. Separate scan agreement from identity and matched portrait review.

## Reproduce a reported miss

Treat an artist's correction to an automatic fit as a regression case. Record the exact view, location, visible defect, source checkpoint and one nearby feature to protect. Reproduce it by running the shared method from that checkpoint with the same inputs. Separate errors in registration, surface correspondence, masking, normals, lighting and pigment. Check the failing region before averaging the whole face.

When implementation is in scope, correct the shared method, add a synthetic regression case and rerun from clean inputs. Repeat the failing comparison and the protected check in both views. Keep private evidence outside the repository. Never hide the failure with subject-specific constants or a silent hand edit. If the artist requests a manual exception, label it separately and report the automatic result.

## Finish in the requested environment

Give parallel reviewers the same originals, revision, full view and hardest crop. Ask for the most revealing remaining difference before showing scores. Keep a single owner of the scene and heavy renders. Share only completed frames. Check process completion with bounded waits. Reuse previous stages when their actual inputs are unchanged. Test the weakest angle and transition before a long bake.

Restore the actual groom, outfit, pose, light and renderer. Inspect both sides, the withheld view, silhouettes and interior relief. For animation inspect between keys, loaded contacts and the decoded loop. For a reusable identity test another body. Verify the requested save, reopen or export on the user's actual editor origin. A library entry can omit scene settings. A viewport effect may disappear in export.

Report the strongest remaining miss or uncertainty with the comparison. **Rework** a visible error. **Unverified** covers missing evidence. **Pass** means the requested output was inspected with no visible discrepancy in scope. A request to show, freeze or stop takes priority over more iterations. Present the current candidate promptly and distinguish an interim view from approval.
