# Scene backgrounds

Open **Style → Scene** and use **Background → Import backgrounds** to select
your own local files. JPEG and PNG images fill the camera view; 2:1
equirectangular Radiance HDR and single-part OpenEXR panoramas support
image-based lighting. Panorama input is limited to 16384 × 8192 (16K), with a maximum visible GPU preview of 8K (or the renderer's lower limit),
and encoded HDR/EXR files to 576 MiB. Original file bytes remain intact.
Flat images retain the original 64 MiB and dimension limits. Imported media stay in the local project asset store; no remote
assets are fetched.

## Calibrate a panorama

The existing Rendering quality panel is shared above a two-option Scene
selector, styled like the Hair selector:

- **Light rig:** the five original presets, studio sliders, Close-up
  lighting, Nail reflections and both Point lights. Selecting this mode
  restores the last chosen rig (Nocturne if none was recorded) and disables
  environment lighting, without removing the selected backdrop.
- **Background** keeps your last studio preset and lamp settings for photos,
  solid colors and the studio backdrop. When you select an HDR or EXR
  panorama, the studio rig stays on while the reflection map loads. Once
  the map is ready, the panorama lights the character. If generation fails
  or you turn off environmental lighting, the studio rig takes over.

Background selection, projection, photo capture height, radius, orientation
and calibration are directly visible. Lighting, Camera and Character are
independent collapsibles. Project opening preserves previously saved
lighting settings (including older projects with both lighting sources).
An explicit Scene selector change applies the corresponding lighting mode.

- **Lighting:** Background brightness changes both the visible panorama
  and its environmental illumination. The environment light gain is independent:
  `gain = (brightness / 100) × (environment light / 200)`.
  The scale is 0–300%; 100% means half the map's original gain. Contact shadow
  defaults to 25% in grounded mode. Environmental lighting can be toggled
  off manually; explicitly selecting Background enables it again.
  **Lighting resolution** chooses a 1K (default), 2K, 4K or 8K maximum
  equirectangular lighting source, independent of the
  visible backdrop. Ordinary panoramas are never upscaled (tiny test images are padded to Three.js's minimum filter size). The downsampler averages
  linear HDR radiance with solid-angle weights, retaining small bright
  sources rather than point-sampling display colors. Derived sources are
  generated on demand in a separate WebGL worker, using the normal Three.js
  GGX filter. Finished maps are cached in memory and a bounded local browser
  database. The **Reflection cache** readout shows the total stored map
  payload (excluding database overhead). **Clear reflection cache** removes
  reusable maps from browser storage and this viewport's memory, without
  touching HDR files, calibration, or projects. The currently displayed map
  continues lighting the character until lighting is switched. This control
  is disabled while reflection generation is running. The viewport remains usable with temporary Softbox illumination. The chosen resolution is saved in the project only, not
  the scene HDR. Large maps require more memory; a decoded 16K RGBA16F
  panorama alone is 1 GiB, before GPU and filtered-map storage.
- **Camera:** Field of view uses the same horizontal lens and saved camera
  as the regular Camera controls. Start in perspective.
- **Background:** Infinite skybox responds to viewing direction; Grounded
  HDRI approximates a finite dome and flat ground so pan and dolly produce
  approximate depth. Match photo capture height, dome radius, yaw, pitch
  and roll to the panorama.
- **Character:** Placement X and Y move the photographic registration in
  horizontal directions (world X and Z). Placement Z (Ground level) adjusts the
  photographed ground. They do not move the rig or change body measurements.

A single panorama contains no real room geometry or depth; it cannot
reproduce arbitrary furniture or reliably occlude the character. Use an
infinite skybox or tune the dome for the chosen composition. There is no
new physical scene collision, pose adjustment, or character physics.
If the renderer enters its graphics recovery mode, imported backgrounds
are temporarily hidden to keep the simple preview usable; the project
settings are retained. Normal rendering restores the selected background.

## Portable calibration and projects

**Save to Scene Library** asks for a scene name, creates a new Radiance
HDR with versioned calibration and the current FOV embedded, places it
in the local scene library, downloads the portable file, and selects the
saved copy. Original RGBE image bytes and unrelated header comments
remain unchanged. No texture re-decode is needed for the calibrated copy.
**Reset scene to defaults** restores the selected HDR's embedded
calibration and FOV. It is disabled when no defaults exist. Legacy matching
JSON calibration remains importable for HDR/EXR and is used as a fallback
when embedded defaults are absent. Portable embedded export is Radiance
HDR only (not EXR, JPG or PNG).

Opening a saved `.humanoit` project restores its actual saved camera,
lighting resolution and scene settings; opening does not reapply HDR
defaults. The project bundle carries the selected media. Neither a normal
project save nor a slider adjustment modifies the original HDR.
The versioned reflection cache is local to this browser, not part of exported files.

### Metadata format

The Radiance header contains one optional block, before the resolution
line:

```text
# HUMANOIT_SCENE_BEGIN
# HUMANOIT_SCENE_DATA <base64 fragment>
# HUMANOIT_SCENE_DATA <base64 fragment>
# HUMANOIT_SCENE_END
```

The joined fragments are Base64-encoded UTF-8 JSON with `version: 1`,
validated `settings`, optional horizontal `fov` (degrees), and optional
`metadata` (title, description, author, license, source, tags). The payload
is bounded to 16 KiB; invalid and unsupported versions are rejected. The
record does not contain its own hash. Library indexing uses SHA-256 of the
complete HDR. Descriptors are inert and never cause external requests.
Future scene-format revisions should preserve compatibility with this
version.

## Developer checks

```sh
npm run test:public
node --test tests/app/photo.test.mjs tests/studio-points.test.mjs tests/studio/realistic-preview.test.mjs
node scripts/qa/scene-background.mjs
node scripts/qa/scene-background-panel.mjs
node scripts/qa/scene-reflections.mjs
# Optional high-memory CPU validation of actual 16K decoding:
node --max-old-space-size=6144 scripts/qa/scene-16k.mjs
npm run build
npm run packages:audit -- --source-only
```

The browser check uses Chrome (or set `HUMANOIT_BROWSER_PATH` to its
executable) and synthetic media. For real-character review, use the normal
locally installed Humanoit asset packages and a panorama you are authorized
to use.

## Background reflection generation

When a new HDR or lighting resolution is selected, the visible backdrop
appears while the character uses temporary Softbox illumination (or its
already-selected studio rig). The non-modal status **Generating reflection
maps… (1K lighting) · Studio preview** does not lock the editor. A separate
OffscreenCanvas WebGL worker checks the browser cache, downsamples the
linear HDR source, runs the pinned Three.js PMREM GGX filter, reads the
finished half-float CubeUV atlas and transfers it to the main renderer.
The selected HDR intensity and orientation apply without regenerating the
atlas. Once ready, the authored rig is restored and the completed map is
installed without a project edit or undo step.

Switching scenes or resolutions cancels superseded work; an outdated
result cannot illuminate a new scene. If worker WebGL or reflection
generation fails, studio preview remains active; toggle environmental
lighting to retry. No silent synchronous fallback is used. The persistent
cache is optional and bounded to 512 MiB; renderer-local atlas cache to
384 MiB (plus the selected atlas when required). The cache key contains
the source content ID, source/resolution and filter/Three version.
HDR/EXR import and first backdrop upload still occur on the main thread;
final texture upload and new character-material shader variants can still
briefly stall. Actual GPU throughput is hardware-dependent. No fake
progress percentage is shown. Cached files are not embedded in HDR data.

To benchmark a cold generation, wait for the status to finish, clear the
reflection cache in Lighting, then turn environmental lighting off and on
(or change resolution). Close other Humanoit windows sharing this browser
origin first, since they can repopulate the shared disk cache. The cache
usage readout is logical stored payload, not actual allocated disk blocks;
the browser controls when freed database space is reclaimed.

## Optional scene-switch timing diagnostics

These diagnostics are off by default and never saved in a project. In the
running editor, open browser DevTools (F12), select Console, and enter:

```js
humanoitSceneTiming.clear()
humanoitSceneTiming.enable()
```

Switch Light rig → Background, select an HDR, switch back and repeat with
the same HDR. Optionally change the Lighting resolution and switch between
two scenes. The console prints one wall-clock summary per action. Then run:

```js
copy(humanoitSceneTiming.report())
```

Paste the JSON report into an issue or diagnostic message. If the console
does not provide `copy`, evaluate `humanoitSceneTiming.report()` and copy the
returned JSON string. Inspect the last trace with
`console.table(humanoitSceneTiming.latest()?.phases)`. Disable recording
with `humanoitSceneTiming.disable()`; reload also disables it.

The report retains at most 30 completed actions. It includes asset format
and dimensions, backdrop and illumination cache hit/miss, decode and
downsample, editor commit and identity fitting, character material/geometry
update, rig setMood, ground shadows, viewport CPU render submission and
net renderer program/texture/geometry counts. A next-animation-frame delay
is a browser scheduling signal, not a GPU presentation timestamp. Nested
spans may overlap; do not sum all their durations. An increased shader
program count is evidence of new programs, not a count or timing of all
compilations. Reflection jobs have their own action with cache lookup, CPU downsample,
renderer/converter setup, filter submission, GPU readback wait, disk cache
write and final viewport draw timings. Readback includes queued GPU work;
these are wall-clock phases, not isolated GPU timer queries. No network
requests or telemetry are introduced.
