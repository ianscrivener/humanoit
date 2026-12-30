# Fit facial hair from measured coverage

Use an unrigged Realistic project with Face fidelity enabled, an accepted [render lab](../../render-lab/) registration of that head and the original front and left PNGs. Start the local editor with the same packages and topology used for the fit. The command runs headless Chrome against loopback origins. All projects, references, guides and output directories stay outside Git.

## Measure density

Create a [brow field](../brows/README.md), a [lower-face field](../beard/README.md), or both. Each directory contains `report.json`, `density.png` and `confidence.png`. The report binds the maps to the original front image by SHA-256 and dimensions. Both maps are full-resolution opaque linear grayscale. White density marks the densest observed patches. High-confidence black marks bare skin. Zero confidence preserves the prior groom.

```sh
sampler=scripts/fit/facial-hair/sampling/index.mjs
node "$sampler" "$project" --url "$editor" \
  --front "$front" --left "$left" --lab "$lab" \
  --brow "$brows" --beard "$beard" --diagnostics \
  --web-project "$webProject" --web-url "$webEditor" --out "$densityRun"
```

Omit either field to limit the fit. The sampler keeps the existing direction controls. The profile is available for inspection. It supplies no density to the fit.

The optional Web pair runs a second fit on its own geometry after comparing the posed head with the original. Always use the matching result from `$densityRun/web` for Web. Different triangle orders can move a follicle even when two faces render alike. A mismatch on an existing incompatible lower-face groom requires a clean baseline. A suppressed brow-only fit can be rebuilt from a new brow field.

Inspect `before.png`, `after.png` and `report.json`. The two PNGs use the native Head comparison renderer. The report includes changes by density band and the active counts after reopening the private `candidate.humanoit`. With `--diagnostics`, the output also contains projected active and inactive roots, measured arc lengths and contacts. The calibrated projection rejects back-facing or occluded points and tapers confidence on grazing surfaces.

## Change length on a selected density pass

Keep that exact candidate and its adjacent report together. Reuse the same maps. A new fit can change the roster. This command edits only `look.faceGroomPhoto.lengths`, preserving the saved density, seed, flow, pigment, arch and separate moustache.

```sh
node "$sampler" "$densityRun/candidate.humanoit" --url "$editor" \
  --front "$front" --left "$left" --lab "$lab" \
  --brow "$brows" --beard "$beard" --length density --factor 1.8 \
  --web-project "$densityRun/web/candidate.humanoit" --web-url "$webEditor" \
  --out "$lengthRun"
```

Omit both Web flags for a single original run. Replace `--length density --factor 1.8` with `--measure` to inspect a saved density pass without making a candidate.

For a strand of measured length `L`, coverage `d` and visibility-adjusted confidence `c`, the requested arc is `L × (1 − c + c × factor × d)`. The factor is positive and at most two. At full confidence a factor of 1.8 shortens strands below 55.6% density and lengthens the denser ones. Unsupported roots keep their original length. Changing length never repeats the occupancy test with a new density or seed.

The offline fitter measures generated brow arcs and corrects the neutral cut for stretch over curved skin. Only the resulting bounded per-root multipliers travel with the project. They are cached and used at strand construction. Remove the optional `lengths` field to restore the original cut or reopen the unmodified density candidate.

Each length run checks the reopened roster and arcs in the registered pose. It stops on unsupported changes above 0.0005 mm or arc error above 0.005 mm plus 0.1% of baseline. The reports include density bands, projected eyelid and lip crossings, and shaft re-entry through posed triangles beyond the first 0.02 mm at the root. Inspect contacts before accepting a fit. Other poses need separate verification.

For independent validation, run the [length audit](../beard/README.md#audit-a-length-trial) separately on each matched pair. Run synthetic tests with `node --test tests/platform/facial-hair-sampling.test.mjs`.
