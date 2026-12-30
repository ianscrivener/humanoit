# A private face-normal study

Start with a neutral fitted Creator project, a scan and the frozen registration from that same fit. Run the tools from the Humanoit root using Node 24 and installed dependencies. Store all inputs and results outside Git. Each output path must be a new directory inside a private folder.

## Attach scan detail

```sh
node scripts/precision/normal-detail/bake.mjs "$STUDY/fitted.humanoit" "$STUDY/scan.glb" \
  --registration "$STUDY/registration.json" --out "$STUDY/bake" --size 2048
node scripts/fit/normal-study/attach.mjs "$STUDY/fitted.humanoit" "$STUDY/bake" \
  --out "$STUDY/normal" --verify-url "$ORIGINAL_URL"
```

The first command produces an opaque, linear tangent-space image and a report identifying the exact source project, image and UV chart. The second writes `candidate.humanoit` and `report.json` in the new folder. It checks both SHA-256 values, PNG structure, unit vectors, chart compatibility, project assets and archive readback. The original remains untouched. Omit `--verify-url` for offline attachment without a browser.

- The Face 1001 tile uses +U right and +V up, with row zero at V=1. The editor packs Face on the left and Body on the right. The shader reads the linear normal array in original row order. A DirectX project keeps its setting and gets the corresponding green-channel inversion.
- A first face normal retains procedural skin detail with `mapFaceDetail=100`. An active, compatible linear PNG at the same resolution is combined using reoriented normal mapping. The existing detail setting and texels outside the residual are preserved. Inactive overrides or incompatible maps stop the operation.
- Bake `--strength` scales the scan signal from 0 to 1. Attachment `--strength` sets the shared Face blend percentage above 0 through 100. It defaults to the existing strength or 100. Changing that setting with other face maps active is refused. Adjust the bake amplitude instead.
- Optional attachment `--scatter 100` lets the face normal contribute to diffuse skin scattering in a supporting renderer. Choose 0–100. Omission preserves the current setting, normally zero. This is independent of the shared blend.
- `--verify-url` uses Chrome in a disposable, loopback-only session with the original development editor. It compares the actual RGB upload array, green sign, strength, finish, scatter and texture dimensions. Use the matching build for the original chart. The Web edition uses a separate conversion below.

## Inspect local shape and shadow

The bake report includes a seven-view `relief` check on ridges and hollows. It measures signed depth on 6 mm sections with adjacent supporting profiles. Missing observations count as zero in retention. Inspect `matchedRetention`, coverage, sign reversals, and the worst sections together. A bake can improve mean normal error while a fold remains flat or reversed. Compare two projects with the same frame and sampling set using

```sh
node scripts/precision/normal-detail/relief.mjs "$AFTER" "$SCAN" \
  --registration "$STUDY/registration.json" --baseline "$BEFORE" --out "$STUDY/relief"
```

Check the effective light, shadow visibility, skin scattering and the signed normals on the rendered surface before inferring pigment. If a real scan feature is lost, reproduce the failed correspondence in the shared fitter, repair the failing stage and rerun the original inputs. Keep the example location in diagnostic tests only.

## Prepare a Petite Web copy

For an original-chart study carrying a dense face wrap and a single active face-normal override, run two **local Vite development servers**. Use an installation with the original local editor packs for the first. For the second, use an existing, fully prepared [Web preview home](../../../docs/packages.md#browser-preview) with the target character profile, library, materials and the legacy `layout-combined` conversion record. Keep the model files private. The following commands run in separate terminals.

```sh
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5898 --strictPort
HUMANOIT_HOME="$PREVIEW_HOME" node node_modules/vite/bin/vite.js --mode web --host 127.0.0.1 --port 5899 --strictPort
```

```sh
node scripts/fit/normal-study/petite.mjs "$STUDY/normal/candidate.humanoit" \
  --original http://127.0.0.1:5898 --web http://127.0.0.1:5899 \
  --out "$STUDY/petite" --fitted
```

Both URLs must point to the same checkout serving the study modules. A static production URL cannot run the study. A source normal from the scan baker is 512–4096 px square. The browser migration reads the original UV record. A hosted editor importing an untagged map may need Companion to supply that record.

Recheck the facial hair recipe against each runtime's `groomTopology`. Matching head positions alone cannot verify root indices. If the target mesh has different root ordering, convert before fitting indexed beard and moustache sites. Project the density measurements independently for each target and check the reopened brows and stubble.

The command opens the same archive in two disposable Chrome sessions. It measures the neutral head and the effect of the wrap over all welded head vertices. For every interior texel with a source tilt above about 1.8°, it compares the signed world-space direction with an independently sampled source pixel on the corresponding fitted triangle. It also tests what happens if the green or red axis is reversed.

The default writes the editor’s own bind-frame migration. Add `--fitted` to rotate the normals using the fitted rest positions instead. This uses the same corner correspondence and gutter extension, then renormalizes the result and writes linear RGB. The result has the `petite-v1` tag. Only the face-normal attachment and its image change. Keep the original project for editors using the original UV chart.

A fresh third session reopens the proposed Web copy with local migration records disabled. The script requires the same fitted positions within 0.001 mm, identical uploaded RGB bytes, controls and character revision. It refuses conversion if the source-to-Web rest difference exceeds 0.1 mm, the wrap difference exceeds 0.01 mm, or there is insufficient signed direction evidence. The direction check needs over 1,000 interior samples above the flat-normal threshold, p95 below two degrees, and lower mean error than either inverted-axis control. Sparse masks may leave too few samples to certify.

The output report records both project hashes, the Web model revision, the normal hashes, angular errors in degrees and geometric errors in millimetres. These checks cover import and orientation. Use [render lab](../render-lab/README.md) with fixed cameras and lighting for visual review before evaluating pigment.

## Synthetic tests

```sh
node --test tests/platform/normal-study.test.mjs
```
