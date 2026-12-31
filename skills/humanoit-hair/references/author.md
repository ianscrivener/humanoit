# Build an original cut from centerlines

Use this when the base is missing whole paths, such as a back sweep, ear tuck or chest wave. Keep the recipe, measurements, images and output together in a private study outside Git. Start from original paths you can use. The tool generates **a complete new base** each time. Back up existing work first.

## Lay out the large shapes

Use the same facial registration and scale in front and profile. Pair the same point on each lock in both views. Read left/right from the front, height from both, and depth from the profile. Record offsets in **millimetres relative to the scalp center**. In Humanoit portrait-local metres that center is (0, 1.61, 0.01). Positive X is viewer right in the straight front view, Y is up and Z points toward the nose. A first approximation to the skull has radii 84, 111 and 105 mm along those axes.

Sketch the root, departure from the scalp, turns, shoulder contact and tip. Split a clump when two paths cross or separate in depth. The following synthetic example creates five groups for a partial study. It needs more root coverage, temporal layers and fringe to form a complete cut.

```json
{
  "version":1, "name":"Sweep study", "seed":17,
  "color":"#764932", "rootColor":"#322224", "accent":"#bc835b",
  "locks":[
    {"name":"Left sweep","mirror":"Right sweep","width":35,"depth":14,
     "rootLength":22,"pin":0.62,
     "points":[[-9,103,31],[-43,114,43],[-88,48,54],[-106,-53,45],[-90,-139,88],[-109,-225,129]]},
    {"name":"Left curl","mirror":"Right curl","width":11,"depth":6,
     "weight":5,"stagger":13,"tint":0.4,
     "points":[[-38,77,55],[-74,43,74],[-86,-17,62],[-73,-78,81],[-93,-134,75]]},
    {"name":"Back","width":85,"depth":21,
     "points":[[0,82,-59],[0,63,-109],[0,-38,-125],[0,-155,-112],[0,-253,-137]]}
  ]
}
```

Save as `sweep.locks.json` under 1 MB. Open **Hair → Hairstyle → Library → Import**, select that JSON and orbit the preview. Choose **Apply hairstyle** to edit the generated locks. This runs locally without a portrait solve.

For scripted generation, set `study` to your private directory and run from the repository root with dependencies installed.

```sh
node scripts/fit/author-hair.mjs "$study/sweep.locks.json" "$study/sweep-01.hair"
```

Use a fresh output filename. Import the editable `.hair` through **Hair → Hairstyle → Library → Import**. The editor binds each follicle to the active character and fits against the body and outfit. Check front, profile, opposite side and back **after** settling. A valid archive alone does not prove good coverage, motion or contact.

## Adjust one thing at a time

- Keep the name unique for each group. Supply 2–64 root-to-tip points per path. Start 50–150 mm from the center near the hair-bearing surface. The first point sets the radial direction of the roots. Push subsequent points clear of the head before turning downward.
- Move points for overall width, height, depth and length. Use `width` (1–100 mm) and `depth` (1–60 mm) for the lock’s cross-section. Use `weight` (0.01–1000, defaults to width) to redistribute guides and fibers between locks. Use `stagger` (0–40 mm) for tip variation, capped at 12% of path length. For clipped hair, `scatter` (0–40 mm) spreads the roots of a lock along its direction, so short locks do not share one root row or cut line.
- To control a bend, add `"sections":[[0.2,18,7,0],[0.45,12,6,25],[0.7,18,7,0]]` to a lock with width 18 and depth 7. Each row gives arc fraction (above 0 through 1), width and depth in mm, and roll in degrees (−180…180) around the root-to-tip tangent. Values interpolate linearly from the base width, depth and zero roll at the root. The last row holds through the tip before normal taper. Use 1–23 increasing rows, spread across the 24 guide samples. Arc follows curls through reversals. A mirrored path reverses the roll. These same rows work in explicit `humanoit_design_hair` locks.
- To preserve root placement and strand assignment, edit only sections while keeping `points`, base width and depth, seed, order, weights and scatter fixed. A base width edit can redistribute guides because it is the default weight. Set `weight` explicitly to the previous weight before changing base width. The archive stores generated strands. Keep the private recipe to edit these rows again.
- `mirror` gives the reflected centerline its own group. The individual fibers differ. Replace it with a separately named path for asymmetry. Keep at most 128 groups after mirroring.
- `tint` and `pin` are native brush strengths from 0 to 1. `rootLength` is a local offset from a zero global length, in mm from 0 to 120. Keep the seed fixed when comparing shapes.
- The same inputs produce the same 480 guide assignments and 20,000 fibers. Changing paths or seed changes the source asset. Finish the overall cut, save a base, then make editor variations from that same base for [group blending](workflow.md#blend-two-shape-trials).
- Keep the original JSON for provenance and regeneration. The editable archive contains sampled strands and native edits. The editor marks cuts built from a lock recipe as authored, so they carry no research-only notice. Other uncatalogued strand-only files, including portrait fits and recipe cuts saved before this marker, keep the notice. Apply an older design again to clear it. Never add the marker to fitted or scanned strands. Follow [asset rules](../../../AGENTS.md).
