# Convert a MetaHuman garment for Humanoit

This guide converts a MetaHuman clothing package (`.mhpkg`) into a Humanoit garment (`.garment.json`). The example is `rw_babytee.mhpkg`.

> **Status:** This is a plan. Nobody has tested the full process yet.

## Before you start

You need:

- Unreal Engine, at a version that can open the package
- Blender
- A Humanoit checkout with the local character files installed
- A saved Humanoit project that contains your character

Check the license of the garment. Keep the converted files private unless the license lets you share them.

## 1. Export from Unreal

1. Import the `.mhpkg` file into an Unreal project that has MetaHuman enabled.
2. Find the garment mesh, `SK_RW_BabyTee`.
3. Export it as FBX.
4. Export the source body, `RW_Female_BaseMesh_A_CombinedSkelMesh`, as FBX.
5. Export the BaseColor, Normal and ORM textures as PNG.

`SK_RW_BabyTee_Layer_Jacket` is a second version that fits under a jacket. Use it only for that purpose.

## 2. Export your Humanoit body

Save a copy of your project as `$HOME/PrivateFit/model.humanoit`. Then run this command from the Humanoit checkout:

```sh
node scripts/fit/room.mjs packet \
  "$HOME/PrivateFit/model.humanoit" "$HOME/PrivateFit/body.json"
```

`body.json` contains the body of your character in the spread-arm fitting pose. Make a new packet if you change the body. Keep this file out of the repository.

## 3. Fit the garment in Blender

1. Import the garment and the source body.
2. Build a mesh from the `positions` and `indices` in `body.json`.
3. Pose the source body and the garment to match the Humanoit body.
4. Adjust the garment to the shape of the Humanoit body.
5. Correct each place where the body shows through the garment.
6. Apply all transforms and modifiers.
7. Triangulate the mesh.
8. Remove unused vertices and triangles with no area.

Keep the mesh within these limits:

| Item | Limit |
| --- | --- |
| Vertices | 40,000 |
| Triangles | 80,000 |
| Mesh parts | 24 |
| Coordinates | -2,000 to 2,000 mm |

## 4. Convert the coordinates

Humanoit uses millimetres. +Y is up, +Z is forward and +X is the left side of the wearer.

Use this table if the character faces -Y in Blender and the scene is in metres:

| Humanoit | Blender |
| --- | --- |
| X | `x * 1000` |
| Y | `z * 1000` |
| Z | `-y * 1000` |

## 5. Write the garment file

Save the mesh as `babytee.garment.json`. This example has one triangle:

```json
{
  "version": 1,
  "items": [
    {
      "id": "babytee",
      "type": "projectGarment",
      "name": "Baby tee",
      "geometry": {
        "version": 1,
        "parts": [
          {
            "region": "jersey",
            "positions": [-100, 1100, 220, 100, 1100, 220, 0, 1300, 220],
            "indices": [0, 1, 2],
            "uv": [0, 0, 1000, 0, 500, 1000]
          }
        ]
      }
    }
  ]
}
```

- `positions` is a flat list of X, Y and Z values.
- `indices` starts at 0 and has three values for each triangle.
- `uv` has two values for each vertex. Humanoit multiplies them by 0.001. Start with the original UVs multiplied by 1,000.
- Do not add an `anchor`. That field is for rigid props.

## 6. Check the fit

```sh
node scripts/fit/room.mjs render "$HOME/PrivateFit/body.json" \
  "$HOME/PrivateFit/pass1" "$HOME/PrivateFit/babytee.garment.json"
```

Use a new output folder for each run. Look for gaps, overlaps and wrong scale.

## 7. Import the garment

1. Save a copy of your Humanoit project.
2. Import `babytee.garment.json`. An MCP client can use `humanoit_import_garment`.
3. Hide each top that the tee replaces.
4. Bend the arms and the torso. Then check the fit again.

## 8. Add the textures

Each image can be up to 512 px on each side.

| Unreal texture | Humanoit map | Preparation |
| --- | --- | --- |
| BaseColor | `colorMap` | Resize |
| Normal | `normalMap` | Resize. Invert the green channel if the map uses the DirectX format |
| ORM, red channel | `occlusionMap` | Extract the channel and resize |
| ORM, green channel | `roughnessMap` | Extract the channel and resize |

`colorMap` multiplies the dye color. Start with a white dye. Check the position and scale of the texture. If they are wrong, adjust the UVs or the map scale.

## What does not convert

- Unreal cloth simulation and physics
- Automatic resizing from the MetaHuman outfit system
- Unreal material effects, such as logos, wear and color regions
- Full-resolution textures

The finished garment bends with the body, but it does not drape like loose cloth. For loose cloth, make a sewn pattern in Humanoit.
