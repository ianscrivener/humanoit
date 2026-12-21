# Face fidelity

[Run Humanoit locally](../README.md#run-locally) and [open the Stubble portrait](http://localhost:5848/editor?preset=neutral&study=face-fidelity&focus=head&tab=Hair&tool=Brows+%26+lashes) to start with **Face fidelity** on. For an existing Creator character, use **Save As** and enable **Hair → Brows & lashes → Face fidelity**. Choose **Full** with the **Realistic** renderer.

## Compare two close-ups

1. Stop playback and turn off eye motion. In **Style → Scene → Face delivery**, choose **¾ view**, take **Snapshot A** and close the comparison. Keep the lens, viewport size and lighting fixed.
2. In **Hair → Brows & lashes**, click **Frame mouth** beside **Beard and mustache**. Try **Bare**, **Shaved** and **Stubble**. Shaved keeps the roots at 0 mm. Bare removes them. Return to **Stubble** and adjust **Five o’clock shadow**.
3. Click **Groom on face**. Set **Region** to **Beard** and **Brush** to **Erase**. Draw a gap beneath the lower lip and release. **Undo** restores one stroke, including its mirror. Press <kbd>Esc</kbd> mid-stroke to cancel. Hold <kbd>Alt</kbd> and drag to orbit. Choose **Finish grooming**.
4. Return to **Face delivery → Compare B**. Use **Overlay** to fade between stills at A’s camera angle. Check both key light angles for stray hairs. Snapshots last only for this session.

## Shape the face

In **Face → Blend**, choose **Whole head** or a region and click **Add saved face**. Try **Placement only** to move the nose or **Volume only** to borrow its shape. Use **Independent weights** to mix up to three faces. Choose **Apply blend** or **Cancel preview**.

On fitted heads, lower **Face → Shape → Head parameters → Fit correction** to see the underlying shape. If **Surface relief** data is available, try **Shallow relief** and adjust **Fine relief strength** under side light.

### Start from a mesh

In [builds with mesh fitting](packages.md#browser-preview), use the project menu’s **Conform mesh…** for matching template topology. Choose **Neck transition** to blend a head into the body. For an arbitrary OBJ or GLB scan, choose **Custom mesh… → Head only**.

1. Check units and orientation. In **Points**, pair at least three landmarks such as both outer eye corners and one mouth corner.
2. For contours, choose **Camera views → Lock this view → Add contour**. Adjust the curve, raise **Influence** and keep the setup with **Save views + pairs**.
3. Choose **Preview alignment**, then **Run fit**. Adjust **Fit to neck** and click **Check on current body**. Review gaps in both directions and inspect the profile and neck before **Apply fit**.

## Fit and groom facial hair

1. On an unrigged face, set **Hair → Brows & lashes → Inspect** to **Shaded**. Open **References** and align a close **Front** portrait on the eyes and chin. For more detail near the temples, add and align **Left** or **Right** views of the same face. Use the subject’s left and right.
2. Finish alignment. Choose **Facial hair…** beside **Solve Appearance**, then click **Solve Appearance**. Compare **Reference**, **Current** and **Proposed** at each brow and the lower face. Deselect any region where shadow looks like hair.
3. When **Transfer brow locks** appears, switch it off and on to compare the fitted shape with the inferred clusters of hairs. **Left view** and **Right view** appear for side images that contributed to the proposal. Check the near brow in each. The solver can skip a view if the face is too small, alignment is poor or strands are hard to distinguish.
4. Choose **Apply fit**. Use **Undo** to reverse the whole fit. **Clear photo fit** removes photo detail and keeps the fitted controls. To trace a correction, hold <kbd>Shift</kbd> and drag on the model or aligned overlay after finishing alignment. Drag without Shift to pan.

The direction count includes possible roots that density settings can hide. These directions are estimates from visible lines in the photos. The mean direction weight indicates how strongly those estimates steer the hairs. Grooming brush edits take precedence over the photo.

### Paint out facial hair

1. In **Hair → Brows & lashes**, choose **Groom on face**. Leave **Region** on **Auto** to follow the hair under the cursor. A stroke across the corner of the mouth can affect both **Beard** and **Mustache**. Select a specific region to isolate it. Choose **Peach fuzz** explicitly to edit it underneath other hair.
2. Set **Brush** to **Erase**. Try an **8 mm** radius, **100%** strength and **60%** softness. The dashed inner circle clears roots. The solid outer ring marks where the effect ends. Use **0%** softness for a hard edge or **100%** for a gradual fade from the center. Lower **Brush strength** to thin the hair in several passes.
3. Click for one spot or drag a stroke. The cursor shows which region you’re previewing. If you see “Switch to Beard or Auto”, change **Region** before painting. Release to update the strands, follicle tint and shadows. The editor reports the number of roots removed or restored. A nearby hair can still cross the cleared area. **Mirror** edits both sides with one Undo. Press <kbd>Esc</kbd> to cancel a stroke.
4. Choose **Restore** to return local density to the current base, including any photo fit. Use **100%** strength and **0%** softness to restore the entire circle. Comb, trim and color edits remain. **Clear region** removes all brush edits from that region. Choose **Finish grooming** to return to navigation.

| Goal | Try this in **Brows & lashes** |
| --- | --- |
| Check eyebrow depth | Under **Eyebrows → Shape and variation**, vary **Lift** while viewing the far brow against the background. Keep **Brow fill** off. For a taller tuft, use **Groom on face → Lift** on a small patch. Check again from the front. |
| Break up a uniform brow | Use **Inspect → Direction**. **Comb** toward the tail. Draw **Single hair** from root to tip to redirect the nearest follicle. Return to **Shaded** to check color. |
| Gather hairs into locks | Set **Brush** to **Clump** and drag along the center of each lock from root toward tip. A dab draws hairs toward one spot. Paint with **Clumping** at zero to loosen a lock. |
| Color a patch or highlight the tips | Choose **Local dye**. Set **Root dye** and **Tip dye** or click **Match tips to roots** for a uniform tint. Paint over the follicles. Lower **Brush strength** to let some of the original color through. |
| Trim the beard independently | Under **Mustache**, turn off **Link density to beard** and **Use beard length**. Unlink color and finish for a separate dye. |
| Soften the cheek silhouette | Try **Peach fuzz → Fine** against a dark background. Adjust **Diameter** before adding density. |
| Check lash contact | Choose **Short Fine** and compare **Strands** with **Cards** halfway through a blink. In Strands, adjust **Curl** and **Outer sweep**. |

### Repeat a groom on another face

In **Brows & lashes**, change **Groom seed** to vary strand shape and pigment while keeping roots in place. Reuse a value from 0 to 65535 to repeat the variation. Older grooms start at 0. The first grooming edit records the seed, recipe version and face mesh fingerprint. Opening and saving an older project leaves its groom data unchanged.

If the mesh or recipe version changes, Humanoit pauses brush and photo edits and keeps the saved data. Choose **Hair → Brows & lashes → Rebind groom** to apply those edits to the current face. Check the brow tails, cheeks and lip corners. Use **Undo** to return to the saved binding if the edits land in the wrong place.

### Check the skin under the beard

In **Hair → Brows & lashes**, keep **Stubble** selected and move **Five o’clock shadow** from 0 to 100. This changes the tint around the roots without changing the number or length of the hairs. It starts at 45. Use **Shaved** to see the tint without exposed shafts.

Open **Inspect layers**. Solo **Five o’clock shadow** to see the surrounding tint alone. Solo **Follicles** to check contact marks, then solo **Fiber shadows** to see how the hairs block light. Choose **Restore** to judge the combined effect. Adjust **Beard → Shape and variation → Root shadow** for a lighter or deeper result. Layer isolation is temporary and has no effect on saved thumbnails or exports.

### Preview a facial hair bake

Turn to profile, pause motion and open **Hair → Brows & lashes → Hair output → Preview bake**. The left portrait shows the full groom. The right projects the selected **Hair group** onto skin. Both use standard shading at the same angle. **Hybrid** keeps selected strands in 3D on the right. Check the chin and brow tips for lost silhouette. The GLB keeps lash geometry.

Choose **UV maps** and click either image to zoom both. Hover to read shaft coverage and root influence. Shaved roots can remain visible where coverage is zero. Preview resolution changes stay in this dialog.

Choose **GPU** to preview strand depth with WebGL2. The CPU computes fractional coverage on both paths and handles near-tangent rays. If the device fails, the preview retries at most twice with smaller batches, then falls back to CPU. Exports always use the CPU path.

To check one area, zoom into a brow or beard patch in **UV maps** and choose **Check area at 4K**. This recomputes only the visible part of the face tile at 4K density. The readout compares coverage, normalized depth and nearest hits on CPU and GPU. The root map retains its own resolution. Click the image to return to the full tile.

## Tune skin, eyes and mouth

| Open | What to check |
| --- | --- |
| **Style → Skin** | Estimate the base tone with **Match color**. Use **Macro** to compare broad color, fine pigment and pores in **Skin identity**. Adjust each cheek’s flush and sheen under **Local accents**. |
| **Style → Makeup** | Set **Under-eye concealer** independently or use **Match foundation**. Vary **Secondary strength** on a two-color eye pattern. Panda Smudge uses one color. |
| **Eyes → Iris** | Choose **Creator** for **Iris relief**, **Color blend** and **Pupil softness**. Left and right refer to the character. In **Optics**, leave **Custom sclera tint** off to follow skin tone. **Pupil light response** starts at 60 in Face fidelity. Set it to 0 to lock pupil size. The response estimates brightness from the lighting preset, key, fill and ambient levels, excluding camera exposure. [Hold a nearby target](editor.md#keep-a-gaze-point-while-posing) and check both pupils as the head turns. |
| **Face → Features → Teeth** | Adjust spacing, bite and wear in **Inspect**. Preview **Smile** and **Laugh**. Compare **Enamel gloss** and **Oral wetness** with **Style → Materials → Lips → Wet line**. |

Face fidelity GLBs include an opaque eye material for basic viewers. Viewers supporting the optional glTF extensions can use clearcoat, transmission, volume and the index of refraction. Pupil adaptation, live lid shading and the studio refraction model remain in the editor.

## Test motion

In **Face → Expression → Facial performance**, raise one brow and combine a one-sided smile with a cheek lift. Check half and full blinks, jaw opening and the return to neutral. Try **Lip seal** with the jaw slightly open. If the lips stay apart, reduce the opening.

In **Style → Skin → Expression detail**, use **Inspect motion → Live response** to locate active folds. Turn inspection off to tune color and relief. For **Expression maps**, choose an action and load matching square frontal images (32–1024 px). Match the color and normal conventions to your files. In **Paint mask**, white reveals detail and black hides it. Turn off **Procedural folds and flush** to isolate the maps.

### Record a take

In **Animation → Voice → Face performance**, choose **Import video** or **Use camera → Record take → Finish take**. Hold one neutral face in view for the first quarter second. **Import 3D landmarks** accepts JSON. Takes store up to three minutes of expression curves without video or audio. Check missed frames before **Download face CSV** or **Export animated GLB**.

### Track a depth recording

In **Animation → Voice → Depth frames**, choose **Import depth sequence**. Use a frontal recording with one face and modest head motion. The tracker measures blinks, jaw opening, smiles and raised brows. On rigs with independent lip closure, assign **Lip seal** to a frame with the lips pressed together. Each action needs one clear example in the recording. A bilateral example lets the two sides move independently.

1. Scrub to a level, neutral frame. Choose **Neutral** and mark the eye centers from image left to right, then the center of the closed lips. **Mark face** clears all three picks.
2. Scrub to a full blink and click **Blink**. Repeat for each other action you want to track. Choose separate examples. For a smile, keep the jaw near neutral. Click a selected action again to clear it.
3. Set **Take start** to skip the calibration poses, then choose **Track depth**. Check the missed frame count and inspect blinks and neutral return. Smoothing and gain apply after depth calibration. Only the face curves travel with the project.

Provide a ZIP with `depth.json` and `depth.raw` at its root. Each raw frame contains width × height unsigned 16-bit little-endian samples in row order from the upper left. Use unmirrored, undistorted camera Z, increasing away from the camera. Values 0 and 65535 indicate missing depth. For small recordings, a single JSON file can include a `frames` array of flat sample arrays, with `null` for a missed frame.

Example `depth.json` for 1 mm samples, with focal lengths and principal point in pixels. Replace these with your camera calibration.

```json
{
  "width": 320, "height": 240, "fps": 30, "mmPerUnit": 1,
  "intrinsics": {"fx": 320, "fy": 320, "cx": 160, "cy": 120},
  "anchors": [[135, 90], [185, 90], [160, 140]],
  "calibration": {"neutral": 0, "blink": 10, "jawOpen": 20, "smile": 30, "browRaise": 40, "start": 50}
}
```

Both `anchors` and `calibration` are optional. The editor uses zero-based pixel coordinates and frame numbers. Record at 1–120 fps for up to three minutes. Keep raw data within 512 MiB or standalone JSON within 64 MiB. Large turns, occlusion and low depth precision can hide small eyelid movements. The tracker does not infer gaze or record body motion.

## Save and export

Save a `.humanoit` project before rigging. Reopen it and check the same close-up. **Face → Shape → Save current** stores a reusable face. **Export → Editable face** writes a `.face.json` file with shape and grooming edits. Keep the project for attached expression maps, references and takes.

### Mix expressions on joints

Build either rig in **Pose → Rigging**. Under **Expression mixer**, choose **Try a layered smile** or add individual expressions. Adjust as many of the 51 actions as needed, then compare **Half mix** and **Full mix**. **Compare joint playback** evaluates face vertices with the selected skin weights. The 70% pose falls between calibration points. **Varied** tests a change in the relative strengths.

Enable **Export joint mix** to add a two-second **Expression mix** clip and fitted control data to the animation GLB. For live Three.js controls, choose **Download joint helper** or use `three/pose-mix.js` in the assembly. Bind at rest before starting playback.

```js
import {bindPoseMix} from './three/pose-mix.js'

const pose = bindPoseMix(gltf.scene)
pose(pose.reference)
pose({...pose.reference, jawOpen: 0.35})
pose({})
```

Use the names in `pose.inputs` and strengths from 0 to 1. An empty object restores neutral. The helper skips missing joints and reports their names in `pose.missing`. It fits each selected action, paired interactions among the eight strongest actions, and the complete mix at eight strengths. Changes in the relative strengths are approximate. Recalibrate by exporting the new mix. Use one source of facial motion at a time.

A game GLB removes facial joints. With **Export joint mix** on, it adds eight samples of the selected mix after the original 51 targets. The same helper plays the shared part of a mix through these samples and blends any remaining action strengths linearly.

### Sample expression shapes

In **Pose → Rigging**, choose **Joints and shapes → Build rig**. This locks neutral shape edits. Under **Test expressions**, combine two poses and choose **Compare half and full poses**. The distances compare the preview with joint skinning and linear shape blends before export. If you change **Face fidelity** after rigging, comparison and export temporarily refit the 51 expressions. The stored rig stays intact.

Choose **Sample selection for export** to add one target for a single expression or six for a pair. The animation GLB keeps the original 51 targets and includes the new poses at half strength and in combination. Compare again to check interpolation at 25% and 75%. Use **Remove expression samples** to return to the standard set.

Enable **Include expression review clip** for a playback test. For interactive Three.js playback, choose **Download sample helper** or use `three/pose-grid.js` from the assembly. Import `bindPoseGrid` and call `const pose = bindPoseGrid(gltf.scene)`. Pass strengths in selection order, such as `pose(0.5, 0.8)`. Use `pose(0, 0)` to release both. Run this separately from facial joint tracks and the review clip. Check lip and lid contact in the target viewer too.

**Style → Scene → Face export support** lists what each format keeps. **Rigged model** binds the current pose. **Animation rig** uses a neutral bind and selected clips. Standard viewers show neutral skin maps on the animation rig. **Face delivery** presets also change hair output. **Portable** selects **Hybrid**, keeping raised brows, lashes and selected strands in 3D while baking the rest onto skin. Choose **Bake onto skin** under **Hair → Brows & lashes → Hair output** for flat brows and beard. See [Export facial hair](hair.md#export-facial-hair) for ribbons, curves and maps.

### Play live skin in Three.js

Enable **Face fidelity** and **Style → Skin → Expression detail → Follow facial motion**. Use inherited materials and face LOD 0, 1 or 2. Export an assembly with an animation rig. When a skin layer changes the surface, the archive includes `three/face-skin.js`. For standalone animation and game GLBs, choose **Download skin helper** in **Expression detail**.

The helper needs WebGL 2, `DecompressionStream` and the full result of loading the GLB with GLTFLoader. Keep the GLB’s extra data and buffer views intact. The rig stores fitted changes in color, tangent-space normals and roughness at up to 512 × 512 per action. Overlapping actions blend approximately.

Bind once at rest. If included, run `enableFullSkin(gltf.scene)` first, then bind any pose and facial hair helpers. For a recorded joint clip, use the playing action’s local time in seconds.

```js
import {bindFaceSkin} from './three/face-skin.js'

const skin = await bindFaceSkin(gltf)
function animate(dt) {
  mixer.update(dt)
  hair?.update()
  skin.at(clip.name, action.time)
  renderer.render(scene, camera)
}
```

Omit the hair line if you have no attachments. Check `skin.clips` for recorded tracks. An unknown track clears the response and returns `false`. For shape clips and sampled poses call `skin()` after updating the morph weights. For live joint controls, pass one set of strengths to both helpers before rendering.

```js
const weights = {mouthSmileLeft: 0.8, eyeSquintLeft: 0.6, jawOpen: 0.3}
pose(weights)
hair?.update()
skin(weights)
```

Use `skin.actions` to see which layers were baked. Call `skin.inspect(true)` to view active coverage and `skin.inspect(false)` to return to shading. Try `skin.detail(1, 0)` for color alone or `skin.detail(0, 1)` for normals and roughness. Both gains range from 0 to 1. Restore them with `skin.detail()`. Call `skin({})` to reset the expression and `skin.dispose()` before releasing the model.

## Paint facial hair through MCP

With **Face fidelity** on, pause playback and turntable. Allow editor control and viewport captures. Call `humanoit_capture` with `{"angle":"current"}` or a single head, eyes or mouth view. Pass its `faceBrush` to `humanoit_paint_face_hair` with a [path measured on that PNG](../mcp/SKILL.md#paint-facial-hair). A single point makes a dab.

The default `auto` region selects layers under the path, falling back to fuzz where no coarser hair is present. Check the returned `regions` or limit the brush to `brows`, `beard`, `mustache` or `fuzz`. Set `radiusMm`, `strength` and `softness` (0 for a hard edge, 100 for full feathering). Use `erase` to remove roots and `restore` to blend back the original density. A soft restore can leave a partial effect at the edges. For an exact reversal use Undo. A mirrored pass is part of the same Undo step.

Use `clump` with `target` from 0 to 100 to group strands along your path. For `dye`, set `dyeColor` to a six-digit hex color such as `#452b22`. Add `tipColor` for a gradient to the tips. Omit it for a solid color. Adjust coverage with `strength`. Check shape and color in a new capture.

Use `preview:true` to check skin hits before applying. After applying, `rootDelta` reports the change in root count. Negative values mean roots were removed. Hairs from neighboring roots can still cross an erased area. Capture again after each edit and inspect the result. To remove an earlier stroke, call `humanoit_list_face_groom`, then `humanoit_clear_face_groom` with the listed `index`, `region` and `revision` as `expected`. Omit `index` only to clear the entire region.

## How live hair updates

The studio uses WebGL 2. The CPU evaluates the fitted face, derives lash guides from the lids and checks skin clearance. Supported GPUs deform the eyebrow, lash, beard, mustache and peach fuzz strands from retained bindings and changing skin or guide data. Position buffers can still be materialized for picking, unsupported devices and export. These buffers stay out of the project.

For close views, the renderer identifies the nearest strand within each group, then composites it over the deeper fragments. Deeper intersections and crossings between groups can still depend on draw order. A directional depth map estimates key-light transmission through the hair. The estimate uses a weighted depth for overlapping hairs.

When renderable half-float textures and sufficient point size are available, the GPU builds a volume for attenuation and distant pigment. Other configurations use a CPU fallback. The CPU culls groups of roots before submitting visible ribbons. Offscreen and faded strands can still contribute to the skin. The short-hair fade also restores the skin’s grazing fuzz response as the geometry fades out.

Run `node scripts/qa/face-fidelity.mjs` against the packaged editor on its default port, 5848. To include the GPU and brow geometry checks, run `npm run dev:petite` with the character runtime available. In a second terminal, run `node scripts/qa/face-fidelity.mjs 'http://127.0.0.1:5848/editor.html?qa=1'`. Substitute your development server's port if you changed it. The disposable browser checks region selection, Undo, reload and jaw motion. On the GPU volume path, it also checks that jaw motion leaves the CPU ribbon vertex buffer unchanged. The Stubble study check measures strand height relative to the root tangent plane and tests a one-sided lift and return to neutral.
