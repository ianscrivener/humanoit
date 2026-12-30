# Arch load

Select a side and open **Feet → Test motion → Arch load**. With both feet selected the test uses the left foot. Compare the fitted rest surface with a loaded copy from the same camera. Drag either view to turn both. **Sole** shows where the five loads act, from the big toe (1) to the little toe (5). Try setting all five forces to zero, then lift just one ray. The other rays can still move. **Reset** restores 35 N per ray and 100% stiffness.

This is a **bench test**, not a step. The heel bone is clamped. Five vertical forces act at material points below the metatarsal heads, not at a fixed ground plane. Their magnitudes are inputs. The experiment reports vertical travel at those points, the downward reaction and moment magnitude about the heel fixture, elastic energy and the number of axes at a joint stop. It cannot tell you how a standing person distributes weight. It does not change the pose, playback, Dynamics or exported geometry.

## What is fitted?

The editor supplies the surface, ankle, ball and, when available, five ordered toe pivots. A reduced rig uses estimated head positions from the ankle–ball length. The midfoot links, limits and stiffnesses are animation approximations, not measurements of the person's tissues. The skin blends adjacent link transforms; the dots trace the force application points, not individual skin vertices.

The solver starts at rest for each input. It minimises joint and tension-only attachment energy minus the work of the prescribed loads. The two columns share an arch coordinate. Three cuneiforms and five metatarsals can also move independently. The step uses a bounded quadratic approximation; a line search checks the nonlinear potential. At a stop, an outward moment is borne by that stop. If the largest unbalanced moment is still at least 0.000001 N·m after the solve, the panel reports it instead of claiming equilibrium.

Run `node --test --test-isolation=none tests/dynamics/arch-load.test.mjs` without any character package to check virtual work, force and moment balance, stored energy, mirror symmetry and unchanged input geometry.
