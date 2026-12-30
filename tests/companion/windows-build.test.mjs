import assert from 'node:assert/strict'
import {mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import test from 'node:test'
import {strFromU8, unzipSync} from 'fflate'
import {buildWindows} from '../../companion/windows/build.mjs'

async function fixture(t) {
  const out = await mkdtemp(join(tmpdir(), 'Humanoit & tests! '))
  t.after(() => rm(out, {recursive: true, force: true}))
  const stage = join(out, 'stage')
  const node = Buffer.alloc(256)
  node.write('MZ')
  node.writeUInt32LE(0x80, 0x3c)
  node.write('PE', 0x80)
  node.writeUInt16LE(0x8664, 0x84)
  const entries = {
    'bin/node.exe': node,
    'bin/LICENSE': 'Node license',
    'companion/main.mjs': 'console.log("companion")',
    'companion/native.mjs': 'export function nativeRuntime() {}',
    'scripts/cloth-bake/solve.py': 'solver',
    'scripts/cloth-bake/garment.py': 'garment',
    'scripts/speech/metahuman.py': 'voice',
    'node_modules/example/index.js': 'example',
  }
  for (const [name, contents] of Object.entries(entries)) {
    await mkdir(dirname(join(stage, name)), {recursive: true})
    await writeFile(join(stage, name), contents)
  }
  return {stage, out, arch: 'x64', entries}
}

test('Windows ZIP keeps a single portable folder and an explicit, separate cloth setup', async t => {
  const options = await fixture(t)
  const zip = await buildWindows(options)
  assert.equal(zip, join(options.out, 'humanoit-companion-windows-x64.zip'))
  const files = unzipSync(await readFile(zip))
  const prefix = 'Humanoit Companion/'
  const contents = name => strFromU8(files[prefix + name])
  assert.ok(Object.keys(files).every(name => name.startsWith(prefix) && !name.includes('\\')))
  for (const [name, data] of Object.entries(options.entries)) {
    assert.deepEqual(Buffer.from(files[prefix + name]), Buffer.from(data))
  }
  const launch = contents('Start Humanoit Companion.cmd')
  const setup = contents('Set Up Cloth Baking.cmd')
  for (const cmd of [launch, setup]) {
    assert.match(cmd, /pushd "%~dp0"/i)
    assert.match(cmd, /DisableDelayedExpansion/i)
    assert.doesNotMatch(cmd, /(?<!\r)\n|executionpolicy|runas|start-process|schtasks/i)
  }
  assert.match(launch, /"bin\\node\.exe" "companion\\main\.mjs"/)
  assert.doesNotMatch(launch, /setup|python|git|uv\.exe/i)
  assert.doesNotMatch(setup, /vcvars64|vswhere|Visual Studio/i)
  assert.match(setup, /"bin\\node\.exe" "companion\\windows\\setup\.mjs"/)
  assert.match(contents('companion/windows/setup.mjs'), /installCloth/)
  assert.match(contents('README.txt'), /Ctrl\+C/)
  assert.deepEqual((await readdir(options.out)).sort(), ['humanoit-companion-windows-x64.zip', 'stage'])
})

test('Windows packaging refuses mislabeled runtimes and incomplete staging', async t => {
  const options = await fixture(t)
  await assert.rejects(buildWindows({...options, arch: '../x64'}), /Unsupported Windows/)
  await assert.rejects(buildWindows({...options, arch: 'arm64'}), /Windows arm64 executable/)
  await rm(join(options.stage, 'companion/main.mjs'))
  await assert.rejects(buildWindows(options), /Missing staged file: companion\/main.mjs/)
  assert.deepEqual(await readdir(options.out), ['stage'])
})

test('Windows packaging refuses links and paths that collide on extraction', async t => {
  const options = await fixture(t)
  await writeFile(join(options.stage, 'readme.txt'), 'overrides README.txt')
  await assert.rejects(buildWindows(options), /Duplicate Windows/)
  await rm(join(options.stage, 'readme.txt'))
  await symlink(options.out, join(options.stage, 'outside'), 'junction')
  await assert.rejects(buildWindows(options), /regular file or directory/)
})
