# Edit and reuse a hairstyle

Open **Hair → Hairstyle → Library** and choose a style. **Edit hairstyle** opens the strand controls. If the hair covers the screen while you work, hold <kbd>Alt</kbd> and drag to orbit.

The built-in **Short side part**, **Crew cut**, **Buzz cut** and **Slicked back** work on any starter without extra packages. These are procedural designs with no research-only hair dependency. With MCP, call `humanoit_list_hairstyles` and pass the current revision as `expected` to `humanoit_apply_hairstyle`. The four IDs are `preset:sidePart`, `preset:crew`, `preset:buzz` and `preset:slickBack`.

## Convert a wig mesh into strands

Hair Studio runs the [AnyHair v1.3.0 solver](../public/hair-solver/NOTICE.txt) in the browser for mesh conversions. The solver works locally without a Companion installation. Existing solved hairstyles keep their stored curves and lock IDs. To compare a fresh solve, work on a copy. Solving again replaces the guides and their edits.

## Reconstruct guide curves from reference views

The [reference guide workflow](../skills/humanoit-hair/references/photo.md#reconstruct-a-reference-hairstyle) uses the source checkout and a separately built local GroomLab core. It produces an editable .hair file. Import it under **Hair → Hairstyle → Library**. The browser and Companion can use the resulting design without the native solver.

For a layered style, trace the fringe, side sweeps and ends separately in both views. Inspect the fitted shape against the actual head and clothing. A shoulder can push a curl away from its original path. Ask an assistant with project access to check the affected locks with `humanoit_measure_hair_guides`.

## Match a front and side photo

1. In **Edit**, choose **Strands** and open **Photo overlay**. Use **Open photo** to choose a JPEG, PNG or WebP. If two views share a picture, choose **Left half** or **Right half**. Each half remembers its own alignment.
2. Set the camera first. Choose **Align points**. Click two recognizable points in the photo and the corresponding two points on the model, in the same order. For a front view, try the outside corners of the eyes. Use points far enough apart to make the alignment stable.
3. Set opacity near 50%. Hide and show the photo to check the hairline. Check where each crest sits relative to the eyes, then the angle at which the hair turns toward the temple. A matching outline can still hide a different comb direction.
4. Choose **Save front**. Turn to the other view, align its photo and choose **Save profile**. Click **Front** or **Profile** to recall that camera and overlay. The refresh icon updates a slot and × clears it. The photo stays in the current editor session. It does not enter the project, thumbnail, export or generation service.

Hair Studio removes photo metadata such as EXIF, XMP and comments from references before explicit cloud generation with an image or 3D provider. It preserves compressed pixels and color information where possible, and applies EXIF rotations or mirroring to a lossless PNG when needed. The preview and direct, local SAFE-Hair fitting continue to use the original image; no file on disk is edited. References are checked before reading the full payload or starting a browser decoder: PNG or JPEG, at most 19 MB, 48 megapixels and 16,384 px per side, with readable dimensions in the first MiB. A rotated reference that exceeds the provider's size limit after normalization needs a smaller image.

When generating from a portrait, **Use portrait colors** appears during review if the solver has enough color information. It starts off. Toggle it to compare the suggested hair and root colors before applying. Some results also include an accent. Strong colored lighting can resemble a dye or root transition. Review the result under your character’s lights. See [Companion setup](companion.md#optional-models-and-solvers) for the local solver.

To reuse an existing look, apply a library hairstyle with **Detailed strands** before opening **Generate**. In the new portrait’s review, enable **Use current finish**. This copies global strand thickness, gloss, shading, tip fullness, hairline softness and colors. Combine it with **Use portrait colors** to prefer the new photo’s pigment and root pattern. The new cut keeps its own curves, trim and motion. Hand-painted locks and group selections belong to the original curves.

## Match the size of a cut

1. Pause motion. In **Edit**, use **Section → All** and **Lock group → All guides**. With a strand-only style you can take a **Blend saves → Snapshot** before editing.
2. Face forward and leave a margin around the crown, sides and tips. In **Hair silhouette**, choose **Show mask** to see the visible strand paths without lighting. **Save mask PNG** produces a white-on-black image at viewport size. It excludes the photo, brush overlays and strand thickness.
3. Hide the mask and show the aligned photo. Choose **Fit silhouette → Match front box**. Drag a rectangle around the target hair from the top left to the bottom right. Release to adjust width, crown height and hanging ends together. Press Esc to cancel. Undo reverses the entire adjustment. The box estimates overall size and leaves individual waves for you to shape.
4. Recall **Profile** and adjust **Back depth** and **Forehead clearance**. Use **Lower width**, **Extend ends** and **Ends forward** to position waves over the shoulders. Drag to preview. On release the editor fits the strands against the character and returns the slider to zero. Each move adjusts the current shape.

Use Section and Lock group to restrict changes. [Fit files](../skills/humanoit-hair/references/workflow.md#resize-a-saved-cut) apply several adjustments at once. To create a new cut, open an [original lock recipe](../skills/humanoit-hair/references/author.md) with **Library → Import**, inspect the preview and choose **Apply hairstyle**.

## Combine two versions

For strand-only hair, use **Blend saves → Snapshot** before editing or **Open .hair** to load another version with the same source strands and terms. Select a lock group or section. **Protect** keeps a second group unchanged, even when selections overlap. Set **Blend amount** toward the source and choose **Apply blend**. The default moves guide paths. **Include local finish** also blends local thickness, root offsets and tint strength. The current palette, pins and trim remain. Recheck the result in both views. Snapshots last for the session and Undo reverses a blend.

## Isolate a lock

Paint with **Select** to pick the visible hair. Use **Single guide** for one lock or adjust **Radius** and **Brush depth** to include neighbors. Hold <kbd>Shift</kbd> to add to a selection. **Remove** subtracts guides. Name the selection in **Lock groups** and choose **Save group**. **Show selected guides** draws the paths over the character.

The current **Section** and **Lock group** both restrict which guides a brush can affect. If the brush appears inactive, check the count. To edit the whole style again, choose **All** and **All guides**. Saved groups can overlap. Updating or deleting a group leaves earlier edits in place.

| Goal | Control | Gesture |
| --- | --- | --- |
| Lift a crest or correct a slope | Sculpt | Start over the area and drag. The influence falls off toward the edge of the circle. |
| Change a part | Part | Start on the part. Drag right to spread the two sides, left to bring them together, or up to lift both. The effect fades along the locks. |
| Redirect a lock | Shape | Start on a visible strand and trace toward the tip. Turn the head to adjust depth from another view. |
| Remove a few stray hairs | Cut | Use a small radius and shallow cut depth. Click or sweep over the strays. |
| Cut an edge | Scissors | Draw a line through the ends and release to cut at the marks. |

**Through layers** includes hidden locks under the Sculpt or Part circle. Select the intended group first. Press <kbd>Esc</kbd> before releasing to cancel a gesture. Shape edits stay attached at the roots. The preview moves the guides and the editor fits the followers against the character on release.

## Tune the selected fibers

In **Refine locks**, stage the settings and choose **Apply**. Only adjusted fields replace mixed values. Use the × button to discard the pending change. **Clear** removes refinements on those guides.

- **Local thickness** scales individual fibers relative to the global width. Use it to fill a sparse fringe without adding strands. In Hybrid this changes the fine hairs. Coverage cards keep their existing fill.
- **Gather** moves followers closer to their guide. Negative values spread them. **Soften bends** smooths tight corners. **Stagger tips** shortens the ends by varying amounts, limited to a fifth of each strand. Earlier scissor cuts remain in effect.
- **Roots** paints a length offset relative to **Finish → Root length**. Zero restores the global length. For a group, **Apply to selection** sets the offset with a repeatable variation. The fill also reaches hidden guides. Tint, Untint and Pin can fill a selection using **Strength**.
- In **Roots**, enable **Trace root line** to draw across the hair where the dark color should be halfway through its transition. Follow the photo from one temple to the other. Use **Brush depth** to reach additional layers. On release, each guide takes the median length from the visible fibers you crossed, up to 120 mm. The trace is one undo step. Press <kbd>Esc</kbd> during a stroke to cancel.
- **Detailed strands** enables the root color controls. **Root blend** governs the length of the color transition. In Strands, **Hairline softness** controls how quickly each fiber becomes visible above the scalp, **Self-shadow** controls the darkening between layers and **Tip fullness** keeps thickness farther down the lock.
- **Edit → Finish → Adaptive viewport** reduces the triangles drawn in **Strands**. It starts on for dense, detailed imports made of individual fibers. The editor keeps up to 498,000 hair triangles during motion or a turn, then refines a stationary view to at most 298,000. The count below the display controls covers hair alone. Turn this off to inspect the original detail. Brushes, simulation, photos, library portraits and exports retain their original data. Saving the hairstyle keeps your choice.

Use Undo for a single action. After reopening a file, **Reset edits** can remove a category of changes from the selected guides. For example, choose **Shape, Sculpt and Part** to restore their shape while keeping color, trimming and pins. Resetting the whole category removes all those strokes in the selection. A new source solve replaces the guide assignments. Save a copy before solving again.

## Check motion

In **Motion**, choose a section and run **Shake test**. If short strands slip across the face, try **Balance pins**. This adds support near the head while leaving the ends free and preserving stronger pins. **Rest** stops the test and turns off wind. Check the shoulders in profile after changing the length or clothing. Changes to shape, cuts and pins can require a new hair bake.

## Save and find a copy

| Destination | How to use it |
| --- | --- |
| Current project | Save the project to keep the editable style with this character. The project includes its imported curves. |
| Browser library | Choose **Back to library → Save to library** to keep a named copy for other projects in this browser. |
| Editable file | Choose **Bake → Save editable style** for a `.hair` file. With a MetaHuman character open, use **Import file** or drop the file onto the viewport. Use Undo to return to the previous style. Keep any included terms with the file. |
| Workspace library | Choose **Bake → Workspace copy · ZIP**. Extract the `.hair` and `.jpg` together into the **Hairstyles** subfolder of your projects folder. The preview uses a neutral mannequin. Keep the filenames paired, for example `Hairstyles/Waves.hair` and `Hairstyles/Waves.jpg`. |

The local editor reads **Projects/Hairstyles**. Reopen the library after adding the first file. In the web editor, go to **Hair → Hairstyle → Library → Workspace hairstyles** and select **Choose Projects folder**. Select the folder that holds your projects, one level above **Hairstyles**. If the browser remembers the folder but needs permission, select **Allow access**. Use **Refresh workspace hairstyles** after adding files, even if the connected folder was empty.

A standalone `.hair` also works. Its optional JPEG must be at most 512,000 bytes. The editor loads each archive when you select it. Editing the character or saving a browser copy leaves the workspace file untouched. Styles carry the hair settings. The receiving project retains its own lights and camera.

Use a current editor for files with saved groups and newer brush operations. Keep private or restricted hairstyles and thumbnails in your own workspace and follow the terms of the source assets.

## Export scalp groom curves

The editor's static **Alembic** export uses the fitted and trimmed hairstyle, not the original imported guide file. Guides keep their 24 editable knots. With **Detailed strands** enabled, every rendered follower has 47 samples: the 24 original knots and one Hermite midpoint on each of the 23 chords, using the same rest-curve formula as the editor viewport. This is a deterministic export sampling of that curve; the adaptive viewport may use a different draw subdivision count. Non-detailed exports retain 24 follower knots. The `.hair` source, guide motion, trim and contact data retain their original knot layout.

The editor exports all scalp guides and render strands in one engine groom group (`groom_group_id` = 0). When the source supplies lock IDs, `humanoit_lock_id` preserves their signed values, including negative labels. These labels identify authored locks and do not split the groom into groups. The generic Alembic writer still uses lock IDs for grouping when editor identity is absent, mapping negative values to group 0.

The Alembic file keeps `groom_guide`, `groom_id`, root UV, widths and colors. It also records the original correspondence in uniform curve properties. `humanoit_guide_id` links each follower to its exported guide, `humanoit_source_id` identifies its source row, and `humanoit_follicle_id` preserves the authored follicle ID where one exists (IDs may repeat). These are static data, not a replacement for groom simulation or a new character-specific binding. If a receiving importer drops custom attributes, preserve the original source and correspondence separately before converting or regrouping. The editor refuses mismatched curve counts, station lengths or fitted source identities rather than downloading a groom that has silently lost its linkage.

## Export facial hair

Enable **Face fidelity** in **Hair → Brows & lashes**. Under **Hair output**, choose the representation for your destination. Keep a project save for the editable styling, strokes and pose.

| Hair output | GLB | Face textures |
| --- | --- | --- |
| Strands | Skinned ribbons for exposed hairs | Root and projected shaft maps |
| Hybrid | Selected 3D strands, raised brow hairs and lashes over the baked skin | All root masks, plus maps and a skin composite for the remaining strands |
| Bake onto skin | Hair color and roughness on the skin, with lashes kept as geometry | Maps plus an optional skin composite |
| Strands + maps | Skinned ribbons over the regular skin material | Maps plus an optional skin composite |
| None | Facial hair omitted | Skin maps only |

Choose **Export → Face textures** separately to obtain the PNGs. **Hair group** filters that export. The GLB bake covers all active groups except lashes. Use the regular skin with ribbons, or hide matching geometry when using the composite. Shaved follicles can leave root marks even at zero length. Set density to zero to remove them. A bake loses silhouette and parallax, especially beyond the selected projection reach. Lash cards remain cards when selected. OBJ carries posed geometry without the atlas or animation.

**Portable** selects **Hybrid**. This keeps a sample of raised and long hairs across the face, with four-sided tapered shafts for the retained brows. Hand-drawn guides stay in 3D. Keep these meshes with the matching Hybrid composite. The composite only paints the other shafts. All follicles still contribute to the root maps, and the ambient shadow uses the full groom. Export the GLB and maps at the same pose and hair settings. For flat brows and beard, choose **Bake onto skin**.

### Ambient occlusion under facial hair

In Realistic shading, the exported GLB includes the soft shadow beneath exposed brows, beard, mustache and peach fuzz, even when you keep the strands. **Root shadow** controls each layer. The bake estimates how much ambient light reaches the skin from the length, thickness, density and opacity of the posed hairs. This shadow stays on the fitted skin when the lighting changes. The receiving renderer handles directional shadows.

For **Face textures**, choose one linear ambient occlusion map.

- **OcclusionGroom** includes skin occlusion and the selected facial hair. Use it with the regular skin maps and ribbons or with **BaseColorGroom** and **RoughnessGroom** for a static surface.
- **Occlusion** contains the skin alone. Choose it if your renderer calculates shadowing from the hairs.

Connect the chosen map to the material’s ambient occlusion input. Multiplying it into base color or combining both maps will darken the skin twice. In a GLB the combined visibility uses the red channel of the packed material texture. Shaving removes the shaft shadow. Follicle marks and **Five o’clock shadow** are separate pigment controls and can remain after shaving.

**Rigged model** uses the current pose as its bind with body joints. Choose **Animation rig** for facial joints and optional expression shapes, or **Game-ready GLB** for a reduced skeleton with facial blendshapes. The roots use the fitted skin weights, and the shapes rotate paths with their supporting triangles. GLB materials approximate the studio lighting. Enable antialiasing for fine ribbons.

For a portable animation, Humanoit fits up to four joints per strand against the selected clip, sampling up to 256 frames. Without a clip it reuses expression and body poses from rig fitting. The GLB root's `extras.faceHair.motionFit` reports the sample source, count and peak anchor errors in millimetres before and after fitting those weights.

The exported motion can also animate extra `FaceRoot_` morph targets on the affected hair meshes. The selected motion takes priority. With only an **Expression mix**, Humanoit fits that clip. Keep the signed animation weights with the original clip. Leave them at zero for another clip and for expressions driven by hand. Each mesh uses up to 64 such targets. Its `extras.faceHair.corrections` reports the first target index, channel count and remaining sampled error of the corrected roots in bind space. The ordinary skin fit remains approximate in players that discard these channels. Check attachment between sampled keys and on new motion.

### Reattach facial hair in Three.js

For close shots, use the files from one **Local assembly** with an animation rig. Keep the exported vertex order. After loading `animation.glb` with GLTFLoader, call `enableFullSkin(gltf.scene)` first for a multi-weight export. Then use the matching bindings from the same assembly.

```js
import {attachFaceHair} from './three/face-attachments.js'

const bindings = await fetch('./FaceHair/animation/bindings.json').then(r => r.json())
const hair = attachFaceHair(gltf.scene, bindings)
function frame(seconds) {
  mixer.update(seconds)
  hair.update()
  renderer.render(scene, camera)
}
```

The helper moves each strand or eyelash card column with its deformed face triangle and preserves the initial root offset. It also follows expression morphs. Hybrid brows use the center of the four-sided shaft. For **Bake onto skin**, use `attachFaceHair(gltf.scene)` without fetching a file. The GLB carries the separate lash bindings. The helper updates positions on the CPU every frame, so check the cost with dense facial hair. Call `hair.dispose()` to restore the original geometry.

### Move curves into a grooming tool

1. Choose **Export → Facial hair curves** for a ZIP in the current pose. For both posed and neutral curves, build an animation rig and choose **Local assembly** with **Strands**, **Strands + maps** or **Hybrid**. Pair `FaceHair/character/` with `character.glb` and `FaceHair/animation/` with `animation.glb`. If the assembly contains `character.humanoit`, extract it to reopen the editable shape.
2. Import `groom.abc` as static curves in metres, Y up and +Z forward. Each point's width is a diameter. Hide the matching GLB meshes before rendering the complete curve set. With **Hybrid**, also replace the skin composite with the plain skin maps from **Face textures** so the projected hairs disappear. A fully shaved export has a follicle report without an Alembic file.
3. Read `bindings.json` before welding or reordering the GLB vertices. Each layer has a curve range, a group ID, material roughness and a list of roots. Match `groom_id` to `groomId`. Keep the original `id` together with the layer name across edits. The group IDs match the projected maps. UVs use the face tile with a bottom-left origin.
4. For animation, use each root's three zero-based `indices` and `weights` on the **Fitted body** position accessor. Compute the weighted position each frame and carry the strand in the triangle's local frame, preserving its initial root offset. Repeated indices indicate an edge. Use the supplied skinned GLB directly if the receiving tool cannot bind curves.
5. If an importer drops the custom color fields, read `rgba.f32` in Alembic point order. Each point has four little-endian 32-bit floats for linear RGB and straight opacity. Use `firstPoint` and `pointsPerCurve` to locate each layer's samples.
