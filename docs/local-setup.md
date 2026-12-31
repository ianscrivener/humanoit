# Local setup

The local browser preview needs a private asset directory. It holds the character model and the material files. This page shows how to make that directory with one command.

## Desktop launchers

1. While online, install [Node.js](https://nodejs.org/) with npm (Node 24 recommended). Download and extract the repository into a writable folder.
2. On Windows, double-click **Humanoit.cmd** in the extracted folder. On Linux, mark **Humanoit.sh** executable and choose **Run in Terminal**. If the file manager only opens text files, run `sh Humanoit.sh` from that folder.
3. Approve installing the editor dependencies from npm. Review the private folder shown and the publisher terms for the character files. Type `I agree` only if you accept. To choose a different folder, cancel and use manual setup below.
4. Wait for [the local editor](http://localhost:5848/editor) to open. If the browser does not open, use that link in Chrome or Edge. Keep the launcher window open while you work. Save the project before pressing Ctrl+C to stop the editor.

**Next time, even without internet**, open the same launcher from the same folder. It builds the editor from local files and starts a server on this computer. Keep the extracted folder, including `node_modules` and the hidden `.env.local` file, and the separate private folder. If setup was interrupted, reconnect and open the launcher again.

These launchers use the source checkout. A fresh copy needs online setup. Install any optional Companion packages while connected. Cloud features such as Google image generation and Tripo still require internet access.

## Quick start

From the repository root, run:

```sh
npm ci
npm run setup:local
npm run dev
```

`npm run setup:local` does these steps:

1. It asks for the directory. The default is the value in `.env.local`, or `~/Humanoit`. If that folder is the checkout, the default is `~/HumanoitAssets`.
2. It shows a link to the [publisher terms](https://www.unrealengine.com/eula/unrealengine) and asks you to agree. The files include MetaHuman data from Epic Games. It downloads nothing until you agree.
3. It downloads the manifest from `https://humanoit.dev/character/manifest.json`.
4. It downloads each file that the manifest lists and checks its SHA-256 hash and size. A file that fails the check is not saved.
5. It writes `sha256.json` and `manifest.json`. The editor needs these two files.
6. It sets `HUMANOIT_PREVIEW_HOME` in `.env.local`. Git ignores this file.

The files come from `humanoit.dev`, the same source that the hosted editor uses. The download is about 83 MB. Run the command again at any time. It keeps each file that has a valid hash and downloads only the files that are missing or changed.

## Optional face presets

The default setup leaves the local library empty. For Sora 05 and Lexi, run `npm run setup:local -- --faces-only` in the checkout after the first setup. Review the [Humanoit content terms](https://humanoit.dev/licenses/index.html#library) at the prompt. The command verifies about 2.7 MB of presets and previews from humanoit.dev in the existing private Library folder. It leaves your character files and settings unchanged. Reload the editor and choose **Face → Shape → Face presets**. Repeat the command to repair missing or damaged files.

## Options

| Option | Use |
|---|---|
| `--faces-only` | Install just Sora 05 and Lexi in the existing preview. Uses the official library and cannot be combined with `--source`. |
| `--home <directory>` | Use this directory. The command does not ask. |
| `--source <url>` | Download from this URL instead of `https://humanoit.dev/character`. |
| `--yes` | Accept the default directory. The command does not ask for it. This does not accept the terms. |
| `--accept-terms` | Confirm that you reviewed and accept the publisher terms. Use this for scripted runs. |

The directory must be outside the checkout. Its parent directory must exist.

## Directory layout

```text
<home>/PrivateAssets/
  CharacterRuntime/   model.json, calibration.bin, five *.student files, sha256.json
  Materials/          foot.gz, lining.bin, makeup-*.gz files, manifest.json
  Library/            optional, can be empty
```

The editor rejects `CharacterRuntime` and `Materials` if they hold extra files. Do not put other files in these two folders.

`Library` holds the optional face, pose and anatomy tools. The editor starts when `Library` is empty. To add the tools, see [Browser preview](packages.md#browser-preview).

## Errors

| Message | Cause | Action |
|---|---|---|
| `Review the terms, then run again with --accept-terms` | The command cannot ask because it has no terminal. | Review the terms. Then add `--accept-terms`. |
| `Unexpected model inventory` | `CharacterRuntime` has a missing or extra file. | Run `npm run setup:local` again. Remove each extra file that the command reports. |
| `Unexpected material inventory` | `Materials` has a missing or extra file. | Do the same action. |
| `ENOENT ... realpath` | `HUMANOIT_PREVIEW_HOME` points to a folder that does not exist. | Run `npm run setup:local`. |
| `Unexpected model directory` | The saved directory, or `PrivateAssets/CharacterRuntime` in it, is a link or differs in upper and lower case from the folder on the disk. | Run `npm run setup:local` again. If you set `HUMANOIT_HOME`, correct it, because it overrides the saved directory. Replace a link inside the directory with a folder. |
| `Model digest mismatch` or `Material mismatch` | A file changed after the download. | Run `npm run setup:local` again. It replaces the changed file. |
| `Choose a directory outside the checkout` | The directory is inside the repository. | Choose another directory. |
