# Active calf volume

Set **Feet → Shape → Lower leg → Muscle response** on one or both sides. In **Dynamics → Material**, enable **Active calf volume** and compare a walk or heel raise with the option off. The option also applies during body playback. The first frame fits a basis to each selected shank. This costs more than the normal surface response. Leave it off for lighter playback.

To test contact, use **Dynamics → Probe**, turn on the probe and drag it onto the fleshy part of the calf. Set a 27 mm radius and 5 mm indentation with the default softness. The caption gives the estimated force in the volume and how much of the requested travel the moving tissue supplied. The surface tool only applies the remainder. Hold, release and seek back. The contact history is per frame, not stored in the fit. A baked surface and a captured foot pose keep their existing contact paths.

## How the pieces fit

- The static Mechanics test and moving solve share the cage, tetrahedral material and surface springs. Playback adds a thin layer with low shear stiffness and nonzero normal stiffness. The core is fixed in the rotating shank frame.
- At bind time, solve the rest stiffness for contractions, acceleration and patch loads. Project displacement onto those responses. During playback predict the motion with a small implicit system, then take a bounded correction using the nonlinear energy. Test the tetrahedra for excessive compression and stretch before accepting a state. This limits local inversion, not all surface intersections.
- Use activation and shortening cues from the ankle when available, otherwise the pose response. Resolve apparent acceleration relative to quiet standing. Replace the broad bulge and lag where the field is active, retain fine relief, and remove first-order net skin flux. The displayed skin is not guaranteed to conserve exact volume.
- A pressure tool uses a second, unpressed trajectory as the reference for its travel. A 5 mm request is relative to that trajectory, not another 5 mm per tick. Keep the reduced coordinates with the normal calf drive so seeking, replay and pre-IK removal operate on the same displacement.

The material parameters and muscle inputs are animation approximations, not measurements. This does not solve arbitrary collisions or feed tissue forces back into joint dynamics. The synthetic controls and tests in `tests/extremities/lower-leg.test.mjs` do not require a character package. The fitted probe/restart test in `tests/dynamics/runtime.test.mjs` needs local packages.
