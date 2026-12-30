# Community presets

Made a nice hand, leg, ring or character? Propose it here. Each preset is one JSON file. When a maintainer merges your pull request, it becomes a card in the editor with the next deploy, credited to you.

| Folder | What goes in it | Where people find it |
| --- | --- | --- |
| `hands/` | Hand shape, nails, skin detail and finger pose | **Hands → Shape** |
| `feet/` | Foot and lower leg shape, nails, skin detail and toe pose | **Feet → Shape** |
| `characters/` | A full character recipe: body, face, look, pose and clothing | **Explore Templates** |
| `accessories/` | An `.accessories.json` collection of rings, bands and anklets | **Clothing → Library** |

## Propose a preset

1. Export the file from the editor.
   - **Hands or feet:** choose **Save current** in the preset library. Open the menu on the saved card and choose **Share with the community**.
   - **Character:** choose **Export → Community character**.
   - **Accessories:** export the collection in **Settings → Integrations → Packages → Accessory packages**. Name the file after its package ID, such as `accessories/thin-bands.json`.
2. Enter a name and how you want to be credited, then choose **Copy and open GitHub**. GitHub opens a new file at the right path in a fork under your account.
3. Paste the preset, choose **Commit changes** and open the pull request against `dev`. Add a screenshot so people can see it.

You can also save the file in this folder and open the pull request as usual. The file name must match the `id` inside it. Check it locally with:

```bash
node --test tests/platform/community.test.mjs
```

The same check runs on every pull request.

## What can be included

Share only work you made or have the right to share. Accepted presets are public under the [MIT License](../LICENSE), like the rest of the repository. Don't submit the likeness of a private person without their permission.

A preset holds settings, not models. The check rejects:

- imported or generated files, such as scans, DNA, Creator files, custom hair and textures
- bodies or blends based on MetaHuman presets. Start from Petite, Anime or Neutral. The underlying character files stay under their publisher's terms.
- photo detail, lip maps and garments with embedded images
- files over 32 KB for hands and feet, 128 KB for accessories and 320 KB for characters

Need to share something larger, such as a hairstyle or skin? [Open an issue](https://github.com/azakhary/humanoit/issues/new/choose) and don't attach the files. A maintainer can publish it as a [library package](../docs/packages.md).

## Review

Maintainers open the preset in the editor, check it from several angles and confirm it's original. To improve a preset later, edit the same file and keep its ID.
