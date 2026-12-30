# Closed-mouth lip fit

This local study fits a reviewed 3D mouth patch to a native Humanoit Creator head. It has been exercised on one neutral closed mouth. Use a fresh private directory outside the checkout for every run. The scripts use the installed native rig, Node dependencies, Python 3 with NumPy, SciPy and OpenCV. They make no provider calls.

## Prepare and inspect

Set `tool` to the absolute path of this directory. In the study directory place a copy of the current project called `baseline.humanoit`, the centered clean color patch called `front.png` and its authorized Tripo mouth mesh called `raw.glb`. Keep the expression neutral. Use the same source identity and retain a little surrounding skin.

- The color frame is 1360 pixels wide by 1530 high. Center the horizontal mouth in the frame with both corners clearly visible, roughly half the frame width apart. Keep the original aspect ratio. Strong makeup, low contrast and facial hair may defeat the color prior.
- Use a single upright indexed triangle mesh with tightly packed positions and baked transforms. Confirm which axis points out of the mouth toward the viewer. For a +Z export use `--front +Z`. Only pass the isolated mouth patch here. A full head requires separate registration.

```sh
python3 "$tool/depth.py" --front +X
python3 "$tool/prepare.py"
```

The first command writes `D.npy`, the foremost orthographic depth in pixel units, centered at (680, 765), with a 1280 pixel projected span. The second estimates pigment edges in the photo, finds the depth valley and corners, transfers edge offsets by mouth width and refines them against local curvature. Check `trace.png` on the uncut surface. Red marks the upper border, yellow the seam, blue the lower border. Review the raw profile and reconstructed shape against the source. Stop on a wrong cut, missing depth, swapped views or an invented expression. Keep the target and baseline fixed once accepted.

## Fit and verify

```sh
node "$tool/fit.mjs"
```

A reviewed `target.json` and `grid.json` can also be reused directly. They contain upper, contact and lower XYZ curves at integer columns and 41 depth rows from upper rim through contact to lower rim. The solver uses native controls and the precision layer with a 256-point budget. It writes a separate `candidate.humanoit` without the old thumbnail and `result.json`. It leaves the input untouched. It does not save to an editor or change wizard approvals.

Compare both entries of `stats` in the result. Front RMS covers 49 columns on each of three curves. Side RMS measures the visible depth across the entire width at 54 heights per lip. Bend RMS compares changes in tangent angle in 15 vertical sections. Depth measures the three contours, including the recessed seam. Distances use the avatar’s mouth width in virtual millimeters. Angles are degrees. A motion sweep checks triangle area and orientation. It does not establish contact safety or photographic likeness.

Review front and side clay views and the full face at matched front, three-quarter and profile views. Check the lower-lip slope, corners, contact, teeth and expressions. Follow the [face workflow](../../../skills/humanoit-face/SKILL.md#fit-a-closed-mouth-from-a-3d-patch) for approval and save verification.
