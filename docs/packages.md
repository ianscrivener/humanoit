# Humanoit packages

## Browser preview

The local web editor opens Petite without the Companion installer or package setup. The first load requests a manifest and about 83 MB of character files. Reopening checks the manifest and reuses verified browser cache entries. Clearing site data or switching origins requires another download. The [content library](#humanoit-content-library), landmark models and anatomy load when used.

To make this directory, run `npm run setup:local`. See [local setup](local-setup.md). Or set `HUMANOIT_PREVIEW_HOME` in `.env.local` to a private directory outside the checkout. An explicit `HUMANOIT_HOME` takes precedence. The directory must contain `PrivateAssets/CharacterRuntime`, `PrivateAssets/Materials` and `PrivateAssets/Library`. To stage the optional tools from verified local packages, run `node scripts/character-runtime/stage-features.mjs <packages-directory> <preview-home>`. It also stages `lower-leg.bin` when present. To stage only this atlas, append `lowerLeg` to the command. A missing leg atlas does not block staging the other tools; a corrupt file fails verification. Restart the preview after changing the character data.

**Feet → Calf** requests the processed atlas from `library/<sha256>` on first use, not at startup. The full `test:web` inventory check expects all staged objects. If the browser library is unavailable, **Settings → Integrations → Packages → Lower leg anatomy → Set up with Companion** lets you review and download just this package. A connected, compatible Companion can supply a verified local copy. No pairing or installation happens when opening Calf. Without either source you can use procedural sections and choose **Retry atlas** after repairing the package.

Run `npm run dev` or run `npm run build:web` followed by `npm run preview:web`. Use `npm run test:web` after building. The local server provides the private files separately. The static build alone cannot serve a character. A release needs approved sources for the character manifest, objects, worker inputs and library objects. Keep private preview files out of release artifacts.

### Petite facial origin and surface

The face rig and regional fitting solver use the head vertices of Petite’s fitted body bind. The local server converts older verified previews in memory before it creates the browser manifest. To persist the smaller profile, choose a new directory under the private review folder and run

```sh
node scripts/character-runtime/upgrade-petite.mjs "$SOURCE_PREVIEW" "$HOME/Humanoit/PrivateAssets/Review/petite-preview"
```

Set `HUMANOIT_PREVIEW_HOME` in `.env.local` to the new directory. The converter leaves the source and saved projects untouched. It removes the two stored head surfaces from `face.student`, keeps the detached parts and rig channels, and writes the rig frame and neck calibration to `model.json`. The calibration uses the earlier rig as a reference. Character data and migration records remain private and subject to the existing [notices](../LICENSES.md).

The preview builds the mesh from Petite’s fitted vertex positions. Six counts describe the corner, edge and center samples in the head and body. Humanoit finds the quads, orders each ring from its lowest corner and checks for a closed, connected surface. This first subdivision matches the previous template with a different face order. The [full upgrade](#upgrade-the-full-private-preview) resolves the material seams on this subdivision and then reconnects the fitted mesh.

The converter removes the exported triangle array from the calibration. The preview accepts no triangle list or traversal table as a geometry input. It generates the texture layout from the rebuilt surface. Separate private migration records can still contain older layouts for importing projects. Old paint follows welded corners, and standalone body DNA uses adjacent polygons to match the incoming vertex numbers. Facial hair strokes keep their spatial positions, although individual procedural hairs can move when triangle order changes.

For a private comparison of small pivot changes, append `--rig-variation` to the conversion command and use a fresh destination. The converter shifts selected paired limb and finger pivots by at most 0.01 mm and selected facial leaf pivots by at most 0.002 mm. Each pair receives one fixed offset along its bone directions. The preview contains no per-frame randomness. This option retains the existing rig’s provenance, hierarchy, weights, motion response and notices. It cannot be applied twice to the same rig. To switch back, select the original preview directory.

For a hosted release, update the character manifest and web client together. The browser also recognizes the original hosted revision `72b4b9ad` and keeps its face, triangle order and material chart together. Projects saved against that revision can reopen without a profile conversion. Its exports still use the original package notices. Other revisions require the converted profile. The local conversion runs only on the Node server. Check older fitted and imported characters against the original preview before release because their coordinates can shift slightly.

### Saving and compatibility

The browser builds animation rigs from the saved neutral identity. A new joints-only rig needs no generated files. A rig with expressions stores the fitted shapes with the project. Existing version 1 rigs retain their original attachments. Keep an original project copy when moving between editor versions.

Browser face exports can use the editable `.face.json` format. The fitted preview generates six-part OBJ templates with the current mesh and UVs. Cells split across UV islands export as two triangles. The full upgrade generates the masks and samples for custom fitting and template conforming. Private migration records add binary face output and support imports with the earlier vertex order. A calibrated profile supplies the Athletic blend and Muscle definition controls. Connecting Companion alone does not add these resources to the browser build.

The [v1.1 file inventory](#file-inventory) checks the older Companion pack. The browser preview generates skin relief when local detail maps are absent and reads Athletic from a calibrated character profile. You can start a new Petite project without the legacy Momentum maps. Running `npm run projects:migrate` converts existing files only. It cannot fetch missing optional maps or create the preview directory from a v1.1 install.

### Release configuration

The packaged browser server uses two approved version 1 manifests supplied as JSON. Keep `HUMANOIT_CHARACTER_MANIFEST` and its objects available for existing tabs, their workers and local setup at `/character/`. Set `HUMANOIT_FITTED_CHARACTER_MANIFEST` for the current web editor at `/character/fitted/`. Both the editor and its workers use that prefix. If the fitted variable is absent, the editor falls back to the original profile. Without the original variable both routes return 404.

Each file must be available at `character/<sha256>` in the configured object store. The server resolves the three named worker inputs from the corresponding manifest. Library files including face matching, pose matching and anatomy use `library/<sha256>`. The build never uploads these objects. Preview files and paths must stay private.

To verify a rebuilt Petite release, run `node scripts/qa/petite-export.mjs http://127.0.0.1:5848` against the running preview and `node scripts/qa/petite-export.mjs https://humanoit.dev` after deployment. Compare the reported character revisions. The check saves a new Petite in temporary browser storage and exports the default rigged GLB. It cancels and fails on an agreement prompt. A new project on the original hosted revision still triggers that prompt even with the latest editor code.

## Local beard fitting

The [photo fit script](../skills/humanoit-hair/references/beard.md) reuses the verified **Face landmarks** package. Supply a private binary mask or an authorized local detector checkpoint. Companion ships the MCP guide. Python, detector libraries, weights and fit output stay on the operator’s machine. No detector download is offered in the editor.

## Companion character packs

The following setup and conversion notes apply to editions using the older character pack. For those editions, connect [Companion](companion.md#first-use), open **Settings → Integrations → Packages → Set up editor files**, review the terms and choose **Download**.

Cancel stops the current job. Download again to reuse verified files. Setup checks every required file before reporting completion. Reopen a running workspace to refresh its workers. The [portrait hair generator](companion.md#optional-models-and-solvers) has its own **Download** action because its inputs restrict use to internal noncommercial research. Editing existing strands does not require it.

If **Companion update required** appears while installing **Face model** or **Rig and fitting**, choose **Copy update command**. Press Ctrl+C in the terminal running Companion, paste the new command into Terminal or PowerShell and press Enter. Leave it running, choose **Check again** in the editor and reconnect if prompted. Choose **Download** to resume from the verified cache. The restart command from the previous terminal starts the previous release.

Companion resolves tied eyelash coordinates by vertex ID, rounds accumulated bind rotations to nine decimal places and verifies the entire uncompressed face model before compressing it with the same library on all systems. The original, verified face archive still opens. Rig and DNA conversion use the same fixed order for floating-point projections. Publisher inputs retain their original SHA-256 checks.

Humanoit generates the standing Idle animation locally. Retargeting uses the current character rig. The editor includes the eye controls, material slots and quality profiles.

If a local compressor produces different bytes for a new rig or DNA archive, Companion tries the bundled encoder before checking the original digest again. Existing installations are unchanged. If setup still fails, include the exact error, file name and any SHA-256 or Python exit code in a report. Keep local paths and project files private.

The editor includes 12 eye preset illustrations, 15 makeup previews, six eyelash previews and the bite diagram. It generates the sculpt handles, lash color picker, iris patterns, sclera, tear film and default lip relief locally. Humanoit also generates the foundation and concealer, eight eye looks, four blush shapes, three lipstick shapes and six eyelash coverage maps on the device. The local iris picker uses the existing color coordinates. Saved eyes can show a slight change in shade. The head model still supplies eyelash geometry. Older cached texture files can stay in place.

Humanoit generates both tooth arches, gums and enamel colors locally for the viewport and mesh exports. In the standard Companion workflow, the shared face package supplies the jaw attachments, tongue and throat. Native DNA export retains the fixed mouth topology required by that format. No separate tooth variants, inspection solver, dental material or enamel maps are needed.

The private Petite preview with generated dental supports uses 3,287 samples from the procedural crowns and gums, plus 959 samples for the tongue and throat. Six gum samples carry jaw motion. The preview retains the existing jaw bones and motion calibration. It reads the previous jaw frames, template layouts and sculpt correspondence from private migration records only when opening older data. The generated template has 8,344 triangles. HFIT v2 stores this dental layout.

For a private Petite profile with generated dental supports, run `node scripts/character-runtime/upgrade-petite.mjs ~/Humanoit/PrivateAssets/Review/dental ~/Humanoit/PrivateAssets/Review/eyes --eye-refresh` with the actual source path and a fresh destination under `~/Humanoit/PrivateAssets/Review`. This refits each 770-point globe, adjusts the lash guides and smooths selected facial weights once. HFIT v3 includes the fitted eyes. Keep the private `ProjectMigration` directory with this profile to open older attachments and eye templates. The original control rig, lash layouts and source weighting still contribute to the result. Keep the converted files out of Git, the web build and Companion.

For the next private preview run `node scripts/character-runtime/upgrade-petite.mjs ~/Humanoit/PrivateAssets/Review/eyes ~/Humanoit/PrivateAssets/Review/face --facial-refit`. Use the output of the eye refresh as input and choose a fresh destination. The conversion refits skin weights, lash bindings and expression gains once. It keeps rigid regions attached to a single joint. The resulting profile still uses the source rig hierarchy, expression and corrective mappings, skin influences and lash correspondences during normal editing. Keep this profile private with the same migration records and export notices.

To refit the private sculpt regions, run `node scripts/character-runtime/upgrade-petite.mjs ~/Humanoit/PrivateAssets/Review/face ~/Humanoit/PrivateAssets/Review/sculpt --sculpt-refit` with the facial refit as input and a fresh review directory. Keep the copied migration records with the result. Earlier profiles still open without conversion.

At the sculpt stage the editor reconstructs dominant region weights from the remaining share at each point and computes mirror pairs from the fitted quad surface. It derives lash strip order and eyelid assignments from the ribbon geometry. The conversion also fits pupil movement to the current cornea and omits corrective rules whose external neck inputs are always zero. Stop here only for comparison. The full upgrade also refits region membership, falloff, the neck mask, rig and lash attachments.

### Upgrade the full private preview

Use the following command with an existing private profile and a new destination. It detects completed stages and runs the remaining conversions in order. Both early point-based previews and previews that have completed the sculpt refit are supported.

```sh
DEST="$HOME/Humanoit/PrivateAssets/Review/petite-fitted"
node scripts/character-runtime/upgrade-petite.mjs "$SOURCE_PREVIEW" "$DEST" --complete
HUMANOIT_HOME="$DEST" npm run dev
```

The conversion fits facial motion to a new hierarchy, adds pose and expression drivers, and samples the fitted surface for editing, neck blending, measurements and lash attachments. It adjusts the shape and motion predictors in the fitted frame. The artist’s bind mesh and the public control names stay fixed.

The hierarchy conversion verifies the anatomical rules and removes the packed parent table. The subsequent `--structure` step moves leaf helpers to their limb segments. Animation, scan fitting and export evaluate the new hierarchy while preserving the control frames used by old poses.

The same step projects mirror strokes onto the reflected surface, fits eyelash roots along each lid and recalibrates scan landmarks, contours and template samples. Existing sculpt pins and guide addresses stay valid. Older previews continue to load their previous representation.

The `--fitted-mesh` step unifies the fitting and display meshes. It runs automatically with `--complete`. A preview that already finished `--structure` can also run this step on its own with a fresh destination. The converter checks the material layout, mouth lining and every welded corner. Existing previews keep their original version until upgraded.

The editor, measurement workers, scan fitter, mirror brush and OBJ exporter use the same fitted surface. The editor pairs adjacent triangles into new quads and can turn a diagonal when the fitted surface and UV chart allow it. It preserves measurement anchors, scan curves, the lip contact region and the area used by the facial smoothing brush. The new surface keeps the same point addresses. Previous OBJ revisions, paint and saved projects remain readable.

The final `--rebuild-controls` step runs automatically with `--complete` or on its own after `--fitted-mesh`. The editor locates face handles and landmarks within the fitted head regions. It resolves measured scan locations on the surface and traces contours along quad edges. The four fitting workflows now generate their stages, six masks and template samples without the old `passes` or `samples` files. Reopening a project keeps its saved fit. Running a new scan fit can place points slightly differently.

If the optional binary face writer is installed, the converter measures its response to deformations. The version 3 record stores these measurements. The writer reconstructs the lower detail surface and normals on first use. Earlier calibration still informs the result. Local corrections at changed edges preserve finger and toe folds, pressure and shading. The skin detail predictor retains its training filter.

When the Footsie 2 binding and its import chart are installed, the upgrade converts the optional tissue depth samples to welded point IDs in the private `foot-cover-v1` record. The inspector can then measure cover without loading the old chart. Older previews and late installations resolve those samples from the matching chart when the package attaches. A different triangle order cannot safely interpret the package’s original corner numbers.

Keep the entire destination together. `PrivateAssets/Materials/Fitted` holds the generated texture charts and two verified shading maps. Loading a fitted profile checks that the generated triangles still address the same chart corners. The converter validates local compatibility records and carries them into the new home, including the charts needed for importing earlier files and paint. It never writes to the input home or project files. Keep the previous home to switch back.

Keep `PrivateAssets/LegacyImports-v1` alongside the profile if you need historical template imports or rounded face records. The local server reconstructs and verifies one requested reference at a time. Normal startup does not mount the old charts or the full validation schemas. Re-running project migration keeps the installed detail maps and the fitted eye, dental and foot conversions.

The editor and agent check the loaded profile, character attachments and relevant optional records at export. Native exports from a fully rebuilt profile skip the character package dialog. The dialog remains for older profiles, imported DNA, version 1 rigs and exports that use older package records. Companion’s optional speech solver still uses local MetaHuman models. A speech animation or project containing a speech take retains its check. No agreement is accepted automatically. Separate asset checks still apply. Keep the applicable [notices](../LICENSES.md) and keep profile data, migration records and review renders out of Git, the web build and Companion.

### What a new computer still needs

The browser preview needs a current desktop browser and access to the preview server. The following requirements apply to Companion pack conversion.

- The install command uses a compatible Node.js if available. Otherwise it downloads and verifies a private runtime under `~/Humanoit/Tools`. If character files are missing, Companion sets up its own Python 3.12 environment with NumPy and SciPy. The shading bake runs in JavaScript without a compiler.
- If the Python installer download fails, [save the pinned uv archive locally](companion.md#if-the-python-installer-download-fails) and retry setup. Companion verifies its size and SHA-256 before use.
- Automatic character tool setup targets macOS 14 or newer on Apple silicon and Intel, Windows 10 or newer on x64, and Linux on x64 or ARM64. The Linux Python wheels require glibc 2.27 or newer. The Node runtime has its own system requirements.
- To check the conversion tools offline, use Companion’s Node executable and run `node services/character-tools/setup.mjs --check` from the installed release directory. Developers can set `HUMANOIT_CHARACTER_PYTHON` to the absolute path of a compatible interpreter before starting Companion.
- `HUMANOIT_EPIC_ROOT` is an explicit developer override to mount a prepared pack directly for testing. The normal Companion launch uses its own folders.

### Verify, import or recover a pack

After `npm ci`, run `npm run packages:check` to verify the active Companion installation or add `-- "/path/to/pack"` to check an individual source. File reads check SHA-256. Settings uses names and sizes for a quick inventory.

Use `npm run packages:import -- "/path/to/pack"` for a complete source pack or `npm run packages:import-parts -- "/path/to/pack"` for an authorized subset. Both copy verified files into a **new** Epic source directory. An optional second argument selects another new destination. They reject linked files and existing destinations. Preserve the original files and notices.

Companion installs to `~/Humanoit/PrivateAssets/Companion/Imported` and `~/Humanoit/PrivateAssets/Companion/Packages`. `HUMANOIT_HOME` moves both, along with everything else Companion installs. See [where Companion keeps files](companion.md#where-companion-keeps-files). The latter can be overridden with `HUMANOIT_PACKAGES_ROOT`. The verified input cache is `character-5.9/sources`. Each converter writes to private staging and verifies its results before replacing a group. Close the editor and Companion before moving installed data. The separate portrait hair folder is described in the [Companion guide](companion.md#optional-models-and-solvers).

## Editable MetaHuman files

Use **Import file** with an authorized, uncompressed [MetaHuman character package](metahuman-import.md) up to 256 MB. The editor reads your file locally. It does not install a package or a decoder. Keep the original and converted project outside the checkout.

## File inventory

Bob Straight and Short Casual are retired. Older projects open without those styles and keep their saved settings. Choose another style in **Hair → Hairstyle**. Cached files can stay in place.

If an optional package fails, setup continues with the other approved downloads. Choose **Open editor** once the required files are verified. Retry available downloads in **Settings → Integrations → Packages**. Some optional entries only verify prepared files you already have permission to use. Their SHA-256 hashes identify compatible files and do not provide download links.

The [publisher manifest](../services/character-pins.json) identifies 23 inputs from 21 dependency archives in the pinned UE 5.9 revision. The [conversion catalog](../services/character-catalog.mjs) maps these to 15 required files. The [historical inventory](../services/character/provenance.json) describes how the original character pack was made, including nine decorative previews. Run `node services/character/verify.mjs` to check it against the current inventory.

| Feature | Source and local handling |
| --- | --- |
| Companion character pack | 15 required files including body and head models, rig, DNA, shading and four tables. Nine thumbnails are optional. |
| Skin, Athletic | Epic. There is no public download or build script for the nine 2K maps in `Skin/` or `BodySources/Athletic.body`. A standard v1.1 install can show 0/9 and 0/1. Procedural skin works without the maps. Athletic blending requires the alternate shape. |
| Soft Porcelain v1 | Optional Humanoit skin, 16.9 MB. Select **Style → Skin → Library**. Gray controls roughness and optionally bump detail. Skin JSON and projects save the selection and controls. Each computer needs the same verified maps. |
| Face and pose landmarks | [Google MediaPipe](../public/licenses/MediaPipe.txt). Face and pose matching fetch 3.76 and 9.40 MB respectively on first use. Inference runs in the browser. |
| Facial anatomy | [BodyParts3D](../public/licenses/BodyParts3D.txt). Upper face simulation and inspection use a 260 KB atlas prepared from 15 welded, simplified and compressed surfaces from the 20130619 archive. Without the atlas, use the joint rig. |
| Lower leg anatomy | [BodyParts3D](../public/licenses/BodyParts3D.txt). The browser caches the verified 435 KB atlas. Companion fetches 45 pinned left leg surfaces from the same release (about 1.6 MB by HTTP range), verifies each OBJ, welds and packs them locally. Both paths use the same output digest. |
| Lip relief | The editor generates a 512 × 256 height field. A custom lip map takes precedence until you remove it. |
| Legacy Momentum | [Meta MHR v1.2.2](../public/body/NOTICE.txt). `scripts/body/pack.py` creates `Addons/body/momentum.fmr` from local inputs. With the rig alone, `packages:check` reports 1/3. Studio also reads `Addons/studio/momentum.skin` for skin optics and `Addons/studio/momentum.ao` for ambient occlusion. Neither map has a public download or build script. |
| Stocking detail | Sakura Rabbit’s Stocking Tears project. Weave, folds, tear masks and contact data are local only. Rights review pending. No automatic download. Basic tears work without this package. |
| [Footsie 2](#footsie-2) | Standing study and fitted identity. The website reads the files each action needs. |
| [After Hours textile detail v1](#after-hours-textile-detail) | Optional local maps for clothing, hats, belts and footwear. The included garment recipes work independently. |
| Photo to 3D hair | [SAFE-Hair setup](companion.md#optional-models-and-solvers) verifies publisher files and builds its own local reference template. **Internal noncommercial research only** with the current inputs. Read the [model and dataset terms](../public/licenses/SAFE-Hair.txt). Do not distribute the USC data or derived template. |
| Cloth, speech, optional motion | Cloth setup fetches pinned NeDO dependencies. Speech requires licensed local models and the matching mapping. Keep additional motion libraries and research rigs private. See [native setup](companion.md). |
| Online generation | Image and 3D requests send selected inputs to the provider you select. Provider account and usage terms apply. These are separate from local package downloads. |

The [catalog](../services/package-catalog.mjs) describes groups and managed sources. The [file inventory](../services/pack-files.json) pins every prepared path, byte count, group and digest. [Hair inputs](../services/safe-hair-assets.mjs) have their own manifest. The local services expose exact routes only. The browser never supplies a download URL, archive member, shell command or destination. The web worker forwards read requests to the active tab and verifies returned bytes. Its Companion grant stays in the tab. A paired editor is trusted with the listed files and other authorized Companion services. Only use a dedicated origin you trust.

### Footsie 2

**Feet → Shape → Foot identity → Footsie 2** applies the fitted preset. The web editor loads the fitted data and attachment when you use the card. Opening Anatomy or playing the 17-second test motion loads the corresponding files separately. The full standing study and fitted identity total 12 MB. [Content terms and attribution](../public/licenses/index.html#footsie2) apply.

#### Maintainer conversion and older imports

The v2 study uses a compact binding generated by [the conversion script](../scripts/foot-binding.mjs) from verified local inputs. It stores attachment indices, surface sample locations, toe adjustments and ankle calibration. The editor uses the character already installed on the user's computer. The original cage, rig, source photographs, reconstruction, recordings and raw study maps stay outside the library. The v1 manifests remain local imports.

Run `npm run library:publish -- footsie2 --dry-run` and `npm run library:publish -- footsie2-profile --dry-run` to verify both public manifests before release. Publish both with the [library release procedure](#humanoit-content-library) before enabling the new site catalog.

From the editor source directory, import either or both authorized sets with the corresponding command.

```sh
node scripts/packages.mjs import-footsie2 "/path/to/private/runtime"
node scripts/packages.mjs import-footsie2-profile "/path/to/private/fit"
```

The first checks the fitted anatomy, response data, skin maps and barefoot loop files. The second checks the Humanoit identity, surface displacements and complexion map. Import checks every listed filename, byte count and SHA-256 against [the inventory](../services/pack-files.json) before creating the corresponding `Addons/footsie2` or `Addons/footsie2-profile` folder under the local private pack (normally `~/Humanoit/PrivateAssets/Epic`). Extra files are ignored. Existing sets are never replaced. For a separate pack mount use the same relative folder layout.

Both commands also index the verified files in Companion’s private Library. For existing private packs, `npm run dev` indexes complete local sets before serving the editor. You can also run `npm run library:import -- footsie2` and `npm run library:import -- footsie2-profile` without replacing the originals. Save and reopen the workspace after import. A missing or incompatible file only affects the feature using that file. Use `npm run packages:check` to verify the installed files. If a set is damaged, preserve it outside the pack before importing a fresh authorized set.

To regenerate the private profile, use a trusted local copy of Footsie 2. These commands run the study’s own code. They require the installed Humanoit character package and a Python environment with NumPy, Pillow and OpenCV. Set `STUDY` to the study root and `FIT` to a new private folder outside this checkout.

```sh
node scripts/fit-footsie.mjs "$STUDY" "$FIT"
node scripts/fit-foot-residual.mjs "$STUDY" "$FIT"
python3 scripts/bake-foot-complexion.py "$STUDY" "$FIT"
node scripts/packages.mjs import-footsie2-profile "$FIT"
```

### Using the foot study

The fourth preset, **Feet → Shape → Foot identity → Footsie 2**, applies the fitted profile to either side or both. Disable **Include toe pose** to keep authored bends. **Open Footsie 2 study** creates a separate draft with the lighting, matched close-up and the first frame of the barefoot loop. Save the project to retain edits. Other machines need the same installed packages to reproduce the fitted surface.

- **Proportions** adjusts fat distribution and padding. **Toe gaps** multiplies the resting gaps. Contact can change the visible spacing.
- **Plantar response** controls how tissue compresses and recovers. **Toe springs** controls unloaded bend, stiffness and damping. Both effects default to zero on older characters. Explicit bend keys take precedence.
- **Test motion** includes five built-in tests and the **Footsie 2** loop. The extended study follows the original five seconds with Take 02. The original study still plays its five-second loop. Each version needs its matching toe support files. Scrub or pause to adjust the character. The check mark keeps a frame as an editable pose. The same capture is available under **Pose → Motion**.
- **Anatomy** follows the displayed foot. Pick a structure, isolate it, cut a section or switch to the sole pressure view. The atlas is a fitted approximation. Pressure and activation indicate relative loading for animation.
- The Realistic viewport settings include **Portrait study**, a general lighting and skin preset. The foot study uses its own side light. Screen-space diffusion needs a quality profile with subsurface scattering enabled.

Keep `identity.json`, `residual.bin` and `complexion.bin` together. A different solver, input revision or numerical environment can produce a different digest. If verification fails, use a matching authorized revision. Do not disable the check.

### After Hours textile detail

Open **Settings → Integrations → Packages → External packages → After Hours textile detail** to check this computer. The maps are private outputs of Google Nano Banana from user-supplied material swatches. Only use an authorized local copy. Keep the reference images, maps and previews made with them out of Git, static builds and installers. There is no public download.

With the editor source checkout, run `node scripts/packages.mjs import-textiles /path/to/verified-maps`. The folder must contain `canvas.png`, `crepe.png`, `denim.png`, `flannel.png`, `fleece.png`, `jersey.png`, `leather.png`, `wool.png` and `woven.png` matching the byte counts and SHA-256 digests in [the inventory](../services/pack-files.json). Import checks every file and creates only `Addons/textiles` under the local pack (normally `~/Humanoit/PrivateAssets/Epic`). It refuses to replace an existing set. A Companion using a separate read-only pack can mount the same relative folder.

Save and reopen the workspace after import. Companion serves each verified map only when requested. A missing or invalid map leaves that material’s procedural surface available. Run `npm run packages:check` for a detailed integrity report. On older installations, update Companion to recognize this package.

## Release review

Run `node scripts/qa/package-sources.mjs` to check the editor package and Python wheel URLs. The weekly GitHub Actions workflow makes the same HEAD requests. It checks reachability, available source lengths and anatomy range support. Only the installer verifies the actual file contents.

- **Assets and history.** Run `npm run build:web`, `npm run build`, `npm run licenses:check` and `npm run packages:audit`. The audit checks candidate source, present builds and packaged downloads against known paths, types, hashes and long embedded data. It cannot identify every derivative or certify ownership. Never publish the existing Git history. `npm run packages:snapshot` creates a separate, history-free working-tree copy for review, including new nonignored files. Review that copy and rebuild it before creating any public repository.
- **Code and art.** Review provenance individually for [the body solve](../src/epic/solve.js), [range logic](../src/epic/ranges.js), [lash color](../src/portrait/lash-color.js) and [DNA output](../src/dna/face.js). Review presets, pose fits, garment previews, branding, fixtures and generated outputs separately. The procedural micro-normal and bust renders remain editor resources. Preserve [dependency notices](../LICENSES.md), including NixieFX, AnyHair, fonts and browser runtimes.
- **General use.** For a wider audience, replace the restricted hair inputs or secure permission covering that use. A broadly usable editor without an Epic dependency would also need an independently licensed base, rig, solver, materials and export path, with the corresponding source and derivatives reviewed. Accepting download terms alone cannot establish those rights.


## Humanoit Content Library

On the website, browsing the library loads previews. Selecting an item downloads the files it needs from the same site. The editor checks each file’s size and SHA-256 before use and saves verified files in browser Cache Storage. Files are shared across projects in this browser. Clearing site data or browser storage eviction means the next use downloads them again. If storage is full, the editor can still use a verified download for the current session.

- **Face → Shape → Face presets → Lexi or Sora 05** applies the editable face and appearance settings. You can include saved lighting. Hair, clothing and expression stay in place.
- **Hair → Hairstyle → Library → Shadow Blonde · Layered Waves** applies the 20,000-strand cut with its painted roots and saved edits. The package includes a mannequin preview. Applying the style copies the editable source into the project. Existing workspace files and personal styles remain independent.

**Humanoit Starter v7** is included with the editor. Expand it in Packages to see the Petite, Anime and Evan bodies, Neutral and Anime faces, one hand identity, four foot identities and the clothing presets.

Choose **Evan** in the starter gallery for a broader male build, an editable face and a short side part. Evan uses the standard character installation. The body fitter starts from a height of 181 cm and a chest circumference of 104 cm, leaving the measurement controls unpinned.

[Open the Anime starter](editor.md#start-with-anime) to use an editable fit, gesture, illustrated face and complete outfit. The two Anime cards are available with the standard character installation. Opening the complete Anime starter on the website downloads Shadow Blonde on first use. Reopening a saved project keeps its own hairstyle.

In **Clothing → Library**, pick a complete look from the [After Hours collection](../src/content/night.js) or add individual garments, shoes and accessories. Wearing a look replaces the clothing stack in a single undoable edit. The Onyx moto jacket is a separate outer layer that fits over the Black long sleeve. Six distinct looks share the existing tights and shoes where appropriate. Select Heather’s Slouch knit and adjust **Front tuck** to wear the alternate tuck. New Petite projects still start in Sand. Their IDs, labels and starter outfit live in [the starter catalog](../src/content/starter.js). The editor fits the recipes to the separately installed character. Optional stocking maps keep their own installation and terms.

Hover over an After Hours card or use **Tab** to see a second view. Moving away restores the three-quarter view. The editor prepares the fit and materials while you browse. Only a click or keyboard activation changes the outfit. A new item may show **Fitting…** while the editor fits it to your current body and pose. Automatic cloth settling runs separately.

The [card renderer](../scripts/clothing-cards/render.mjs) photographs the editable patterns on a synthetic dress form with the included materials. It runs without a character or private swatches. From the repository root with Chrome installed, run `node scripts/clothing-cards/render.mjs` for the collection or append IDs such as `boots look-1` for individual cards. Set `CARD_OUTPUT` to a separate directory when reviewing a change.

In **Hands → Shape → Hand identity**, apply Tapered almond to either hand or both. **Include finger pose** also transfers the finger bends, spread and roll. The wrist, arms, lighting and global complexion stay with the current project. **Save current** stores a reusable hand or pair in the browser on this site.

**Open crossed hands study** opens a separate Petite draft with the paired gesture, camera and lighting. Choose a standard view to leave the close-up. The example uses the optional Soft Porcelain skin. The hand controls and nails also work with procedural skin.

In **Feet → Shape → Foot identity**, choose a side or both feet and apply Defined instep, Soft Porcelain, Forefoot contact or Footsie 2. Turn off **Include toe pose** to retain the current toe bends and spread. The preset leaves the character’s stance, body, global skin and accessories intact. The foot profile named Soft Porcelain works without the optional skin package. The matching full-body skin is a separate choice in Style → Skin.

**Save current** stores the selected foot or the asymmetric pair in this browser for reuse across projects on the same site. The editor generates thumbnails locally using the installed character. Applying a preset copies its settings into the character, so renaming or deleting the library entry leaves existing projects unchanged.

**Style → Skin → Library → Soft Porcelain** downloads three maps totaling 16.9 MB. Both relief choices reuse these maps. If the download fails, choose Procedural and select the skin again to retry. A material bake needs the selected maps.

### Create and share accessories

Open **Clothing → Library → New accessory**. The grid shows the full circumference, with the front at the center and the two outside edges meeting at the back. Choose a finger, toe or ankle and one or both sides.

- **Band** adds a continuous ring at the height you click. Use Undo to remove the initial band for an open cuff.
- **Path** connects points in order. Finish with **End path** or **Close loop**. Stroke width controls the width in the flat pattern. Thickness controls the depth of the metal in millimeters.
- **Save to library** creates a local package or adds the design to an existing one and increments its version. Choose a card to wear it, then adjust fit, rotation and finish. **Save variation to library** makes an independent design with the edited settings.

Open **Settings → Integrations → Packages → Accessory packages** to export a collection as `.accessories.json`, import another collection, update it with a higher version, or remove it. Local installations live in this browser on this site. Export a copy before clearing browser storage. The included **Silver jewelry v1** collection can be hidden and restored. The four earlier template IDs still open. Worn pieces carry the design and its original defaults in projects and garment files. Updating or removing a collection leaves them intact.

### Package format and distribution

[Silver jewelry](../src/content/silver-jewelry.json) is a complete source example. [The schema](../src/content/accessories.js) validates both imported collections and embedded project recipes. A `humanoit-accessories-1` collection has a stable ID, a positive integer version, a title and 1–32 designs with IDs unique within the collection. A package can occupy up to 128 KiB. It contains plain data only.

Each design supplies a name, default side, optional digit (omitting it means ankle), fit and finish. Combine full bands with open or closed polyline paths. Coordinates use a mandrel of radius 84. Horizontal distance runs from −84π to 84π and positive vertical distance runs up the axis. Band centers and path vertices use the same coordinates. Optional path lift raises one stroke over another. The editor generates the geometry, follows the skeleton and projects the contact shadow from this pattern. A new attachment region or a different simulation needs an editor implementation.

Local packages need no site or Companion change. For a reviewed catalog release, run `npm run library:accessories -- /path/to/collection.accessories.json`. This validates the file and prints the inventory and catalog entries without installing or uploading anything. Use the exact file bytes at the indicated private pack key. Add the inventory entry to [pack-files.json](../services/pack-files.json) and the catalog entry to [accessory-catalog.json](../services/accessory-catalog.json). Fill in the publisher, license and terms, check ID uniqueness and approve distribution before enabling downloads. Follow the import, verification and release steps below with that package ID. The included silver recipes use the compact normalized export as their pinned file and are excluded from remote publication.

For local Sora 05 and Lexi, see [Optional face presets](local-setup.md#optional-face-presets). To preview the public library locally, put verified objects under `$HUMANOIT_HOME/PrivateAssets/Library`, each named by its SHA-256. Use the same `HUMANOIT_HOME` for the Petite development server. To check a staged release without uploading, set `HUMANOIT_LIBRARY_ROOT` to that Library directory and run `npm run library:publish -- lexi --dry-run`. The publisher derives the separately pinned JPEG preview from the verified Lexi recipe.

### Maintaining a release

1. Confirm redistribution rights and update notices. Keep source images outside Git, the website build and installer. For Porcelain place only `color.png`, `gray.png` and `normal.png` in `~/Humanoit/PrivateAssets/Epic/Addons/skin/porcelain/`.
2. Pin sizes and SHA-256 in [pack-files.json](../services/pack-files.json). Register a stable ID, version, ordered keys, publisher, terms, dependencies and manifest revision in [content-catalog.mjs](../services/content-catalog.mjs). The revision is the UTF-8 length and SHA-256 of `contentManifest(item)`, joined with a hyphen. Keep old IDs, pins and object keys for existing projects. For a public Humanoit release increase the version and append its pins and terms to [the release history](../src/platform/library-sync.js). Mark only cleared entries distributable. A `skin` item with three 2048 × 2048 PNGs ordered color, grayscale, normal automatically supplies the two relief options in the skin selector. Reserve its ID and the same ID with the `-gray` suffix.
3. Run `npm run library:import -- porcelain` for local Companion. Run `npm run library:publish -- porcelain --dry-run` to verify the complete package offline. Neither command publishes anything.
4. For an approved release, `npm run library:publish -- porcelain` uploads only pinned files to the private Railway companion bucket under `library/`, verifies each by reading it back, then publishes the manifest. Release the site with its matching allowlist, and the updated Companion for the initial rollout. The server streams only listed objects from `https://humanoit.dev/library/<sha256>`. Each new catalog still needs a site release. Compatible data additions reuse the same Companion.
5. Companion verifies files on download and on read under its private Packages/Library directory. Downloads are data only. New procedural behavior belongs in the editor. Never add a private reference or third-party model to a Humanoit package.

## Opening older projects in the web editor

Open the original as usual. The editor uses the embedded character when available. If a retired preset has no embedded rig, choose a rigged save with the same neutral shape. Recovery checks the rig signature, shape settings and the required attachment hashes. Without a matching source, keep the original and use the previous editor.

The browser reads standard body and face DNA directly from a project. It verifies the original rig and mesh layout, matches separate body vertices to the current character and uses the original paint layout when the project includes a combined body. No extra installation is needed for these files.

Painted textures without their old layout or a third-party face with rounded joint rotations can trigger a one-time Companion connection. Companion reads its existing verified DNA package. If missing, the editor offers **DNA and posing** with the publisher terms and download size. Review the terms before choosing **Download**. Canceling leaves the project unchanged. The project stays on the computer.

When conversion is needed in a connected Projects folder, the editor creates a separate `converted.humanoit` copy after opening the character. For dropped files, read-only folders or name conflicts, use **Save As** and choose a new name. The private bundle keeps the original character attachments and any necessary verified face record. Converted texture overrides use the Petite layout. Reopening the copy requires no DNA setup. Keep converted projects private. This migration does not install the optional skin maps, export tables or custom fitting templates.

## Additional resources for a local preview

To upgrade a private profile that already has the Muscle definition field, run `node scripts/character-runtime/bake-body.mjs /private/old-preview /private/new-preview`. Use a new sibling directory. This reads the installed Athletic and regional references, records shape and skeleton offsets and checks joint membership, handle placement and held-out neck weights. The output is a private calibration. Set `HUMANOIT_PREVIEW_HOME` in `.env.local` to that new directory before migrating other resources.

Keep a copy of the original project. For a workstation with an authorized previous installation, run `npm run projects:migrate` once with the preview path configured as above. The converter reads installed package files. It does not install software, download packages, change saves or remove the old installation. If a required input is missing, use the previous Companion's package settings on that workstation, then rerun the command. Restart the preview and check **Settings → Packages → Optional local resources**. Open the original and use Save As for the first converted copy.

The local server reads the converted files in `PrivateAssets/ProjectMigration` separately from the character runtime. Keep this directory with the preview, including when moving the preview to a new machine. Project migration supplies fitting layouts, fitting passes and character compatibility records. It preserves verified body detail maps and fitted eye and dental edits already in the profile. It no longer converts the old skin pack. Each of the nine optional body tiles stores a normal map in RGB and crease shading in alpha. Profiles without a detail set use procedural relief. Keep the tiles with their matching UV layout.

When opening a project with untagged texture overrides, the editor converts the images using the combined fitting template. Save As keeps the converted images in the new bundle. Projected face photos and repeatable skin swatches need no conversion. The eye overlays use the live lid curves. Saving a project does not embed those files. Keep conversion output private and out of source control, release manifests, web builds and installers. Other machines need their own compatible installation.

Version 3 bundles with retired presets can recover their editable body and face from their own verified version 1 rig. The original full-length FaceROM selection is unavailable. A project that also selected the expression review reel keeps that reel. Custom or unknown ranges are rejected.

If the preset is missing and the project has no rig, use a rigged sibling with identical shape settings. Run `npm run projects:recover -- original.forma rigged-copy.forma /private/path/recovered.humanoit`. Both inputs stay unchanged. The command verifies the donor identity and attachment hashes, refuses to overwrite a file and writes a new private copy with the missing sources. Keep that copy private.
