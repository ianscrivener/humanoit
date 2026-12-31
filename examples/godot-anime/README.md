# Recreate an illustrated face in Godot 4

Open [project.godot](project.godot) in Godot and press **F5**. The head turns, blinks, looks sideways, smiles and rounds its mouth. The example runs without a character download or external textures. It was tested with Godot 4.8.

Humanoit's **Anime face rig** swaps in an illustrated head surface, eyes and mouth in the viewport. Turn it off while leaving Anime fill on to see the shape that goes into a rigged GLB. The following two approaches let you choose how much to replace in Godot.

## Keep the native head and change the shading

1. Import the GLB into Godot. In an inherited scene, select the head's `MeshInstance3D`. Under **Surface Material Override** assign a new **ShaderMaterial** to the skin surface only. Choose [face.gdshader](face.gdshader).
2. **Turn off Illustrated**. This keeps the original positions, eyes, mouth, UVs, skinning and blend shapes. The shader shades the surface in two tones.
3. Assign the skin's albedo to **Base Color** and set **Tint** to white. Use the imported base color texture or the matching **BaseColor** from **Export → Material maps**. Pick a texture that matches that surface's UVs. For a flat fill, leave the texture empty and choose a skin tint.

The shader reads RGB as sRGB color and ignores alpha. It uses opaque back-face culling. No normal, metallic or roughness textures are needed. **Key View** points toward the light in camera space. Try `(-0.6, 0.7, 0.65)` for light from the upper left. **Shadow** multiplies the darker band. Shading is self-contained, so scene lights and cast shadows do not affect it.

## Replace the head and keep facial animation

1. Export a **Rigged model** with facial shapes or choose **Game-ready GLB**. In Godot, find the mesh with blend shapes such as `eyeBlinkLeft`, `mouthSmileRight` and `jawOpen`. Move a slider to check the source. A skeleton alone won't drive the face.
2. Copy [face.tscn](face.tscn), [face.gd](face.gd) and [face.gdshader](face.gdshader) to your project's `res://` root. In an inherited scene add a `BoneAttachment3D` below the character's `Skeleton3D` and select the head bone. Instance **face.tscn** under the attachment. Keep **Demo** off. Assign the animated mesh to **Source**.
3. The sphere starts two units tall, centered at the origin, with +Y up and +Z forward. For a 22 cm head in a metre-scale scene, start with a uniform scale of 0.11. Rotate and translate the child to line up the eyes and jaw. Check the neck seam and hair with the head turned. The example has no neck or hair.
4. Hide the original head, eyes, brows, lashes and mouth pieces while keeping their animation tracks. If the body and face share a mesh, split the head in a modeling tool or mask the head triangles in a separate material first. Hiding the combined mesh also hides the body. Leave the blend-shape driver in the scene.
5. Play an animation that keys the source blend shapes, or set their weights in code. A neutral GLB has no automatic performance. For a quick standalone test with **Demo** off and no **Source**, call this on the illustrated face:

```gdscript
face.apply_channels({"eyeBlinkLeft": 1.0, "mouthSmileLeft": 0.8, "mouthSmileRight": 0.8})
# On a later frame, reset all channels.
face.apply_channels({})
```

### How the rig works

The sample tapers a unit sphere into a jaw, adds a nose and moves the chin in the vertex shader. The fragment shader draws eyes, iris highlights, lids and lips on the front using the original sphere coordinates. Keep **Illustrated** on for this mesh. Leave **Base Color** empty and tune **Tint**, **Iris** and **Ink**. The native face texture has different UVs.

[face.gd](face.gd) reads weights by [exported name](../../src/character/expressions.js). Missing inputs default to zero. Each call describes a complete pose.

| Input | Illustrated control |
| --- | --- |
| `eyeBlinkLeft/Right`, `eyeSquintLeft/Right` | Close each lid by blink plus 45% of squint. The character's left eye is on the viewer's right. |
| `eyeLookIn/Out`, `eyeLookUp/Down` on each side | Combine both eyes into one gaze. Positive X looks toward the viewer's right in front view. |
| `browInnerUp`, `browOuterUpLeft/Right` | Raise each brow by the larger weight. |
| `mouthSmileLeft/Right`, `jawOpen` | Average the smile weights, then move the chin and open the mouth with the jaw. |
| `mouthPucker`, `mouthFunnel` | Round the lips using the larger weight. |

This is an original approximation. It has no inner mouth geometry or separate eye meshes. For close profiles, model a tapered head with a neck transition, curved eye patches with movable irises clipped by the lids, and upper and lower lip strips around a recessed mouth. Drive these parts from the same controls. See Humanoit's [head and expression mapping](../../src/portrait/anime.js), [eyes](../../src/portrait/anime-eyes.js) and [mouth](../../src/portrait/anime-mouth.js) for the viewport implementation.
