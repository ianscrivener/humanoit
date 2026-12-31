// The host owns the renderer, character skeleton, animation clock and GLB writer.
// All positions are metres in Y-up character space. The socket axes are aligned
// with the *rest character*, not the often rotated local axes of its parent.
import {validateAccessory} from './contract.mjs'

const radians = Math.PI / 180
const noRotation = [0, 0, 0], unitScale = [1, 1, 1]

function rotation(T, xyz = noRotation) {
  return new T.Quaternion().setFromEuler(new T.Euler(...xyz.map(v => v * radians)))
}

function readRotation(target, array, index) {
  target.fromArray(array, 4 * index)
  const length = target.length()
  if (!Number.isFinite(length) || length < 1e-6) throw Error('Invalid body rotation')
  return target.normalize()
}

function readPosition(target, array, index) {
  target.fromArray(array, 3 * index)
  if (!Number.isFinite(target.lengthSq())) throw Error('Invalid body joint position')
  return target
}

function resolve(names, name) {
  const index = names.indexOf(name)
  if (index < 0 || names.lastIndexOf(name) !== index) throw Error('Missing or ambiguous joint: ' + name)
  return index
}

function unique(names, id, name) {
  let result = name
  if (names.has(result)) result = id + '__' + name
  for (let i = 2; names.has(result); i++) result = id + '__' + name + '_' + i
  names.add(result)
  return result
}

// Decode each material image once across fitted pieces, including successive
// mounts during editing. Never look up a URL supplied by a project.
const caches = new WeakMap()
function image(T, url, color, dispose) {
  if (!/^data:image\/(?:png|jpeg|webp);base64,/.test(url)) throw Error('Expected an embedded texture')
  if (!caches.has(T)) caches.set(T, {linear: new Map(), srgb: new Map()})
  const cache = color ? caches.get(T).srgb : caches.get(T).linear
  if (!cache.has(url)) {
    const promise = new T.TextureLoader().loadAsync(url).then(texture => {
      if (Math.max(texture.image.width, texture.image.height) > 4096) {
        texture.dispose()
        throw Error('Accessory texture exceeds 4096 pixels')
      }
      texture.flipY = false
      texture.colorSpace = color ? T.SRGBColorSpace : T.NoColorSpace
      return texture
    }, () => { throw Error('Could not decode accessory texture') })
    cache.set(url, {promise, refs: 0})
  }
  const entry = cache.get(url)
  entry.refs++
  dispose.push(() => {
    if (--entry.refs === 0) {
      cache.delete(url)
      entry.promise.then(texture => texture.dispose(), () => {})
    }
  })
  return entry.promise
}

function makePart(T, part, skeleton, loading, dispose, paletteOffset) {
  const geometry = new T.BufferGeometry()
  dispose.push(() => geometry.dispose())
  const attribute = (key, values, size) =>
    geometry.setAttribute(key, new T.Float32BufferAttribute(values, size))
  attribute('position', part.positions, 3)
  geometry.setIndex(part.indices)
  if (part.uv) attribute('uv', part.uv, 2)
  if (part.colors) attribute('color', part.colors, 3)
  if (part.normals) attribute('normal', part.normals, 3)
  else geometry.computeVertexNormals()
  // Zero-weight padding uses joint zero in glTF. The authored arrays remain
  // immutable. Never normalize, infer or transfer missing weights here.
  const indices = Uint16Array.from(part.joints, (index, k) => part.weights[k] ? index + paletteOffset : 0)
  geometry.setAttribute('skinIndex', new T.BufferAttribute(indices, 4))
  attribute('skinWeight', part.weights, 4)
  const m = part.material
  if (('mapImage' in m && !m.map) || ('normalImage' in m && !m.normalMap)) {
    throw Error('Resolve source images before mounting ' + part.name)
  }
  const common = {
    name: m.name, color: m.color, vertexColors: !!part.colors,
    opacity: m.opacity ?? 1, transparent: (m.opacity ?? 1) < 1,
    alphaTest: m.alphaTest ?? 0, side: m.doubleSided === false ? T.FrontSide : T.DoubleSide
  }
  const material = m.unlit ? new T.MeshBasicMaterial(common) :
    new T.MeshStandardMaterial({...common, roughness: m.roughness ?? 0.7, metalness: m.metalness ?? 0})
  dispose.push(() => material.dispose())
  for (const key of ['map', 'normalMap']) if (m[key]) {
    if (!part.uv || (key === 'normalMap' && m.unlit)) throw Error('Incompatible ' + key + ' for ' + part.name)
    loading.push(image(T, m[key], key === 'map', dispose).then(texture => {
      material[key] = texture
      material.needsUpdate = true
    }))
  }
  const mesh = new T.SkinnedMesh(geometry, material)
  mesh.bind(skeleton, new T.Matrix4())
  mesh.frustumCulled = false
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}

// The same function drives the viewport, scrubbing and GLB channels. Evaluate
// absolute local source tracks before the user's additional joint poses.
// Convert character-axis controls into each imported joint's rest basis.
function articulation(T, item, bones) {
  const m = item.motion ?? {}, sign = item.side === 'right' ? -1 : 1
  const wing = item.joints.some(j => j.role === 'rib') || !!m.link
  const keys = new Map((item.tracks ?? []).map(({joint, times, values}) =>
    [joint, new T.QuaternionKeyframeTrack('rotation', times, values).createInterpolant()]))
  const depths = []
  const rows = bones.map((bone, i) => {
    const j = item.joints[i], child = bones.find(b => b.parent === bone)
    const depth = depths[i] = j.parent < 0 ? 0 : 1 + depths[j.parent]
    const basis = bone.getWorldQuaternion(new T.Quaternion())
    const axis = new T.Vector3()
    if (child) axis.copy(child.position).applyQuaternion(basis)
    else if (j.parent >= 0) axis.copy(bone.position).applyQuaternion(bone.parent.getWorldQuaternion(new T.Quaternion()))
    if (axis.lengthSq() < 1e-12) axis.set(0, 0, -1)
    axis.normalize()
    return {bone, depth, basis, inverse: basis.clone().invert(), axis, gain: j.gain ?? 1,
      pose: rotation(T, j.pose), rest: bone.quaternion.clone(), source: keys.get(i)}
  })
  const length = Math.max(1, ...depths)
  const euler = new T.Euler(), q = new T.Quaternion(), twist = new T.Quaternion()
  const socket = new T.Quaternion(), key = new T.Quaternion()
  const pivot = bones[0].position.clone()
  const period = item.tracks?.find(t => t.times.at(-1) > 0)?.times.at(-1)
  return (seconds, lift) => {
    if (!Number.isFinite(seconds) || !Number.isFinite(lift)) throw Error('Invalid motion sample')
    const phase = seconds * 2 * Math.PI * (m.speed ?? 1)
    const sourceTime = seconds * (m.sourceRate ?? 1)
    const cycle = period ? sourceTime * 2 * Math.PI / period : phase
    const flap = (m.socketFlap ?? 0) * (1 - Math.cos(cycle)) / 2
    const spread = wing ? sign * rows[0].gain * ((m.spread ?? 0) + lift * (m.link ?? 0)) : 0
    socket.setFromEuler(euler.set(flap * radians, 0, spread * radians))
    for (const {bone, rest, pose, inverse, basis, depth, gain, source, axis} of rows) {
      const r = bone.quaternion
      if (source) {
        const period = source.parameterPositions.at(-1)
        const t = sourceTime > period && period > 0 ? sourceTime % period : sourceTime
        key.fromArray(source.evaluate(t)).normalize()
        r.copy(rest).slerp(key, m.sourceGain ?? 1)
      } else r.copy(rest)
      if (item.kind !== 'rigid') {
        const f = gain / (length + 1)
        const wave = (m.sway ?? 0) * Math.sin(phase - depth / length * 1.6) * (1 - Math.cos(phase)) / 2
        let y = 0, z = 0
        if (wing) {
          if (depth) y = sign * (m.fold ?? 0) * gain / length
          z += sign * wave * f
        } else if (Math.abs(axis.y) > 0.8) z = wave * f
        else y = wave * f
        q.setFromEuler(euler.set((m.curl ?? 0) * f * radians, y * radians, z * radians))
        twist.setFromAxisAngle(axis, (m.twist ?? 0) * f * radians)
        r.multiply(inverse).multiply(q).multiply(twist).multiply(basis)
      }
      r.multiply(pose).normalize()
      // An imported first joint can sit several centimetres away from the
      // attachment. Rotate its displacement too, keeping the socket fixed.
      if (!depth && item.kind !== 'rigid') {
        bone.position.copy(pivot).applyQuaternion(socket)
        r.premultiply(socket)
      }
    }
  }
}

function attachment(T, item, frame) {
  const i = resolve(frame.names, item.anchor)
  const rest = readRotation(new T.Quaternion(), frame.restRotations ?? frame.rotations, i)
  const inverse = rest.clone().invert()
  const offset = new T.Vector3().fromArray(item.offset ?? noRotation).applyQuaternion(inverse)
  const local = inverse.multiply(rotation(T, item.rotation))
  const scale = new T.Vector3().fromArray(item.scale ?? unitScale)
  const linked = !!item.motion?.link
  if (linked && !['left', 'right'].includes(item.side)) throw Error('A linked wing needs a side')
  const suffix = item.side === 'right' ? '_r' : '_l'
  const drivers = linked ? [item.anchor, 'clavicle' + suffix, 'hand' + suffix] : [item.anchor]
  const indices = drivers.map(name => resolve(frame.names, name))
  const arm = new T.Vector3(), shoulder = new T.Vector3(), pose = new T.Quaternion()
  function lift(q) {
    arm.sub(shoulder).applyQuaternion(q.invert()).applyQuaternion(rest)
    if (arm.lengthSq() < 1e-12) throw Error('Coincident wing driver joints')
    // Reaching straight down gives zero lift, horizontal 45°, overhead 90°.
    return 45 + Math.atan2(arm.y, Math.hypot(arm.x, arm.z)) / (2 * radians)
  }
  function place(group, sample, exported) {
    if (drivers.some((name, k) => sample.names[indices[k]] !== name)) throw Error('Accessory skeleton changed')
    const factor = sample.scales?.[i] ?? 1
    if (!Number.isFinite(factor) || factor <= 0) throw Error('Invalid socket scale')
    readRotation(pose, sample.rotations, i)
    if (exported) {
      group.position.copy(offset)
      group.quaternion.copy(local)
      group.scale.copy(scale)
    } else {
      readPosition(group.position, sample.joints, i)
      group.position.add(arm.copy(offset).applyQuaternion(pose).multiplyScalar(factor))
      group.quaternion.multiplyQuaternions(pose, local)
      group.scale.copy(scale).multiplyScalar(factor)
    }
    if (!linked) return 0
    readPosition(shoulder, sample.joints, indices[1])
    readPosition(arm, sample.joints, indices[2])
    return lift(pose)
  }
  function sampleLift([anchor, clavicle, hand]) {
    shoulder.setFromMatrixPosition(clavicle)
    arm.setFromMatrixPosition(hand)
    anchor.decompose(new T.Vector3(), pose, new T.Vector3())
    return lift(pose.normalize())
  }
  return {place, drivers, sampleLift}
}

function build(T, item, parent, frame, names, driverBones) {
  validateAccessory(item)
  const mount = attachment(T, item, frame)
  const group = driverBones ? new T.Bone() : new T.Group()
  const loading = [], cleanup = []
  const meta = {id: item.id, label: item.label, anchor: item.anchor, side: item.side, kind: item.kind}
  group.name = unique(names, item.id, item.id + '__socket')
  group.visible = item.visible !== false
  group.userData.accessory = {...meta, version: item.version, source: item.source}
  const meshes = [], bones = []
  function dispose() {
    group.removeFromParent()
    for (const mesh of meshes) mesh.removeFromParent()
    for (const fn of cleanup.splice(0)) fn()
  }
  try {
    for (const [i, joint] of item.joints.entries()) {
      if (i === 0 ? joint.parent !== -1 : joint.parent < 0 || joint.parent >= i) {
        throw Error('Accessory needs one root and parent-first joints')
      }
      const bone = new T.Bone()
      bone.name = unique(names, item.id, joint.name)
      bone.userData.accessory = {id: item.id, name: joint.name, index: i}
      bone.position.fromArray(joint.position)
      if (joint.quaternion) bone.quaternion.fromArray(joint.quaternion).normalize()
      const parentBone = i === 0 ? group : bones[joint.parent]
      parentBone.add(bone)
      bones.push(bone)
    }
    // The articulation bases are socket-local, before placement or motion.
    group.updateMatrixWorld(true)
    const drive = articulation(T, item, bones)
    const sources = driverBones && mount.drivers.map(name => {
      const bone = driverBones.get(name)
      if (!bone) throw Error('Missing or ambiguous export bone: ' + name)
      return bone
    })
    // Some native importers reconstruct a joint's local bind from only
    // its palette. Include the complete unweighted body-root → socket
    // path. Omitting a parent loses its offset in that reference pose.
    const origin = sources ? sources[0] : parent
    let skeleton, prefix = 0
    if (sources) {
      const path = [group]
      for (let node = origin; node; node = node.parent) if (node.isBone) path.unshift(node)
      prefix = path.length
      origin.add(group)
      mount.place(group, frame, true)
      origin.updateWorldMatrix(true, false)
      group.updateMatrixWorld(true)
      skeleton = new T.Skeleton([...path, ...bones])
    } else skeleton = new T.Skeleton(bones)
    cleanup.push(() => skeleton.dispose())
    for (const part of item.parts) {
      const mesh = makePart(T, part, skeleton, loading, cleanup, prefix)
      mesh.name = unique(names, item.id, part.name)
      mesh.userData.accessory = {...meta, name: part.name, sourceMesh: part.sourceMesh ?? part.name,
        paletteOffset: prefix}
      meshes.push(mesh)
      if (sources) {
        // Interchange reads the literal bind vertices. Bake only the temporary
        // socket transform, pairing it with the global inverse binds above.
        mesh.geometry.applyMatrix4(group.matrixWorld)
        parent.add(mesh)
      } else group.add(mesh)
    }
    if (!sources) origin.add(group)
    function update(sample, seconds = 0) {
      drive(seconds, mount.place(group, sample, !!sources))
      origin.updateWorldMatrix(true, false)
      group.updateMatrixWorld(true)
      if (sources) for (const mesh of meshes) mesh.updateMatrixWorld(true)
    }
    update(frame)
    const ready = Promise.all(loading).catch(error => { dispose(); throw error })
    return {group, meshes, bones, update, ready, dispose, drive, item, sources, mount}
  } catch (error) {
    Promise.allSettled(loading)
    dispose()
    throw error
  }
}

/** Mount on a Humanoit figure. Await ready before reviewing or capturing it. */
export function mountAccessory(T, item, parent, frame) {
  const names = new Set()
  parent.traverse(node => names.add(node.name))
  const {group, meshes, bones, update, ready, dispose} = build(T, item, parent, frame, names)
  return {group, meshes, bones, update, ready, dispose}
}

// Sample only the animation channels on the paths to our driver joints. A
// mixer on the actual character would also overwrite the fitted face and pose.
function linkedLift(T, clip, {sources, mount}) {
  if (sources.length === 1) return () => 0
  const nodes = new Map(), targets = new Map()
  function visit(node) {
    if (!node || nodes.has(node)) return nodes.get(node)
    const row = {
      parent: visit(node.parent), position: node.position.clone(),
      quaternion: node.quaternion.clone(), scale: node.scale.clone(),
      matrix: new T.Matrix4(), samples: []
    }
    nodes.set(node, row)
    targets.set(node.uuid, row)
    if (node.name) targets.set(node.name, row)
    return row
  }
  const matrices = sources.map(node => visit(node).matrix)
  for (const track of clip.tracks) {
    const {nodeName, propertyName} = T.PropertyBinding.parseTrackName(track.name)
    const row = targets.get(nodeName)
    if (row && ['position', 'quaternion', 'scale'].includes(propertyName)) {
      row.samples.push([row[propertyName], track.createInterpolant()])
    }
  }
  return time => {
    for (const row of nodes.values()) {
      for (const [target, sampler] of row.samples) target.fromArray(sampler.evaluate(time))
      row.matrix.compose(row.position, row.quaternion.normalize(), row.scale)
      if (row.parent) row.matrix.premultiply(row.parent.matrix)
    }
    return mount.sampleLift(matrices)
  }
}

function periods(item) {
  const result = (item.tracks ?? []).map(track => track.times.at(-1) / (item.motion?.sourceRate ?? 1))
  const procedural = item.motion?.sway || (item.motion?.socketFlap && !result.some(t => t > 0))
  if (procedural && (item.motion.speed ?? 1) > 0) result.push(1 / (item.motion.speed ?? 1))
  return result.filter(n => n > 0)
}

// Retain each source's time scale. Prefer the first common cycle of several
// clips over rescaling an artist's keys. Nonperiodic combinations still get
// a motion clip, without a guarantee of a seamless repeat.
function durationFor(items) {
  const lengths = [...new Set(items.flatMap(periods))]
  if (!lengths.length) return 0
  const longest = Math.max(...lengths)
  for (let i = 1; i <= 256 && i * longest <= 12; i++) {
    const duration = longest * i
    if (lengths.every(period => Math.abs(Math.round(duration / period) * period - duration) < 1e-5)) {
      return duration
    }
  }
  return longest
}

function timesFor(item, duration) {
  if (!Number.isFinite(duration) || duration <= 0) throw Error('Invalid clip duration')
  const times = new Set([0, Math.fround(duration)])
  if (item.motion?.sway || item.motion?.link || item.motion?.socketFlap) {
    if (duration * 30 > 65536) throw Error('Choose a shorter motion clip')
    for (let i = 1; i < duration * 30; i++) times.add(Math.fround(i / 30))
  }
  const rate = item.motion?.sourceRate ?? 1
  for (const {times: keys} of item.tracks ?? []) {
    const period = keys.at(-1)
    if (period <= 0) continue
    if (Math.ceil(duration * rate / period) * keys.length > 65536) throw Error('Too many accessory keys')
    for (let cycle = 0; cycle * period < duration * rate; cycle++) {
      for (const t of keys) {
        const key = (cycle * period + t) / rate
        if (key < duration) times.add(Math.fround(key))
      }
    }
  }
  return Float32Array.from([...times].sort((a, b) => a - b))
}

function tracksFor(T, rig, clip) {
  const {item, bones, drive} = rig
  if (!periods(item).length && !item.motion?.link) return []
  const times = timesFor(item, clip.duration)
  const lift = linkedLift(T, clip, rig)
  const animated = new Set((item.tracks ?? []).map(track => track.joint))
  const movingSocket = item.motion?.link || item.motion?.socketFlap
  if (movingSocket) animated.add(0)
  if (item.motion?.sway) bones.forEach((_, i) => animated.add(i))
  const bind = bones[0].position.clone()
  const positions = movingSocket && bind.lengthSq() > 0 ? new Float32Array(times.length * 3) : null
  const rows = [...animated].map(i => ({bone: bones[i], start: bones[i].quaternion.clone(),
    values: new Float32Array(times.length * 4)}))
  const prev = new T.Quaternion()
  try {
    for (const [i, time] of times.entries()) {
      drive(time, lift(time))
      if (positions) bones[0].position.toArray(positions, i * 3)
      for (const {bone, values} of rows) {
        const q = bone.quaternion, k = 4 * i
        q.toArray(values, k)
        if (i && q.dot(prev.fromArray(values, k - 4)) < 0) {
          for (let j = 0; j < 4; j++) values[k + j] *= -1
        }
      }
    }
  } finally {
    for (const {bone, start} of rows) bone.quaternion.copy(start)
    bones[0].position.copy(bind)
  }
  const keys = rows.map(({bone, values}) =>
    new T.QuaternionKeyframeTrack(bone.uuid + '.quaternion', times, values))
  if (positions) keys.push(new T.VectorKeyframeTrack(bones[0].uuid + '.position', times, positions))
  return keys
}

/** Add local skins to a temporary, full Humanoit export scene. Call the
 * returned cleanup function in finally once the native GLB writer finishes. */
export async function addAccessories(T, out, items, animations, frame) {
  const visible = (items ?? []).filter(item => item.visible !== false)
  if (!visible.length) return () => {}
  const names = new Set(), drivers = new Map(), ids = new Set()
  out.traverse(node => {
    names.add(node.name)
    if (node.isBone) drivers.set(node.name, drivers.has(node.name) ? null : node)
  })
  const rigs = [], original = animations.slice()
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    for (const rig of rigs) rig.dispose()
    animations.splice(0, animations.length, ...original)
  }
  try {
    for (const item of visible) {
      if (ids.has(item.id)) throw Error('Duplicate accessory: ' + item.id)
      ids.add(item.id)
      const rig = build(T, item, out, frame, names, drivers)
      rigs.push(rig)
      await rig.ready
    }
    if (!animations.length) {
      const duration = durationFor(visible)
      if (duration) animations.push(new T.AnimationClip('Accessory motion', duration, []))
    }
    for (const [i, clip] of animations.entries()) {
      const extra = rigs.flatMap(rig => tracksFor(T, rig, clip))
      if (extra.length) animations[i] = new T.AnimationClip(
        clip.name, clip.duration, [...clip.tracks, ...extra], clip.blendMode)
    }
    out.updateMatrixWorld(true)
    return dispose
  } catch (error) {
    dispose()
    throw error
  }
}
