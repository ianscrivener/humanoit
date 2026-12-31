---
name: humanoit-hair
description: Create, match, repair and review editable Humanoit hairstyles from photos, drawings, portrait solves or existing grooms. Use for photo-based beard and mustache fitting, overall hair size, silhouette, hairline and crown shape, comb direction, bangs, waves, roots, tint, strand rendering, motion and hairstyle library saves.
---

# Fit the whole hairstyle first

Start with [Humanoit fitting](../humanoit-fitting/SKILL.md). Preserve the exact project, style, thumbnail and terms. Work on a private copy outside the checkout. Keep the requested face, body, pose, outfit and lights fixed. For an illustrated finish, check [Anime](../humanoit-anime/SKILL.md) separately from the underlying groom.

**Beard or mustache from photos?** Follow the [local fit and MCP import](references/beard.md) after final head and lip edits. Fit per-root density, comb and thickness, check lip clearance and review `root-review.png` for cheek conflicts. Add `--shadow` for full-beard contact shadows on a compatible clean copy.

**Choose what to edit before generating strands.** Use a family and measured rows for the bulk. Replace a distinctive lock by name. For entirely traced hair choose `reference`. Run the [private draft and ear-gap example](references/photo.md#correct-one-lock-without-moving-the-root) to inspect both edges before building an archive. Read `controls` in the proposal or report. When rows or cheek skip explicit locks, adjust the named path or its local cross-sections. Keep the root, seed, lock order and allocation fixed.

**Matching specific locks from approved views?** Use [reference reconstruction](references/photo.md#reconstruct-a-reference-hairstyle) with reference-hair.py. Compare automatic paths, trace the missing turns, check each named lock with humanoit_measure_hair_guides and review the settled pair on the actual character. Reserve the curl modifier for an already correct structure.

**New cut from a photo?** Start with the [photo script, nine procedural families and paired editor recipe](references/photo.md). Use the fast draft to test the silhouette and known routes before detailing. Keep the original on a separate checkpoint.

**Curls missing or too flat?** Use [Curl locks and photo checks](references/photo.md#curl-locks) on the current groom. Named, hand-built paths ignore procedural wave settings. Check both the visible turns and the ends after shoulder contact.

**Start at thumbnail size.** Could you recognize the cut from its flat silhouette, with no highlights or individual strands? For a likeness task, fix overall size, length, volume and distribution before spending time on individual locks or finish. For a color-only request, preserve the shape.

## Choose the starting point

- For a named style, open the exact library item or saved file. For Shadow Blonde · Layered Waves, check the optional [package](../../docs/packages.md) first. To change only pigment or finish, keep the existing guides and motion.
- For a new cut, compare the available base against the reference at the part, temples, ear, shoulder and lowest tips. If the paths exist, groom them. If a shoulder-length base lacks chest waves or the roots grow from the wrong places, solve or author a separate base before detailing. A fresh solve replaces guide assignments, groups and edits. **Use current finish** transfers global settings. **Use portrait colors** is a starting estimate when available. Neither reconstructs painted locks.
- For a missing cut, [author named lock paths](references/author.md) and open the `.locks.json` in **Library → Import**. Preview before applying. The built-in generator creates the editable guides, followers and groups locally. Use the [curve checks](references/workflow.md) before fine work. Keep provenance with the source. A strand archive format alone cannot establish origin or redistribution rights. Follow [asset rules](../../AGENTS.md).

## Establish the two views before polishing

1. In **Hair → Hairstyle → Edit hairstyle → Edit → Strands → Photo overlay**, align each view independently using **Align points**. Pick two widely separated points on the photo and repeat on the head. Use fixed facial landmarks away from the hair. Verify a third. Click **Save front**, turn to profile, align the second image or half and click **Save profile**. Use **Front** and **Profile** to recall each camera and overlay. Record the setup privately for the next session.
2. Compare the **entire cut** side by side and at 50% opacity. Keep the tips and shoulders visible. Align to the character, never resize the hair independently to make an overlay agree. If distant body landmarks also drift, correct camera or pose first.
3. Record front width at temples, ears, jaw and shoulders, top height above the brow, widest point, where the waves split and where the bulk and the longest wisps end relative to the collar or chest. In profile measure forehead clearance, back projection, nape and the path over the shoulder. Check negative space between locks. Compare left and right separately. Use the [paired silhouette measurements](references/workflow.md) to catch size and depth errors on the first pass.

## Correct scale and distribution

**Fast first pass for solved hair**

1. Take a **Blend saves → Snapshot** on strand-only hair. Choose **Section → All** and **Lock group → All guides**. Pause motion, face forward and leave space around every tip.
2. Use **Hair silhouette → Show mask** to check the full hair mass. Hide it and turn on the aligned photo. In **Fit silhouette → Match front box**, drag from one corner of the target hair bounds to the opposite corner. Include the crown, widest points and ends. This estimates width, crown lift and extension on release. Undo if the box captured stray hairs or the photo was misaligned.
3. Recall **Profile**. Use **Back depth** and **Forehead clearance** independently. Recheck **Front** after each pass. Use **Lower width**, **Extend ends** and **Ends forward** for shoulder fall. Use **Crest spacing** and **Center lift** only after the overall shape matches. Sliders preview on drag and return to zero after applying each relative correction.
4. For repeatable variants, use **Apply fit file** or the [batch tools](references/workflow.md#resize-a-saved-cut). Reuse the checkpoint. Never rerun an expensive solve just to adjust size.

- For an unsolved mesh wig, use **Fit the wig → Size, Height, Depth** and placement before solving. For whole-lock stretch, volume or curl, try **Edit → Length, Volume, Sweep** on **All** or a section. **Fit silhouette** and brushes respect both filters. Length, Volume and Sweep follow Section only. Inspect any existing section overrides. **Thickness** changes fiber width. It cannot correct an oversized hairstyle.
- Probe one broad change on a copy. For a wide triangle with correct roots, move the lower side masses inward with broad **Sculpt** strokes. For a short curtain, adjust length and shoulder routing before trimming tips. If the front width fits but the back balloons, work from profile and protect the front. If the width matches but the face disappears or the shoulders form solid panels, redistribute the internal layers and reopen the gaps.
- Compare the settled front and profile together after each change. Preserve the best pair. Roll back a regression or correct its depth. With one reference, label other angles as plausibility checks. **Stay at this scale while the main discrepancy is still visible at thumbnail size.**

## Shape in layers

Once the mass reads correctly, trace the outer slopes, crest positions and dip where present. Trace the interior sweep from the part through the first bend. Mark where the forehead opens and where the shadow falls.

Use **Select → Lock groups** and **Show selected guides** to identify which guides actually cross the defect. Name overlapping selections by role, such as high crown, part, center fringe, left and right sweeps, temples, ear tuck, nape and waves. Check both Section and group filters. Start on the visible surface. Reserve **Through layers** for a known supporting group.

| Visible miss | Correction to try |
| --- | --- |
| Two domes with a deep notch | Lift the supporting crown separately. Use short **Part** strokes near the division, left to close or right to open. **Sculpt** the outer slopes independently. Preserve asymmetry in the original. |
| Outline matches but the bangs look pasted on | Trace from the root. Stagger the first turns in height, width and depth. Interleave a few transition locks from the center into each sweep. Pull recessed locks forward in profile. Lifting the whole fringe together can create a shelf. |
| Straight bridge, kink or obvious clump | Use **Shape** along one path, orbit to adjust depth, then try **Refine locks → Soften bends** and small changes to **Gather**. Keep the root attached. Inspect behind the corrected lock. |
| Ear gap or waves merge over the shoulder | Separate the supporting layer, the sweep behind the ear and the fine lock in front. Vary depth and the station where each wave turns. Check the rear for exposed scalp and tips for floating or turning upward after fitting. |
| Sparse bangs or blunt ends | Vary **Local thickness** or **Stagger tips** on that selection. Check the lower waves before changing global **Tip fullness**. |

When two saves have complementary strengths, use **Blend saves → Open .hair** or the earlier snapshot. Select the group to borrow, choose **Protect** for locks to leave alone, set the amount and apply. [Batch blending](references/workflow.md#blend-two-shape-trials) supports multiple weights. Use **Reset edits** on the selected category or restore the checkpoint before trying another explanation. Avoid accumulating unrelated strokes. Inspect the opposite oblique and back before moving to final lighting.

## Separate color, shadow and direction

- Use **Strands** with **Detailed strands** for the realistic close-up. For dense styles turn **Adaptive viewport** off for final inspection at matched detail. Restore the intended setting and verify the normal view too.
- Match base, root color, physical **Root length** and **Root blend** under fixed light. Use **Roots → Trace root line** at the middle of the transition. Vary neighboring lengths, tint lowlights selectively and keep lighter channels between them. Use **Hairline softness** for a hard row of visible starts. A deep part or a geometric seam still needs a shape check.
- If a stripe changes with the light, isolate self-shadow, highlights and light reaching skin beneath the locks. If it changes with angle, inspect overlapping layers and strand ordering. Compare contrast between whole locks separately from fine fibers. Reject a lower mean brightness error that erases dark separations or comb direction.

## Verify the saved result

Run **Motion → Shake test**, then **Rest**. Check fixed roots, fringe travel, nape snaps, stretching and contact with face and clothing between extremes. Try **Balance pins** by section or **Pin → Apply to selection** for specific locks and confirm long ends still move. Repeat affected motion checks after shape, support or outfit changes. Reuse valid bakes for finish-only changes.

Follow [save and reuse](../../docs/hair.md) for the requested destination. Preserve the approved revision even if a later experiment scores better. Compare both the strand payload and the style recipe including color, edits, groups and pins. Reopen via the actual project or library card, test a reversible edit on a copy and compare both views again. For reuse check another head with its own lights. Report the weakest angle, any remaining contact and what was actually inspected.
