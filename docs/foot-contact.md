# Plantar contact

## Adding a body

In the engine's own module, set `body.soles` to a plain object with `left`
and `right` maps. Build each with
`soleSamples(body, side, revision, offsets, mobility)`, passing skin XYZ
offsets by patch and one mobility value per skin point. Bump the revision
when the mapping changes. Omit `soles` for an unsupported body.

Only set `soles.motion` for bodies with the rig for the built-in clips.
If fitting changes pad ownership, supply `body.solesForSkin(body, skin)`
as in [the first adapter](../src/epic/soles.js). Workers receive the
resulting maps by value and bind their own buffers. A worker that reopens
a fixed mesh may use a pinned `topologyRevision` on each map. Restoring
a pose then requires matching topology and mapping revisions and identical
ordered skin offsets.

## Samples

`createContactStep` takes two surfaces. Each has a character-relative
`side`, a mapping `revision`, neutral standing `rest` samples and named
`regions` (heel, arch, ball, bigtoe, indextoe, middletoe, ringtoe,
littletoe). Region entries are XYZ offsets into that sole's sample buffer.
The frame must come from that exact surface. The adapter supplies posed
positions, outward unit normals, rest areas in m² (one third of each
incident triangle), lateral freedom from 0 to 1, optional heel weights for
the transition through the arch (also used to taper instep movement),
and a binding that writes
the adjusted positions and relative pressure back to the skin.

Coordinates are right-handed world metres, +X left, +Y up, +Z forward.
Pose rotations are already applied. The floor is stationary at the supplied
Y. Loads are prescribed body-weight fractions, not measured forces. The
caller supplies the previous load (75 ms look-back for authored motion,
elapsed seconds for dynamics) and any heel or whole-foot drop already
applied by IK. Only the caller moves the root. Contact has no implicit
history. Dynamics resets its history on a seek.

Surface data lasts for one binding. Read posed normals before solving.
Frame buffers are borrowed until the next sample. Clear the destination
overlay before each step. Snapshot before retaining a frame. Send the body
and its pre-load samples together in one structured clone so their topology
references survive. Standing preview keys store the deformed skin and
sparse pressure together. Rig-only export carries no pressure field.

## Regression checks

`tests/platform/foot-contact.test.mjs` pins the classic result from
36021fa and the enhanced solver’s depth-weighted pad spread on a
synthetic skin. The second mesh reverses foot and digit
order, adds a root joint, shifts the rest origin by 60 mm and doubles rim
sampling. Compare corresponding pads at 90% and 110% scale.

| Quantity | Acceptance and reason |
| --- | --- |
| Centre of pressure (peak per pad) | Within 1 mm, well inside the smallest scaled pad radius (5.4 mm) |
| Peak relative pressure per pad | Within 0.01, one percentage point on the loading control |
| Penetration below the floor | At most 0.01 mm, allowing Float32 roundoff well below the 0.12 mm pressure plateau |
| Wall displacement and recovery | Within 0.1 mm, the scale of clearance at a tight toe seam |
| Airborne pressure | Exactly zero, including after a seek |
