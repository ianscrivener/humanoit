# Secondary muscle surfaces in the lower-leg inspector

With the lower-leg anatomy package, the inspector builds separate surfaces for eleven smaller muscles and their tendons. The long flexor and extensor of the toes each have one connected junction with four outlets, not four overlapping caps. Incomplete imports without usable closed sections or toe guides keep the earlier point fit. The inspector never changes the skin, ankle torque or ground reaction. Closing it removes this work from playback.

## Moving and held poses

- **Preview:** while playing or scrubbing, carry one material guide per fitted ring with the current leg, skin and toe bones. Separate the rings and make a bounded volume correction. The surface can still cross the calf, bone or skin. Cover is not reported for these sleeves until the fit finishes.
- **Held pose:** after 150 ms without a new pose, with playback paused, route the dense material guides against the posed bones, primary calf surfaces and skin. Check spans between sections, not just their centres. The rings share available space and can spread towards free sectors. Stop redistributing when every volume deficit is below 0.4% or after eighteen passes. This is a work budget, **not** an error guarantee.
- The full fit can take longer in a deep fold. The inspector yields between steps and publishes only the finished surface, which can shift relative to the preview. A new pose supersedes unfinished work; a seek does not inherit geometry from a previous pose.

For an offline measurement call `view.update(frame)`, then, if present, call `view.settle()` until it returns `true`. The inspector schedules those steps itself. The volume readout compares the displayed solid with the volume enclosed by its registered rest material. Tissue shift on a sleeve is radial change since rest, not pressure. Skin cover still samples the underlying material.

## Checks

Time `bindLegAtlas(...).update(frame)` separately from posing and the held fit. Compare the same installed atlas, starter, side and playback settings. For a short scrub use Petite, left leg, `FootRaise` and `FootKneel`, seeking from 0 through 2 s in 1/12 s steps and discarding the first five updates of each motion. Also interrupt a held fit, seek back and compare the final buffers.

A section fit can lose fine detail. Clearances are not guaranteed on unseen shapes or motions. Test non-neighbouring faces within a surface, pairs of different surfaces, containment and volume separately. A positive tetrahedral Jacobian alone does not check the display mesh. The synthetic tests in `tests/extremities/leg-sheaths.test.mjs` require no downloaded geometry.
