import * as T from 'three'
import {compactGlb} from '../../src/rig/sparse.js'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixtures} from '../../src/accessories/catalog.mjs'
import {mountAccessory, addAccessories} from '../../src/accessories/runtime.mjs'

function frame() {
  const names = ['head', 'pelvis', 'spine_05', 'clavicle_l', 'hand_l']
  const joints = new Float32Array([0,1.6,0, 0,1,0, 0,1.4,0, .1,1.4,0, .4,1,0])
  const rotations = Float32Array.from(names.flatMap(() => [0,0,0,1]))
  return {names, joints, rotations, restRotations: rotations.slice()}
}

function character(sample) {
  const out = new T.Group()
  for (const [i, name] of sample.names.entries()) {
    const bone = new T.Bone()
    bone.name = name
    bone.position.fromArray(sample.joints, 3 * i)
    bone.quaternion.fromArray(sample.rotations, 4 * i).normalize()
    out.add(bone)
  }
  out.updateMatrixWorld(true)
  return out
}

function world(mesh, index) {
  return mesh.getVertexPosition(index, new T.Vector3()).applyMatrix4(mesh.matrixWorld)
}

function near(actual, expected, tolerance = 0.000002) {
  assert.ok(actual.distanceTo(expected) < tolerance,
    actual.toArray().join() + ' differs from ' + expected.toArray().join())
}

async function roundtrip(t, out, animations, compact = false) {
  // Node provides Blob.arrayBuffer, browsers use FileReader in GLTFExporter.
  if (!globalThis.FileReader) {
    globalThis.FileReader = class {
      async readAsArrayBuffer(blob) {
        this.result = await blob.arrayBuffer()
        this.onloadend()
      }
    }
    t.after(() => { delete globalThis.FileReader })
  }
  const {GLTFExporter} = await import('three/examples/jsm/exporters/GLTFExporter.js')
  const {GLTFLoader} = await import('three/examples/jsm/loaders/GLTFLoader.js')
  const raw = await new GLTFExporter().parseAsync(out, {binary: true, trs: true, animations})
  const bytes = compact ? compactGlb(new Uint8Array(raw)).buffer : raw
  const jsonLength = new DataView(bytes).getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonLength)))
  const imported = await new GLTFLoader().parseAsync(bytes, '')
  const mixer = new T.AnimationMixer(imported.scene)
  if (animations.length) mixer.clipAction(imported.animations[0]).play()
  return {json, scene: imported.scene, seek(time) {
    mixer.setTime(time)
    imported.scene.updateMatrixWorld(true)
  }}
}

test('rigid preview neutralizes the skull rest basis, follows turns and respects global scale', async () => {
  const [horn] = fixtures(), sample = frame(), parent = new T.Group()
  const rest = new T.Quaternion().setFromEuler(new T.Euler(.35, -.2, .6))
  rest.toArray(sample.restRotations)
  rest.toArray(sample.rotations)
  parent.scale.setScalar(1.5)
  parent.position.set(1, 2, 3)
  horn.scale = [1.2, 1, .7]
  horn.rotation = [0, 25, 0]
  const before = structuredClone(horn)
  const rig = mountAccessory(T, horn, parent, sample)
  await rig.ready
  const local = new T.Vector3().fromArray(horn.parts[0].positions)
    .multiply(new T.Vector3(...horn.scale)).applyAxisAngle(new T.Vector3(0,1,0), 25 * Math.PI / 180)
    .add(new T.Vector3(...horn.offset))
  const head = new T.Vector3().fromArray(sample.joints)
  near(world(rig.meshes[0], 0), local.clone().add(head).applyMatrix4(parent.matrixWorld))
  const turn = new T.Quaternion().setFromEuler(new T.Euler(0, .7, 0))
  turn.clone().multiply(rest).toArray(sample.rotations)
  rig.update(sample, .3)
  near(world(rig.meshes[0], 0), local.applyQuaternion(turn).add(head).applyMatrix4(parent.matrixWorld))
  rig.dispose()
  assert.deepEqual(horn, before)
  assert.equal(parent.children.length, 0)
})

test('GLB roundtrip keeps parent bindings, bind transforms, weights, labels, material and animated vertices', async t => {
  const [horn, chain, wing] = fixtures(), items = [horn, chain, wing], sample = frame()
  const rest = new T.Quaternion().setFromEuler(new T.Euler(.45, .2, -.4))
  rest.toArray(sample.restRotations, 4)
  rest.toArray(sample.rotations, 4)
  chain.joints[1].pose = [0, 0, 12]
  chain.motion.sway = 0
  chain.tracks = [{joint: 1, times: [0, .5, 1],
    values: [0,0,0,1, 0,Math.sin(.35),0,Math.cos(.35), 0,0,0,1]}]
  wing.motion.twist = 15
  wing.motion.curl = 5
  const copy = structuredClone(items)
  const clips = [], out = character(sample), parent = new T.Group()
  const rigs = items.map(item => mountAccessory(T, item, parent, sample))
  const dispose = await addAccessories(T, out, items, clips, sample)
  t.after(() => { dispose(); rigs.forEach(rig => rig.dispose()) })
  assert.equal(clips.length, 1)
  assert.equal(clips[0].duration, 2)
  const {json, scene, seek} = await roundtrip(t, out, clips)
  assert.equal(json.skins.length, 3)
  for (const [i, item] of items.entries()) {
    const mesh = scene.getObjectByName(item.parts[0].name)
    const raw = json.nodes.find(n => n.name === mesh.name)
    assert.equal(raw.extras.accessory.label, item.label)
    assert.equal(mesh.material.name, item.parts[0].material.name)
    assert.equal(mesh.material.color.getHexString(), item.parts[0].material.color.slice(1).toLowerCase())
    assert.equal(json.skins[raw.skin].skeleton, json.skins[raw.skin].joints[0])
    const prefix = raw.extras.accessory.paletteOffset
    assert.equal(prefix, 2)
    assert.equal(mesh.skeleton.bones[prefix].parent.parent.name, item.anchor)
    assert.deepEqual(mesh.skeleton.bones.slice(prefix).map(b => b.name), item.joints.map(j => j.name))
    const socket = rigs[i].group.matrixWorld
    const bindPoint = new T.Vector3().fromArray(item.parts[0].positions).applyMatrix4(socket)
    near(new T.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, 0), bindPoint)
    for (const [j, inverse] of mesh.skeleton.boneInverses.slice(prefix).entries()) {
      const expected = rigs[i].meshes[0].skeleton.boneInverses[j].clone().multiply(socket.clone().invert())
      assert.ok(inverse.elements.every((x, k) => Math.abs(x - expected.elements[k]) < 1e-6))
    }
    assert.deepEqual([...mesh.geometry.attributes.skinIndex.array],
      item.parts[0].joints.map((index, k) => item.parts[0].weights[k] ? index + prefix : 0))
    assert.deepEqual(mesh.geometry.attributes.skinWeight.array, Float32Array.from(item.parts[0].weights))
  }
  for (const time of [0, .4, .5, 1.5, .2, 0]) {
    seek(time)
    for (const [i, rig] of rigs.entries()) {
      rig.update(sample, time)
      const mesh = scene.getObjectByName(items[i].parts[0].name)
      for (let j = 0; j < mesh.geometry.attributes.position.count; j++) {
        near(world(mesh, j), world(rig.meshes[0], j))
      }
    }
  }
  dispose()
  assert.deepEqual(items, copy)
  assert.equal(out.children.length, sample.names.length)
  assert.equal(clips.length, 0)
})

test('left wing follows the hand and clavicle in an existing body clip without mutating that clip', async t => {
  const wing = fixtures()[2], sample = frame(), out = character(sample)
  Object.assign(wing.motion, {link: 1, sway: 0})
  const hand = out.getObjectByName('hand_l'), shoulder = out.getObjectByName('clavicle_l')
  const track = (node, y) => new T.VectorKeyframeTrack(node.uuid + '.position', [0,1],
    [...node.position, node.position.x, y, node.position.z])
  const body = new T.AnimationClip('reach', 1, [track(hand, 1.9), track(shoulder, 1.5)])
  const clips = [body], preview = mountAccessory(T, wing, new T.Group(), sample)
  const dispose = await addAccessories(T, out, [wing], clips, sample)
  t.after(() => { dispose(); preview.dispose() })
  assert.equal(body.tracks.length, 2)
  assert.equal(clips[0].tracks.length, 3)
  assert.equal(clips[0].name, body.name)
  const loaded = await roundtrip(t, out, clips)
  const mesh = loaded.scene.getObjectByName(wing.parts[0].name)
  const start = world(preview.meshes[0], 3)
  for (const time of [0, .4, .8]) {
    sample.joints[10] = 1.4 + .1 * time
    sample.joints[13] = 1 + .9 * time
    preview.update(sample, time)
    loaded.seek(time)
    near(world(mesh, 3), world(preview.meshes[0], 3))
  }
  assert.ok(start.distanceTo(world(mesh, 3)) > .05)
  dispose()
  assert.equal(body, clips[0])
})

test('missing drivers or malformed weights abort the whole export without leaking partial objects', async () => {
  const [horn, chain, wing] = fixtures(), sample = frame(), out = character(sample)
  const children = out.children.slice(), clips = []
  wing.motion.link = .5
  wing.side = 'right'
  await assert.rejects(addAccessories(T, out, [horn, wing], clips, sample), /clavicle_r/)
  chain.parts[0].weights.fill(0)
  await assert.rejects(addAccessories(T, out, [horn, chain], clips, sample))
  assert.deepEqual(out.children, children)
  assert.ok(out.children.every(b => !b.children.length))
  assert.equal(clips.length, 0)
  horn.visible = false
  await addAccessories(T, out, [horn], clips, sample)
  assert.deepEqual(out.children, children)
})

test('overlapping bone names are disambiguated without renaming source or body joints', async () => {
  const [horn] = fixtures(), sample = frame(), out = character(sample)
  const other = {...horn, id: 'second'}
  const dispose = await addAccessories(T, out, [horn, other], [], sample)
  const second = out.getObjectByName('second__' + horn.joints[0].name)
  assert.equal(second.userData.accessory.name, horn.joints[0].name)
  assert.equal(second.parent.parent.name, 'head')
  assert.equal(out.getObjectByName(horn.joints[0].name).parent.parent.name, 'head')
  dispose()
})

test('a displaced imported root pivots around the socket with editable source gain', async t => {
  const wing = fixtures()[2], sample = frame(), out = character(sample)
  const root = new T.Bone(), chest = new T.Bone(), anchor = out.getObjectByName(wing.anchor)
  root.name = 'root'
  chest.name = 'spine_01'
  chest.position.y = .9
  out.add(root)
  root.add(chest)
  out.updateMatrixWorld(true)
  chest.attach(anchor)
  const pivot = [0, .032, -.084]
  wing.joints[0].position = pivot
  wing.tracks = [{joint: 0, times: [0, .5, 1], values: [
    0,0,0,1, 0,0,Math.sin(.5),Math.cos(.5), 0,0,0,1
  ]}]
  Object.assign(wing.motion, {sway: 0, fold: 0, sourceGain: .25, socketFlap: 25})
  const source = structuredClone(wing)
  const preview = mountAccessory(T, wing, new T.Group(), sample)
  const clips = [], dispose = await addAccessories(T, out, [wing], clips, sample)
  t.after(() => { dispose(); preview.dispose() })
  assert.deepEqual(clips[0].tracks.map(track => track.name.split('.').at(-1)).sort(),
    ['position', 'quaternion'])
  const loaded = await roundtrip(t, out, clips)
  const mesh = loaded.scene.getObjectByName(wing.parts[0].name)
  assert.deepEqual(mesh.skeleton.bones.slice(0, 4).map(b => b.name),
    [root.name, chest.name, wing.anchor, wing.id + '__socket'])
  const indices = mesh.geometry.attributes.skinIndex.array
  assert.ok(indices.every((index, k) => index === (wing.parts[0].weights[k] ? 4 + wing.parts[0].joints[k] : 0)))
  for (const time of [0, .5, .4, .8, 0]) {
    preview.update(sample, time)
    loaded.seek(time)
    for (let k = 0; k < mesh.geometry.attributes.position.count; k++) {
      near(world(mesh, k), world(preview.meshes[0], k))
    }
    if (time === .5) {
      const start = new T.Vector3(...pivot)
      const flap = new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0), 25 * Math.PI / 180)
      near(preview.bones[0].position, start.applyQuaternion(flap))
      const spin = new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1), .25)
      assert.ok(preview.bones[0].quaternion.angleTo(flap.multiply(spin)) < 1e-6)
    }
  }
  assert.deepEqual(wing, source)
})

test('texture bindings are shared, disposed on last release, and never silently dropped', async () => {
  const [horn] = fixtures(), sample = frame(), parent = new T.Group()
  horn.source = {slot: 'embedded', name: 'test', sha256: 'a'.repeat(64)}
  const part = horn.parts[0]
  part.material.mapImage = 0
  assert.throws(() => mountAccessory(T, horn, parent, sample), /Resolve source images/)
  assert.equal(parent.children.length, 0)
  // Isolate the async material lifecycle; real image decoding belongs to the host.
  let loads = 0, disposed = 0
  const api = {...T, TextureLoader: class {
    async loadAsync() {
      loads++
      const texture = new T.Texture({width: 4096, height: 4096})
      texture.addEventListener('dispose', () => disposed++)
      return texture
    }
  }}
  part.material.map = 'data:image/png;base64,AA=='
  part.colors = part.positions.map(() => .8)
  part.material.alphaTest = .5
  part.material.unlit = true
  const rigs = [0, 1].map(() => mountAccessory(api, horn, parent, sample))
  await Promise.all(rigs.map(r => r.ready))
  const [a, b] = rigs.map(r => r.meshes[0].material)
  assert.equal(loads, 1)
  assert.equal(a.map, b.map)
  assert.equal(a.map.flipY, false)
  assert.equal(a.map.colorSpace, T.SRGBColorSpace)
  assert.equal(a.alphaTest, .5)
  assert.ok(a.vertexColors && a.isMeshBasicMaterial)
  rigs[0].dispose()
  await Promise.resolve()
  assert.equal(disposed, 0)
  rigs[1].dispose()
  await Promise.resolve()
  assert.equal(disposed, 1)
  const broken = {...T, TextureLoader: class {async loadAsync() { throw Error('failed') }}}
  await assert.rejects(mountAccessory(broken, horn, parent, sample).ready, /decode accessory texture/)
  assert.equal(parent.children.length, 0)
})

test('a per-piece source rate closes dissimilar cycles and preserves the authored clocks', async t => {
  const [, chain, wing] = fixtures()
  const sample = frame(), out = character(sample), clips = []
  for (const [item, period, rate] of [[wing, 2.5, 1], [chain, 1.6, 3 * 1.6 / 5]]) {
    item.tracks = [{joint: 0, times: [0, period / 2, period], values: [
      0,0,0,1, Math.sin(.2),0,0,Math.cos(.2), 0,0,0,1
    ]}]
    Object.assign(item.motion, {sourceRate: rate, sway: 0, socketFlap: 5})
  }
  const copy = structuredClone([chain, wing])
  const dispose = await addAccessories(T, out, [chain, wing], clips, sample)
  t.after(dispose)
  assert.equal(clips.length, 1)
  assert.equal(clips[0].duration, 5)
  for (const track of clips[0].tracks) {
    assert.equal(track.times.at(-1), 5)
    const values = track.values
    const first = new T.Quaternion().fromArray(values)
    const last = new T.Quaternion().fromArray(values, values.length - 4)
    assert.ok(first.angleTo(last) < 1e-5)
  }
  const chainKeys = clips[0].tracks.find(track =>
    track.name === out.getObjectByName(chain.joints[0].name).uuid + '.quaternion')
  for (const key of [5/6, 5/3, 2.5, 10/3, 25/6]) {
    assert.ok(chainKeys.times.some(t => Math.abs(t - key) < 1e-6))
  }
  const loaded = await roundtrip(t, out, clips)
  const preview = mountAccessory(T, chain, new T.Group(), sample)
  t.after(preview.dispose)
  const mesh = loaded.scene.getObjectByName(chain.parts[0].name)
  for (const time of [0, 5/6, 2.5, 25/6, 5]) {
    loaded.seek(time)
    preview.update(sample, time)
    near(world(mesh, 12), world(preview.meshes[0], 12))
  }
  assert.deepEqual([chain, wing], copy)
})

test('compact GLB keeps a full-size synthetic skin and sparse facial targets during accessory motion', async t => {
  const sample = frame(), out = character(sample), bones = out.children.slice()
  const head = bones[0]
  // Only counts exercise the scale of a full rig. Generate all geometry and transforms here.
  while (bones.length < 1185) {
    const b = new T.Bone()
    b.name = 'testJoint_' + bones.length
    b.position.y = bones.length / 100000
    head.add(b)
    bones.push(b)
  }
  const geometry = new T.BoxGeometry(.1, .1, .1)
  const n = geometry.attributes.position.count
  const indices = Array.from({length: n}, (_, i) => [bones.length - 1 - i, 0, 0, 0])
  geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(indices.flat(), 4))
  geometry.setAttribute('skinWeight', new T.Float32BufferAttribute(indices.flatMap(() => [1, 0, 0, 0]), 4))
  geometry.morphTargetsRelative = true
  geometry.morphAttributes.position = Array.from({length: 51}, (_, i) => {
    const target = new T.Float32BufferAttribute(new Float32Array(3 * n), 3)
    target.name = 'shape_' + i
    target.setX(i % n, (i + 1) * .0001)
    return target
  })
  const body = new T.SkinnedMesh(geometry, new T.MeshStandardMaterial())
  body.name = 'TestBody'
  body.updateMorphTargets()
  out.add(body)
  out.updateMatrixWorld(true)
  body.bind(new T.Skeleton(bones))
  const clips = [], items = fixtures()
  const cleanup = await addAccessories(T, out, items, clips, sample)
  t.after(cleanup)
  const {json, scene, seek} = await roundtrip(t, out, clips, true)
  const loaded = scene.getObjectByName(body.name)
  assert.equal(json.accessors.filter(a => a.sparse).length, 51)
  assert.deepEqual(loaded.morphTargetDictionary, body.morphTargetDictionary)
  assert.deepEqual(loaded.skeleton.bones.map(b => b.name), bones.map(b => b.name))
  assert.deepEqual(loaded.geometry.attributes.skinIndex.array, geometry.attributes.skinIndex.array)
  assert.deepEqual(loaded.geometry.attributes.skinWeight.array, geometry.attributes.skinWeight.array)
  for (const [i, attr] of loaded.geometry.morphAttributes.position.entries()) {
    assert.deepEqual(attr.array, geometry.morphAttributes.position[i].array)
  }
  const chain = scene.getObjectByName(items[1].parts[0].name)
  seek(0)
  const start = world(chain, 12)
  for (const time of [.5, 1.25, 0]) {
    seek(time)
    for (let i = 0; i < n; i++) near(world(loaded, i), world(body, i))
    if (time === .5) assert.ok(start.distanceTo(world(chain, 12)) > 1e-5)
  }
  near(world(chain, 12), start)
})

test('geometry-only posed and animation GLBs keep imported accessory weights but no image payload',async t=>{
  const {resolvedAccessories}=await import('../../src/accessories/assets.js')
  const sample=frame()
  const [horn,chain]=fixtures()
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX4sAAAAASUVORK5CYII='
  horn.parts[0].material.map=png
  chain.source={name:'embedded',slot:'head',sha256:'a'.repeat(64)}
  chain.parts[0].material.mapImage=0
  chain.parts[0].material.normalImage=1
  const state={accessories:[horn,chain],attachments:{head:{id:'a'.repeat(64)}}}
  const original=structuredClone(state)
  const items=await resolvedAccessories(state,sample.names,{textures:false})
  for(const mode of ['posed','animation']){
    const out=character(sample), clips=[]
    const dispose=await addAccessories(T,out,items,clips,sample)
    try{
      const {json,scene}=await roundtrip(t,out,mode==='posed'?[]:clips,true)
      assert.equal(json.images?.length??0,0)
      assert.equal(json.textures?.length??0,0)
      for(const item of items){
        const mesh=scene.getObjectByName(item.parts[0].name)
        assert.deepEqual(mesh.geometry.attributes.skinWeight.array,Float32Array.from(item.parts[0].weights))
        const prefix=json.nodes.find(n=>n.name===mesh.name).extras.accessory.paletteOffset
        assert.deepEqual([...mesh.geometry.attributes.skinIndex.array],item.parts[0].joints.map((v,i)=>item.parts[0].weights[i]?v+prefix:0))
      }
    }finally{dispose()}
  }
  assert.deepEqual(state,original)
})
