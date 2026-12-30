# Face chroma

Use **Style → Textures → Face chroma · 1001** to attach a color correction for skin and lips. The file must be a face chroma data PNG. A photograph or ordinary base color texture does not contain the required measurements.

The correction follows the head through expressions. It changes the existing pigment after lip color and imported base color, before makeup, occlusion, lighting and subsurface scattering. The shader preserves linear pigment luminance. The displayed brightness can still change slightly as the corrected color interacts with colored light, scattering, the display transform and quantization.

## Preview, disable and remove

1. Open the project in **Realistic Full** with inherited source materials. Choose the PNG for the project's face UV layout.
2. Compare the same head under at least two light directions. Set **Face chroma strength** to 0% to see the original, then raise it to the desired amount. The default is 100%.
3. Use **Remove face chroma** on the attached file to clear it. Undo and redo restore the previous selection. The Style reset also restores the saved attachment and strength.

The layer works even when **Enable texture overrides** is off. The strength of the standard face maps, DirectX normals, skin detail and normal scattering are independent. The standard **Clear maps** command leaves this separate color correction in place. The control `appearance.mapFaceChromaStrength` appears through `humanoit_list_controls` only when the file is attached. Its range is 0–100 in integer percentage points.

The editable attachment travels inside the `.humanoit` project. Material export includes the correction in Face base color. A material export flattens this layer into the pigment, so keep the project if you need to adjust it later. For older editors that predate this attachment, retain an original copy or remove the layer before sharing.

## Data contract

Save an 8-bit RGB or opaque RGBA PNG, square, between 32 and 2048 pixels per side. Use 2048 for a detailed fit. Store raw channel values without a color profile. Match the Face normal image's tile and vertical convention. Row zero is at UV v = 1.

| PNG channel | Meaning |
|---|---|
| R | Signed correction to ln(R/G), centered at 128 |
| G | Signed correction to ln(B/G), centered at 128 |
| B | Confidence from 0 to 255 |
| A | Always 255 when present |

Compute the two differences in natural-log ratios from **linear RGB** after accounting for illumination. Keep the encoded differences independent of confidence. For each signed difference `d`, encode `128 + round(127 × clamp(d, −0.35, 0.35) / 0.35)`. Reserve zero confidence for missing, shadow-contaminated, occluded or otherwise unreliable pixels. The neutral unmeasured code is `[128, 128, 0, 255]`.

The loader weights the signed values by confidence once before texture filtering. It shares the existing texture array with other material layers. The fragment shader applies the strength to the filtered result and multiplies pigment by `[exp(dRG), 1, exp(dBG)]`. A single common scale restores the original linear luminance using weights `[0.2126, 0.7152, 0.0722]`. The map changes neither surface normals nor roughness. With no map, a completely neutral map or zero strength, the shader omits the additional sampling path.

## UV layout and projects

The attachment key is `mapFaceChroma`. Use the existing asset metadata with the SHA-256 content ID, name, width and height. Store an optional percentage in `look.mapFaceChromaStrength`.

- On the original editor's Face 1001 UV chart, leave the attachment's `chart` field absent.
- For the Petite Web layout, set `chart` to `petite-v1` only when the pixels were baked on that layout or converted through the editor. Reopening original paint on Web uses the normal project migration workflow. Conversion interpolates the correction with confidence weights at UV boundaries and writes a separate PNG.
- Keep a copy for each chart if you use both editors. Changing the metadata alone cannot move pixels between UV layouts. The original editor rejects a Petite-only correction.

The [private skin transfer workflow](../scripts/fit/skin-transfer/README.md) describes the calibration and evidence checks. Keep references, generated textures and project studies in private storage outside the checkout.
