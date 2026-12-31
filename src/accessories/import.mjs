// A portable GLB subset for one socket. Read source accessors directly:
// loaders can normalize weights, start image requests or discard extra skins.
import {accessoryBudget, encodeSet, validateAccessory} from './contract.mjs'

function check(ok, message) {
  if (!ok) throw Error('Accessory GLB: ' + message)
}
const integer = x => Number.isSafeInteger(x) && x >= 0
function at(list, index, label) {
  check(integer(index) && index < list?.length && list[index] != null, 'Invalid ' + label)
  return list[index]
}
function vector(v, n) {
  check(Array.isArray(v) && v.length === n && v.every(Number.isFinite), 'Invalid transform or colour')
  return v
}

function read(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u = i => view.getUint32(i, true)
  check(bytes.length >= 28 && u(0) === 0x46546c67 && u(4) === 2 && u(8) === bytes.length,
    'Expected a complete binary GLB 2.0 file')
  const end = 20 + u(12), start = end + 8
  check(end % 4 === 0 && start <= bytes.length && u(16) === 0x4e4f534a &&
    u(end + 4) === 0x004e4942 && u(end) % 4 === 0 && start + u(end) === bytes.length,
    'Expected a JSON chunk followed by one BIN chunk')
  const d = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(20, end)))
  const length = d.buffers?.[0]?.byteLength
  check(d.asset?.version === '2.0' && d.buffers?.length === 1 && integer(length) &&
    length <= u(end) && u(end) - length < 4 && !('uri' in d.buffers[0]) &&
    !(d.images ?? []).some(m => 'uri' in m), 'Use one embedded buffer and embedded images only')
  check([...(d.extensionsUsed ?? []), ...(d.extensionsRequired ?? [])].every(x =>
    x === 'KHR_materials_unlit'), 'Unsupported extension, compression or texture transform')

  function slice(index) {
    const b = at(d.bufferViews, index, 'buffer view')
    const offset = b.byteOffset ?? 0
    check(b.buffer === 0 && !b.extensions && integer(offset) && integer(b.byteLength) &&
      offset + b.byteLength <= length, 'Invalid buffer range')
    return bytes.subarray(start + offset, start + offset + b.byteLength)
  }

  // Allowed element types are deliberately specified per semantic.
  function array(index, type, types = [5126], limit = 350000) {
    const a = at(d.accessors, index, 'accessor')
    const {componentType: c, count, byteOffset = 0, normalized = false} = a
    check(a.type === type && types.includes(c) && !a.sparse && !a.extensions &&
      integer(count) && count > 0 && count <= limit && integer(byteOffset),
      'Invalid, sparse or unsupported ' + type + ' accessor')
    const b = at(d.bufferViews, a.bufferView, 'accessor view'), data = slice(a.bufferView)
    const width = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16}[type]
    const size = c === 5121 ? 1 : c === 5123 ? 2 : 4
    const stride = b.byteStride ?? (width * size)
    check(typeof normalized === 'boolean' && (!normalized || size < 4) &&
      integer(stride) && stride >= width * size && stride <= 252 &&
      (!('byteStride' in b) || stride % 4 === 0) && byteOffset % size === 0 &&
      ((b.byteOffset ?? 0) + byteOffset) % size === 0 &&
      byteOffset + (count - 1) * stride + width * size <= data.length, 'Invalid accessor range or alignment')
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const getter = {5121: 'getUint8', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32'}[c]
    const result = new Array(count * width), divisor = normalized ? (size === 1 ? 255 : 65535) : 1
    for (let i = 0, k = 0; i < count; i++) for (let j = 0; j < width; j++) {
      const value = v[getter](byteOffset + i * stride + j * size, true) / divisor
      check(Number.isFinite(value), 'Non-finite accessor value')
      result[k++] = value
    }
    return result
  }
  return {d, array, slice}
}

function graph(T, d) {
  check(d.scenes?.length === 1 && d.nodes?.length <= 4096, 'Use a single scene with at most 4096 nodes')
  const scene = at(d.scenes, d.scene ?? 0, 'scene'), nodes = new Map(), meshes = []
  function visit(i, parent = null, depth = 0) {
    const n = at(d.nodes, i, 'node')
    check(!nodes.has(i) && depth < 512, 'Cycle, shared child or excessive hierarchy depth')
    check(!n.extensions && !n.weights && (n.skin === undefined || n.mesh !== undefined),
      'Unsupported node, missing mesh or morph weights')
    const local = new T.Matrix4()
    if (n.matrix) {
      check(!n.translation && !n.rotation && !n.scale, 'Mixed matrix and TRS')
      local.fromArray(vector(n.matrix, 16))
    } else {
      const q = new T.Quaternion().fromArray(vector(n.rotation ?? [0,0,0,1], 4))
      check(Math.abs(q.length() - 1) < .001, 'Invalid node quaternion')
      const s = vector(n.scale ?? [1,1,1], 3)
      check(s.every(v => v > 0), 'Reflected or singular scale')
      local.compose(new T.Vector3(...vector(n.translation ?? [0,0,0], 3)), q.normalize(), new T.Vector3(...s))
    }
    const world = parent ? parent.world.clone().multiply(local) : local
    affine(world)
    const node = {i, n, parent, world}
    nodes.set(i, node)
    if (n.mesh !== undefined) meshes.push(node)
    for (const child of n.children ?? []) visit(child, node, depth + 1)
  }
  for (const i of scene.nodes ?? []) visit(i)
  check(meshes.length > 0 && nodes.size === d.nodes.length, 'Empty scene or unreachable nodes')
  return {nodes, meshes}
}

function affine(m) {
  const e = m.elements
  check(e.every(Number.isFinite) && e[3] === 0 && e[7] === 0 && e[11] === 0 && e[15] === 1 &&
    m.determinant() > 0, 'Non-affine, reflected or singular transform')
}

function skeleton(T, file, graph, origin) {
  const {d, array} = file, {nodes, meshes} = graph
  if (!d.skins?.length) {
    check(meshes.every(({n}) => n.skin === undefined) && !d.animations?.length,
      'Rigid assembly has a dangling skin or unsupported node animation')
    return {kind: 'rigid', joints: [{name: 'Socket', role: 'root', parent: -1, position: [0,0,0]}]}
  }
  check(d.skins.length === 1 && meshes.every(({n}) => n.skin === 0), 'Expected one skin shared by all meshes')
  const skin = d.skins[0], list = skin.joints
  check(list?.length > 0 && list.length <= 256 && new Set(list).size === list.length &&
    list.every(i => nodes.has(i)), 'Invalid or duplicate skin joints')
  const ibm = skin.inverseBindMatrices === undefined ? null : array(skin.inverseBindMatrices, 'MAT4', [5126], 256)
  check(!ibm || ibm.length === 16 * list.length, 'Inverse bind count does not match joint count')
  const rows = [], byNode = new Map()
  let bind
  // All joints must map mesh coordinates into a single common bind space.
  // Rebase geometry by that matrix; never replace a supplied skin with body weights.
  function rotation(world) {
    const q = new T.Quaternion(), t = new T.Vector3(), s = new T.Vector3()
    world.decompose(t, q, s)
    const roundtrip = new T.Matrix4().compose(t,q.normalize(),s)
    check(Math.max(s.x,s.y,s.z) - Math.min(s.x,s.y,s.z) < 1e-5 &&
      roundtrip.elements.every((x,k) => Math.abs(x-world.elements[k]) < 1e-5),
      'Non-uniform joint scale or shear is unsupported')
    return q
  }
  for (const node of nodes.values()) {
    const index = list.indexOf(node.i)
    if (index < 0) continue
    const inverse = new T.Matrix4()
    if (ibm) inverse.fromArray(ibm, 16 * index)
    affine(inverse)
    const worldBind = node.world.clone().multiply(inverse)
    bind ??= worldBind
    check(bind.elements.every((x,k) => Math.abs(x - worldBind.elements[k]) < 1e-5),
      'Inconsistent inverse binds or non-rest skeleton. Export the accessory in its bind pose.')
    let p = node.parent
    while (p && !byNode.has(p.i)) p = p.parent
    const parent = p ? byNode.get(p.i) : -1
    check(rows.length === 0 || parent >= 0, 'Skin needs one connected joint tree')
    const parentInverse = parent < 0 ? new T.Quaternion() : rows[parent].rotation.clone().invert()
    const pos = new T.Vector3().setFromMatrixPosition(node.world)
    const relative = pos.clone().sub(parent < 0 ? origin : rows[parent].pos).applyQuaternion(parentInverse)
    const q = rotation(node.world)
    const prefix = node.parent ? parentInverse.clone().multiply(rotation(node.parent.world)) : parentInverse.clone()
    const joint = {name: node.n.name ?? 'Joint_' + node.i, parent, position: relative.toArray(),
      quaternion: parentInverse.multiply(q).normalize().toArray()}
    byNode.set(node.i, rows.length)
    rows.push({node, joint, pos, rotation:q, prefix, children: 0})
    if (parent >= 0) rows[parent].children++
  }
  if (skin.skeleton !== undefined) {
    let root = rows[0].node
    while (root && root.i !== skin.skeleton) root = root.parent
    check(root, 'Invalid skeleton root')
  }
  const joints = rows.map(({joint, children}) => ({...joint, role: joint.parent < 0 ? 'root' :
    rows[joint.parent].children > 1 ? 'rib' : children ? 'segment' : 'tip'}))
  const kind = rows.length === 1 ? 'rigid' : rows.some(x => x.children > 1) ? 'branch' : 'chain'
  return {bind, joints, kind, byNode, rows, palette: list.map(i => byNode.get(i))}
}

function animation(T, file, rig, clip) {
  const {d, array} = file
  if (!d.animations?.length) return []
  check(clip !== undefined || d.animations.length === 1, 'Select one animation by clip index')
  const a = at(d.animations, clip ?? 0, 'animation'), tracks = []
  check(a.channels?.length > 0 && a.channels.length <= 3 * rig.joints.length,
    'Expected up to one TRS channel per property on each skin joint, without extra nodes')
  const targets = new Set()
  let duration = 0
  for (const {target, sampler} of a.channels) {
    const i = rig.byNode.get(target.node), path = target.path
    const s = at(a.samplers, sampler, 'animation sampler')
    check(i !== undefined && !rig.rows[i].node.n.matrix && (s.interpolation ?? 'LINEAR') === 'LINEAR',
      'Use linear TRS channels targeting skin joints')
    const key = i + ':' + path
    check(!targets.has(key), 'Duplicate animation channel')
    targets.add(key)
    const times = array(s.input, 'SCALAR', [5126], 3600)
    check(times[0] >= 0 && times.every((t,k) => !k || t > times[k-1]), 'Invalid key times')
    duration = Math.max(duration,times.at(-1))
    if (path === 'translation' || path === 'scale') {
      const rest = rig.rows[i].node.n[path] ?? (path === 'scale' ? [1,1,1] : [0,0,0])
      const values = array(s.output, 'VEC3', [5126], 3600)
      check(values.length === times.length * 3 && values.every((v,k) => Math.abs(v-rest[k%3]) < 1e-6),
        'Animated joint translations and scales are unsupported')
      continue
    }
    check(path === 'rotation', 'Only joint rotation tracks are supported')
    const values = array(s.output, 'VEC4', [5126], 3600)
    check(values.length === times.length * 4, 'Wrong key count')
    for (let j = 0; j < values.length; j += 4) {
      const q = new T.Quaternion().fromArray(values,j)
      check(Math.abs(q.length()-1) < .001, 'Invalid key quaternion')
      q.premultiply(rig.rows[i].prefix).normalize().toArray(values,j)
    }
    tracks.push({joint:i,times,values})
  }
  check(tracks.length && duration > 0, 'Expected a rotation clip with positive duration')
  for (const t of tracks) if (t.times.at(-1) < duration) {
    t.times.push(duration)
    t.values.push(...t.values.slice(-4))
  }
  return tracks
}

function materials(T, file) {
  const {d,slice} = file
  const cache = new Map()
  let cost = 0
  function image(ref) {
    check((ref.texCoord ?? 0) === 0 && !ref.extensions, 'Use an untransformed UV0 texture')
    const texture = at(d.textures, ref.index, 'texture')
    if (texture.sampler !== undefined) {
      const s = at(d.samplers,texture.sampler,'sampler')
      check([s.wrapS,s.wrapT].every(v => v === undefined || v === 33071 || v === 10497) &&
        (s.magFilter ?? 9729) === 9729 && (s.minFilter ?? 9987) === 9987,
        'Unsupported image sampler')
    }
    const src = at(d.images, texture.source, 'image')
    check(!texture.extensions && ['image/png','image/jpeg'].includes(src.mimeType),
      'Use an embedded PNG or JPEG image')
    const b = slice(src.bufferView)
    check(src.mimeType === 'image/png' ?
      b.length >= 24 && [137,80,78,71,13,10,26,10].every((x,i) => b[i] === x) :
      b[0] === 255 && b[1] === 216 && b[2] === 255, 'Image type does not match payload')
    if (src.mimeType === 'image/png') {
      const head = new DataView(b.buffer,b.byteOffset,b.byteLength)
      const size = [head.getUint32(16),head.getUint32(20)]
      check(size.every(n => n > 0 && n <= 4096),'PNG dimensions must be within 4096 pixels')
    }
    cost += 4*Math.ceil(b.length/3)
    check(cost <= accessoryBudget && b.length < 24e6, 'Embedded images exceed the project budget')
    if (!cache.has(texture.source)) {
      let url = 'data:' + src.mimeType + ';base64,'
      // Each non-final chunk has a byte length divisible by three.
      for (let k = 0; k < b.length; k += 12288) {
        url += btoa(String.fromCharCode(...b.subarray(k,k+12288)))
      }
      cache.set(texture.source,url)
    }
    return cache.get(texture.source)
  }
  return (index, part) => {
    const m = index === undefined ? {} : at(d.materials,index,'material')
    const pbr = m.pbrMetallicRoughness ?? {}, alpha = m.alphaMode ?? 'OPAQUE'
    check(!m.emissiveTexture && !m.occlusionTexture && !pbr.metallicRoughnessTexture &&
      !m.emissiveFactor?.some(x => x !== 0) && !pbr.extensions &&
      Object.keys(m.extensions ?? {}).every(k => k === 'KHR_materials_unlit'),
      'Unsupported material layers. Use base colour, normal and scalar roughness and metalness.')
    const rgba = vector(pbr.baseColorFactor ?? [1,1,1,1],4)
    check(rgba.every(x => x>=0 && x<=1) && ['OPAQUE','MASK','BLEND'].includes(alpha),'Invalid colour or alpha')
    const result = {name:m.name ?? 'Material_' + (index ?? 0),
      color:'#' + new T.Color().fromArray(rgba).getHexString(T.SRGBColorSpace),
      metalness:pbr.metallicFactor ?? 1, roughness:pbr.roughnessFactor ?? 1,
      doubleSided:m.doubleSided ?? false, unlit:!!m.extensions?.KHR_materials_unlit}
    if (alpha === 'MASK') {
      check(rgba[3] === 1, 'Use unscaled alpha masks')
      result.alphaTest = m.alphaCutoff ?? .5
    }
    if (alpha === 'BLEND') {
      check(rgba[3] < 1 || !pbr.baseColorTexture, 'Texture-only blended alpha is unsupported')
      result.opacity = rgba[3]
    }
    if (pbr.baseColorTexture || m.normalTexture) check(part.uv, 'Missing UV0 for material texture')
    for (const ref of [pbr.baseColorTexture,m.normalTexture]) if (ref) {
      const texture = at(d.textures,ref.index,'texture')
      const sampler = d.samplers?.[texture.sampler]
      check(!part.uv.some((x,i) => (x < 0 || x > 1) &&
        sampler?.[i % 2 ? 'wrapT' : 'wrapS'] !== 33071), 'Repeating UVs are unsupported')
    }
    if (pbr.baseColorTexture) result.map = image(pbr.baseColorTexture)
    if (m.normalTexture) {
      check(!result.unlit && (m.normalTexture.scale ?? 1) === 1, 'Unsupported normal mapping')
      result.normalMap = image(m.normalTexture)
    }
    return result
  }
}

function geometry(T, file, graph, rig, origin) {
  const {d,array} = file
  const material = materials(T,file), parts = []
  let vertices = 0, indices = 0
  for (const {i,n,world} of graph.meshes) {
    const mesh = at(d.meshes,n.mesh,'mesh'), bind = rig.bind ?? world
    const normal = new T.Matrix3().getNormalMatrix(bind)
    const label = mesh.name ?? n.name ?? 'Mesh_' + i
    check(!mesh.weights && !mesh.extensions && mesh.primitives?.length, 'Expected a plain triangle mesh')
    for (const [k,p] of mesh.primitives.entries()) {
      check(parts.length < 128 && (p.mode ?? 4) === 4 && !p.targets && !p.extensions,
        'Only triangle primitives without morph targets are supported')
      const a = p.attributes
      check(Object.keys(a).every(key =>
        ['POSITION','NORMAL','TEXCOORD_0','COLOR_0','JOINTS_0','WEIGHTS_0'].includes(key)),
        'Unsupported attributes or more than four joint influences')
      const positions = array(a.POSITION,'VEC3'), count = positions.length/3
      check((vertices += count) <= 350000, 'Too many accessory vertices')
      for (const index of Object.values(a)) {
        check(at(d.accessors,index,'vertex attribute').count === count, 'Mismatched vertex attribute count')
      }
      const name = label + (k ? '_' + (k+1) : '')
      const part = {name,sourceMesh:label,positions}
      if (p.indices !== undefined) {
        const accessor = at(d.accessors,p.indices,'index accessor')
        check(!accessor.normalized, 'Indices cannot be normalized')
        part.indices = array(p.indices,'SCALAR',[5121,5123,5125],2400000)
      } else part.indices = Array.from({length:count},(_,i) => i)
      check((indices += part.indices.length) <= 2400000, 'Too many accessory indices')
      if (a.NORMAL !== undefined) part.normals = array(a.NORMAL,'VEC3')
      const v = new T.Vector3()
      for (let j = 0; j < positions.length; j += 3) {
        v.fromArray(positions,j).applyMatrix4(bind).sub(origin).toArray(positions,j)
        if (part.normals) {
          v.fromArray(part.normals,j)
          check(Math.abs(v.length()-1) < .001, 'Invalid source normal')
          v.applyNormalMatrix(normal).toArray(part.normals,j)
        }
      }
      for (const [key,field,type] of [['TEXCOORD_0','uv','VEC2'],['COLOR_0','colors','VEC3'],['WEIGHTS_0','weights','VEC4']]) {
        if (a[key] === undefined) continue
        const accessor = at(d.accessors,a[key],key)
        check(accessor.componentType === 5126 || accessor.normalized, 'Expected normalized integer ' + key)
        part[field] = array(a[key],type,[5121,5123,5126])
      }
      if (rig.palette) {
        check(part.weights && a.JOINTS_0 !== undefined, 'Missing skin indices or authored weights')
        check(!at(d.accessors,a.JOINTS_0,'skin indices').normalized, 'Normalized joint indices')
        part.joints = array(a.JOINTS_0,'VEC4',[5121,5123]).map(j => at(rig.palette,j,'skin palette index'))
      } else {
        check(!part.weights && a.JOINTS_0 === undefined, 'A declared skin is required for authored weights')
        part.joints = Array(count*4).fill(0)
        part.weights = Array.from({length:count*4},(_,k) => k%4 ? 0 : 1)
      }
      part.material = material(p.material,part)
      parts.push(part)
    }
  }
  return parts
}

/** Import one self-contained GLB. Source and socket axes are Y up, metres.
 * options.origin specifies which model-space point to put on the socket.
 * options.clip selects a zero-based animation when the file has several.
 * No source file is rewritten and no body or project state is touched. */
export async function importAccessory(T, bytes, options = {}) {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes)
  check(bytes instanceof Uint8Array && bytes.byteLength <= accessoryBudget, 'Expected GLB bytes up to 48 MB')
  check(typeof options.anchor === 'string' && options.anchor.trim(), 'Choose a body anchor')
  const file = read(bytes), scene = graph(T,file.d)
  const origin = new T.Vector3(...vector(options.origin ?? [0,0,0],3))
  const rig = skeleton(T,file,scene,origin)
  const tracks = animation(T,file,rig,options.clip)
  const parts = geometry(T,file,scene,rig,origin)
  const digest = await globalThis.crypto.subtle.digest('SHA-256',bytes)
  const sha256 = Array.from(new Uint8Array(digest),x => x.toString(16).padStart(2,'0')).join('')
  const name = (options.name ?? 'accessory.glb').split(/[\\/]/).at(-1)
  const result = validateAccessory({
    version:1,id:options.id ?? 'asset-' + sha256.slice(0,16),label:options.label ?? parts[0].sourceMesh,
    kind:rig.kind,anchor:options.anchor,side:options.side ?? 'center',visible:true,
    offset:[...(options.offset ?? [0,0,0])],rotation:[0,0,0],scale:[1,1,1],
    source:{name,sha256},joints:rig.joints,parts,tracks,
    motion:{curl:0,twist:0,fold:0,spread:0,sway:0,speed:1,link:0}
  })
  encodeSet([result])
  return result
}
