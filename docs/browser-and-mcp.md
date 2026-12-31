# Browser hosting and local MCP

The browser can load a separately installed character pack, open and save projects, and pair with a local assistant. A [shared Mac and Windows companion](companion.md) provides native services and a bundled MCP server. With permission, an assistant can fit a character, design editable hair and create garments in the active project. See [license notices](../LICENSES.md) for asset and redistribution limits.

```mermaid
flowchart LR
  site["Static HTTPS origin"] -->|HTML, JS, WASM and public assets| editor
  subgraph machine["User's computer"]
    editor["Humanoit tab"] <-->|project store| projects["Projects folder"]
    editor --> worker["Pack service worker"]
    workers["Solver workers"] --> worker
    companion -->|verified package reads| pack
    companion -->|local conversion| cache["Private package cache"]
    worker -->|read only| pack["Character data"]
    editor <-->|approved loopback HTTP| companion["Companion"]
    companion --> native["Local solvers and voice models"]
    companion -->|prompts| motion["Your motion provider"]
    editor <-->|paired loopback WebSocket| bridge["Humanoit MCP server"]
    bridge <-->|MCP over stdio| client["Local AI client"]
  end
  companion -->|explicit AI requests| services["Selected AI provider"]
```

## Editor tools and guides

After pairing, the MCP bridge asks the authenticated tab for a catalog of tools, JSON schemas and guides. The tab validates inputs and outputs and enforces control, capture and project permissions. The bridge forwards commands over the existing connection. No feature code runs from the catalog. When the editor reconnects, the bridge refreshes the catalog and signals the client to refresh its tool and resource lists. Older bridges continue to use their built-in tools. Bundled guides remain available offline and before pairing.

## Try it locally

1. Run `npm ci` with Node 22.12 or newer. Run `npm run dev`. Open [the local editor](http://localhost:5848/editor) in desktop Chrome or Edge.
2. Choose **Copy AI instructions** for an assistant that can run commands on this computer, or copy the command into Terminal or PowerShell. Keep Companion running. Connect, approve the exact origin, then [set up editor files](packages.md). Choose a writable Projects folder in **Open** or **Save As**.
3. Open a project. In **Settings → Integrations → AI assistant (MCP)**, optionally check **Allow editor control**. Click **Enable MCP**. If prompted, click **Connect** and approve the editor address. Select **Copy instructions**. Paste the line into a trusted, local MCP-capable assistant. If prompted by the browser, allow local network access for the editor. Close Settings before requesting an edit.
4. If the status says **Connected · Inspect only**, check **Allow editor control** and confirm the prompt to grant control without pairing again. Uncheck it to revoke control immediately. While Settings is open, inspection works and reports the editor as busy. Close Settings to allow edits. Neither Save nor Cancel changes the session permissions.
5. Ask the assistant to inspect the outfit, open Clothing and dye a specific garment. Check the viewport and use Undo as needed. The user decides what to save. Click **MCP** in the top bar to open Settings. Your permission choices are saved immediately in this browser, even before you enable MCP. **Disable MCP** revokes the connection and turns off automatic reconnection.

After pairing, reopen the same project. The editor reconnects when the assistant starts one server with the same script path, editor URL and `--profile` argument. Register this configuration permanently in the assistant's MCP client. The client then starts the server, and you do not paste new instructions. This browser keeps the `--profile` value when you disable MCP or renew a pairing. A save or a newer version of the same project keeps the pairing. A different project needs a new pairing. To keep one pairing for all projects, turn on **Maintain MCP connection across projects**. This setting is off by default. When it is on, the assistant keeps its current permissions in every project that you open in this browser. Project file access still applies only to the Projects folder you approved. **Copy reconnect instructions** provides this configuration. Older configurations without a profile need the original client name.

If the assistant reports **No saved MCP pairing** with the correct configuration, the browser may still remember its part of the link. In **AI assistant (MCP)**, select **Renew pairing and copy**, close Settings and paste the new instructions into the same assistant. This replaces the old pairing key and keeps the `--profile` value, your permissions, wizard progress and approval decisions. Use **Pair another assistant** to switch away from a connected assistant.

If the first connection fails, check that the assistant called `humanoit_pair` with the current code and the port shown in Settings. Allow local network access in the browser. The editor retries until pairing succeeds, the code expires or you disable MCP.

### Build a character with the wizard

1. Choose **Open wizard**. Drop your reference images into **Ideation**, type or dictate a brief, then press **Start**. **Preview assets** includes a built-in **Fitting template**. Each of the six preview requests sends your approved portrait first and the template second.
2. Choose **Copy LLM instructions**. This enables MCP and saves all three permissions in this browser, including for an already paired assistant. Editor control allows edits, viewport captures allow access to wizard chats and images, and project file access allows scans and saves. If prompted, connect Companion.
3. Paste the message into your trusted local assistant. The build request is followed by MCP instructions with a one-time code or the existing reconnect configuration. To manage permissions, open **MCP**. The [wizard guide](../skills/humanoit-wizard/SKILL.md) explains how the assistant reads the workflow and reports progress.
4. Review the portrait, then the ten fitting views. Select an image model in the **Image model** panel. Its switch allows paid image requests. Select a 3D provider in the **3D scan** panel. If its switch is on and the assistant has all three permissions, approving the ten views starts a paid head scan. The switches persist for this wizard. The selected models persist in this browser.
5. Review each finished fit as it arrives. Compare the approved front and profile with the matching fitted views. Each garment has its own **Approve** and **Reject** buttons. You can also preview work in progress. If you want to keep an unfinished version, inspect the exceptions and choose **Accept as shown**. This works for Clothing, each garment and a Head that its critic did not pass. Only you can make this choice. The draft keeps its outstanding issues through the outfit and final result. Review the complete outfit under **Clothing** after approving its pieces. Final fitting waits for Body, Head, Hair and Clothing. The graph and attachments stay in this browser. With project file access, the copied instructions ask the assistant to keep one working copy and group background saves and finish writing before review. If file access is off, use **Save As** to keep a project file.

### Recover an interrupted edit

While a paired assistant has editor control, the editor keeps the latest committed character changes for the current tab in browser storage. This includes corrections and Undo, imported layers, completed fits and applied clothing bakes. A refresh in that tab restores the changes against the same saved version. The character stays marked as modified. Reset still uses the last explicit save. A preview, a job still running and the Undo history itself are outside this recovery.

If the file changed elsewhere, the editor opens the newer save. Use **Project menu → Download recovered copy** to keep the earlier edits separately. If browser storage fails, save before refreshing. Closing the browser tab or clearing site data can make the recovery unavailable. The editor cleans up recovery records older than 14 days when writing a new backup.

The wizard uses a single writer for project saves. Hardware and browser restarts can interrupt a command. After a reconnect, check the working filename, controls and worn layers against the last applied changes before continuing. Keep original files and approved checkpoints separate from the working copy.

### Clients with a fixed server configuration

The copied instruction tells the assistant to use a matching `humanoit` server, or to register one permanently. To register the server yourself, use the client's stdio settings once. Use the command and arguments in the copied line, with `--profile`. The example below uses an absolute path in a trusted local checkout with development dependencies installed. Use the exact editor origin shown in the address bar, including a nondefault port and excluding the path. For local development use `http://127.0.0.1:5848` instead of the preview origin below.

```json
{
  "mcpServers": {
    "humanoit": {
      "command": "node",
      "args": ["/absolute/path/to/Humanoit/mcp/server.mjs", "http://localhost:5848", "--profile=<value from the copied line>"]
    }
  }
}
```

After registration, use the copied pairing line with that server. The code belongs only in the tool call. Never put it in a URL, shell argument or stored configuration. The assistant may retain its conversation, including the short-lived code and any tool results. Cloud-only clients without a local process cannot reach this bridge.

## Architectural decisions

### 1. Separate static hosting from the local editor

NixieFX uses a web build, a browser project gateway, stored handles, and a service worker. Its container serves built output. See the donor's `src/editor/web/webMode.ts`, `webProjectGateway.ts`, `src/webfs/handleStore.ts`, `registerSw.ts`, `virtualBackend.ts`, `Dockerfile` and `server.mjs`. Humanoit follows the same split with a dedicated origin. No donor checkout is required.

| Capability | Explicit developer backend | Localhost and hosted editor |
| --- | --- | --- |
| Project files | Loopback middleware for ~/Humanoit/Projects | User-selected read/write folder |
| Character data | Private pack middleware | Paired Companion through the service worker |
| Browser library, project format, undo | Existing editor | Same editor |
| Native cloth and voice bakes | Local services | [Companion](companion.md) and separate dependencies |
| Motion prompts | Local server and your [motion provider](prompted-motion.md) | The same on localhost. Hosted, Companion and your provider |
| Provider keys and generation | Local credential store and external APIs | Companion uses the same store and external APIs |
| MCP | Opt-in local stdio process | Opt-in stdio process bundled with Companion |

The build selects the mode even on localhost. The web build omits the development middleware. [The asset allowlist](../services/web-assets.txt) replaces the recursive public folder copy. Pack tables are parsed as literal data, never executed as modules. The web build hashes code without reading developer pack files. The browser adds a digest of the selected tables and idle clip to motion preview inputs.

### 2. Keep project writes in the page and pack reads in the worker

The [project store](../src/app/project-catalog.js) exposes list, read and save. Its [browser adapter](../src/platform/web/projects.js) receives only the writable handle. The two stores share archive validation and filenames. Existing .forma and .ultrahuman files can be opened. Save As creates .humanoit files. External folder imports still open as copies.

The browser stages a write, compares the original content digest before close and verifies the final bytes. Stale or colliding saves offer Save As. Native applications can still race the final close. An interrupted first save can leave a zero-byte new file. Browser saves use the same IndexedDB library as before, scoped by origin. **Forget folder** in Companion settings clears the remembered Projects handle. It leaves disk files and browser saves intact. Revoke browser permissions separately in site settings.

The [worker](../src/platform/web/worker.js) handles exact pack routes for the page and its solver workers, including synchronous table reads in dedicated workers. Unknown private routes fail locally. The project directory is never mounted as a URL. Browser folder handles are remembered in IndexedDB. The first version limits each origin to one active workspace with a Web Lock, so a second tab cannot replace the pack during a solve. Use the editor's document tabs for multiple projects.

### 3. Use a local process for MCP and keep authority in the editor

A standard web page cannot bind an inbound TCP server. Chrome exposes [Direct Sockets](https://developer.chrome.com/docs/iwa/direct-sockets) to isolated web apps. A local [MCP stdio server](https://ts.sdk.modelcontextprotocol.io/server) fits existing desktop clients without a cloud relay or a custom browser installation. The browser opens an outbound WebSocket. Browser policy can require [local network permission](https://developer.chrome.com/blog/local-network-access). The MCP process and native companion have distinct permissions and ports.

The tab generates a five-minute random code in memory. Copying starts connection attempts. The stdio client calls `humanoit_pair`, which opens a temporary listener on loopback. The default port is 5867. If busy, Companion can select 15867 or 25867 and include the port in the one-time instructions. The listener checks the exact Origin, Host and path, and accepts one socket. Each side proves knowledge of the code with a fresh challenge and role-specific HMAC. Both discard the code after pairing. The browser keeps a non-exportable signing key in IndexedDB. The local server stores the next challenge key in per-user application data for this configuration. Each successful reconnection rotates the key. Closing the tab or restarting the client suspends access. The same editor origin and project can reconnect. With **Maintain MCP connection across projects** on, any project at that origin can reconnect. Inspect again and poll the wizard before continuing after any interruption. Commands in flight are never replayed automatically. If the port is busy, disconnect the other session first. After a restart found the port busy, the server tries the port again on the next tool call.

[Shared schemas](../src/automation/protocol.js) define the allowed commands. The [editor dispatcher](../src/automation/editor.js) enforces the session scope, refuses control during dialogs or an active edit, and uses the same panel and undo operations as the UI. The bridge permits one request at a time and drops the connection on an uncertain timeout. It never retries an edit. `HUMANOIT_MCP_DEBUG=1` prints tool names only to stderr. The local client and its process still need to be trusted with the user's OS privileges.

Before designing hair, call `humanoit_inspect`. Even a proposal needs `access: "control"` and `files: true`. The artist can enable **Allow editor control** and **Allow project files** in AI assistant settings. Inspect again after a permission or folder change. Viewport captures require separate approval.

If an embedded browser has no folder picker, [serve a dedicated Projects folder from Companion](companion.md#serve-a-projects-folder). Look for `projects.source` set to `companion` and `projects.writable` set to `true` before saving. A writable folder alone does not grant MCP file access.

For Anime, **Export → Viewport image** captures the illustrated preview. GLB uses the native head. To check its shape before exporting, turn off **Anime face rig** in the viewport settings.

| Tool | Scope |
| --- | --- |
| humanoit_pair | Bind one enabled tab |
| humanoit_inspect | Read the active panel, engine, busy state, applied hair color and garment IDs and colors |
| humanoit_get_preview | With control, read Full or diagnostic mode, saved fill, face rig state and both sets of adjustments |
| humanoit_set_preview | With control, select Realistic or Anime and optionally adjust the rig and fill settings in one Undo |
| humanoit_open_panel | Control Body, Hair or Clothing navigation |
| humanoit_set_hair_color | Control the applied hairstyle tint |
| humanoit_design_hair | Propose a procedural cut or a reference design with explicit locks. Requires project access. |
| humanoit_apply_hair_design | Apply the last valid proposal. Checkpoint the current project first. |
| humanoit_measure_hair_guides | With project access and motion paused, inspect the settled centerlines and displacement of named locks. |
| humanoit_fit_hair_groups | Adjust selected applied groups using the latest design revision. |
| humanoit_set_garment_color | Control the dye across all regions of one garment |
| humanoit_list_outfit | Read visible and hidden instance IDs, outfit version and active Studio base sections. Pass an instance and region for editable controls. |
| humanoit_read_pattern / humanoit_set_pattern | Read a block, preview a mesh or apply a sewn pattern. Existing layers also require project files access. |
| humanoit_inspect_sewing | With project files access, inspect seam lengths, ratios, support, pinning and disconnected panels. |
| humanoit_adjust_garment | Change a region's fit, physical properties or optical finish, visibility, layer order or sewn base coverage. |
| humanoit_set_outfit_visibility | Switch several worn layers in one undo step with one outfit version. |
| humanoit_import_garment | Import a private garment by data, including original patterns with embedded maps. |
| humanoit_inspect_garment_material | Compare the stored finish, scale, orientation, live shader and active or fallback maps. |
| humanoit_set_garment_map / humanoit_create_garment_maps | Apply or clear an authorized image override, or generate registered procedural maps locally. |
| humanoit_bake_garment / humanoit_garment_bake_status | Start a sewn drape and verify that the current result was applied. |
| humanoit_garment_fit_map | With capture access, inspect strain or relative body proximity on a sewn layer. Neither measures pressure or confirms clearance. |
| humanoit_capture_garment_detail | With capture access, render a native crop or a fixed-camera light sweep. Include the wizard and feature to publish matched evidence. |
| humanoit_check_garment_motion | With control and capture access, check visible sewn and surface-bound project clothing in Dynamic. Stop playback, open Body or Clothing and pass the current outfit version and an optional angle. Returns three decoded views, times, backend and pin counts. With a wizard target, publishes the evidence and returns a revision. Restores the fitting pose without saving. |
| humanoit_smooth_face | Smooth or restore a local patch of facial skin with editor control. Image points also require viewport capture access. |
| humanoit_save_project | One writer calls `humanoit_save_project` with `expectedFile` set to the exact verified working filename. Queue `mode:"autosave"` once per applied batch. A queued receipt confirms recovery only. Use `mode:"flush"` before review, waiting, reload or handoff with pending changes and verify `status:"saved"`. Preserve the original and approved copies. Use `mode:"checkpoint"` with a fresh name for a separate copy that leaves the current tab and its verification intact. |

The [assistant guide](../mcp/SKILL.md) is available as `humanoit://guide` and an MCP prompt.

The [stylization guide](../skills/humanoit-stylization/SKILL.md) ships as `humanoit://stylization` alongside `humanoit://anime`. See it for the Anime starter recipe, renderer settings, native face checks and wizard review. Preview edits require editor control. Captures and project saves retain separate permissions.

### Refine a character

Enable editor control and viewport captures for visual feedback. Each capture sends the character render to the assistant, which may use an external provider. Project file access is independent and unnecessary for this workflow.

1. Call `humanoit_list_controls` with `{"ids":["face.jawWidth","expression.smile"]}` and retain the returned values.
2. Capture a baseline using `humanoit_capture` with `{"angle":"triptych","focus":"head","width":1536,"height":512}`. Dimensions apply to the entire PNG. The three views share the same focus and side.
3. If jaw width was 0, try `humanoit_set_controls` with `{"changes":[{"id":"face.jawWidth","expected":0,"value":12}]}`. The optional check compares exact slider values before any writes. It guards only the specified values. Body targets can create pins. Use Undo to restore the previous state.
4. Repeat step 2 and compare each angle. For body fits, compare fitted values with targets using `humanoit_measurements`.

Editor code can call the same dispatcher directly with its existing context and session grants. The caller is responsible for supplying real permissions. The dispatcher returns PNG data in `image.data`. The MCP server moves those bytes into a native image block.

```js
const {runEditorCommand} = await import('./src/automation/editor.js')
const read = await runEditorCommand(ctx, access, 'humanoit_list_controls', {ids: ['face.jawWidth']})
const {id, value} = read.controls[0]
await runEditorCommand(ctx, access, 'humanoit_set_controls', {
  changes: [{id, expected: value, value: 12}]
})
const {image} = await runEditorCommand(ctx, access, 'humanoit_capture',
  {angle: 'triptych', focus: 'head', width: 1536, height: 512}, {capture: session.capture})
```

Run `node scripts/qa/mcp-refinement.mjs` with Chrome and a development server running on port 5848. Override the editor URL with `HUMANOIT_URL`. This check uses the local character pack and does not save the project or renders.

### Compare a fit without auto-framing

After leaving References and pausing playback and turntable, capture with `{"angle":"current","width":1200,"height":900}`. This uses the camera's present pose at the requested aspect. It ignores focus and side. The returned `cameraKey` contains image dimensions and rounded world and projection matrices. Compare it between takes. A matching key leaves lighting, expression and placement to check separately. See the [private comparison recipes](../skills/humanoit-fitting/references/measure.md) for paired images and measured slider proposals.

`humanoit_measure_extremity` needs control. Supply `area` as `hands` or `feet` and `side` as `left` or `right`. The Measure panel's neutral dimensions are in millimetres. Each digit includes its chain lengths, mid-distal width and depth. Long fingers also report PIP and shaft widths and their unitless ratio. Null indicates an unavailable or inapplicable section. For detail controls search `hand.left.` or `foot.right.` with `humanoit_list_controls`. A surface edit enables detail on that side and keeps the current shading.

For editable bodies search `proportion.` and `contour.`. New fits separate the hands from the hips. An older fit keeps its original behavior until the user chooses **Body → Params → Proportions → Separate hands and hips**. For face placement use `neckFit.length` (mm) and `neckFit.width` (%). The `smoothing.` controls affect regional smoothing independently of local strokes and paint.

To edit one arm use a side ID such as `proportion.left.arm` (percent), `proportion.right.upper` (percent) or `contour.left.forearmLength` (millimetres). The shared ID `proportion.arm` reads the average and sets both arms. For a guarded edit when the arms differ, send each side with its own `expected` value. Keep shared and side IDs for the same slider in separate requests.

The `digits.left.fingerPlates` and `digits.left.toePlates` switches and their right-side equivalents take 0 or 100. An edit to a disabled plate is rejected unless the same batch enables it. Turning a plate off retains the settings.

For `humanoit_fit_mesh`, see [scan registration](../skills/humanoit-tripo/SKILL.md) for optional inline landmarks, units and the sampled reverse distance. For an isolated portrait use [Face Precision](../skills/humanoit-face/SKILL.md). Its report tracks regional changes in mean and 90th percentile, plus counts within 0.5, 1 and 2 mm on reserved samples.

### Submit a fit for approval

After preview approval, Body, Head, Hair and Clothing can work in parallel. Group related pieces under one maker, for example shirt, jacket and trousers together. Keep each piece editable and separately reviewable. Show the whole outfit early via Clothing `fit-preview`, before close-up checks. Reuse one independent critic across pieces. Run full evidence checks on the stable version before normal review. They fit and check separate private candidates while the coordinator schedules edits to the shared character one at a time. Show drafts immediately. For apparel, complete the [clothing review](#review-project-clothing) before requesting normal approval. As soon as a piece passes, show it in the editor, stop motion and send `progress` with `status:"review"` and `agents:[]` on that piece. Verify the new comparison on the next poll. The user approves each garment before the whole outfit. A legacy `done` request for a fit opens review. Use `done` only for Assembly.

Report the active roster on handoffs and confirmed milestones. When waiting, send an empty roster with `wait.for` and `wait.action`. The card names the dependency and next step. A full poll returns `schedule` with blockers and binding readiness. After two minutes without a report it shows **No recent update** for an active fit without an editor job. The poll exposes `activity` separately from the saved `status`. A stale report never resets the work or triggers another job.

For a comparison during fitting, call `humanoit_wizard_publish` with `wizardId`, `revision`, the branch `nodeId`, `slot:"fit-preview"` and `capture:{}`. The editor uses the approved front and left Preview assets listed in the branch’s `referenceViews`. Head uses the bald face pair and temporarily hides the groom. Hair uses the styled pair. Body uses the fitted base. Clothing and each of its pieces use the dressed pair. Read `outputs["fit-preview"]` with `humanoit_wizard_image`. The preview leaves the current work and approval state intact. The source photos guide fine details.

On review, the editor captures the current character from the front and left. It pairs these captures with the matching approved references in one image, available in `outputs["review-sheet"]`. This slot is reserved for local captures. It requires no provider calls. A failed capture leaves the fit open. The artist can zoom the comparison and approve or reject it. Older completed passes have a **Compare current fit** action. Check the active project before using it.

A rejection leaves the branch ready with `decision` set to `rejected`. Read the existing feedback and messages, revise that fit and submit it again. The other approvals, project, scans and previews stay available. **Request changes** on an approved branch also reopens that fit. Final fitting waits for all four user approvals.

### Review project clothing

The bundled server provides [clothing construction and review](../skills/humanoit-clothing/SKILL.md) at `humanoit://clothing` and [photographic material review](../skills/humanoit-clothing/references/materials.md) at `humanoit://clothing-materials`. Follow the [project examples](../skills/humanoit-wizard/SKILL.md#project-garments) for a custom piece. The project retains its patterns, overrides and embedded maps. Keep private files outside distribution.

1. Record what makes the piece recognizable, then send `apparelBrief` with the current visible layer IDs, maker, defining features and weakest feature. Publish a matched `fit-preview`. Poll for `nextStep` and open defects.
2. Capture each feature at native resolution and make a separate material light sweep. For sewn and surface-bound clothing include front and left Dynamic evidence. Only sewn pieces need a drape bake. Pass the wizard target to the tools and inspect the published images via `humanoit_wizard_image`.
3. The independent critic sees the approved references and fitted images before the maker's notes. Record visible misses as REWORK and missing checks as UNVERIFIED with `apparelVerdict`. Correct and repeat the checks. The critic, maker and lead each record PASS in that order. The lead personally checks every corrected crop and closes all open defects on this version. The editor checks for current evidence. People still judge likeness.
4. Repeat for the complete outfit after the user decides each piece. A draft accepted as shown carries its exceptions into the outfit. Saving and reopening checks persistence only.

### Fit a wizard head

Open the wizard and read `humanoit://wizard`, `humanoit://fitting`, `humanoit://face` and `humanoit://tripo`. These guides travel with the editor's local MCP server. The companion also includes `humanoit://first-pass`, `humanoit://portrait` and `humanoit://smoothing`.

When 3D scans are on, approving ten views starts a paid detailed head scan if a paired assistant has control, captures and project files. It sends the approved bald front and profile. Opening, reloading, reconnecting and polling never start a scan. Inspect `nodes.head.nextStep`, `job`, `summary` and `scanFile` before acting. To resume an interrupted download, send the same `scan` event for Head and the same views. The local receipt identifies the existing task and its provider, also after the user selects a different provider. Leave completed scans in place.

With a stable, unrigged character, pass `wizardId` and the Projects filename to `humanoit_head_overview`. This posts the mesh preview to Head. Mark seven pixels on the frontal image and run `humanoit_fit_head` with `guardMotion` and `refine` enabled. Inspect the fixed sample distances, regional regressions and 101 blink samples plus the other expressions. Apply only a reviewed fit with a valid token. Use `retainHead` with a reason if the measured original is better. Use `fitPortrait` for appearance on the accepted shape. Verify the neck join and expressions on the assembled character. Publish supporting captures in `triptych`, `eyes` and `lips` before completing Head. The [wizard guide](../skills/humanoit-wizard/SKILL.md#lead-with-head-after-approval) covers the sequence and photo-only alternative. For a complete bald scan request `intensive:true`. Inspect crown, back, masked volume and triangle centers. Check `posture` controls and register the matched pair with `headFrame`. Use `fitPortrait` stage `lip-shape` for form separately from `lips` for color. Require independent critic then lead `headVerdict` PASS on the same Head preview before requesting review. Follow `humanoit://wizard` for the exact fields.

### Refine facial skin after fitting

For a small remaining shape error, use [the dense mask workflow](../skills/humanoit-face/SKILL.md#refine-facial-skin-with-a-dense-mask) in `humanoit://face`. After the editable fit, preview a soft selection on the current head with `humanoit_head_mask`. Check `front`, `left` and `right`, then use `under` for the chin and jaw fold. Call `humanoit_fit_dense_head` with the latest `maskId` and either a fresh scan overview and marks or a [staged per-vertex displacement field](../skills/humanoit-fitting/references/first-pass.md#stage-a-dense-field-through-mcp). Review motion, contact and any scan regressions. Apply a safe improvement once with `humanoit_apply_head_fit`. This bakes geometry into the character. Calibrate view, exposure, lighting, subsurface scattering and roughness separately before adjusting lip color, skin pigment or facial hair.

For [a combined geometry and normal-map study](../skills/humanoit-fitting/references/first-pass.md#fit-geometry-and-scan-detail-in-one-command), use the local `scripts/precision/fit-scan-detail.mjs` command. It writes a private copy. The wizard and paired dense fit leave map baking and UV conversion to the checkout. Use the optional `--scatter` setting to test diffuse relief. With the normal attached, query `mapFace` via `humanoit_list_controls` for `appearance.mapFaceStrength`, `appearance.mapFaceDetail` and `appearance.mapFaceScatter`. Compare the same head under fixed lights before changing pigment. For Petite Web use [the verified UV conversion](../skills/humanoit-fitting/references/first-pass.md#verify-the-original-and-petite-web-uv-layouts).

With a [Face chroma layer](face-chroma.md) attached, query `appearance.mapFaceChromaStrength` to adjust skin and lip color from 0 to 100%. The layer works independently of normal maps and the texture override switch. Use **Style → Textures → Face chroma · 1001** to attach or remove the data PNG.

### Smooth a spot on the face

Use `humanoit_capture` with `{"focus":"mouth"}` for a close view of the lips and surrounding skin. Choose exposed skin. Divide the horizontal distance from the left by the image width and the vertical distance from the top by the image height. For example, preview a point 25% across and 52% down with `humanoit_smooth_face`.

```json
{"point":{"focus":"mouth","x":0.25,"y":0.52},"radiusMm":12,"strength":40,"passes":1,"preview":true}
```

The preview returns the welded `vertex`, number of vertices moved (`count`), largest displacement in millimetres (`peakMm`) and `applied:false`. Repeat the call with `preview:false` and the returned vertex ID in `expectedVertex` to commit only if the same vertex is still under the point. Capture again to check the result. A missed, protected or changed point is rejected. A brush with nothing to change returns zero movement and leaves Undo untouched.

- Match the capture's `focus` (`head` by default, `mouth` or `eyes`), `side`, `angle`, `width` and `height` inside `point`. For one eye, use the same `left` or `right` side as the capture. Supported angles are `front`, `threeQuarter`, `45`, `left` and `right`. For the 1536 × 512 triptych above, resolve each tile separately. For example `{"point":{"angle":"threeQuarter","width":512,"height":512,"x":0.4,"y":0.6},"preview":true}` uses the middle tile.
- Use `radiusMm` from 2 to 40, `strength` from 1 to 100 percent and `passes` from 1 to 32. The defaults are 12, 40 and 1. Set `mirror:true` to include the opposite side. The default `mode` is `smooth`. Use `restore` to reduce earlier local brush edits while keeping regional sliders and paint.
- A known editable `vertex` ID can replace `point` and `expectedVertex`. This only needs editor control. One applied call creates one undo checkpoint, even with multiple passes or mirroring. The brush does not save the project.

## Optional Stripe donations

**Buy us coffee** sits at the right end of the editor toolbar. Opening it reads `GET /coffee/config`. Only **Continue to Stripe** posts a tier ID to `/coffee/checkout`. The [web server](../deploy/coffee.mjs) sets the USD amount and tags the session and payment with `app=humanoit`, `kind=coffee` and the tier. Stripe opens in a separate tab. The return page shows the launcher so the original project keeps its workspace lock. A donation unlocks nothing.

The **Donate a custom amount** link and GitHub button open [a standalone form](https://humanoit.dev/donate). It accepts one-time USD amounts from $0.50 to $999,999.99 with up to two decimal places. The server validates the amount, creates a Humanoit-branded Stripe Checkout Session and redirects to Stripe. The shared account’s business name can still appear on receipts.

Set `STRIPE_SECRET_KEY` only on the web server at runtime. Use a [restricted Stripe key](https://docs.stripe.com/keys) with Checkout Sessions write access. No separate product catalog is needed. For a local sandbox, supply a test key to the server process. Keep the key out of Vite client variables, builds and Companion. Without a key, checkout stays disabled. A static file host needs the same server routes to accept donations.

The default return origin is `https://humanoit.dev`. For another host, set `HUMANOIT_SITE_ORIGIN` to the exact HTTPS origin without a trailing slash. Loopback previews also accept their own local origin.

Payment reporting is optional and off by default. To enable it after hosting, configure a [Stripe webhook](https://docs.stripe.com/webhooks) at `/coffee/webhook` for `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Set its `STRIPE_WEBHOOK_SECRET` and a Humanoit `POSTHOG_PROJECT_TOKEN` on the web server. Only signed, paid Humanoit sessions with a matching tier and amount send a `coffee_payment_completed` event to US PostHog. It contains the tier, amount in cents, currency and a random checkout ID. The browser return marker never counts as payment.

## Build and release checks

- Run `npm run licenses:check`, `node --test tests/platform/*.test.mjs` and `npm run build:web`. Run `npm run test:web` with Chrome and the local pack installed. The test starts its own static server, companion and MCP client, uses temporary browser-private directories in place of native pickers, exercises save conflicts and Undo, and checks the host received no private requests.
- For the official site follow the [Railway release instructions](companion.md#railway-releases). For a self-hosted deployment rehearsal, run `docker build -f deploy/Dockerfile.web -t humanoit-web .` after building the web output. The image contains the static files and [Node file server](../deploy/web.mjs). It listens on PORT, defaulting to 8080 in the container. Place it behind HTTPS on a dedicated origin. Serve no untrusted content or third-party scripts there. Alternative static hosts must serve the root worker and WASM with correct MIME types, revalidate HTML and the worker, and reserve the same origin for this editor.
- Before release, review the source and built asset inventory, test native folder grants, revocation, service worker updates, and HTTPS-to-loopback pairing on supported browsers. Complete the [companion release checks](companion.md#public-release-work) and confirm the permitted acquisition path for each licensed input. Keep native processing separate from the MCP command channel.
