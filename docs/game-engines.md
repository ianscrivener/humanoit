# Game engine materials

Use this guide to rebuild a character's materials in Unreal Engine, Unity or another engine. It covers **Export → Game-ready GLB** and **Export → Material maps** from the Realistic renderer.

A GLB carries standard glTF materials. The editor adds live effects on top, so some of the look needs a shader in your engine. The last column lists what stays behind.

| Material | Channels | Setup | Not exported |
|---|---|---|---|
| **Eyes** (`Cornea and iris`) | Base color is sRGB and opaque. Normal holds the iris relief. In the shared corneal map, red is transmission and green is thickness. | Read clearcoat, IOR, transmission and thickness from the glTF extensions if your importer supports them. Otherwise add a smooth clear coat above the base color and normal. | The tear line along the lower lid and view-dependent refraction |
| **Skin** | Base color is sRGB. Normal and metallic-roughness are linear, with roughness in green and metallic in blue. | Use a subsurface profile. For a clean base color, use **Material maps** (below) instead of the GLB textures. | Live skin scattering |
| **Hair cards** (`Hair contour`) | Base color is a mostly neutral strand pattern with coverage in alpha. `COLOR_0` holds the pigment. The anisotropy map is linear, with direction in red and green and strength in blue. | Multiply base color by `COLOR_0`. Render both sides. | The editor's strand lighting |
| **Hair volume** | Base color holds soft streaks. `COLOR_0` holds the pigment. | Multiply base color by `COLOR_0`. Keep it beneath the cards. | The editor's strand lighting |

Exports made before 22 December 2026 store iris height in the alpha of the eye base color. Treat that alpha as height centered on 0.5, not as opacity, or export the character again.

## VRM avatars

Use **Export → VRM avatar** on a character that supports **Game-ready GLB**. The editor fits a neutral T-pose with 52 humanoid bones. The avatar keeps your character’s proportions and fitted outfit. You can keep editing after export. The current pose and motion clips stay in the project.

Choose **VRM 1.0** unless your viewer requires **VRM 0.0**. Both formats include the 51 individual facial shapes along with controls for blinking, gaze, vowels and emotions. Each preset has its own morph target on each affected mesh, so resetting one vowel leaves the others and the capture channels alone. Try a blink and a smile in your viewer to check the result. The avatar uses glTF materials, so the notes on skin, eyes and hair above also apply.

The file includes the author name you enter. Its permissions specify noncommercial use by the author only and prohibit redistribution. Source asset terms still apply. Review the [component terms](../LICENSES.md) before exporting.

## Colors in Godot

Hair, brows, lashes, facial hair and the inside of the mouth keep their color in `COLOR_0`. Godot 4.7.2 imports it and leaves it switched off, so these parts come out white. Save this script in the project, choose it as **Import Script** in the import settings of the GLB, and import again:

```gdscript
@tool
extends EditorScenePostImport

func _post_import(scene):
	for node in scene.find_children("*", "MeshInstance3D"):
		for i in node.mesh.get_surface_count():
			if node.mesh.surface_get_format(i) & Mesh.ARRAY_FORMAT_COLOR:
				node.mesh.surface_get_material(i).vertex_color_use_as_albedo = true
	return scene
```

Choose **Godot Humanoid** under **Game bone names** and the bones carry the names of Godot's humanoid profile.

## Illustrated face in Godot

The Anime viewport replaces the standard head, eyes and mouth. Rigged GLBs keep the standard geometry. Run the [Godot 4 example](../examples/godot-anime/README.md) to try cel shading on the native mesh or drive a separate illustrated face from the GLB's facial expressions.

## Skin in Unreal Engine

1. Choose **Export → Material maps** for the face and body, or **Face textures** for the face alone.
2. Import **BaseColor** as sRGB. Turn sRGB off for every other map. `materials.json` in the ZIP lists the color space of each one.
3. Flip the green channel of **Normal**. Humanoit uses the OpenGL convention and Unreal uses DirectX.
4. Connect **Occlusion** to ambient occlusion. Don't multiply it into the base color.
5. Set the shading model to **Subsurface Profile**.

The base color in the GLB already includes some local shading. **BaseColor** in the ZIP does not.

## Masked hair

The detailed cards use `BLEND`. If your engine needs masked hair, start with an opacity cutoff of `0.24` for the cards and `0.47` for the volume when its texture has alpha. Humanoit uses these values for its own lighter hair. If the hairline still forms clumps, try dithered opacity with temporal anti-aliasing, or alpha to coverage with MSAA.

## Geometry only

Set **GLB textures** to **None · Geometry only** when you bring your own materials or render an untextured figure. Assistants can call `humanoit_export` with `"textures":"none"`. The setting covers **Rigged model**, **Game-ready GLB** and **Animation rig**, and goes back to **Embedded** each time you open the dialog.

The file keeps the mesh, UVs, rig, shape keys and clips. Each material slot becomes a plain material that keeps its name, tint and finish. There are no images, vertex colors or tangents.

By default, lash cards, hair cards and the soft hairline of the classic cuts are left out, because an image draws their outline. Peach fuzz is left out too. Brow, beard and lash strands stay as solid geometry. With **Face fidelity**, hair that is normally projected onto the skin is exported as strands, which can add many vertices.

### Game hair

For an untextured statue, set **Game hair** to **Closed shell** and **Game brows and lashes** to **Solid**, then choose **Game-ready GLB**. The equivalent `humanoit_export` arguments are

```json
{"preset":"game","name":"judge_01","textures":"none","hair":"shell","cards":"solid"}
```

- **Closed shell** builds a smooth, closed surface from the visible fitted hairstyle. It follows the head joint. Separate locks can form separate closed pieces. Fine flyaways, strand colors and simulated motion are left out.
- **Strands** writes opaque, double-sided ribbons along the fitted Hair Studio strands. This can produce large files. Classic cuts keep their modeled locks. **None** omits head hair.
- **Solid** approximates each visible brow and eyelid fringe with a closed band that follows facial shape keys. **Omit** removes both brows and lashes. Neither choice removes a beard.

These controls also work with embedded textures. Leave them at **Default** or omit the arguments to keep the standard export. The choices reset when you reopen the dialog.

Epic's terms apply to the character geometry, rig and textures in these exports. See [licenses and credits](../LICENSES.md).
