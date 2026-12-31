import {surfaceCoordinate} from '../epic/bind.js'
import {characterRegions} from '../character/regions.js'
import {readRuntime} from '../epic/package-reader.js'
import {readIdentity} from '../epic/identity-files.js'
import { projectedState } from '../epic/projection.js'
// Keep regional blend masks independent of any stock identity catalog.
import { gunzipSync } from 'fflate'
import { createIdentity } from '../dna/identity.js'
import { blendFields } from '../epic/regions.js'
import { deform } from '../epic/shape.js'
import { tapeSamples, readMeasures, namedTapes } from '../epic/tapes.js'
import { normals, extent } from '../math/mesh.js'
import { createPoser } from '../posing/index.js'
import { stanceSolver } from '../epic/stance.js'
import { digitAngles } from '../extremities/angles.js'
import { createFolds } from '../extremities/folds.js'

function check(ok, reason) {
  if (!ok) throw new Error('Creator presets · ' + reason)
}
async function read(filename, { signal, directory } = {}) {
  // Explicit offline index-building input stays outside the package API.
  if (directory && typeof window === 'undefined' && globalThis.process?.versions?.node) {
    const module = 'node:fs/promises', paths = 'node:path'
    const {readFile} = await import(/* @vite-ignore */ module)
    const {join} = await import(/* @vite-ignore */ paths)
    return new Uint8Array(await readFile(join(directory,filename),{signal}))
  }
  return readRuntime('presets/'+filename,{signal})
}

function compatible(body) {
  check(
    body?.engine === 'epic' &&
      body.vertexCount === 54412 &&
      body.jointNames.length === 342 &&
      body.rawNames.length === 429,
    'A matching MetaHuman body rig is required.'
  )
}
function unpackSnapshot(bytes) {
  // Three position components per vertex, world-space joint transforms, the
  // full serialized GUI (including 136 pose channels) and 429 shape channels.
  const length = 54412 * 3 + 342 * 7 + 580 + 429
  check(
    bytes.length === 4 + length * 4 &&
      new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0) === 0x55454231,
    'Unsupported body state.'
  )
  const storage = new Float32Array(bytes.buffer, bytes.byteOffset + 4, length)
  check(storage.every(Number.isFinite), 'Non-finite snapshot values.')
  let i = 0
  const take = (n) => storage.subarray(i, (i += n))
  const positions = take(54412 * 3)
  const restJoints = Float32Array.from(take(342 * 3), (v) => v * 0.01)
  const restRotations = take(342 * 4),
    gui = take(580),
    raw = take(429)
  return { positions, restJoints, restRotations, gui, raw }
}

// Measurement targets use centimetres at the UI
// boundary. The inverse fit runs before the stored uniform scale is applied.
// Anatomical semantic axes have no units and never receive that factor.
function savedTargets(body, entry) {
  const active = {}
  for (const [key, target] of Object.entries(entry.targets ?? {})) {
    const i = body.contours.findIndex((row) => row.name === key || (key === 'Chest' && row.name === 'Bust'))
    check(i >= 0, 'Unknown archived measurement ' + key)
    active[i] = body.contours[i].type === 'Semantic' ? target : Math.fround(target * entry.scale)
  }
  return active
}
// Shared with the offline index builder to ensure that the measurements in
// the picker are calculated through the identical browser evaluation path.
export async function loadEpicPresetFile(body, entry, options = {}) {
  compatible(body)
  const { name, kind } = entry
  check(/^[a-zA-Z0-9_-]+$/.test(name) && ['preset', 'fixed'].includes(kind), 'Invalid preset identifier.')
  const [bytes, deltas] = await Promise.all([
    verified(name + '.bin', entry.size, entry.sha256, options),
    entry.deltaSize ? readDeltas(entry, options) : null,
  ])
  let file, raw
  if (kind === 'fixed') {
    file = await readIdentity(body,'body',bytes)
    check(file.info.fixed === name, 'Incorrect compatibility body.')
    raw = Float32Array.from(body.fitter.fitter.toRaw(file.prior))
  } else {
    const state = unpackSnapshot(bytes)
    raw = state.raw
    const prior = Array.from(body.fitter.fitter.fromRaw(raw))
    // UAssets have a mesh and bind matrices but no custom skin. Generate
    // skinning from the unrounded shape vector, then copy all influences
    // before the live editor reuses those arrays for the next character.
    const sourceRaw = Array.from(raw)
    const neutral = body.evaluate({}, 'a', { prior, sourceRaw, reference: true })
    const { offsets, weights, jointIds } = neutral.skin
    const skin = { offsets: offsets.slice(), weights: weights.slice(), jointIds: jointIds.slice() }
    const mesh = { positions: state.positions, skin }
    const rig = { variant: 'combined', restJoints: state.restJoints, restRotations: state.restRotations }
    const info = {
      version: entry.version,
      model: entry.model,
      variant: 'combined',
      fixed: null,
      vertices: 54412,
      joints: 342,
      lods: 1,
      counts: [54412],
      hasState: true,
      mesh: 'combined_lod0_mesh',
    }
    const zeroDelta = deltas ? () => withoutResidual(body, raw, deltas) : null
    const identity = createIdentity(projectedState(body, entry), rig, mesh, null, { prior, sourceRaw, zeroDelta, calibrateHead:true })
    file = { ...identity, gui: state.gui, info }
  }
  const { values, stature } = file.evaluate({}, 'a')
  const id = 'ue:' + name
  const loaded = {
    ...file,
    id,
    name,
    kind,
    raw,
    values,
    stature,
    savedTargets: savedTargets(body, entry),
    scale: entry.scale ?? 1,
    source: entry.source,
    faceId: kind === 'preset' ? id : null,
    floor: entry.floor,
  }
  if (deltas) blendStates.set(loaded, deltas)
  return loaded
}

export async function loadEpicPresets(body, options = {}) {
  compatible(body)

  const unavailable = () => { throw new RangeError('This project requires a retired character preset.') }
  const library={entries:[],presets:[],fixed:[],get:()=>undefined,load:unavailable,evaluate:unavailable}
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY){
    return {...library,...blendEditor(body,regionSelection(characterRegions(body)))}
  }
  const maskBytes=await read('regions-v1.bin',options)
  return {...library,...blendEditor(body,readRegions(gunzipSync(maskBytes)))}
}

// Blend masks retain the separate left and right weights at full precision.
const blendStates = new WeakMap()
const groupPatterns = {
  Torso: /^(back|gluteus|groin|pelvis|shoulders|spine_03|spine_04)$/,
  Arms: /^(bicep|elbow|forearm|hand|wrist)_[lr]$/,
  Legs: /^(calf|foot|knee|thigh)_[lr]$/,
  Neck: /^(neck_01|head)$/,
}
export function readRegions(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  check(v.getUint32(0) === 0x4d495831, 'Unsupported regional blend data.')
  const size = v.getUint32(4, true),
    n = v.getUint32(8, true),
    start = 12 + ((size + 3) & ~3)
  check(bytes.byteLength === start + 6 * n, 'Incomplete blend masks.')
  const table = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + size)))
  const weights = new Float32Array(bytes.buffer, bytes.byteOffset + start, n)
  const ids = new Uint16Array(bytes.buffer, bytes.byteOffset + start + n * 4, n)
  const keys = Object.keys(table)
  check(
    keys.length === 27 && weights.every((x) => x >= 0 && x <= 1) && ids.every((x) => x < 54412),
    'Invalid regional tables.'
  )
  for (const row of Object.values(table)) {
    check(row.offset >= 0 && row.count > 0 && row.offset + row.count <= n, 'Invalid regional mask size.')
  }
  return regionSelection({table,weights,ids,keys})
}
function regionSelection({table,weights,ids,keys}){
  function select(region, symmetry) {
    const chosen = new Set()
    const names = Array.isArray(region) ? region : [region]
    if (names.includes('Whole')) return { regions: keys, global: true }
    for (const name of names) {
      if (Object.hasOwn(groupPatterns, name)) {
        for (const part of keys) if (groupPatterns[name].test(part)) chosen.add(part)
      } else {
        check(Object.hasOwn(table, name), 'Unknown blend region ' + name)
        chosen.add(name)
        if (symmetry && /_[lr]$/.test(name))
          chosen.add(name.slice(0, -1) + (name.endsWith('_l') ? 'r' : 'l'))
      }
    }
    return { regions: keys.filter((k) => chosen.has(k)), global: false }
  }
  return { table, weights, ids, keys, select }
}

async function verified(filename, size, hash, options) {
  const compressed = await read(filename, options)
  check(compressed.byteLength === size, 'Incomplete snapshot for ' + filename)
  if (globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', compressed))
    check(
      Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('') === hash,
      'Incorrect archive for ' + filename
    )
  }
  return gunzipSync(compressed)
}
async function readDeltas(entry, options) {
  const bytes = await verified(entry.name + '.delta.bin', entry.deltaSize, entry.deltaSHA256, options)
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = 54412 * 3,
    j = 342 * 3,
    a = new Float32Array(bytes.buffer, bytes.byteOffset + 4)
  check(
    v.getUint32(0) === 0x444c5431 &&
      (a.length === n + j || a.length === 2 * n + j) &&
      a.every(Number.isFinite),
    'Invalid offset fields.'
  )
  return {
    v: a.subarray(0, n),
    j: a.subarray(n, n + j),
    seam: a.subarray(n + j),
    floor: entry.floor,
    scale: entry.scale,
  }
}
function coreJoints(body, raw) {
  const p = body.jointBase.slice()
  const n = raw.length - body.shapeCount
  for (let i = 0; i < p.length; i++) {
    let q = p[i]
    for (let k = 0; k < n; k++) q += body.jointBasis[i * n + k] * raw[body.shapeCount + k]
    p[i] = q
  }
  return p
}

// Fixed DNA and user-edited frames have no serialized PCA residual fields.
// Invert the surface and joint evaluators in the model's centimetre space.
// Static snapshots use their original offsets directly, avoiding inversion.
function residuals(body, file) {
  let state = blendStates.get(file)
  if (state) return state
  check(
    file?.raw?.length === 429 &&
      file.restPositions?.length === 54412 * 3 &&
      file.restJoints?.length === 342 * 3,
    'Blending requires a loaded identity or a captured frame.'
  )
  const scale = file.scale ?? 1
  const p = deform(body, file.raw),
    j = coreJoints(body, file.raw)
  const heel = body.contours[0].vertex[0] * 3 + 1
  const floor = file.floor ?? Math.abs(file.restPositions[heel]) < 0.00001
  const lift = floor ? p[heel] : 0
  const cm = 100 / scale
  for (let i = 0; i < p.length; i++) p[i] = file.restPositions[i] * cm + (i % 3 === 1 ? lift : 0) - p[i]
  for (let i = 0; i < j.length; i++) j[i] = file.restJoints[i] * cm + (i % 3 === 1 ? lift : 0) - j[i]
  for (const [v, idx] of body.surface) {
    for (let k = 0; k < 3; k++)
      j[3 * idx + k] = cm * (file.restJoints[3 * idx + k] - surfaceCoordinate(file.restPositions,v,k))
  }
  state = { v: p, j, seam: new Float32Array(), scale, floor }
  blendStates.set(file, state)
  return state
}
function withoutResidual(body, raw, offset) {
  const {positions,restJoints}=reconstruct(body,raw,{...offset,v:new Float32Array(offset.v.length),j:new Float32Array(offset.j.length)})
  return {restPositions:Float32Array.from(positions,v=>v*.01),restJoints}
}
function reconstruct(body, raw, offset, positions = deform(body, raw), strength = 1) {
  const joints = coreJoints(body, raw)
  for (let k = 0; k < positions.length; k++) positions[k] += strength * offset.v[k]
  for (let k = 0; k < offset.seam.length; k++) positions[k] += offset.seam[k]
  for (let k = 0; k < joints.length; k++) joints[k] += strength * offset.j[k]
  const initial = joints.slice()
  for (const [j, terms] of body.dependent) {
    for (let k = 0; k < 3; k++) {
      let q = 0
      for (const [idx, w] of terms) q += initial[3 * idx + k] * w
      joints[3 * j + k] = q
    }
  }
  for (const [v, j] of body.surface)
    for (let k = 0; k < 3; k++) joints[3 * j + k] = surfaceCoordinate(positions,v,k) + strength * offset.j[3 * j + k]
  const { scale } = offset
  const y = offset.floor ? Math.fround(positions[body.contours[0].vertex[0] * 3 + 1] * scale) : 0
  for (let i = 0; i < positions.length; i++)
    positions[i] = Math.fround(positions[i] * scale) - (i % 3 === 1 ? y : 0)
  for (let i = 3; i < joints.length; i++)
    joints[i] = (Math.fround(joints[i] * scale) - (i % 3 === 1 ? y : 0)) * 0.01
  joints.fill(0, 0, 3)
  return { positions, restJoints: joints }
}
function copySkin(skin) {
  return { offsets: skin.offsets.slice(), weights: skin.weights.slice(), jointIds: skin.jointIds.slice() }
}
function capture(body, description, data) {
  const { id, name, kind, faceId, scale, floor, head } = description
  const { raw, positions, restJoints, restRotations } = data
  const sourceRaw = Array.from(raw),
    prior = Array.from(body.fitter.fitter.fromRaw(raw))
  // Captured frames and blends already carry the evaluated binding.
  const skin = data.skin ?? copySkin(body.evaluate({}, 'a', { prior, sourceRaw, reference: true }).skin)
  const mesh = { positions, skin }
  const rig = { variant: 'combined', restJoints, restRotations }
  const identity = createIdentity(
    projectedState(body, { name, faceId, scale, floor, head }),
    rig,
    mesh,
    null,
    { prior, sourceRaw, zeroDelta:data.zeroDelta, calibrateHead:true, keepSnapshot:kind==='archive' }
  )
  const { values, stature } = identity.evaluate({}, 'a')
  return {
    ...identity,
    id,
    name,
    kind,
    faceId,
    raw,
    scale,
    floor,
    values,
    stature,
    baselineHead: head,
    savedTargets: {},
    info: {
      variant: 'combined',
      joints: 342,
      vertices: 54412,
      lods: 1,
      mesh: 'combined_lod0_mesh',
      fixed: null,
    },
  }
}
export function athleticFrame(body,head){
  const {raw,...offset}=body.athletic
  const frame=capture(body,{id:'body:athletic',name:'Athletic',kind:'archive',scale:offset.scale,floor:offset.floor,head},
    {...reconstruct(body,raw,offset),raw,restRotations:body.jointRotation.slice()})
  blendStates.set(frame,offset)
  return frame
}
function fromFrame(body, m, { id = 'frame', name = id, faceId = null, head, scale = 1, floor } = {}) {
  check(
    m?.restPositions?.length === 54412 * 3 &&
      m.restJoints?.length === 342 * 3 &&
      m.restRotations?.length === 342 * 4 &&
      m.raw?.length === 429 &&
      m.skin,
    'A complete fitted model is required to capture a frame.'
  )
  const heel = body.contours[0].vertex[0] * 3 + 1
  const desc = {
    id,
    name,
    faceId: faceId ?? head?.preset ?? null,
    head: head ? structuredClone(head) : undefined,
    kind: 'frame',
    scale,
    floor: floor ?? Math.abs(m.restPositions[heel]) < 0.00001,
  }
  const data = {
    raw: Float32Array.from(m.raw),
    positions: Float64Array.from(m.restPositions, (v) => v * 100),
    restJoints: m.restJoints.slice(),
    restRotations: m.restRotations.slice(),
    skin: copySkin(m.skin),
  }
  return capture(body, desc, data)
}
// A blend drag already supplies a fully evaluated rest mesh. A second
// inverse solve on that mesh would be unnecessary, slow, and less precise.
// Reuse the standard poser across slider updates and instantiate a separate
// editable baseline only when the user changes the resulting shape.
const previewRigs = new WeakMap()
function previewRig(body) {
  if (!previewRigs.has(body))
    previewRigs.set(body, {
      pose: stanceSolver(body, createPoser(body)),
      finish: createFolds(body),
    })
  return previewRigs.get(body)
}
function differs(value) {
  if (value && typeof value === 'object') return Object.values(value).some(differs)
  return !!value
}
function isBaseHead(head, source) {
  if (!head || head === source.head) return true
  if (source.head) return JSON.stringify(head) === JSON.stringify(source.head)
  if ((head.preset || 'neutral') !== (source.faceId || 'neutral')) return false
  if ((head.lashes || 'default') !== 'default' || head.hfVariant) return false
  for (const key of [
    'values',
    'edits',
    'pins',
    'transforms',
    'appliedBlends',
    'regionEdits',
    'strokes',
    'blend',
    'expression',
    'rawExpression',
    'teeth',
    'precision','wrap',
    'smoothing','localSmoothing',
    'neckFit',
    'anatomy',
    'templateFit',
    'hfRegions',
    'added',
    'removed',
  ]) {
    if (differs(head[key])) return false
  }
  return ['globalDelta', 'detailScale', 'scale'].every((key) => (head[key] ?? 1) === 1)
}
// The welded face belongs to the 54,412-vertex body. Eyes, teeth and lashes
// have separate topology. Interpolate their template-frame positions as well,
// otherwise a closed mouth can show the previous character's teeth.
const faceMixtures = new WeakMap()
const faceTemplates = new WeakMap()
const attachmentKeys = ['anchor', 'teeth', 'eyeLeft', 'eyeRight', 'lashes']
function template(body, preset) {
  const head = body.head
  let cache = faceTemplates.get(head)
  if (!cache) {
    cache = new Map()
    faceTemplates.set(head, cache)
  }
  if (!cache.has(preset)) cache.set(preset, head.apply({ positions: body.anchor }, { preset }).head)
  return cache.get(preset)
}
function mixture(file) {
  return faceMixtures.get(file) ?? new Map([[file.faceId ?? 'neutral', 1]])
}
function mixFaces(source, active, enabled) {
  const out = new Map(mixture(source))
  if (!enabled) return out
  for (const { file, alpha } of active) {
    for (const [key, w] of out) out.set(key, w * (1 - alpha))
    for (const [key, w] of mixture(file)) out.set(key, (out.get(key) ?? 0) + alpha * w)
  }
  for (const [key, w] of out) if (w === 0) out.delete(key)
  return out
}
function blendAttachments(body, desc, composition) {
  let head, base, mixed
  function values() {
    if (head === body.head) return
    head = body.head
    base = template(body, desc.faceId ?? 'neutral')
    const parts = Array.from(composition, ([name, w]) => [template(body, name), w])
    if (parts.length === 1) {
      mixed = parts[0][0]
      return
    }
    mixed = { ...base }
    for (const key of attachmentKeys) {
      const dst = new Float32Array(base[key].length)
      for (const [item, w] of parts) {
        const src = item[key]
        for (let i = 0; i < dst.length; i++) dst[i] += w * src[i]
      }
      mixed[key] = dst
    }
  }
  function attach(edited) {
    if (!body.head) return edited
    values()
    if (!edited || edited === base) return mixed
    if (mixed === base) return edited
    const adjusted = { ...edited }
    for (const key of attachmentKeys) {
      const p = edited[key],
        r = base[key],
        d = mixed[key]
      const a = (adjusted[key] = new Float32Array(p.length))
      for (let i = 0; i < p.length; i++) a[i] = d[i] + (p[i] - r[i])
    }
    return adjusted
  }
  return attach
}
function blendFile(body, desc, data, composition) {
  const attach = blendAttachments(body, desc, composition)
  const { pose, finish } = previewRig(body)
  const { raw, positions: cm, restJoints: joints, restRotations: rotations } = data
  const { id, name, kind, faceId, scale, floor } = desc
  const positions = new Float32Array(cm.length)
  for (let i = 0; i < cm.length; i++) positions[i] = cm[i] * 0.01
  const n = normals(positions, body.triangles)
  const measured=body.native?.measure?.(cm,raw)
  const samples = measured?.samples || tapeSamples(body, cm, n)
  const values = measured?.values || readMeasures(body, samples, cm, raw)
  const [lo, hi] = extent(cm),
    stature = hi - lo
  const space = body.fitter.fitter,
    x = space.fromRaw(raw)
  const globals = Float32Array.from(space.globalFor(raw))
  const rest = { x, raw, positions, joints, rotations, normals: n, samples, values, stature, globals }
  const skin = copySkin(pose(rest, 'a', {}).skin)
  let regular
  function evaluate(targets = {}, poseId = 'a', opts = {}) {
    const { blend, prior, sourceRaw, ...options } = opts
    // The integration may forward the source's blend descriptor, raw basis
    // and prior. Applying them again would overwrite the new starting body.
    const h =
      options.head ?? desc.head ?? (body.head?.nativePresets?.[faceId] ? { preset: faceId } : undefined)
    const joined = !!(options.coupledFace && h && body.head?.direct)
    if (
      (regular && !joined && !options.bodyStateOnly) ||
      Object.keys(targets).length ||
      options.solved ||
      (options.bodyDelta ?? 1) !== 1 ||
      options.clean ||
      differs(options.detail) ||
      differs(options.digits) ||
      (!joined && !options.bodyStateOnly && (options.inspectTeeth || !isBaseHead(h, desc)))
    ) {
      regular ??= capture(body, desc, { ...data, skin })
      const frame = regular.evaluate(targets, poseId, options)
      if (frame.head?.coupled || options.bodyStateOnly) return frame
      const head = attach(frame.head)
      return { ...frame, head, rest: { ...frame.rest, head } }
    }
    // With no subsequent body edits we already have the exact reconstructed
    // surface. Avoid refitting a second identity on every pointer sample.
    const projected = joined ? body.head.couple(rest,h,!!options.inspectTeeth,options.posePreview?.face) : rest
    const head = joined ? projected.head : options.bodyStateOnly ? undefined :
      attach(desc.head && body.head ? body.head.apply(rest, desc.head).head : null)
    const posed = options.digits
      ? { ...options, angles: digitAngles(options.digits, options.angles, poseId, options.amount) }
      : options
    const out = finish(pose(projected, poseId, posed), options.digits, {rest:projected,ground:options.ground!==false})
    // The poser is shared. Never allow another identity's evaluation to
    // overwrite a returned comparison frame or exported buffer.
    const world = out.positions.slice()
    return {
      ...out,
      digits: options.digits,
      positions: world,
      joints: out.joints.slice(),
      rotations: out.rotations.slice(),
      skinMatrices: out.skinMatrices?.slice() ?? null,
      normals: normals(world, body.triangles),
      restPositions: projected.positions,
      restJoints: projected.joints,
      restRotations: rotations,
      skin,
      rest: { ...projected, head },
      head,
      values,
      samples,
      tapes: namedTapes(rest),
      stature,
      raw,
      globals,
    }
  }
  return {
    id,
    name,
    kind,
    faceId,
    raw,
    scale,
    floor,
    values,
    stature,
    skin,
    baselineHead: desc.head,
    prior: Array.from(x),
    restPositions: positions,
    restJoints: joints,
    restRotations: rotations,
    savedTargets: {},
    evaluate,
    info: {
      variant: 'combined',
      joints: 342,
      vertices: 54412,
      lods: 1,
      mesh: 'combined_lod0_mesh',
      fixed: null,
    },
  }
}
// The unscaled rest surface, heel offset and joints are affine in the
// selected controls. Evaluate each endpoint once, including joint-driven
// surface displacement. Controls lerp in donor order, while authored
// residuals add relative to the starting body (see mix below).
function dragFields(body, masks, base, donors, op, mix, strength) {
  const { regions, global } = masks.select(op.region ?? 'Whole', op.symmetry ?? true)
  const channels = []
  for (const name of regions) {
    const row = masks.table[name]
    if (op.type !== 'Skeleton') channels.push(...row.shape)
    if (op.type !== 'Shape') channels.push(...row.skeleton)
  }
  const original = residuals(body, base)
  const fields = (raw, offset, points) => {
    const {positions, restJoints} = reconstruct(body, raw, {...offset, scale:1}, points, strength)
    // Store both fields together so a single pass blends surface and bind.
    const out = new Float32Array(positions.length + restJoints.length)
    for (let i = 0; i < positions.length; i++) out[i] = positions[i] * .01
    out.set(restJoints, positions.length)
    return out
  }
  const start = fields(base.raw, original)
  let linear = true
  const endpoints = donors.map(file => {
    const raw = base.raw.slice()
    for (const i of channels) raw[i] = file.raw[i]
    const {result} = mix(base, [{file, weight:1}], op)
    const points = deform(body, raw)
    const target = fields(raw, original, points.slice())
    const extra = fields(raw, result, points)
    if (result.scale !== original.scale) linear = false
    for (let i = 0; i < extra.length; i++) {
      extra[i] -= target[i]
      if (donors.length > 1 && Math.abs(extra[i]) > 1e-6) linear = false
      target[i] -= start[i]
    }
    return {raw, target, extra, scale:result.scale}
  })
  const f = Math.fround, out = new Float32Array(start.length)
  function controls(sources) {
    const raw = base.raw.slice()
    let scale = original.scale
    for (let k = 0; k < sources.length; k++) {
      const w = f(sources[k].weight)
      if (!w) continue
      const end = endpoints[k]
      for (const i of channels) raw[i] += f(w * f(end.raw[i] - raw[i]))
      if (global && op.type !== 'Shape') scale = f(scale + f(w * f(end.scale - scale)))
    }
    return {raw, scale}
  }
  function sample(sources) {
    out.set(start)
    // Collapse the ordered lerps into scalar contributions before touching
    // the mesh. A later source attenuates earlier controls, not residuals.
    let remaining = 1
    for (let k = sources.length - 1; k >= 0; k--) {
      const w = f(sources[k].weight)
      if (!w) continue
      const {target, extra} = endpoints[k], amount = w * remaining
      for (let i = 0; i < out.length; i++) out[i] += amount * target[i] + w * extra[i]
      remaining *= 1 - w
    }
    const split = body.vertexCount * 3
    return {...controls(sources), positions:out.subarray(0, split), restJoints:out.subarray(split)}
  }
  return {linear, sample, controls}
}

// A gesture owns its own fixed sculpt offsets. Reconstruct the actual regional
// mix and pose it using the starting skin binding for this drag. The
// settled soft tissue and the face tooling run again on the exact release.
function dragPose(body, file, frame, strength) {
  const { pose, finish } = previewRig(body)
  const delta = (a, b) => {
    const out = new Float32Array(a.length)
    for (let i = 0; i < out.length; i++) out[i] = a[i] - b[i]
    return out
  }
  const previewSkin = copySkin(frame.skin)
  // Body delta scales the authored residual, leaving the seam in place.
  // Remove that same baseline before measuring the fixed sculpt.
  let reference = file
  if (strength !== 1) {
    const {positions, restJoints} = reconstruct(body, file.raw, residuals(body, file), undefined, strength)
    for (let i = 0; i < positions.length; i++) positions[i] *= .01
    reference = {restPositions:positions, restJoints}
  }
  const surface = delta(frame.restPositions, reference.restPositions)
  const bind = delta(frame.restJoints, reference.restJoints)
  const normal = new Float32Array(surface.length)
  let settled
  return ({ raw, scale, positions, restJoints }, poseId, options) => {
    const { digits, angles, amount, ground } = options
    const posed = digits ? { ...options, angles: digitAngles(digits, angles, poseId, amount) } : options
    const place = rest => finish(pose(rest, poseId, { ...posed, previewSkin }), digits, {rest, ground})
    // Measure once against the same poser, including its grounding and folds.
    settled ??= delta(frame.positions, place(frame.rest).positions)
    for (let i = 0; i < positions.length; i++) positions[i] = positions[i] * scale + surface[i]
    for (let i = 0; i < restJoints.length; i++) restJoints[i] = restJoints[i] * scale + bind[i]
    const globals = Float32Array.from(body.fitter.fitter.globalFor(raw))
    const rest = { ...frame.rest, positions, joints: restJoints, globals, raw }
    const out = place(rest)
    for (let i = 0; i < settled.length; i++) out.positions[i] += settled[i]
    return { ...frame, ...out, raw, globals, rest, restPositions: positions, restJoints, blendPreview:true,
      normals: normals(out.positions, body.triangles, normal) }
  }
}

// With a fixed binding and pose we can use ordinary morph targets for
// regional drags. Bake each posed endpoint only when its sector is visited.
// The shader normalizes interpolated normals. Release always runs the poser
// again with the final correctives, binding and measured soft tissue.
function posedTargets(body, donors, sample, controls, render, initial) {
  const keys = ['positions', 'normals', 'joints', 'restPositions', 'restJoints']
  const copy = frame => Object.fromEntries(keys.map(k => [k, frame[k].slice()]))
  const targets = new Map()
  let start, live
  return (sources, poseId, options) => {
    if (!start) {
      const zero = initial ?? render(sample([]), poseId, options)
      start = copy(zero)
      live = {...zero, ...copy(zero), blendPreview:true,
        rotations:zero.rotations.slice(), skinMatrices:zero.skinMatrices?.slice() ?? null,
        poseEuler:zero.poseEuler?.slice()}
    }
    const {raw} = controls(sources)
    for (const key of keys) live[key].set(start[key])
    for (let k = 0; k < sources.length; k++) {
      const w = Math.fround(sources[k].weight)
      if (!w) continue
      const donor = donors[k]
      let end = targets.get(donor)
      if (!end) {
        const weights = donors.map((_, i) => ({weight: i === k ? 1 : 0}))
        end = copy(render(sample(weights), poseId, options))
        targets.set(donor, end)
      }
      for (const key of keys) {
        const a = live[key], b = end[key]
        for (let i = 0; i < a.length; i++) a[i] += w * (b[i] - a[i])
      }
    }
    const globals = Float32Array.from(body.fitter.fitter.globalFor(raw))
    const rest = {...live.rest, positions:live.restPositions, joints:live.restJoints, raw, globals}
    return {...live, raw, globals, rest}
  }
}

function blendEditor(body, masks) {
  const { table, keys, select } = masks
  function mix(source, sources, options) {
    const { type = 'Both', region = 'Whole', symmetry = true, sourceFrame } = options
    const active = []
    for (const row of sources) {
      const w = row?.weight
      if (w === undefined || w === null || w === 0) continue
      check(Number.isFinite(w) && w > 0 && w <= 1, 'Blend weights must lie between 0 and 1.')
      check(
        row.file?.raw?.length === 429 && row.file.restPositions,
        'Each weighted source must be an opened identity.'
      )
      active.push({ file: row.file, alpha: Math.fround(w), offset: residuals(body, row.file) })
    }
    if (!active.length) return null
    check(['Both', 'Shape', 'Skeleton'].includes(type), 'Unexpected blend type ' + type)
    const selection = select(region, symmetry)
    if (!selection.regions.length) return null
    if (sourceFrame)
      source = fromFrame(body, sourceFrame, {
        id: source.id,
        name: source.name,
        faceId: source.faceId,
        scale: source.scale,
        head: options.head,
      })
    const base = residuals(body, source)
    const result = body.native?.blendRegions?.(masks, source, base, active, region, symmetry, type)
      ?? blendFields(masks, source, base, active, selection, type)
    return { source, active, raw:result.raw, result, shape:type !== 'Skeleton', selection }
  }
  function previewBlend(base, file, frame, donors, op, strength = 1) {
    const {linear, sample, controls} = dragFields(body, masks, base, donors, op, mix, strength)
    const render = dragPose(body, file, frame, strength)
    // Scale changes and multi-source authored offsets require the full
    // field mix. Whole-body edits can also change stance and foot contact.
    if (linear && op.region !== 'Whole')
      return posedTargets(body, donors, sample, controls, render, file === base ? frame : null)
    return (sources, poseId, options) => render(sample(sources), poseId, options)
  }
  function blend(base, sources = [], options = {}) {
    const fields = mix(base, sources, options)
    if (!fields) return base
    const { source, active, raw, result, shape, selection } = fields
    // All 29 source body states carry the same neutral patch vector.
    // Their facial detail lives in the vertex deltas.
    const data = reconstruct(body, raw, result)
    data.zeroDelta=()=>withoutResidual(body,raw,result)
    const description = {
      id: source.id,
      name: source.name,
      kind: 'blend',
      scale: result.scale,
      floor: result.floor,
      faceId: source.faceId,
      head: options.head ?? source.baselineHead,
    }
    const composition = mixFaces(source, active, shape && selection.regions.includes('head'))
    const file = blendFile(
      body,
      description,
      { ...data, raw, restRotations: source.restRotations.slice() },
      composition
    )
    faceMixtures.set(file, composition)
    blendStates.set(file, result)
    return file
  }
  return {
    regions: keys,
    landmarks: Object.fromEntries(keys.map((k) => [k, table[k].landmark ?? -1])),
    groups: ['Whole', ...Object.keys(groupPatterns)],
    fromFrame: (m, opts) => fromFrame(body, m, opts),
    blend, previewBlend,
  }
}

// The archive uses the same unscaled residuals as regional blends.
export { capture as captureState, residuals, reconstruct, withoutResidual, savedTargets }
