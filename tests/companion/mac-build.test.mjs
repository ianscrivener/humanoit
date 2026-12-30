import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { buildMac } from '../../companion/macos/build.mjs'

const run = promisify(execFile)

test('Mac packages reject unsupported architectures', async () => {
  await assert.rejects(buildMac({ arch: 'arm' }), /Unsupported macOS architecture/)
})

test('Mac launcher resolves bundled Node and script after extraction to a path with spaces', {
  skip: process.platform !== 'darwin',
}, async t => {
  const output = resolve('output')
  await mkdir(output, { recursive: true })
  const out = await mkdtemp(join(output, 'Mac companion test '))
  t.after(() => rm(out, { recursive: true, force: true }))
  const stage = join(out, 'stage')
  await mkdir(join(stage, 'bin'), { recursive: true })
  await mkdir(join(stage, 'companion'))
  await writeFile(join(stage, 'companion/main.mjs'), 'throw new Error("must not execute")')
  // A tiny stand-in reports exactly what the launcher passes to Node. No loopback or setup.
  const probe = join(out, 'probe.c')
  await writeFile(probe, `#include <stdio.h>
#include <unistd.h>
int main(int argc, char **argv) {
    if (argc != 3 || access(argv[2], R_OK)) return 1;
    printf("%s\\n%s\\n%s\\n", argv[0], argv[1], argv[2]);
    return 0;
}`)
  const arch = process.arch
  const target = arch === 'arm64' ? 'arm64' : 'x86_64'
  await run('xcrun', ['clang', '-arch', target, probe, '-o', join(stage, 'bin/node')])
  await assert.rejects(buildMac({ stage, out, arch: arch === 'arm64' ? 'x64' : 'arm64' }), /lipo/)
  const zip = await buildMac({ stage, out, arch })
  assert.equal(zip, join(out, `humanoit-companion-macos-${arch}.zip`))
  await rm(stage, { recursive: true })
  const extracted = join(out, 'Extracted files')
  await run('ditto', ['-x', '-k', zip, extracted])
  const app = join(extracted, 'Humanoit Companion.app')
  await run('codesign', ['--verify', '--strict', app])
  const executable = join(app, 'Contents/MacOS/HumanoitCompanion')
  await run('lipo', [executable, '-verify_arch', target])
  const { stdout } = await run(executable, ['--check'], { cwd: out })
  const [node, ...args] = stdout.trimEnd().split('\n')
  // macOS reports /private/tmp as /tmp. Compare the files, not the spelling.
  assert.equal(await realpath(node), await realpath(join(app, 'Contents/Resources/runtime/bin/node')))
  assert.deepEqual(args, [
    '--check',
    'companion/main.mjs',
  ])
})
