# Humanoit licenses

The [MIT License](LICENSE) covers original Humanoit code and documentation, including the editor and Companion. It also covers the three Soft Porcelain v1 texture maps listed below. For these maps, “Software” in the license includes the PNG files. Keep the copyright and permission notices when distributing copies or substantial portions of the code or maps.

Except for the three Soft Porcelain maps, the grant excludes models, data, artwork and media. It also excludes third-party material, branding, private inputs and material pending rights review. Check the terms below for each component you use or distribute, including any assets embedded in an export. See the [editor credits](public/licenses/index.html) for the notices included in the web build.

## Articulated accessory modules

The attachment schema, runtime, synthetic meshes, GLB reader, image preservation and contact checks
in `src/accessories` and the related tests adapt version 1 of the [Humanoit Plugin Suite](https://github.com/grtninja/Humanoit-Plugin-Suite)
accessory modules. Copyright (c) 2026 Forgekeeper Studios. The [MIT notice](src/accessories/LICENSE)
is included in the browser and Companion dependency notices. The integration uses Humanoit's
installed Three.js stack. No original character, garment, animation, texture or trained model is included.

## Optional local beard analysis

The source-only adapter accepts masks or a user-provided [prashants975 beard segmentation checkpoint](https://github.com/prashants975/Beard-Hair-Image-Segmentation/blob/main/models/best_hair_117_epoch_v4.pt). The repository license does not establish permission to redistribute every training input or weight. Review the publisher and [Ultralytics terms](https://www.ultralytics.com/license) for your use. No detector weights, Python environment or fitted data are supplied. See [local setup](skills/humanoit-hair/references/beard.md).

## Code and runtimes supplied with the editor

| Component and scope | License or notice |
| --- | --- |
| NixieFX controls in `src/app/nixie/` | [NixieFX MIT license](public/licenses/NixieFX.txt) |
| Curl mathematics adapted from [GroomLab](https://github.com/thekesslereffect/groomlab/tree/596391487a37e20f6216fed06666a637609be96e) in `src/hair-studio/lock-curl.js` | [Apache 2.0](public/licenses/GroomLab-LICENSE.txt) and [notice and modifications](public/licenses/GroomLab-NOTICE.txt) |
| [AnyHair v1.3.0](https://github.com/baitouwuya/any-hair/releases/tag/v1.3.0) solver in `public/hair-solver/`, plus `alembicExport.ts` and `types.ts` in `src/hair-studio/` | [Apache 2.0](public/hair-solver/LICENSE) and [baitouwuya notice](public/hair-solver/NOTICE.txt) |
| MediaPipe Tasks Vision and browser WebAssembly dependencies | [MediaPipe](public/licenses/MediaPipe.txt) and [native dependencies](public/licenses/Native-Web.txt) |
| Scattering in `src/precision/` | [Separable SSS](public/licenses/SeparableSSS.txt) |
| Bundled packages and fonts | [Dependency licenses](public/licenses/Dependencies.txt) |

Companion includes dependency notices in `mcp/Dependencies.txt`, including the MIT and zlib notices for the pako compressor. Archives that bundle Node.js also include `bin/LICENSE`.

The 22 makeup, lash and bite illustrations in `public/thumbs/features/` are Humanoit artwork generated from text prompts with OpenAI Sunburst 2.6. No third-party images or character assets were used as generation inputs. The 12 eye preset illustrations in the same folder are original procedural artwork. The artwork exclusion above applies to both sets.

The Petite card in `public/thumbs/bodies/petite.webp` and the Neutral and Sora 05 cards in `public/thumbs/faces/` are flattened still images rendered from Humanoit presets. The artwork exclusion above applies. The images contain no editable rig, character model or source maps. See the [publisher terms for rendered images](https://www.unrealengine.com/eula/content).

The Evan starter card in `public/thumbs/bodies/evan.webp` is an original illustration made from drawn shapes. The four short hairstyles are original procedural designs. Neither uses a packaged character mesh, hair archive or photograph.

The two Anime cards in `public/thumbs/bodies/anime.webp` and `public/thumbs/faces/anime.webp` are original Humanoit artwork. They combine the standalone procedural Anime head with drawn shapes. No packaged character model, hairstyle archive, reference photograph or project thumbnail is embedded in either image. The artwork exclusion above applies.

## Local inputs

The editor checks the loaded character profile and relevant attachments before export. Native exports from the fully upgraded Petite profile skip the character package dialog. Older profiles and imported package assets may still trigger it. This check does not grant redistribution rights or change the terms of any input.

| Package or input | License or notice |
| --- | --- |
| Humanoit Starter v7 | Built-in Humanoit recipes for the Petite, Anime and Evan bodies, Neutral and Anime faces, hands, feet, clothing and After Hours looks. Character data, the optional Shadow Blonde package and fabric maps remain separate. |
| Silver jewelry v1 | Included procedural accessory recipes and editor previews. The reference photograph and character data are excluded. User-created packages retain their own terms. |
| Lexi v1 | Humanoit face controls, portrait and appearance maps. See [content terms](public/licenses/index.html#library). |
| Sora 05 v1 | Humanoit face controls and appearance maps, including generated lip detail. No reference photographs, preview, project or character mesh. See [content terms](public/licenses/index.html#library). |
| Shadow Blonde · Layered Waves v1 | Humanoit procedural curves, artist edits and mannequin preview. The original strand file was reproduced from authored lock paths without the portrait solver. See [content terms](public/licenses/index.html#library). |
| Soft Porcelain v1 | [MIT License](LICENSE) for `color.png`, `gray.png` and `normal.png` in `Addons/skin/porcelain/`. You may use, modify and redistribute these maps, including commercially and outside Humanoit. The reference photo and character model are excluded. |
| User-provided [MetaHuman character packages](docs/metahuman-import.md) | Review the [publisher terms](public/licenses/Unreal-Engine.txt) and the terms of each imported asset before sharing. No character package or decoder is included. |
| Character models, rig data, textures and private DNA migration records | [Publisher terms](public/licenses/Unreal-Engine.txt) and [OpenRigLogic license](public/licenses/OpenRigLogic.txt) for the corresponding components. |
| Momentum Human Rig, pose data and studio maps | [Apache 2.0](public/body/LICENSE.txt) and [Meta notice](public/body/NOTICE.txt) |
| Photo hair generation with SAFE-Hair | The [model and reference data licenses](public/licenses/SAFE-Hair.txt) limit this combination to internal noncommercial research. Companion downloads these inputs separately. |
| Face and pose landmark models | [MediaPipe model sources and notices](public/licenses/MediaPipe.txt) |
| Preprocessed facial and lower leg anatomy | [BodyParts3D, CC BY 4.0](public/licenses/BodyParts3D.txt) · [20130619 archive](https://dbarchive.biosciencedbc.jp/data/bodyparts3d/20130619/) |
| Local Stocking detail package in `Addons/stockings` and associated behavior | Adapted from Sakura Rabbit’s updated Stocking Tears project. Sources include `Wazi_Normal_Tension.psd`, `Fabric_Linen_Normal.png`, the `Resources/dong` stocking masks, the pull and contour scripts and the tear and fabric shaders. Third-party material. Distribution pending review. |
| Footsie 2 v2 · Standing study and fitted identity | [Humanoit content terms and attribution](public/licenses/index.html#footsie2). The editor downloads the fitted controls, skin detail, animation, attachments and modified [BodyParts3D atlas](public/licenses/BodyParts3D.txt). Original study inputs and the source rig remain private. |
| Local After Hours textile detail v1 in `Addons/textiles` | Private material maps generated with Google Nano Banana from user-provided fabric samples. [Gemini API terms](https://ai.google.dev/gemini-api/terms) and the source owners’ rights apply. The references, generated images and derivatives have no redistribution clearance and are excluded from the source, web build and Companion installer. |
| MetaHuman Speech models and face mapping | Check the agreement supplied with the local speech package, including [publisher terms](public/licenses/Unreal-Engine.txt) for covered technology. |
| Cloth baking | The separately installed [NeDO Blender integration](https://github.com/Ni-zav/nedo-blender/blob/50feb2ca5fa6e9c20010ca0a78c32f7b3c757720/THIRD_PARTY_NOTICES.md) uses GPL-3.0-or-later and documents Apache-2.0 upstream components. On Windows, setup downloads its official [prebuilt accelerator](https://pypi.org/project/nedo-blender-native/1.6.2/) and the MIT-licensed [Zig compiler](https://github.com/ziglang/zig/blob/master/LICENSE) from PyPI. Humanoit distributes neither. [NeDO-Metal](https://github.com/eDeveloperOZ/NeDO-Metal/blob/6322482fb651c9f0c5016c982587b8d3acc442a2/LICENSE) uses Apache 2.0. The optional CUDA graph path uses a user-installed [PyTorch](https://github.com/pytorch/pytorch/blob/main/LICENSE) (BSD-style license); no PyTorch or CUDA binaries are bundled. |
