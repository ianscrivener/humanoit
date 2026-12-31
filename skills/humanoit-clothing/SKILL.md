---
name: humanoit-clothing
description: Create, coordinate or review editable Humanoit clothing, footwear and accessories. Judge photographic fidelity against references in the 3D editor for project fits, wizard decisions and Clothing Library delivery.
---

# Make clothing for Humanoit

**Start here for every piece.** Read [Photographic material review](references/materials.md) or `humanoit://clothing-materials` as well. In New Human, follow [Project garments](../humanoit-wizard/SKILL.md#project-garments) or `humanoit://wizard`. Use the approved dressed Preview views as the comparison targets. Use original photographs only to check fine details. Stay in the active project. Skip the Library implementation and delivery sections. Never change source, packages or presets, import vendor assets or spend on swatches to complete a wizard fit.

**For a fitted top or sleeve**, use the [private panel and cuff example](references/room-cut.md) with a matching local checkout. Set the opening and ease against labeled wearer sections. Build attached bands from the finished edges. Compare one small plain cut with the target, then check the same cut after fitting and in a difficult pose before refining materials. The maker keeps the recipe and wearer private. Only the resulting project garment goes into the paired editor.

## Choose how the piece moves

- For a fitted mesh spanning joints, use `projectGarment` in a private .garment.json. Build the mesh on the shared spread-arm wearer in absolute millimetres. Follow [the packet format](../../scripts/fit/room.md) and import with `humanoit_import_garment`. Confirm sleeves and knees bend with the wearer. Surface binding follows skin and cannot simulate a loose hem.
- For hanging cloth, panel folds and free edges use a sewn pattern and check its bake. Use `projectShoes` for a shoe pair. Reserve `projectProp` for rigid accessories that really follow one joint.
- One maker can develop a related set together. Use `humanoit_set_outfit_visibility` for grouped layer changes. Publish an early Clothing `fit-preview` with the whole silhouette. Keep details, motion evidence and independent verdicts for the stable fit. Only the artist can accept a draft.

## Visual acceptance comes first

**“Unapologetic perfection for every pixel.”** Could you believe this is a photograph of **that exact garment**, both at full length and up close? If you can point to a visible mismatch in the clothing, reject the pass. If you can tell it's a game asset from the fabric, folds or edges, reject it even when the cut matches. “The general idea is correct,” “much improved” and “no major blockers” all fall short. Catch the problem before the user has to point it out.

**Give every maker this brief, with the original images and the specific piece filled in.**

> Make **[piece]** for **[wearer and look]** from **[reference or brief]**. Open every relevant reference yourself. Identify what makes this particular piece unmistakable. Match **[defining features]** exactly. After each significant change, put the actual Humanoit render beside the target at the same angle and scale. Ask “Why isn't it exact?” Fix the largest difference, render again and check the other views. Keep going down to the smallest visible difference. Return the matched views and the least convincing close-up. A working implementation is only a candidate.

Use Sand crop top and Sand track shorts as a benchmark for care. Choose construction and physics separately for each piece. Even a basic or a stylized design needs convincing real materials. For a stylized brief, review the same garment under neutral light and in the approved fill. Check textile construction under neutral light. Judge the visible shading, detail and silhouette in the requested look. Keep the artist’s intentional simplifications. For a text-only brief, define the intended fit, fabric and distinctive construction first. Label assumptions about unseen details.

### Reject these near misses

| Check against the original | Reject even when other checks pass |
| --- | --- |
| **Shape and weight** | A sweater follows the torso like a shell, the sleeves bunch in the wrong places, or the hem stands away instead of settling. Compare the negative space under the arms and the waist, seat and ankle profiles. |
| **Construction and thickness** | The shorts have the right outline but a paper-thin hem. The beanie has a turned cuff but the wrong crown, tilt or thickness. Follow the edge in profile and check what casts the shadow. |
| **Fabric and light** | The sweater reads smooth at outfit scale. Count ribs across the same span and compare groove depth under raking light. Check the hat separately. Its ribs may be wider and deeper. Reject denim with the wrong wash or wear, and leather missing deep darks or localized shine. |
| **Smaller and reused pieces** | A sneaker lies flat where the toe should lift, the sole has the wrong curve, the glasses have the wrong rim shape, or reused stockings are too light. Inspect in profile and tune each instance in its outfit. |

For each piece, check shape, construction, color and light response separately. Measure what the image supports. Compare the same landmarks, repeat counts and rendered color patches side by side. A close average cannot excuse a visibly wrong region.

## Read the garment and check the result

1. **Match the view.** Use the requested character. For a Library study without a specified wearer, use a fresh Petite (`asian`) in an isolated project. Match pose, perspective, crop and lighting as closely as possible. Keep that camera fixed for iterations. Compare full silhouettes first, then equal-scale crops. Also check the usual Studio lighting.
2. **Trace each edge.** Follow it through every turn. Which panel continues, which ends, which passes underneath? Where does the cloth grip, bridge or hang free? Mark landmarks such as shoulder, waist, cuff and hem relative to the body. Fix the pattern and local ease before adding detail. Preserve intentional fullness. Remove unexplained bulk, floating fabric, sag and bunching at their source.
3. **Build the visible structure.** Model thickness wherever it changes the outline, overlap, highlight or contact shadow. Use the finished panel edge to place returns, binding, stitch channels and hardware. Keep fine grain in the material. Remove dark lines, symmetric joins or repetitive wrinkles the reference doesn't show. Place folds where tension, compression or gravity explains them.
4. **Match color under light.** Sample corresponding rendered midtone patches away from highlights and seams. Check trim, shadows and grazing highlights separately. Tune base color, roughness, sheen, grain scale and normal strength against those views. A matching swatch can still look like the wrong textile. Preserve the scene and the wearer's body.
5. **Try to break the fit.** Inspect front, both sides, rear and close oblique views. Rotate through joins, relax the pose, bend the relevant joints and change a relevant body measurement. Inspect during drag and after refit. Check for clipping, open seams, detached trim or folds that collapse. Recheck the original view after every correction.

**Sand example.** In profile, the front leg binding sweeps up into the snap strip. The back hem ends underneath. Two mirrored strips missed that construction. The rolled lip and recessed stitching need to catch light edge-on. The rear panel also needed less length under the seat while retaining the front folds. For a loose coat, the equivalent check might be how the lapel rolls over the facing while the hem hangs clear.

## Work a gathered wrap dress from the pattern outward

Before drawing, identify the features that would give the piece away in a small crop. On a wrap dress these might be the two shoulder peaks, the direction of the sleeve valleys, the depth of the V, the rolled diagonal edge, the turned cuff and compression into the waist. Mark which edge is above the other at every crossing. For a separate apron, add its pocket mouth, waist gathers, hip clearance and tie roots. Record a first miss even if the rest of the piece looks convincing.

**Classify each span before comparing lengths.** Measure the sewn parts of curves, including partial spans. Check endpoint correspondence and direction in 3D.

| Join | Construction and check |
| --- | --- |
| Ordinary seam | Match the seam lengths and notches. Check for twist or gaps. |
| Eased join | Distribute a small, deliberate surplus over a specified span. Check for smooth volume without visible puckering. |
| Gather | Name the longer side, support, ratio and fold count. Mark where each ridge starts, turns and fades. Inspect the settled peaks and valleys. Equal spans can remove the needed fullness. |
| Fold or return | Allocate cloth for the turn and underside. Check thickness in profile and the moving shadow under the lip. |
| Free edge | Finish the edge and leave the unsupported length free to lift or swing. Check it against adjacent layers through motion. |

**Shoulder and cuff.** Split the sleeve cap at the limits of the gathers. Shorten the support span or add cloth on the cap side according to the target. Align the endpoints in the initial arrangement. For example, gathering 90 mm onto 60 mm gives 1.5× fullness. With three soft folds and 45 mm reach, 6 mm cap spacing provides five steps per fold. These are trial dimensions. Use the settled silhouette to correct the cut. Let the folds die into the sleeve and make a separate folded cuff where the material turns.

The following `humanoit_set_pattern` preview isolates this join on two flat test panels. Replace V with the current outfit version. Coordinates are in mm, Y down. Both panels share a layout origin. The upper edge of the support is pinned for this test only. Adapt the seam to an actual sleeve before wearing it.

~~~json
{
  "version":"V", "preview":true,
  "pattern":{
    "kind":"custom","spacing":12,
    "panels":[
      {"id":"support","layout":{"x":0,"y":0},"points":[{"x":-30,"y":0,"pin":true},{"x":30,"y":0},{"x":30,"y":24},{"x":-30,"y":24}]},
      {"id":"cap","layout":{"x":0,"y":0},"spacing":6,"points":[{"x":-45,"y":24},{"x":45,"y":24},{"x":45,"y":124},{"x":-45,"y":124}]}
    ],
    "seams":[{"a":{"panel":"cap","edge":0},"b":{"panel":"support","edge":2,"start":1,"end":0},
              "ease":{"side":"a","count":3,"reach":45,"profile":"soft"}}],
    "pins":[]
  }
}
~~~

- `ease.side` names the longer span on a different panel. Allow at least four steps per fold and two across the reach. Use `profile:"pleat"` for a folded return and `press` (0–100) for crease strength. Keep skirt block pleats separate. Unequal lengths or a valid preview alone cannot show how much fullness survives welding and settling.
- Read `meshBudget` from `humanoit_read_pattern`. Refine just the small cap or return with `panel.spacing` (5–100 mm). Omit to inherit the pattern distance. The denser side controls joint sampling. Knife pleats share rows. Check per-panel costs, vertex counts and totals with `preview:true`. If over budget, coarsen a broad plain panel and inspect the transition.
- To refine within a vertex budget, preview `humanoit_set_pattern` with `{"version":"V","id":"INSTANCE","preview":true,"refine":{"panels":["cap","cuff"],"spacing":5,"maxVertices":8000}}`. Use real panel IDs. Inspect the achieved distances in `meshBudget.panels`. The editor tries 5 mm first and backs off on the selected panels if needed. Unselected panels keep their distances while shared joins can gain samples. Apply the same request with `preview:false`, then bake and inspect again. The chosen density stays fixed during motion.
- For a worn pattern call `humanoit_inspect_sewing` with `{"id":"INSTANCE"}` and file access. Compare `aMm`, `bMm` and `ratioAtoB` to the plan. Check local mesh density in `meshBudget`. Investigate unsupported islands, disconnected trim and any panel pinned at every vertex. Verify any surplus in the baked result with the textile detail off first.
- For an elastic cuff, try `"elastic":{"enabled":true,"ratio":0.92,"strength":0.6}` on the point starting the outgoing edge. The NeDO spring targets 92% of the fitted edge length. Fabric stiffness, welded edges and pins affect actual contraction. Test on a free span and re-bake before comparing relaxed and stretched fit.

**Crossing and waist.** Extend one front behind the other to make the V. Sew the facing to its own edge. Anchor the overlap at actual waist or side seams. For a localized fastening, a `pattern.tacks` entry such as `{"a":{"panel":"front","x":30,"y":260},"b":{"panel":"facing","x":8,"y":48},"length":3,"strength":1}` connects two points on the cloth. Substitute points inside the real panels in their 2D draft coordinates. Arrange them close first. A tack can stretch. Each costs two marks against the 1,024 point-pin budget. Check where it lands after meshing and under load. Avoid fully skin-pinned strips tracing the diagonal. They cannot give the edge a natural roll. Retest V depth, moving shadow and side profile as the arms lower.

**Check unexpected underlayers.** Isolate each suspected layer on a copy before changing coverage. In `humanoit_list_outfit`, `studioBase.top` and `.bottom` indicate active painted sections. Where a sewn piece or fitted project mesh fully replaces a section, set `baseCoverage` to `top`, `bottom`, `both` or `none` with `humanoit_adjust_garment` or, for a sewn piece, `humanoit_set_pattern`. This changes a whole section while worn. Usually leave an apron at `none`. Inspect all angles and motion, then hide the piece and check restoration. Never hide a gap in the pattern by changing coverage.

**Isolate the cause.** Pause motion and exit Pattern. With control and capture access, try `humanoit_garment_fit_map` with `{"id":"INSTANCE","version":"V","map":"strain","angle":"front"}`. Inspect the fold roots for compression (blue) or extension (yellow to red) relative to the arranged shape. Repeat with `"map":"contact"` for body proximity (red within 5 mm, blue at 10 mm or more). These diagnostics cannot establish pressure, penetration or clearance between garments. Inspect the apron against the dress in side view. Fix the neutral shape first. Restore the intended textile, then match weave pitch, deep valleys, sheen and highlight width at full length and up close. Never paint broad folds or shadows from the reference onto the panels.

## Sewn clothing in motion

- **Pin only where the body holds the garment.** A pinned edge binds every sample along it to nearby skin. Point pins also follow skin. Start with the waistband of an apron or the supported shoulder spans of a dress. Check which part of the wearer each attachment follows when the arms lower and the legs separate.
- **Sew details to the garment.** Join pocket sides, bindings, cuffs, gathers and bow roots to the panels that carry them. Keep the pocket opening, skirt hem and tie ends free where they should move. A floating piece needs a join or a real support. Pinning its perimeter to the body can make a still look plausible while pulling it apart in motion. Inspect point pins on free folds and justify any fully pinned panel.
- **Check both solves.** A successful Bake drape covers one pose. Before review, run Body → Dynamic with the complete visible outfit. Wait for the final NeDO playback. Watch the arms lower, check the waist, cuffs, seams, apron edges and hem from front and side, and inspect the loop boundary. Reject spikes, holes, frozen folds and layer crossings. Retest after changing the cut, wearer, pins, drape or layer order.
- **For a paired editor**, use `humanoit_check_garment_motion` with the current outfit version. Inspect the returned images and per-layer pin counts. The three decoded samples are a spot check. Record the backend, angles and times actually inspected. Keep missing motion evidence **UNVERIFIED** and visible problems **REWORK**.

## Make each correction measurable

Match the pose, lens, framing, light and exposure before measuring. Register the pair using multiple independent anchors outside the defect. Keep the same physical span on the wearer in both crops. Inspect a full front and profile, native detail for **each** defining feature and the weakest view. A resized thumbnail cannot reveal stitch structure. Keep a side or oblique view in reserve. Inspect lowered arms separately from a T-pose match.

Use `humanoit_capture_garment_detail` with `{"id":"INSTANCE","version":"V","angle":"front","area":"shoulder","side":"left","size":1024}` for a native crop. In a standalone check, reuse the returned `roi` instead of `area` with the same `expectedCameraKey`. Confirm the pose, exposure and matching scale yourself. For wizard evidence, also include the `wizard` object with the declared feature, then inspect the published pair. Follow `humanoit://wizard` for placement and crop calibration.

Keep one private row per feature with the target ID and crop, construction, first miss, correction, latest paired crop, protected neighbor and verdict. Example with illustrative numbers

| Target | Construction and first miss | Correction and recheck |
| --- | --- | --- |
| Left sleeve, front, 60 mm span | Cap gathered into yoke. One broad ridge where three peaks rise. | Add cap fullness and refine locally. Three peaks now visible, outer one too low by 4 px. Cuff position unchanged. Attach the new crop and mark REWORK. |

For a dull sleeve, compare 90th minus 10th percentile grayscale intensity inside the same fabric patch in both frames. Exclude background, seams and skin. Record the two rectangles, image IDs, scale and lighting. A narrower range may come from shallow folds, the finish or the light. Hold two fixed and test the third. Also compare ridge direction and depth in profile. No score can clear a visible defect.

## Who can accept the work

Before splitting work, compare the originals for duplicates and true variations. A loose hem and a half tuck may share one cut. Record what changes per look. Give each maker and critic the skill, relevant views, wearer, pose, adjacent layers and material targets. Assign file ownership, shared swatches, integration and packaging once. If feedback changes the brief, update everyone affected and reopen earlier decisions.

1. **Maker** — Reject your own visible misses. If a shared shader, cut or solver prevents a match, show the lead the failing crop and request the specific change. Keep working on the rest. Never lower the bar to fit a file assignment.
2. **Independent critic** — Compare the target images directly with the latest candidate before seeing maker notes, prior verdicts or scores. Give a verdict for each piece. For each miss, name the view, what the original does, what the render does and what must change. Recheck the same crop after correction. A maker cannot approve their own submission.
3. **Lead** — Personally open the matched images for **every look** in the final editor configuration. Inspect the complete dressed wearer, including hair contact, accessories, layers, hosiery, soles and relaxed limbs. Zoom into the weakest detail of each piece. Send every remaining miss back, including ones the critic missed. Recheck affected looks after integration, map changes or a new solve. If no independent reviewer is available, keep the review UNVERIFIED. Never invent a reviewer or sign for two roles.

Show work in progress immediately. Keep every open issue visible on resume. One outstanding piece keeps the look open. Tests, zero collisions, loaded maps, elapsed time and iteration counts never confer visual approval.

- **REWORK** — A visible discrepancy remains. Correct it and repeat the comparison.
- **UNVERIFIED** — Get the missing view, solve or review. If a concrete blocker survives the available fixes, show the evidence and report the work as unfinished.
- **PASS** — The independent critic, maker and lead all pass this version. The lead personally reopened each corrected crop and closed every defect. Request normal approval immediately for that piece.

In New Human bind the visible IDs and defining features with `apparelBrief` before previewing each piece. Follow `nextStep` to gather full views, matched details, a material sweep and front and left motion for both sewn and surface-bound clothes. Record `apparelVerdict` in critic, maker and lead order as described in `humanoit://wizard`.

Only the user can accept an unfinished wizard draft with **Accept as shown**. Preserve this choice, outstanding differences and missing checks through assembly. A draft decision never confers PASS. A comparison with an accepted save establishes persistence only. Reopen the approved references to judge likeness.

## Library development only

In `src/clothing/`, inspect the nearest working garment before adding a new type.

- **Choose the cut.** Reuse an existing type for a preset variation. For new geometry, declare a stable template in `definitions.js`. Follow `layers.js` into the appropriate constructor shared by editing and motion. Use `loose` for sewn patterns, `fitted` for body-following bands or hosiery, `tailored` for constructed panels, and `couture` for custom draped assemblies.
- **Prove the drape.** Where gravity defines the shape, run the appropriate cloth solve. In `tailored.js`, `stretchFit: true` bypasses `restFit` and disables `bakeInput`. Check cut support in `scripts/cloth-bake/solve.py` and verify the editor applied the NeDO result for the current cut, wearer and pose. Compare the shoulders, cuffs and hem before and after settling. Check contact with the layers underneath. A sweater can clear the body and still cut through the skirt.
- **Check the actual device.** On Apple silicon, test Metal first. Pattern garments and tailored pullovers have separate probes. For `knitCrew` and `hoodie`, inspect `stats.optimizer`, the number of steps and support crossings. “Metal + CPU” runs the learned update on Metal with CPU contacts. Rebuild once to exclude a cache hit. Record a fallback or failed probe honestly. Preserve authored drapes when changing devices.
- **Inspect the frames between keys.** Test static, relaxed, moving and seated poses, including the unbaked fit. On a 50-key cycle, inspect the 100 intermediate frames at thirds as well as the keys for crossings, seam gaps and flipped triangles. Recheck the decoded, quantized output. Report the poses and cadence you actually tested.
- **For stretch tailoring**, follow `sand-top.js`, `sand-shorts.js` and `sand-finish.js`. Scale from wearer landmarks, sew shared edges while retaining panel UVs, settle against the body, then add trim. Register in `stretchCuts` in `stretch-fit.js`. Keep topology stable and supply UVs and occlusion. The refit worker receives reduced body data and region fit settings only. Check `tailored.js` before depending on other inputs.
- **Keep it editable.** Match mesh group names to regions in `wardrobe.js`. Define material defaults and fit ranges there and expose controls in `panel-fields.js`. Inspect the Sand-specific branches in `baseRegions`, `shader.js` and the inspector. A new stretch type can accidentally inherit shorts defaults. Test that controls change the render and Reset restores the design.
- **Make it wearable.** In `atelier.js` keep `configure` and `presetRegions` consistent. Check `outsideIn` and `alternatives` in both insertion orders. Hide conflicting pieces without discarding edits. Check top switching in `panel.js` and `outfits.js`. Use `coverage` in `definitions.js` to suppress only the corresponding painted layer while worn.

## Deliver and verify

For included presets, add a stable `{id, type, name}` to [starter.garments](../../src/content/starter.js). Keep the preset ID distinct from each worn instance ID. Review the Starter revision and update the inventory test in `tests/platform/content.test.mjs`. Leave `petite.outfit` and existing projects alone unless a default change was requested. Supply a cleared garment preview at `public/thumbs/garments/<type>.webp` and list it in `services/web-assets.txt`. For After Hours, use the preset ID for variation thumbnails and supply a separate garment-only card for each featured look.

**Photograph the actual 3D garment for the Library.** Use the [offline card studio](../../scripts/clothing-cards/studio.mjs) with its synthetic fitting stand and cleared procedural finishes. Add new IDs and camera angles as needed. Run `node scripts/clothing-cards/render.mjs <preset-id> <look-id>` with Chrome installed. Use `CARD_OUTPUT` for drafts. Check the three-quarter and `-side.webp` views at full size and at card size, including the silhouette, opening, sleeve hang, hardware, shadows and small details. Reject flat silhouettes, drawn substitutes, clipped hems and floating soles. List both files in the web allowlist. Keep private packs, bodies and reference pixels out of these renders.

**Time the first wear and a repeat wear.** Test a cold click, pause on the card, try it again, then switch rapidly between two choices. Verify that hovering and keyboard focus only change the preview and the last selection wins. Watch for blocked input, repeated shader compilation, repeated map downloads and full fits after a dye change. Compare geometry and rendered detail with the direct fit across poses. Separate time to show the piece from time to settle the cloth. Never simplify a material or skip collision or drape checks for a faster preview.

For optional data, downloadable collections, accessories or external inputs, read [Package delivery](references/packages.md) before choosing a format. Follow [repository rules](../../AGENTS.md) for all assets, including previews.

Exercise **Clothing → Library** in the real editor. Add, edit, duplicate, hide, swap, reset, save and reopen. Verify the card, layer order, retained edits and **Settings → Integrations → Packages** listing. Use [Sand tests](../../tests/clothing/sand.test.mjs) and [inspector QA](../../scripts/qa/clothing-panel.mjs) as examples. Add a regression for the distinctive risk, such as measured clearance in a specific region. Sand's fit tolerance applies only to its cut.

Run the new garment's tests alongside the baseline below. The Sand tests need local character files.

```sh
node --test --test-concurrency=1 tests/clothing/definitions.test.mjs tests/clothing/outfits.test.mjs tests/clothing/sand.test.mjs tests/clothing/accessories.test.mjs tests/platform/content.test.mjs
```

Show the original and final editor render side by side for each supplied view, plus the hardest detail at equal scale, privately. Separate the visual verdict from technical checks, untested cases and delivery status (local, included or published). Never present known visual failures as ready with caveats. Keep references and working renders outside Git and release artifacts. Clean only your own scratch files.
