# Piercing attachment and hardware fit

A head-relative accessory can look aligned from the front while its rear
closure misses the ear. An explicit piercing slot has two independent
barycentric points on the wearer's mesh: the front and the back of the lobe.
Store those points against the exact topology locally; never assume indices
transfer across body meshes or publish a user's character data.

The opt-in helpers in `src/clothing/piercing-fit.js` take current posed
positions in metres and caller-authored limits:

- `piercingAxis`: resolves both points, checks the actual thickness against
  the accessory's compatible span range, and includes the selected exterior
  clearances. It does not change the body or guess a piercing.
- `fitRigidPiercingPost`: fits the rigid part to the axis midpoint and
  direction, rejects an incompatible span, and reports maximum endpoint
  error. An independently articulated drop is not resized to hide a mismatch.
- `measurePiercingLink`: checks a closed sampled hook against a measured
  circular jump ring, using signed disk crossings and a conservative sampled
  wire-to-wire clearance. It is a static centreline model, not a general
  mesh-intersection or dynamic cloth/jewelry solver. Use the actual hardware
  dimensions and a separate swing/contact check.

Limits are asset-specific, not asserted anatomical norms. A synthetic
6 mm slab fixture tests a 3–12 mm compatible range, 0.4 mm exterior gaps,
and 0.1 mm maximum rigid post endpoint error. It uses both sides and 15
oblique rotations per side, and includes incompatible span, invalid anchor,
detached link, and intersecting wire cases. Test with
`node --test tests/clothing/piercing-fit-qa.test.mjs`. No private rig or texture
is required.

These are reusable fitting and QA primitives for imported accessory workflows;
existing jewelry defaults, saved project schema, and motion controls are
unchanged. An editor or importer must explicitly provide the wearer-specific
anchors and hardware parameters. Verify the fit at close front, rear and
oblique views, plus motion; a static numerical pass is not a visual or
dynamic acceptance result.

Related upstream methodology: #198 (bounded toe clearance), #196 (contact
in local foot coordinates), #192 (regional contact), and #194 (pose
consistency). This change does not alter those solver paths.

## Multiple local slots

Treat location names as semantic labels, not anatomical coordinate defaults.
For each side an author may map lobe/upper-lobe (numbered independently),
helix, forward helix, flat, conch, tragus, anti-tragus, rook, daith, or snug
sites. An industrial-style bar uses two independently authored piercing
axes and a separate connecting-hardware fit. Other body regions use the same
explicit anchors when pierced. Unpierced cuffs and rings use contour contact
instead. Only instantiate actual wearer-selected sites, not fictional holes.

`piercingSlots` resolves any number of individually named slots and reports
each pair's post-to-post clearance against the authored radii. It does not
infer or require any predefined piercing arrangement. A two-slot synthetic
fixture measures 0.6 mm clearance, rejects overlapping hardware, and tests
duplicate slot IDs. Other hardware, especially dangling parts, still needs
its own pose/sweep and collision checks.
