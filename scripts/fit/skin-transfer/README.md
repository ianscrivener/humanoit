# Calibrated skin study

Use the [render lab](../render-lab/) first. Start from an accepted neutral head, the exact private project and the approved wizard **face-front** and **face-side** PNGs. The side is the subject’s left profile. Keep the project, PNGs, packet, masks, diagnostic images and generated files outside Git.

The script checks the project geometry, look and both image fingerprints against the lab packet. It requires the lab’s geometry, alignment, lighting, shadow, shader, subsurface scattering and material checks to pass before measuring color. A different sculpt, look or reference pair needs fresh calibration. A failed calibration produces no skin files.

## Inspect the evidence

Use the same loopback development server and Creator packages as the lab. The command opens a temporary Chrome profile, imports a private copy and reads both calibrated frames from the packet. It leaves the source project, open editor, wizard state and approval decisions alone. Set `study` to your private directory, `url` to the local server origin and use fresh output directories.

```sh
node scripts/fit/skin-transfer/run.mjs "$url" "$study/base.humanoit" \
  "$study/face-front.png" "$study/face-side.png" "$study/lab/lab.packet" \
  "$study/measure"
```

- `report.json` contains accepted pixel counts, exclusions, per-region measurements, local detail and optional probes. RGB deltas are reference minus rendered channel medians in 8-bit sRGB. A positive value means the reference is higher. Where cheek samples exist, each lip also reports its difference relative to cheek color, red-minus-green contrast and luma. For example, a positive `relativeRedMinusGreen` means the reference lip is redder relative to its cheeks. Missing or null entries mean insufficient evidence. See `supportByRegion` for the projected, accepted and rejected sample counts.
- `front-evidence.png` and `left-evidence.png` use calibrated **result** coordinates. Red marks dark detail found only in the reference, blue only in the render. Green marks skin support before multi-view agreement. Ochre tracks lip and groom observations. Gray marks other sampled regions. Excluded pixels are transparent.
- `coverage.png` shows the neutral atlas with the forehead up. Blue means front only, ochre left only, red a conflict, green agreement. Dark cells lack usable pigment evidence. A match requires a supported color signal in both views. The far cheek, hidden areas and profile skin outside the native chart retain their current values. Nothing is mirrored.

The `cells` keys store signed template bins. Multiply each index by 5 mm for the lower edge of that bin, except forehead X which uses 10 mm. Brow keys have only X. Positive X is the character’s left. Y increases upward from 1.6 m in the neutral template. `darkDetail` measures the fraction of pixels in local dark troughs, and `continuousLines` counts troughs extending along a tangent. These contrast cues can flag patchy stubble, a thin brow or a possible wrinkle. They cannot establish physical hair density or wrinkle depth. Use the [beard](../../../skills/humanoit-hair/references/beard.md) and [face](../../../skills/humanoit-face/SKILL.md) guides for separate groom, lip material and geometry work.

Optionally append a private JSON file after the output path. Every field is optional. Mask paths are relative to that JSON file. Paint grayscale PNGs at the exact calibrated render dimensions. White retains confidence, gray attenuates it, and black or transparent pixels veto a sample. No mask can restore a rejected pixel. Probe coordinates are zero-based and start at the upper left of each evidence image.

```json
{
  "frontMask": "front-mask.png",
  "leftMask": "profile-mask.png",
  "strength": 0.7,
  "probes": [{"view":"front","x":510,"y":617},{"view":"left","x":335,"y":542}]
}
```

A probe returns triangle and welded vertex IDs, perspective-correct barycentric weights, neutral location, anatomical class, confidence and exclusion reason. The original exclusion bits are 1 unlit, 2 shadow, 4 specular, 8 subsurface scattering, 16 misregistration, 32 hair and 64 unknown. Any nonzero bit or confidence below 128/255 excludes color. A lone hair flag at a brow, beard or mustache still permits contrast measurements when confidence is sufficient. Secondary checks protect silhouettes, grazing angles, depth jumps, highlights, eyelids, nostrils, oral surfaces, facial hair and narrow creases. The lip sample uses the native upper and lower vermilion bands, away from the rim and contact line.

## Request a private proposal after review

Append `--propose` to a second run with a fresh output folder. Leave the config argument out to use the default strength of 0.7.

```sh
node scripts/fit/skin-transfer/run.mjs "$url" "$study/base.humanoit" \
  "$study/face-front.png" "$study/face-side.png" "$study/lab/lab.packet" \
  "$study/proposal" "$study/options.json" --propose
```

The solver removes broad local illumination and color bias in linear light, then estimates bounded pigment absorption and redness changes using the two native shader responses. It updates only corroborated cells of the 384 × 384 frontal `faceMap`. It preserves chart sheen, the lip chart and existing gain controls. For a first chart it enables missing pigment and redness gains at 100 and 75. It leaves full Face 1001 base-color overrides alone.

The verification pass renders the prior and candidate on detached figures. It writes `candidate.skin.json` only if the original render replays within 1 RGB level RMS, both views improve on the same fixed samples, at least eight pixels respond in each and the color response stays consistent under two extra lights. In `report.validation`, `before` and `after` are weighted RMS errors in log luminance and chroma coordinates. Relight cosine compares the induced color changes under the two rigs and gain measures their relative magnitude. These checks detect reversals and large changes in response. They cannot establish photographic identity.

Treat a candidate as a private trial. Inspect it on a copy in the actual editor under the calibrated light, wizard daylight and additional angles. Compare the current approved preview pair with the matched wizard captures. Recheck protected features, expression transitions and the reopened project before retaining it.

## Synthetic checks

Run the Node suite from the repository root. A second check uses the local QA editor’s built-in template and the native shader. It renders four synthetic pigment marks with identical geometry, camera and lights, then checks whether transfer recovers them under the original rig and both relights. The fixture uses known calibration and uniform confidence to test the downstream solver independently. All test images and candidate bytes stay in memory.

```sh
node --test scripts/fit/skin-transfer/synthetic.test.mjs
HUMANOIT_URL="$url" node scripts/fit/skin-transfer/run.mjs --self-test
```
