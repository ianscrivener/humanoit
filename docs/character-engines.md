# Supporting a second full character engine in Humanoit

**Decision — keep [PR #150](https://github.com/azakhary/humanoit/pull/150) open and defer the engine merge.** This is a design proposal for contributors and maintainers. It describes what we need to establish before we take on another full character engine. It sets no delivery date. Work can resume in small pieces, either from the contributor or from us.

The appeal of GNM is concrete. Someone can start with a new character, fit a face to photos, dress and animate the character and export a game asset. The proposal uses [Google GNM Body](https://huggingface.co/google/gnm-v4), which combines the face, hands and body in one mesh. A GNM character has its own geometry and rig. Swapping the head of an existing Humanoit character, converting an entire project and transferring a performance are three separate problems. None is required to add a new character type.

**The first milestone is a change we can ship with GNM absent.** Move one existing tool behind a common character interface, prove that it behaves the same on Humanoit and exercise it on a synthetic body with different vertex and joint orders. Foot contact is a useful first tool because it crosses the editor, solver, animation and save code.

## What to keep from the PR

These observations refer to [revision 285976b](https://github.com/kangig94/humanoit/tree/285976bde881c7ed7f43393cf6bb69b3fb923edd). The paths below that refer to GNM are in that revision. Humanoit is the name used here for our existing full character engine. The historical key `epic` still appears in project files and code. Keep that key readable. Momentum is also an existing engine, with a smaller set of tools.

- The [registration and body guide](https://github.com/kangig94/humanoit/blob/285976bde881c7ed7f43393cf6bb69b3fb923edd/docs/bodies.md) separates lightweight metadata from model loading. Preserve that separation so opening a project or listing engines doesn't load another engine's weights.
- The [body contract](https://github.com/kangig94/humanoit/blob/285976bde881c7ed7f43393cf6bb69b3fb923edd/src/app/body-contract.js) and [tests](https://github.com/kangig94/humanoit/blob/285976bde881c7ed7f43393cf6bb69b3fb923edd/tests/app/bodies.test.mjs) check what installed bodies provide. Drawing and dressing a body using only the listed fields is a particularly useful test. Extend that idea to hands, feet, workers and exports.
- The contributor built separate toes and joints for a model whose original feet end in a single block, adapted grip and garment fitting, separated motion workers from panels and implemented local package conversion. Keep that engine-specific knowledge in the GNM implementation.
- The first two commits isolate the sparse facial-hair GLB fix and the reference framing and blend label fixes. Review and land those independently of the engine decision. There is no need to resubmit them.

## Where the interface still depends on one body

The reviewed diff spans 365 files. The lasting cost comes from how many places a future feature author would need to understand, even when changing one tool.

| Current assumption in the PR | How it can fail | Where the knowledge should live |
| --- | --- | --- |
| `place(id)` accepts a vertex number from the original mesh. | A change of topology can move a measurement or a sculpt handle to the wrong part of the body. | Each adapter resolves named anatomical landmarks and surface patches against its own mesh revision. |
| The head archive has fixed slots. GNM fills unused slots with distant points. The face contract expects 263 channels in a particular order. | A new bounds calculation could include padding. An expression tool could read the wrong channel. | Keep any compatibility buffers private to the adapter. Expose valid surfaces, named channels and their supported ranges. |
| Garment measurements include numbered entries such as 4 for waist and 7 for hips. | A solver can produce a plausible fit using the wrong circumference. | Define measurement names, units, pose and sampling location. Translate old indices once at the boundary. |
| `hasFigure` enables groups of tools. The UI also checks `engine === 'epic'` directly. | A body with feet may lack pressure calibration. A body with a face may lack an animated facial rig. | Ask about the specific operation and its prerequisites. |
| Shared project code interprets numeric control IDs, named targets and solver array lengths. | An unfamiliar file can open as a plausible character with edits silently dropped. | Let each engine validate, read, migrate and write its own state. Reject unrecognized formats before editing. |

The existing contract is useful as a test inventory. Its rows are read by tests. Many checks establish that a function or object exists. We also need to test what each operation does. For example, a pressure array of the right length can still refer to the wrong foot.

## One editor, one contract, separate implementations

The editor owns projects, undo, autosave, cameras, the reference board, panel layout and user actions. A character engine owns its solver, rig, topology, controls, private state and conversions. Shared tools should depend only on the operations they use.

The following is an illustrative interface. The names can change. The separation of responsibilities is the important part.

```ts
interface CharacterEngine {
  id: string
  inspect(header: ProjectHeader): Compatibility
  requirements(operation: Operation): PackageRequirement[]
  create(input: NewCharacter, signal: AbortSignal): Promise<CharacterSession>
  open(input: EngineState, signal: AbortSignal): Promise<CharacterSession>
}

interface CharacterSession {
  support(operation: Operation): Support
  controls(area: Area): readonly ControlDescription[]
  evaluate(input: PoseAndShape): Frame
  snapshot(): EngineState
  dispose(): void

  anatomy?: Anatomy
  contact?: ContactSolver
  face?: FaceTools
  wardrobe?: GarmentFitter
  motion?: MotionSolver
  exports?: CharacterExporter
}
```

1. **Register all engines the same way.** Wrap the existing Humanoit implementation first. Register Momentum through the same entry point with only the operations it supports. Keep the current solver and saved IDs intact. GNM should be another registration. Removing its registration should leave existing projects, builds and tests functional.
2. **Describe each operation.** Return available, requires package, unsupported or incompatible with this project, with a reason and an action where appropriate. Use the same answer for menus, keyboard actions, imports, automation and workers. A disabled button alone cannot protect a project.
3. **Specify the data.** Document the rest pose, handedness, axes, units, left and right from the character's perspective, rotation order and world versus local transforms. Normalize these at the boundary. Name each surface and revision. Keep mesh-specific vertex indices inside that surface. Define how long a returned frame stays valid and which arrays are borrowed. Snapshot data before retaining it for undo or sending it to another thread.
4. **Separate stable concepts from solver parameters.** A control describes an ID, label, group, unit, limits, default, reset behavior and whether it is editable or measured. Height in centimetres can be shared. An identity coefficient belongs to its engine. Two sliders with the same label need not have the same meaning or range.
5. **Isolate each session.** Scope caches, pending requests, model buffers and worker results to a project and revision. Include engine, model, mapping and solver versions in derived data and bake keys. Ignore late results from a closed or replaced session. A panel text change should leave a valid motion bake usable.

### What a user should see

Choose the engine in **New character**. Keep Humanoit as the default. Offer GNM as an optional experimental choice once it passes the checks below. Show required downloads, important limitations and export choices before creation. Existing projects always select their recorded engine.

The reviewed switch already creates a fresh project and parks the previous one with its own undo history. Label the action **New character with another engine** and tell the user to return through the project tabs. The current dialog suggests Undo, which belongs to the new project. On cancellation or load failure, preserve the original tab, draft, selection, history and saved file.

Keep familiar tools in the same panels. Show the controls the engine describes, with additional specialist controls grouped separately. Filter presets by compatibility and check again on import. Explain a mismatch before changing the character. If we later add transfer, create a copy, list what can be transferred and report any losses. A photo refit can estimate a new identity but cannot guarantee the same face.

## Worked example — a foot pressing into a soft target

Start with the interaction the artist sees. One foot approaches a target, the heel takes the load, weight moves to the ball and toes, then the foot lifts. The right and left feet can be doing different things. The visible contact, the pressure overlay and the motion bake must agree about which part of the foot is carrying weight.

The PR already routes `footContact` through `src/gnm/index.js` into the shared extremity code. `src/extremities/foot-rig.js` handles both grounding and replay of contact at an existing root height. `src/extremities/foot-contact.js` can use the adapter's `digitBody`. This is promising evidence for sole deformation. It doesn't establish that interaction with a separate deformable target works. Test that interaction independently of standing on a flat floor.

| Owner | Responsibility |
| --- | --- |
| Engine adapter | Identify left and right heel, ball and individual toe pads. Supply posed surface samples, normals, rest areas and bindings to the engine's skin. Reject a binding for another topology. |
| Shared contact tool | Describe the support surface, velocity, time step and load history in agreed units. Resolve contact once per step. Distinguish a prescribed load from a measured force or a relative pressure overlay. |
| Foot and target solvers | Apply each side's response to the same contact sample. Define who moves the root and who deforms the surface so compression or grounding cannot be applied twice. |
| Preview, playback and export | Consume the same evaluated contact state. State explicitly which deformations survive each export format. Clear history on a seek or a change of character. |

Test an unloaded foot, heel strike, forefoot roll, toe lift, sustained load, release and a second step. Mirror the test and vary the foot size. Compare the contact location, penetration depth, pressure distribution, compression and recovery over time. Check that the airborne side has no residual pressure. Scrub backward, bake, reload and repeat. Use the current Humanoit result as the regression baseline for Humanoit. For a different mesh, agree on physical and visual tolerances before reviewing results. Exact vertex equality across engines would be meaningless.

Separate basic pad loading from the optional Footsie 2 study. The [GNM implementation notes](https://github.com/kangig94/humanoit/blob/285976bde881c7ed7f43393cf6bb69b3fb923edd/docs/gnm.md) describe a separate fit for that study. An absent or stale fit should disable only the affected operation and explain what is missing. An available foot panel alone proves little about the quality of the fit.

## File compatibility is a release requirement

Keep one `.humanoit` container. The shared part owns project metadata, scene, camera, references and attachment manifests. Record the engine ID, engine state schema, model revision and topology or binding revision. Let each engine own its editable identity, solver parameters, sculpt offsets and rig-specific data. A shared library can list assets from multiple engines if each entry declares what can consume it. A brush stroke tied to a triangle needs a stronger compatibility check than a reference photo.

### A failure to reproduce before changing the format

1. With the PR code, create `stateFor(undefined, 'gnm')`, set `targets` to `{height: 182, 'i:face_003': 1.5}` and serialize it with `bundle`.
2. Load those bytes with `readProject` in the PR. Both targets survive and the engine is `gnm`.
3. Load the same bytes with the [pre-GNM reader at 2337082](https://github.com/azakhary/humanoit/blob/23370822cdb78d5ee7e8f7b7cecf8851dcdbde77/src/app/storage.js#L141-L145). It chooses `epic`, accepts the neutral preset and returns empty targets. Saving that result could overwrite the original edits.

We reproduced this with a synthetic project. Changing only the project version to 4 still allowed the old reader to open it. In a second probe, a distinct preset ID, `gnm-neutral`, made that reader reject the file. That is a candidate safeguard for older builds. Verify every GNM starter and import path before relying on it. Older face readers also need a separate guard. A neutral face with a recognized preset can pass an older parser that ignores the engine field.

### Reader and writer rules

For every new engine, write a distinct, engine-specific project preset ID for **every** starter, including neutral, imports and resaves. Keep it outside the old built-in IDs, legacy aliases and the `ue:` namespace. Map it back inside the engine on read. The reader at `2337082` falls back to neutral for a missing or empty ID and ignores the project version. For standalone faces, use a new face document version (for example, 2). That reader requires version 1 and can accept a neutral head even with a foreign engine tag. Test the actual output against both old checks before shipping. These safeguards cannot protect files already written with ambiguous IDs.

- Distinguish a recognized legacy file with no engine tag from a file with an explicit unknown engine. Preserve the original legacy mapping only for the former. The PR's `bodyOf` still defaults an unrecognized engine to `epic`.
- Check the header, compatibility and package availability before changing the active document, creating a recovery entry or enabling Save. An unsupported file should say which engine or editor version it needs and leave the original bytes intact.
- Test old and new readers in both directions. Include project tabs, recent files, autosave recovery, face presets, `.face.json`, project face import, clipboard or automation paths where available. A modern reader guard alone cannot protect an already installed older editor.
- Migrate a copy when conversion is necessary. Verify it can reopen before offering to replace anything. Never discard an unsupported sculpt layer, attachment or rig silently.

In a read-only comparison, the existing reader and the proposed merge produced identical loaded project data for 109 existing saves and four starter configurations. That covers deserialization. It leaves rendering, deformation, real package loading and downstream exports to be checked. Keep private projects out of public fixtures.

## What support costs after the merge

Every shared change needs an answer for each engine. A revised landmark can invalidate clothing fits or hair roots. A new solver revision can invalidate motion caches. Updating the web reader without testing older Companion installations can make a file unusable. The way to contain this cost is to make each feature's dependencies explicit and keep a small repeatable test for each one.

| Area | Evidence needed before advertising support |
| --- | --- |
| Body and face editing | Open existing starters and edited characters. Compare measurements, silhouette, pinned controls, reset and undo at matched views. Keep native body blending, muscle definition, custom mesh and conform tools available on Humanoit. GNM currently omits them. |
| Eyes, mouth and hair | Test blinks, gaze, jaw movement, teeth, tongue, lashes, brows and hair roots at rest and in motion. Exercise saved strokes and expression edits after reopening. |
| Hands, feet and tissue | Test grip, finger contact, joint bends, nail placement, pressure, recovery and extreme shapes. Check the numerical result and the rendered surface. |
| Clothing and motion | Check fit at rest, movement, collisions, contact and live versus baked playback. Test worker serialization and cache invalidation. Include a real cloth bake where the service is available. |
| Export | Reimport both an animated rig and a game GLB in a target application. The proposed GNM rig carries a clip with a fixed facial expression. Its game GLB carries 52 bones and 51 facial shapes without a clip. Show that distinction before export. |
| Performance and isolation | Compare startup with GNM absent, slider response, frame time, bake time and memory after repeated project switches. Ensure a failed install or worker cannot interrupt another project. |

Run public tests with synthetic fixtures, including a body with reordered joints and a missing operation. Run private checks with authorized packages for the original hosted profile, the rebuilt Humanoit profile, Momentum and GNM. Record the tested revisions, platform, skipped cases and any known differences. The contributor's web exercise used a stand-in for the normal startup files. Repeat the journey on the actual web build with Companion, regular local development and the local backend. Include cancellation, retry, corrupt or missing packages and an offline reopen after successful installation.

Follow the [package rules](../AGENTS.md#add-external-assets-through-companion) and [release review](packages.md#release-review). Review the provenance of the replacement foot mesh, generated previews, fitted data and notices individually. Keep restricted or unclear inputs and derivatives out of Git, the web build and the Companion installer. Only enable a download after verifying the publisher's terms and the user's choice. Run the package audits on source and built artifacts and check license notices when they change.

## Suggested sequence for contributions

1. **Preserve the independent fixes.** Review the first two commits separately. Keep the engine work open.
2. **Protect the reader.** Add synthetic cross-version project and face tests, including the failure above. Establish a safe rejection path for old builds and a useful error in new ones.
3. **Prove the interface on Humanoit.** Submit a small change for one operation such as foot contact. Include the existing result, a synthetic second body and an explicit unsupported case. Leave the GNM download and UI out of this change.
4. **Move shared tools over in manageable groups.** Cover controls and presets, anatomy, portrait and hair, clothing, motion workers and exports. Preserve existing saves and Momentum behavior at each step. Keep any legacy layout translation inside an adapter.
5. **Enable GNM explicitly for testing.** Register the adapter, review package contents, run the compatibility checks and document unavailable features. Keep GNM optional. Removing it must leave other projects usable and GNM files safe to reopen later.

The most useful next contribution is a small, reviewable example of the interface working across two different meshes. The contributor is welcome to continue here. We can also pick this up later. There is no expectation that one person complete the entire migration.
