# Humanoit editor guide

Start with [Run locally](../README.md#run-locally). This walkthrough uses the Petite template and a desktop mouse or trackpad.

## First launch

Choose **New Project** to load Petite. Once the character appears, you can edit the body and face. The browser caches verified files for future visits. If the character fails to load, check the local preview server and choose **Try again**.

If the viewport freezes or stays blank, check **Safe graphics** in the launcher before choosing a project or template. The [safe Petite preview](https://humanoit.dev/editor?preset=asian&graphics=safe) starts with a fresh character. For a local editor, add `?preset=asian&graphics=safe` to the editor address.

Safe graphics uses a simple, untextured preview without shadows or post-processing. Transparent details and some hair are hidden. The preview also affects viewport images and thumbnails. It leaves your project's materials and quality settings intact. To return to the full preview, save your work and reopen the project from the launcher with **Safe graphics** unchecked.

If the browser loses its graphics context, the editor waits for the browser to restore it and tries the simple preview. A failed shader can also trigger this fallback. Save your changes before closing the tab, especially if the preview pauses again.

For tools that run on your computer, see [Companion setup](companion.md#first-use). The connection prompts below apply when using those tools.

| If you see… | Try this |
| --- | --- |
| A Companion connection prompt | Check the Companion terminal. Restart it with the original command if it stopped. Use **Show install options** to see the command when Companion is already running. |
| A missed prompt or **Access to Companion is blocked** | In Chrome, click the sliders icon beside the site address. Turn on **Apps on device** or open **Site settings** and set **Apps on device** to **Allow**. Return to Humanoit and choose **Check again** if the warning remains. |
| **Allow JavaScript and site data for this address** | The browser’s saved settings for this address block the editor’s local file service, even with Brave Shields down. In Brave, open `brave://settings/content/javascript` and remove `localhost` from **Not allowed to use JavaScript**. Also check that **Cookies and site data** allows this address. Reload the tab. |
| No approval window after clicking **Connect** | Allow pop-ups for the trusted editor address and retry **Connect**. |
| An incomplete download | Retry the action. For browser assets, check the [preview directory](packages.md#browser-preview). |
| A missing local service | Open **Settings → Integrations → Companion → Check this computer**. See [hardware support and setup](companion.md#what-runs-where) for each service. |

## Find your way around

Choose a tool on the left. Use the viewport to inspect the result and the **Properties** panel on the right to inspect a selection. Press <kbd>I</kbd> and point at the character to find controls for that part of the body. Press <kbd>Esc</kbd> to leave the tool.

| Action | Control |
| --- | --- |
| Pan, orbit, zoom | Drag the background, <kbd>Alt</kbd> + drag, scroll or pinch |
| Front, side, top | <kbd>1</kbd>, <kbd>3</kbd>, <kbd>7</kbd>. Hold <kbd>Shift</kbd> for the opposite view |
| Frame the body, switch projection, maximize the viewport | <kbd>F</kbd>, <kbd>5</kbd>, <kbd>Tab</kbd> |
| Make a small adjustment or enter an exact value | Hold <kbd>Shift</kbd> while dragging a slider or click its number |
| Reset one control | Double-click its label or use the reset arrow |
| Undo, save, save a copy | <kbd>Ctrl</kbd> + <kbd>Z</kbd>, <kbd>Ctrl</kbd> + <kbd>S</kbd>, <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd>. Use <kbd>⌘</kbd> on macOS |

## Start with Anime

Choose **Explore Templates → Anime** at launch or **Presets → Browse → Anime** in the editor. The character opens in **Full** with the Anime renderer, an illustrated face, a fitted body, a plaid dress, boots and jewelry. The website loads **Shadow Blonde · Layered Waves** when opening Anime. You can also choose it in the [hair library](packages.md#humanoit-content-library).

| What you want to edit | Where to start |
| --- | --- |
| Body only | On the Anime card, open **⋯ → Apply body only**. This keeps the current head, pose, gesture, hair and outfit. The same menu can apply the head alone or the head and body together. |
| Face only | Open **Face → Shape → Face presets → Anime**. Try **Face → Expression** for blinks, gaze, smiles and jaw motion. Choose **Neutral** for the standard head. |
| Overall shape | In **Body → Params → Proportions**, change lengths, widths, depths and joint positions. Inspect the profile as well as the front view. |
| Local shape | In **Body → Params → Local contours**, edit specific cross sections. **Back & shoulders** controls the transition from the nape through the shoulder blades, rib cage and lower back. Use **Hands** and **Feet** for finer adjustments. |

### Fit drawings

1. Open **References** and set **Reference type** to **Drawings**. Load the front, side and back views. Use **Set height** to mark the crown and floor as needed.
2. Turn off **Show clothing** and **Show hair** to inspect the figure. Choose **Body + pose** and **Auto Align**. **Calibrate drawing views** lets the fit refine image placement. Turn it off to keep the registered images fixed.
3. Inspect all three overlays. **Side arm pose** lets you check a profile with lowered arms while keeping the front and back gesture. If views disagree, inspect fingers, hands, the neck and the back individually. The result is one editable 3D body, so incompatible poses can leave local differences.

### Change the renderer

Choose **Full** below the viewport. Open **Viewport settings → Advanced → Fill render pipeline** and choose **Realistic** or **Anime**. The adjacent settings button opens that renderer’s controls. In Anime, adjust shadow bands, line weight, highlights and fabric texture. Clothing uses its existing colors and patterns. Hair Studio previews the groom as groups of tapered locks. Switching back restores the detailed materials and strands.

The editor applies a preset’s recommended fill when you choose it. Change it at any time. Saved projects reopen with your choice. **Face → Shape → Save current** remembers the current fill with a personal face. **Clay**, **Wireframe** and **Rig** keep separate settings and remember the last fill for **Full**.

For an exaggerated head, open **Face → Shape → Head parameters** and turn off **Limit head scale**. Drag **Head scale** or type a value from 0.5× to 2.5×. Enter `2` for double size. Turning the limit back on restores the 0.8× to 1.3× editing range and leaves the character unchanged.

Use **Anime face rig** in the viewport settings to switch between the illustrated and standard head within Anime. The illustrated head and grouped hair are preview effects. **Export → Viewport image** captures the visible style. Mesh exports use the underlying character geometry and native head. For a rigged GLB, see [Recreate an illustrated face in Godot](../examples/godot-anime/README.md).

### Keep a gaze point while posing

Under **Eyes → Motion → World target**, enter X, Y and Z in centimetres in the character’s scene (Y up), or choose **Use camera position** to copy the camera’s current location. Choose **Hold target**. The point stays fixed as you orbit the camera or turn the head in **Pose**. Static body and pose edits re-aim the eyes on release. To move the point, change the coordinates and choose **Update target**.

With **Face fidelity** on, the standard head aims each eye separately so the eyes can converge on a nearby point. With this option off or the illustrated face active, the eyes share a direction. The panel reports travel limits. If the point falls behind the face, the last gaze stays in place.

**Release** keeps the expression. Editing gaze manually, undoing or loading a project releases the point. The project saves the eye pose. Idle and cursor motion remain independent preview effects.

## Change one arm

Open **Body → Params → Proportions**. Under **Arm side**, choose **Left** or **Right** from the character’s perspective. Adjust **Arm length**, **Upper arm width**, **Forearm width**, **Underarm fullness** or **Hand size**. The other arm keeps its shape.

To lengthen just the forearm, open **Local contours → Joint placement**. Check the selected side, then increase **Forearm length** in millimetres. The same selection applies to arm contours. Shoulder span and other shared body controls still affect both sides.

**Both** is the default. Switching back to **Both** preserves the difference. **Mixed** shows where the two sides differ and the number shows their average. Moving that slider sets both sides to the new value. To restore just one side, select it and click the reset arrow on that slider.

In MCP, use `proportion.left.arm` for left arm length in percent or `contour.right.forearmLength` for right forearm length in millimetres. Use `proportion.arm` to set both arms together.

## Adjust chest volume independently

In **Body → Params → Upper Torso → Breasts**, raise **Flat chest** to reduce volume without changing **Masculine/Feminine**. Try 50% first and check the side view. At 100% the surface follows the rib cage and the soft tissue motion fades out. If the chest is already flatter, it stays as it is. Choose **Left** or **Right** for an asymmetric edit. Return to 0% to recover the other shape settings.

## Adjust adult age

Open **Body → Params → Adult shape → Age** on an editable Humanoit body. The slider runs from 20 to 80 years. At 30 you see your original shape. The age setting adjusts facial tissue, lips, nose, ears, waist and posture. You can still fine-tune individual features. Switch to **Clay** to inspect the geometry without skin maps.

Save the project to keep the age editable. GLB and OBJ include the fitted shape. In MCP, set `body.age` to a whole number of years.

## Shape a face in three views

For a realistic close-up, [start with a stubble portrait](face-fidelity.md) and follow the face through grooming, skin detail, expression tests and export.

Choose **Hair → Hairstyle → Shadow Blonde · Layered Waves** and preview **Smile** in **Face → Expression**. Open **Face → Precision → Points → Contour**. Select **Upper cheek · L** with **Mirror** on, then drag the point. Hold <kbd>Shift</kbd> to adjust depth. Keep the camera still and switch shading below the viewport.

<p align="center">
<a href="images/studio.webp"><img src="images/studio.webp" width="32%" alt="Studio view with cheek markers and hair"></a>
<a href="images/clay.webp"><img src="images/clay.webp" width="32%" alt="Clay view of the same expression and cheek contour"></a>
<a href="images/wire.webp"><img src="images/wire.webp" width="32%" alt="Wire view showing the mesh around the cheek and smile"></a>
</p>

**Full** shows the expression with hair and skin. **Clay** makes it easier to judge cheek volume without color. **Wireframe** shows how the mesh bends around the mouth. For broader changes, switch to **Face → Sculpt** and <kbd>Alt</kbd>-click a landmark to pin it while moving its neighbors.

## Smooth a bump on the face

Open **Face → Shape → Surface smoothing** or **Face → Precision → Smooth**. Start with the 12 mm brush at 40% strength. Press on exposed skin for a small correction, hold to let it settle, or drag to cover a larger area. Release and press again for another pass. Turn on **Mirror** to treat both sides independently. Hold <kbd>Alt</kbd> and drag to rotate.

Each stroke is one **Undo** step. Press <kbd>Esc</kbd> during a stroke to cancel it. **Restore** brings back the underlying surface in one spot. **Clear local smoothing** removes all local strokes and keeps regional sliders and paint. **Reset all smoothing** clears both.

The brush edits the neutral face beneath expressions. It respects pinned points and protects the lip opening, eyelids and neck attachment. The edits travel with the project and face preset. Save normally after checking the surface in **Clay** and **Studio**.

## Hold a limb against a surface

In **Pose → Skeleton → Support locks**, choose a hand, knee or foot and the side of a horizontal or vertical plane. Leave the level blank to hold its current skin contact, or enter a model coordinate in millimetres. Choose **Hold on plane**. A new lock on the same limb replaces the previous one.

After a pose gesture the solver adjusts joint angles without stretching bones. The limb can slide along the plane. Check the remaining error: the floor, joint reach and other supports may prevent an exact fit. These temporary locks are for pose editing, not playback. **Release all** keeps the resulting pose. Resetting or switching poses, undo and reopening a project clear the locks. Only the resulting pose is saved.

## Fit a pair of hands

On a character using the installed character package, open **Hands → Shape → Hand identity**. Choose **Tapered almond** on one side or both. Turn on **Include finger pose** to transfer the gesture too. To inspect the paired pose under its own lighting, choose **Open crossed hands study**. The editor keeps your current project open and adds a new Petite project tab. A standard camera view leaves the portrait crop.

1. Set the bend locations and lengths under the individual finger names. Reduce **Shaft width** to narrow the spaces between joints. Adjust **PIP width** at the middle joint and **DIP width** at the last one. The thumb has one IP joint.
2. Open **Hands → Measure** to compare the joint and shaft widths on the neutral mesh. A ratio of 1.14 means the joint is 14% wider. Selecting a measurement draws its guide on the posed hand. The CSV uses millimetres for widths.
3. Under **Nails**, enable **Raised fingernails**. Set the overall free edge, taper, curvature and finish, then refine each digit separately. **Plate width adjustment** changes the shell without resizing the fingertip. Tilting the plate rolls its sides around the growth axis. The **Natural short** chip changes only the nails. Set **Free edge** below zero to trim them short of the fingertip. Negative per-finger adjustments gradually shorten each nail further as the shared edge moves from 0 to −2 mm.
4. In **Hand surface**, enable **Detailed skin** and adjust knuckle contours, tendon response, veins and local warmth. Check the result in Full, then turn the hand and flex the fingers to distinguish silhouette changes from reflections.
5. After changing the pose or free edge, use **Hands → Measure → Check nail overlap**. This checks raised plates against one another and the character's skin, excluding each plate's own finger. It reports intersections in the current pose and leaves the geometry unchanged.

**Save current** in the hand library stores a reusable identity on this site. Use **Save project** to keep the arms, camera, light rig and complexion with the hands. Choose Soft Porcelain in **Style → Skin → Library** to download the skin.

## Check a pose for contact

In **Pose → Skeleton → Contact inspector**, pick a hand, forearm, thigh or foot. Check against a horizontal support (height in millimetres above the floor) or another region. Enable **Recheck after pose edits** to repeat the check on release. It measures the posed skin, not clothing or a motion preview, and never moves the character.

The support reading uses the lowest point. Region checks use skin weights to select patches, test triangle crossings and sample vertex-to-face distances on both sides. A gap can overestimate edge-to-edge clearance. Overlap is an estimate near the surface, not how far to move a whole limb. A crossing can have no measurable vertex depth. Check the pose from the side too.

## Inspect the lower leg

With the character package installed, open **Feet → Shape → Lower leg**. The settings are per side. All edits start at zero, preserving the original surface and material.

1. In **Standing**, compare **Muscle bulk** with **Fat padding**. Bulk adds volume around the paired heads and the exposed flanks of soleus. Padding adds a smoother cover without enlarging the muscles. Both edit the fitted rest shape; neither measures a body fat percentage. Try matching the widest circumference, then compare the taper above the ankle.
2. Hold bulk and padding fixed. Increase **Medial head length** or **Lateral head length** to extend just the inner or outer gastrocnemius belly towards the ankle. Compare both at −100 and +100, then vary only **Soleus junction height**. A higher junction leaves a longer free Achilles below soleus. Neither the origins at the knee nor the heel insertion move. Signed slider values are relative edits, not centimetres or percentages of muscle length.
3. Adjust **Calf contours** to see the two heads at different heights and the sides of the soleus. Use **Shin muscles** for the front and outer side, and **Achilles transition** for the ridge and channels above the heel. These controls also bring out fine surface detail in Studio on a held pose. **Fat padding** softens both the silhouette changes and the fine relief.
4. Turn up **Muscle response** and play a body animation. No inspector or Dynamics tool needs to be open. To check the effect, compare 0% and 100% on the same side at the top of **Test motion → Heel raise** (2 s). In **Weight shift** watch the two calves take turns bearing weight. Fat padding softens the relief without reducing the underlying muscle drive.
5. Play **Sit on heels**. Scrub from high kneeling to the bottom at 2 s, then back up. Both the thigh and the calf flatten and widen. Compare different calf widths, then toggle **Brace calves** at the same weight. Bracing doubles the stiffness assigned to the muscle, not the passive cover or the heel. The toggle belongs to this preview, not to the saved character.
6. At the same weight compare **Tissue stiffness** at −50%, 0% and +80% (0.5×, 1× and 1.8×). More stiffness shifts indentation from calf to thigh. The difference fades in deep compression rather than letting a soft calf collapse. The same setting speeds up recoil on landing when **Muscle response** is enabled. It changes neither resting size nor the activation cue. The multiplier is relative to the animation model, not a measured modulus.

This test fits the ankle and instep to the floor and estimates vertical support from overlapping projected skin triangles on both legs. The load readout separates thigh–calf from seat–heel contact. The remaining load is not an internal knee force. The clip stops lowering at force balance or the bend limit; it does not force the pelvis onto the heels. **Dynamics** weight and gravity scale a nominal 70 kg load. This symmetric, quasi-static preview does not model impact, joint moments or measured tissue properties. It does not change arbitrary imported clips.

**Keep this frame** saves the pose but not the flattened thigh and calf, so they can overlap slightly in the kept pose. Rig exports include **Muscle bulk** but not **Calf contours**, **Shin muscles**, **Achilles transition** or **Muscle response**.

During continuous playback, lowering under load and pushing up give different responses at the same knee angle. Try a clip with an airborne phase and a landing. The calf briefly shifts towards the ankle and rebounds as support returns. Fast extension in the air can tense the calf, but a target hit needs a separate contact cue from the sampler (`footImpacts`, left and right, 0–1). This does not detect external targets. A small fullness cue builds with repeated work and fades at rest; it does not simulate circulation.

Clips without keyed loads share weight between the supporting feet using the position of the hips. With no pressure samples the solver estimates the contact patch from the sole near the floor. The ankle moment drives the two calf heads, soleus and the front of the shin. The skin follows their contraction, the tension along the Achilles and the sideways lag of soft tissue. This is a [reduced animation model](calf-mechanics.md#ordinary-playback), not a measurement of muscle force.

For a walking or running clip, enable **Muscle response** and pause at contact, push-off and swing. From behind, follow the two curved lower borders into the Achilles. Turn to the side to see the shin change shape as the ankle bends. In a deep swing, the skin behind the knee also responds to the closing gap between the calf and thigh, even with no weight on the foot. This local correction is not a full-body collision solver.

The mesh carries the broad contours. Studio adds the finer channels, skin tint and changing highlights; these are appearance cues, not a circulation simulation.

Seeking in a live solve, crossing a loop cut or skipping more than 120 ms starts a fresh response. Baked previews replay their recorded response rather than integrating while you scrub.

Choose **Calf** beside **Test motion** to inspect the fitted structures during playback. Use **Rear**, select a gastrocnemius head and toggle **Isolate**, or hide **Muscles** to trace the wide aponeurosis into the narrow Achilles tendon at the heel. Both heads and the deeper soleus follow the same curved interface. The fibre markings are illustrative and disappear in scalar views. **Pivots** marks the native knee and ankle. Close the inspector with **Esc**.

Set **Muscle response** to 100%, pause **Heel raise** at 2 s and choose **Skin response**. The map shows the magnitude of the radial skin response (0–4+ mm). The legend reports the peak without clipping. Compare with 0% on the same side. It excludes joint motion, static contours, travel along the shin, shader detail and contact corrections. This is not a pressure map.

The pose solver fits three internal muscle shapes to each leg. When a region shortens, its cross section grows. The surrounding skin follows the change in radius, with a correction for uneven triangle areas to limit net inflation. In deep flexion the skin behind the knee slides around the crease. Only connected neighbours are smoothed, not the adjacent surface of the thigh. This runs without opening the inspector or downloading an atlas.

**Path Δ** estimates how much the selected head’s path to the heel has changed since the fitted rest pose. Negative means shorter. Select the Achilles tendon to see separate heel and forefoot pressure peaks when a plantar field is available. These are relative peaks, not fractions that add up to 100%. Without a pressure field, the response uses the leg load or, if that is unavailable, proximity to the floor.

The calf view works without Footsie 2. Opening **Calf** loads the optional **BodyParts3D** atlas on demand. If it is missing or fails verification, the inspector fits procedural sections instead. You can install **Lower leg anatomy** with Companion in [Packages](packages.md#browser-preview), then choose **Retry atlas**. This does not change the character’s surface, controls or saved project.

The atlas fits 45 surfaces to the selected leg: 30 bone surfaces from the distal femur to the toes, 14 muscle surfaces including both gastrocnemius heads, and the Achilles tendon. The right side uses a mirrored source. The exposed Achilles runs from a fixed landmark on the fitted heel bone to the moving junction below the two heads. Its sheet is constrained between soleus and the skin. The visible span changes with flexion; it does not represent the entire intramuscular aponeurosis or a volume-preserving tendon. Bones are rigid after fitting; superficial tissue follows the moving skin and the calf’s existing load signals. **Activation** shows relative drive independent of the surface sliders. **Thickness** estimates skin cover from radial sections and nearby surface samples where available. These are animation guides, not measurements of individual anatomy, tendon strain or muscle force. Extreme joint angles can still produce overlaps.

With the atlas installed, both gastrocnemius heads and the soleus share a sliding interface bounded by the posed skin and bones. The inspector rebuilds closed surfaces from ordered sections so a compressed fold does not turn the triangles through each other. **Tissue shift** shows the absolute change in surface depth along the shin’s front–back axis since fitting (0–40+ mm), not contact force. Gray structures are outside this solve.

Select a participating muscle for **Slide** (mean travel along the shin, positive toward the knee) and **Volume** (enclosed surface volume relative to its own fitted rest). When space runs out, volume can drift rather than forcing the muscle through its neighbours. The detailed atlas and the skin share the same muscle motion. The optional atlas is not a second physics pass on the character, nor does it solve contact between every pair of structures.

## Compare lower leg mechanics

In **Feet → Test motion**, choose **Mechanics**. **Pressure** opens a cross section. Change the probe force or height, then switch to **Difference** to see where the skin moves. **Heel raise** estimates forces for a prescribed movement. **Muscle drive** does the reverse: change the resisting moment to see how far the same muscle input rotates the ankle.

Both panels show the same character, angle and camera. The inspector is independent of the saved project, animation timeline and export. See [Calf mechanics](calf-mechanics.md) for units, controls and limits.

## Paint a streak of color

To try the [two-tone tint](images/hair.webp), choose **Shadow Blonde · Layered Waves** in **Hair → Hairstyle → Library**. Open **Edit hairstyle → Edit** and set **Color** to `#115775`. Choose **Strands → Tint** and set **Accent color** to `#D65BF5`. Start with **Radius** at 52 px and **Strength** at 80%. Click a few neighboring locks. Hold <kbd>Alt</kbd> while dragging to turn the head without painting.

To match a photo, work on the fringe separately or keep a style in your projects folder, see [Edit and reuse a hairstyle](hair.md).

## Dress the character and preview movement

1. Choose **Clothing → Library** and add a **Foldover sweater**. In **Outfit**, select its layer, open **Material → Dye** and try `#C62C57`. Use the eye beside a layer to compare outfits without deleting pieces.
2. To settle the cloth, install the [optional cloth tools](companion.md#optional-models-and-solvers) first. On a supported Mac, run `npm run setup:cloth` from the checkout. With the garment selected, choose **Bake drape**. After a fit change, choose **Rebake**.
3. Open **Animation → Library**, play **Idle**, then pause. Choose **Keep this frame** to save the pose with the character. During a preview, <kbd>Space</kbd> toggles playback and <kbd>Esc</kbd> restores the previous pose.

To make a clip from a sentence, see [Make a motion from a prompt](prompted-motion.md).

**Dynamic** plays a five-second standing loop. Humanoit caches the preview in this browser. Click again to resume it or <kbd>Shift</kbd>-click to compute a fresh loop. Changing the dye can reuse a bake. A change to the fit or baked shading can require a new one.

<details>
<summary>How the cloth preview cache works</summary>

The loop interpolates between 50 poses. The sweater runs on the CPU. Pattern garments share a Metal simulation so layers can touch. Changing skirt stiffness can reuse the body motion, sweater and waistband attachments. Body edits reuse a garment simulation only when the solver inputs still match.

Humanoit keeps up to 512 MiB of assembled standing previews and 160 MiB of native cloth results in IndexedDB. Use the same browser profile, host and port to reuse the cache. Clearing site data or changing solver versions can require another bake.

</details>

### Garment texture limits

Loading an image or importing a standalone garment re-encodes its maps from pixels so the new project does not inherit the source file’s camera or location metadata. Reopening an existing project preserves its stored images. The assistant’s single-map upload remains limited to 512 pixels per side and 1.5 million encoded characters. A standalone garment uploaded through the assistant can carry up to 64 maps and 32 megapixels in total.

Imported garment maps support PNG, JPEG and WebP up to 4096 pixels on either side. Image headers are checked before decode; malformed or oversized input is rejected. Projects also retain the encoded-map limit of 24 million characters and a 512 MiB decoded RGBA texture-level budget. A complete 4K material can use five independent maps (about 427 MiB with mipmaps), so the aggregate limit allows that ordinary use without shrinking the images.

The editor counts distinct texture-cache roles (color, linear data, and opaque cutout) per exact image URI, including hidden saved garment regions. Cutouts use only the full-resolution base level; other roles include their mip chain. A map used in more than one role counts for each resource, while identical URI/role pairs share one resource. This estimate covers garment texture levels. Browser decoding, other editor resources and in-flight replacements can increase peak memory. **Safe graphics** can reduce preview costs on a constrained device while keeping the same project limits. Changing opacity or the cutout setting can create a second texture role. The editor checks the new allocation before applying the edit and also checks it on save and reopen.

### Sew sleeves around posed arms

In **Clothing → Outfit → Pattern**, select a whole panel with **Edit** and change **Panel placement** to **Left arm** (`leftArm`) or **Right arm** (`rightArm`). These are the wearer's sides. Use a shirt, dress or custom cut. **Mirror** puts the copy on the opposite arm. The draft positions are in millimetres, with Y pointing down the page.

- For a one-piece sleeve, put the shoulder at the middle of the top edge. Increasing Y follows the upper arm, elbow and wrist. X wraps around the arm once, with the midpoint on the outside. Sew the long edges in opposite directions under the arm. Matching heights on those edges let the sleeve narrow toward the cuff. **Rotation** turns the sleeve around the arm.
- Keep the shoulder seams pinned and the cuffs free. Sew the front half of the cap to the front armhole and the back half to the back. In the [example pattern](shirt-sleeves.json), the wearer's left armhole is edge 3 on each torso panel and the right is edge 9. The sleeve top is split into edges 0 and 1. Check the directed spans before changing the cuts.
- The origin defaults to the midpoint of the panel's X bounds and its smallest Y. Set `layout` to override it, or use **Across**, **Lift** and **Forward** for offsets in the scene. The shirt and dress blocks wrap around body sections. A custom front or back starts flat at an offset from the torso. With **Resize to body** off, zero ease and 100% length, a 100 mm draft interval is 100 mm in the flat cut. There is no fixed safe maximum width. Check seam matches, ease and body clearance in the actual pose.

#### Try the example over MCP

Start with a Petite character in a new project, hide other clothing layers, stop playback and exit Pattern. Connect an MCP client with editor control. Use the [local cloth solver](companion.md#optional-models-and-solvers) for **Bake drape**. The example below uses a client helper `call(name, args)` that returns each tool's structured result. For a chat client, give the assistant the [JSON pattern](shirt-sleeves.json) as the `pattern` argument.

```js
import pattern from './docs/shirt-sleeves.json' with {type:'json'}

const {version} = await call('humanoit_read_pattern', {kind:'shirt'})
const request = {version, pattern, name:'Sleeve placement example'}
const preview = await call('humanoit_set_pattern', {...request, preview:true})
console.log(preview.vertices, preview.meshBudget)
const layer = await call('humanoit_set_pattern', request)
const {id, job} = await call('humanoit_bake_garment', {id:layer.id, version:layer.version})
let result
do {
  await new Promise(resolve => setTimeout(resolve, 1000))
  result = await call('humanoit_garment_bake_status', {id, job})
} while (result.status === 'baking')
if (result.status !== 'baked' || !result.applied) throw Error(result.message || result.status)
```

Preview checks the draft and mesh budget. Inspect the baked armholes and underarms, adjust the cut and rebake after changing the pose. Save the project to keep the result.

## Transfer a pose to another body

In **Pose → Preview → Transfer pose**, choose **Copy pose** on an editable static pose. Open another body in the same editor and choose **Fit to this body**. Undo restores the previous pose. The temporary clipboard lasts until you clear it or reload the page. It copies pose controls, not the source character's face, digit shape or wardrobe.

The fit tracks the closest hand contact within 8 mm of the torso or thighs and feet within 8 mm of the floor. A material point can move with the receiving surface. The reported error combines those anchors; it is not a check for all overlaps. Inspect fingers and both profiles. It does not transfer captured rig offsets, solve fabric or match another character in the scene.

## Save, rig and export

Use **Save As** to choose a project folder and keep an editable copy before building a rig. The last save becomes the reset point for the project. Use another **Save As** to keep two variations.

- **A posed character for another viewer** — Choose **Export → Rigged model** for a GLB with the visible outfit. The exported mesh keeps the posed fit. Live cloth simulation stays in the editor.
- **A character with motion** — In **Pose → Rigging**, choose **Build rig**. Shape editing locks while the rig is attached. Choose **Portable · 4 weights** for standard Three.js playback. Under **GLB motion**, select a clip and set its range or choose **Use full clip**, then **Export animation rig**. Choose **Remove rig** to edit proportions again.
- **Surface detail** — Choose **Export → Material maps** for face and body PNGs or **Face textures** for the face alone. **Surface model** exports OBJ geometry only. In **Style → Textures**, a **Specular** map scales the skin's head-on reflectance: black removes it, middle gray keeps it and white doubles it. Glancing reflections remain. The map is saved with the project and shows in viewport images. Material maps and exported models leave it out.
- **A character for a game engine** — Choose **Export → Game-ready GLB**, then follow the [material setup guide](game-engines.md) for eyes, skin and hair.
- **A VRM avatar** — Choose **Export → VRM avatar**. Keep **VRM 1.0** or choose **VRM 0.0** for an older viewer. Enter the author name to include in the file, then choose **Download VRM**. See [avatar details and permissions](game-engines.md#vrm-avatars).
- **A model without textures** — Set **GLB textures** to **None · Geometry only** in the Export dialog before you choose a GLB. For a statue, choose **Closed shell** for game hair and **Solid** for brows and lashes, then export a **Game-ready GLB**. See [geometry only](game-engines.md#geometry-only).
- **A still image** — Frame the shot, choose the shading mode and click the camera icon above the viewport. **Export → Viewport image** produces the same PNG.
- **A character sheet** — Choose **Export → Character sheet** for one PNG with the front, three-quarter, left and back at the same scale. It uses the current pose, outfit and shading, and the PNG size and transparency from Settings. Without a set size it is 3840 px on its longest side.

An editable project can include local assets. Review the [component terms](../LICENSES.md) before sharing one.

## Settings and optional tools

Open **Settings** from the project bar or press <kbd>Ctrl</kbd> + <kbd>,</kbd> (<kbd>⌘</kbd> + <kbd>,</kbd> on macOS). Dots mark pages with unsaved changes. **Save** applies them together. **Cancel** restores fabric previews. MCP connections take effect immediately.

- **This browser** remembers overlays, playback, fabric colors and export defaults. Clearing site data also clears cached previews and browser saves. Keep a separate project file.
- **This project** holds camera and body ranges. Use **Save project** to keep them in the file.
- **This computer** holds Companion packages and provider settings. Optional image and 3D jobs send selected inputs to the providers you select and can incur charges. Disabling an integration leaves the key stored and does not cancel submitted jobs.

For more, see [voice, portrait hair and solver setup](companion.md#optional-models-and-solvers), [portrait hair usage limits](../public/licenses/SAFE-Hair.txt) and [connecting an MCP assistant](browser-and-mcp.md#try-it-locally).

## Scene backgrounds

Import local photographs or HDR/EXR panoramas, adjust lighting and camera calibration, and save portable HDR scene defaults. See [Scene backgrounds](scene-backgrounds.md).

## Optional synthetic viewport comparison

Open the editor URL with `?syntheticComparison=1` (or append `&syntheticComparison=1` to existing parameters). The **Synthetic comparison** button opens an opt-in split view with a deterministic color treatment, not a quality enhancement. Select **Compare**, adjust the strength or Original/Treated split, and optionally follow settled viewport changes. Camera or pose changes immediately discard the old comparison; **Original** or Esc stops it. Removing the query parameter restores the normal editor. The feature only reads pixels from the current viewport canvas; it does not alter the project, textures, render pipeline or exports.
