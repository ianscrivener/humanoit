# Import a MetaHuman character

Humanoit opens the body, face and clothing of an editable MetaHuman Character package (`.mhpkg`) as a new project. If you cancel the import, your current project stays open. Humanoit does not bundle MetaHuman packages.

## What you need

- Your own `.mhpkg` file of one editable character. The limit is 1 GiB when your browser reports at least 8 GB of device memory. Otherwise it is 256 MB, including when your browser does not report device memory. Assembled characters, clothing packages and packages with several characters are refused.
- Body, face and map data must be uncompressed. The editor cannot decode Oodle blocks. If it encounters compressed data while importing, it stops before opening a project.
- Use a file you have permission to import. Review the [asset notices](../LICENSES.md#local-inputs) before sharing the result.

## Import

1. Choose **Import file** in the menu and pick the `.mhpkg` file.
2. For a package with maps, Companion may ask for the map layout in a window titled **Open older project**. If you decline, or the maps cannot be converted, the character opens without them.
3. The character opens as a new project. Choose **Skip clothing** to leave the outfit out. A short summary says what was carried over and what was not. **Cancel** works until the character starts to open.

## What is carried over

| Part | How |
| --- | --- |
| Body | From the body state of the file. The surface and joints are kept. For a character with its own body controls, new controls are estimated from the surface. |
| Face | From the face state of the file, with its detail strength, head scale and surface relief. The head can differ from Creator by a few millimetres. Humanoit calculates the neck transition. |
| Eyes | Each eye keeps its own settings, drawn with Humanoit's iris and sclera maps. Turning off **Custom sclera tint** lets the tint follow the skin. If the file supplies a tint without a switch, Humanoit uses that tint. |
| Maps | The color and normal maps of the face and body which the file holds. On Humanoit's own body they are converted to its layout at 4096 pixels, which makes the project file larger. |
| Clothing | Up to 16 items which are stored in the file, with up to 12 maps in all. Each garment keeps its own skin weights and the look of its author. One **Undo** takes all of them off. |

Clothing must be present in the package and uncompressed. When the package contains several instances, Humanoit fits only the outfit of a unique `DefaultInstance`. Without a unique default, export a package with a single instance. Clothing that refers only to external library files is unavailable. The [garment limits](garment-fit.md#stored-maps-and-the-look-of-the-author) apply. Save a project to keep the outfit. Hide or remove these layers before model export.

The importer skips hair, brows, lashes, beard, makeup, and the mouth and skin materials. A body without a finished color map keeps Humanoit's own body skin, whose tone can differ from the face.

The project keeps the converted body, face, maps and clothing. Check the rights to clothing and maps before sharing the project. Body and face attachments retain their package origin for export notices, even if the editor converted the map layout. It does not keep the `.mhpkg` file or the summary. Keep your original file if you want to import it again.
