# Humanoit editor guide

Start with [Run locally](../README.md#run-locally). This walkthrough uses the Petite template and a desktop mouse or trackpad.

## First launch

Choose **New Project** to load Petite. Once the character appears, you can edit the body and face. The browser caches verified files for future visits. If the character fails to load, check the local preview server and choose **Try again**.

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

Use **Anime face rig** in the viewport settings to switch between the illustrated and standard head within Anime. The illustrated head and grouped hair are preview effects. **Export → Viewport image** captures the visible style. Mesh exports use the underlying character geometry and native head.

### Keep a gaze point while posing

Under **Eyes → Motion → World target**, enter X, Y and Z in centimetres in the character’s scene (Y up), or choose **Use camera position** to copy the camera’s current location. Choose **Hold target**. The point stays fixed as you orbit the camera or turn the head in **Pose**. Static body and pose edits re-aim the eyes on release. To move the point, change the coordinates and choose **Update target**.

With **Face fidelity** on, the standard head aims each eye separately so the eyes can converge on a nearby point. With this option off or the illustrated face active, the eyes share a direction. The panel reports travel limits. If the point falls behind the face, the last gaze stays in place.

**Release** keeps the expression. Editing gaze manually, undoing or loading a project releases the point. The project saves the eye pose. Idle and cursor motion remain independent preview effects.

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
3. Under **Nails**, enable **Raised fingernails**. Set the overall free edge, taper, curvature and finish, then refine each digit separately. **Plate width adjustment** changes the shell without resizing the fingertip. Tilting the plate rolls its sides around the growth axis.
4. In **Hand surface**, enable **Detailed skin** and adjust knuckle contours, tendon response, veins and local warmth. Check the result in Full, then turn the hand and flex the fingers to distinguish silhouette changes from reflections.
5. After changing the pose or free edge, use **Hands → Measure → Check nail overlap**. This checks raised plates against one another and the character's skin, excluding each plate's own finger. It reports intersections in the current pose and leaves the geometry unchanged.

**Save current** in the hand library stores a reusable identity on this site. Use **Save project** to keep the arms, camera, light rig and complexion with the hands. Choose Soft Porcelain in **Style → Skin → Library** to download the skin.

## Check a pose for contact

In **Pose → Skeleton → Contact inspector**, pick a hand, forearm, thigh or foot. Check against a horizontal support (height in millimetres above the floor) or another region. Enable **Recheck after pose edits** to repeat the check on release. It measures the posed skin, not clothing or a motion preview, and never moves the character.

The support reading uses the lowest point. Region checks use skin weights to select patches, test triangle crossings and sample vertex-to-face distances on both sides. A gap can overestimate edge-to-edge clearance. Overlap is an estimate near the surface, not how far to move a whole limb. A crossing can have no measurable vertex depth. Check the pose from the side too.

## Paint a streak of color

To try the [two-tone tint](images/hair.webp), choose **Shadow Blonde · Layered Waves** in **Hair → Hairstyle → Library**. Open **Edit hairstyle → Edit** and set **Color** to `#115775`. Choose **Strands → Tint** and set **Accent color** to `#D65BF5`. Start with **Radius** at 52 px and **Strength** at 80%. Click a few neighboring locks. Hold <kbd>Alt</kbd> while dragging to turn the head without painting.

To match a photo, work on the fringe separately or keep a style in your projects folder, see [Edit and reuse a hairstyle](hair.md).

## Dress the character and preview movement

1. Choose **Clothing → Library** and add a **Foldover sweater**. In **Outfit**, select its layer, open **Material → Dye** and try `#C62C57`. Use the eye beside a layer to compare outfits without deleting pieces.
2. To settle the cloth, install the [optional cloth tools](companion.md#optional-models-and-solvers) first. On a supported Mac, run `npm run setup:cloth` from the checkout. With the garment selected, choose **Bake drape**. After a fit change, choose **Rebake**.
3. Open **Animation → Library**, play **Idle**, then pause. Choose **Keep this frame** to save the pose with the character. During a preview, <kbd>Space</kbd> toggles playback and <kbd>Esc</kbd> restores the previous pose.

**Dynamic** plays a five-second standing loop. Humanoit caches the preview in this browser. Click again to resume it or <kbd>Shift</kbd>-click to compute a fresh loop. Changing the dye can reuse a bake. A change to the fit or baked shading can require a new one.

<details>
<summary>How the cloth preview cache works</summary>

The loop interpolates between 50 poses. The sweater runs on the CPU. Pattern garments share a Metal simulation so layers can touch. Changing skirt stiffness can reuse the body motion, sweater and waistband attachments. Body edits reuse a garment simulation only when the solver inputs still match.

Humanoit keeps up to 512 MiB of assembled standing previews and 160 MiB of native cloth results in IndexedDB. Use the same browser profile, host and port to reuse the cache. Clearing site data or changing solver versions can require another bake.

</details>

## Transfer a pose to another body

In **Pose → Preview → Transfer pose**, choose **Copy pose** on an editable static pose. Open another body in the same editor and choose **Fit to this body**. Undo restores the previous pose. The temporary clipboard lasts until you clear it or reload the page. It copies pose controls, not the source character's face, digit shape or wardrobe.

The fit tracks the closest hand contact within 8 mm of the torso or thighs and feet within 8 mm of the floor. A material point can move with the receiving surface. The reported error combines those anchors; it is not a check for all overlaps. Inspect fingers and both profiles. It does not transfer captured rig offsets, solve fabric or match another character in the scene.

## Save, rig and export

Use **Save As** to choose a project folder and keep an editable copy before building a rig. The last save becomes the reset point for the project. Use another **Save As** to keep two variations.

- **A posed character for another viewer** — Choose **Export → Rigged model** for a GLB with the visible outfit. The exported mesh keeps the posed fit. Live cloth simulation stays in the editor.
- **A character with motion** — In **Pose → Rigging**, choose **Build rig**. Shape editing locks while the rig is attached. Choose **Portable · 4 weights** for standard Three.js playback. Under **GLB motion**, select a clip and set its range or choose **Use full clip**, then **Export animation rig**. Choose **Remove rig** to edit proportions again.
- **Surface detail** — Choose **Export → Material maps** for face and body PNGs or **Face textures** for the face alone. **Surface model** exports OBJ geometry only.
- **A still image** — Frame the shot, choose the shading mode and click the camera icon above the viewport. **Export → Viewport image** produces the same PNG.

An editable project can include local assets. Review the [component terms](../LICENSES.md) before sharing one.

## Settings and optional tools

Open **Settings** from the project bar or press <kbd>Ctrl</kbd> + <kbd>,</kbd> (<kbd>⌘</kbd> + <kbd>,</kbd> on macOS). Dots mark pages with unsaved changes. **Save** applies them together. **Cancel** restores fabric previews. MCP connections take effect immediately.

- **This browser** remembers overlays, playback, fabric colors and export defaults. Clearing site data also clears cached previews and browser saves. Keep a separate project file.
- **This project** holds camera and body ranges. Use **Save project** to keep them in the file.
- **This computer** holds Companion packages and provider settings. Optional Google and Tripo jobs send selected inputs to those services and can incur charges. Disabling an integration leaves the key stored and does not cancel submitted jobs.

For more, see [voice, portrait hair and solver setup](companion.md#optional-models-and-solvers), [portrait hair usage limits](../public/licenses/SAFE-Hair.txt) and [connecting an MCP assistant](browser-and-mcp.md#try-it-locally).
