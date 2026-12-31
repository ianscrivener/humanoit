// A snapshot of one evaluated pose, measured in metres in the figure's frame.
// Inject Three and the host's MeshBVH + ExtendedTriangle. No scene reparenting,
// geometry mutations, automatic offsets, or surface-derived weight changes.
const EPS = 1e-7
const counts = () => ({
  crossings: 0, touches: 0, near: 0, mountCrossings: 0, mountTouches: 0, mountNear: 0,
  suspectedInside: 0, minDistance: null
})

function visible(object) {
  for (let node = object; node; node = node.parent) if (node.visible === false) return false
  return true
}

// The BVH and its draw range live on disposable CPU data. In particular the
// editor's index buffer must never be reordered when running a diagnostic.
function snapshot(T, object, toParent, ground) {
  const mesh = object?.isMesh ? object : null
  const source = mesh ? mesh.geometry : object
  const position = source?.attributes?.position
  if (!source?.isBufferGeometry || !position?.count || position.itemSize !== 3 || mesh?.isInstancedMesh)
    throw Error('Expected a triangle mesh or a posed BufferGeometry.')
  const matrix = new T.Matrix4()
  if (mesh) {
    mesh.updateWorldMatrix(true, false)
    // SkinnedMesh recomputes bindMatrixInverse in its updateMatrixWorld override.
    mesh.updateMatrixWorld(true)
    if (mesh.isSkinnedMesh) {
      if (!mesh.skeleton?.bones.length) throw Error('Missing accessory skeleton.')
      for (const bone of mesh.skeleton.bones) bone.updateWorldMatrix(true, false)
    }
    matrix.multiplyMatrices(toParent, mesh.matrixWorld)
  }
  const raw = source.index
  const size = raw ? raw.count : position.count
  const start = source.drawRange.start, end = Math.min(size, start + source.drawRange.count)
  if (!Number.isInteger(start) || start < 0 || start % 3 || !Number.isInteger(end) || end <= start || end % 3)
    throw Error('Invalid triangle draw range.')
  const indices = new Uint32Array(end - start)
  const used = new Uint8Array(position.count)
  for (let i = start; i < end; ++i) {
    const id = raw ? raw.getX(i) : i
    if (!Number.isInteger(id) || id < 0 || id >= position.count) throw Error('Invalid triangle index.')
    indices[i - start] = id
    used[id] = 1
  }
  const posed = new T.BufferAttribute(new Float64Array(position.count * 3), 3)
  const v = new T.Vector3()
  let groundMin = Infinity, groundPenetrations = 0
  for (let i = 0; i < position.count; ++i) {
    if (!used[i]) continue
    if (mesh) mesh.getVertexPosition(i, v).applyMatrix4(matrix)
    else v.fromBufferAttribute(position, i)
    if (!(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)))
      throw Error('Non-finite posed position.')
    posed.setXYZ(i, v.x, v.y, v.z)
    groundMin = Math.min(groundMin, v.y - ground)
    if (v.y < ground - EPS) ++groundPenetrations
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', posed)
  geometry.setIndex(new T.BufferAttribute(indices, 1))
  return {position, posed, indices, matrix, geometry, first: start / 3, groundMin, groundPenetrations}
}

function boxGapSq(a, b) {
  const x = Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x)
  const y = Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y)
  const z = Math.max(0, a.min.z - b.max.z, b.min.z - a.max.z)
  return x * x + y * y + z * z
}

function straddles(tri, plane) {
  const a = plane.distanceToPoint(tri.a), b = plane.distanceToPoint(tri.b), c = plane.distanceToPoint(tri.c)
  return Math.min(a, b, c) < -EPS && Math.max(a, b, c) > EPS
}

function stretchSq(a, b, refA, refB) {
  const restSq = refA.distanceToSquared(refB)
  return restSq > 0 ? a.distanceToSquared(b) / restSq : 0
}

// A disjoint part might be entirely buried. Three agreeing ray parities
// from one triangle centre are a warning, not a watertightness assertion.
function insideHint(T, bvh, point) {
  if (!bvh.getBoundingBox(new T.Box3()).containsPoint(point)) return false
  return [[1, .37, -.13], [-.27, .19, 1], [.14, -1, -.48]].every(direction => {
    const ray = new T.Ray(point, new T.Vector3(...direction).normalize())
    const hits = bvh.raycast(ray, T.DoubleSide, EPS).sort((a, b) => a.distance - b.distance)
    let distinct = 0, previous = -Infinity
    for (const {distance} of hits) {
      if (distance - previous > EPS) distinct++
      previous = distance
    }
    return distinct % 2 === 1
  })
}

/**
 * Inspect visible accessory meshes against a posed body and optional garments.
 * Mesh coordinates are transformed into options.parent space. BufferGeometry
 * inputs are assumed to be in that space already. Surface counts are triangle
 * pairs, not wounds, vertex counts, or estimates of depth. "near" is a positive
 * gap below clearance. A crossing must straddle BOTH planes. Body mount spheres
 * must cover the entire segment and never excuse garment or floor contact.
 * Re-run after each pose change. This does not solve collision or certify fit.
 */
export function inspectContact(T, meshes, bodyGeometry, options = {}) {
  const {
    parent, garments = [], mounts = [], clearance = .002, ground = 0,
    maxSamples = 12, maxPairs = 2_000_000, stretchLimit = 2, minAreaRatio = .02
  } = options
  if (!T?.MeshBVH || !T.ExtendedTriangle) throw Error('Provide MeshBVH and ExtendedTriangle from the editor.')
  if (!Array.isArray(meshes) || !Array.isArray(garments) || !Array.isArray(mounts) ||
      !Number.isFinite(clearance) || clearance < 0 || !Number.isFinite(ground) ||
      !Number.isFinite(stretchLimit) || stretchLimit <= 1 || !Number.isFinite(minAreaRatio) ||
      minAreaRatio < 0 || minAreaRatio > 1 || !Number.isSafeInteger(maxPairs) || maxPairs < 1 ||
      !Number.isSafeInteger(maxSamples) || maxSamples < 0 || maxSamples > 256)
    throw Error('Invalid contact options.')
  const zones = mounts.map(({mesh, center, radius}) => {
    if (!Array.isArray(center) || center.length !== 3 || !center.every(Number.isFinite) ||
        !Number.isFinite(radius) || radius <= 0) throw Error('Invalid mount sphere.')
    return {mesh, sphere: new T.Sphere(new T.Vector3(...center), radius)}
  })
  const toParent = new T.Matrix4()
  if (parent) {
    parent.updateWorldMatrix(true, false)
    if (!parent.matrixWorld.determinant()) throw Error('Cannot inspect a singular parent transform.')
    toParent.copy(parent.matrixWorld).invert()
  }
  const result = {
    ...counts(), ok: false, complete: true, meshes: 0, triangles: 0, checkedPairs: 0,
    collapsed: 0, stretched: 0, worstStretch: null, groundMin: null, groundPenetrations: 0,
    surfaces: [], samples: []
  }
  const surfaces = [bodyGeometry, ...garments.filter(visible)].map((object, i) => {
    const {geometry, first} = snapshot(T, object, toParent, ground)
    const report = {name: i === 0 ? 'body' : object.name || 'garment-' + i, ...counts()}
    result.surfaces.push(report)
    const bvh = new T.MeshBVH(geometry, {indirect: true, setBoundingBox: false})
    return {report, first, body: i === 0, bvh, bounds: bvh.getBoundingBox(new T.Box3())}
  })
  const tri = new T.ExtendedTriangle(), rest = new T.Triangle()
  const box = new T.Box3(), faceBox = new T.Box3(), line = new T.Line3()
  const point = new T.Vector3(), other = new T.Vector3()
  // Preserve examples of the most important failures even when earlier
  // triangles already filled the cap with harmless near contacts.
  const kinds = ['crossings', 'collapsed', 'stretched', 'suspectedInside', 'touches', 'near',
    'mountCrossings', 'mountTouches', 'mountNear']
  const samples = new Map(kinds.map(kind => [kind, []]))
  const nearSq = Math.max(EPS, clearance) ** 2
  for (const mesh of meshes) {
    if (!mesh?.isMesh) throw Error('Provide accessory Mesh instances.')
    if (!visible(mesh)) continue
    const data = snapshot(T, mesh, toParent, ground)
    const {position, posed, indices, matrix} = data
    const name = mesh.name || 'accessory-' + result.meshes
    ++result.meshes
    result.groundMin = Math.min(result.groundMin ?? Infinity, data.groundMin)
    result.groundPenetrations += data.groundPenetrations
    const spheres = zones.filter(z => !z.mesh || z.mesh === mesh || z.mesh === name).map(z => z.sphere)
    const probes = new Set(surfaces)
    let probe, probeTriangle, triangle
    function record(kind, surface, face, distance) {
      result[kind]++
      if (surface) surface.report[kind]++
      const bucket = samples.get(kind)
      if (bucket.length < maxSamples) bucket.push({kind, mesh: name, triangle,
        ...(surface && {surface: surface.report.name, face, distance})})
    }
    for (let i = 0; i < indices.length; i += 3) {
      triangle = data.first + i / 3
      ++result.triangles
      const a = indices[i], b = indices[i + 1], c = indices[i + 2]
      tri.setFromAttributeAndIndices(posed, a, b, c)
      tri.needsUpdate = true
      rest.setFromAttributeAndIndices(position, a, b, c)
      rest.a.applyMatrix4(matrix); rest.b.applyMatrix4(matrix); rest.c.applyMatrix4(matrix)
      const area = tri.getArea(), refArea = rest.getArea()
      if (refArea < 1e-14 || area < Math.max(1e-14, refArea * minAreaRatio)) record('collapsed')
      if (area < 1e-14) continue
      const ab = stretchSq(tri.a, tri.b, rest.a, rest.b)
      const bc = stretchSq(tri.b, tri.c, rest.b, rest.c)
      const ca = stretchSq(tri.c, tri.a, rest.c, rest.a)
      const ratioSq = Math.max(ab, bc, ca)
      if (ratioSq > stretchLimit ** 2) {
        record('stretched')
        if (ratioSq > (result.worstStretch?.ratio ?? 0) ** 2) {
          const edge = ratioSq === ab ? [a, b] : ratioSq === bc ? [b, c] : [c, a]
          const key = ratioSq === ab ? ['a', 'b'] : ratioSq === bc ? ['b', 'c'] : ['c', 'a']
          result.worstStretch = {mesh: name, triangle, edge, ratio: Math.sqrt(ratioSq),
            restLength: rest[key[0]].distanceTo(rest[key[1]]), posedLength: tri[key[0]].distanceTo(tri[key[1]])}
        }
      }
      if (!probe) {
        probe = tri.getMidpoint(new T.Vector3())
        probeTriangle = triangle
      }
      if (!result.complete) continue
      box.makeEmpty().expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c)
      for (const surface of surfaces) {
        const {report, bvh} = surface
        let rangeSq = report.minDistance === null ? Infinity : Math.max(nearSq, report.minDistance ** 2)
        if (boxGapSq(box, surface.bounds) > rangeSq) continue
        bvh.shapecast({
          boundsTraverseOrder: bounds => boxGapSq(box, bounds),
          intersectsBounds: (_bounds, _leaf, gapSq) => gapSq <= rangeSq,
          intersectsTriangle(face, id) {
            if (result.checkedPairs >= maxPairs) {
              result.complete = false
              result.reason = 'Triangle pair budget exhausted.'
              return true
            }
            ++result.checkedPairs
            // A leaf often holds several triangles. A second cheap bound
            // avoids exact distance tests against unrelated triangles in it.
            faceBox.makeEmpty().expandByPoint(face.a).expandByPoint(face.b).expandByPoint(face.c)
            if (boxGapSq(box, faceBox) > rangeSq) return false
            if (face.getArea() < 1e-14) return false
            // Exact face-face distance includes edge-edge minima and interior
            // piercings where every vertex clears the opposing surface.
            const distance = tri.distanceToTriangle(face)
            if (distance < (report.minDistance ?? Infinity)) {
              report.minDistance = distance
              report.closest = {mesh: name, triangle, face: surface.first + id}
              rangeSq = Math.max(nearSq, distance ** 2)
            }
            if (distance < (result.minDistance ?? Infinity)) result.minDistance = distance
            if (distance > EPS && distance >= clearance) return false
            probes.delete(surface)
            const hit = distance === 0 && tri.intersectsTriangle(face, line, true)
            const crossing = hit && line.distanceSq() > EPS ** 2 &&
              straddles(tri, face.plane) && straddles(face, tri.plane)
            let mount = false
            if (surface.body && spheres.length) {
              // A coplanar overlap has no unique intersection segment. Require
              // a whole accessory triangle in the sphere for this case.
              if (hit && !crossing) {
                mount = spheres.some(s => s.containsPoint(tri.a) && s.containsPoint(tri.b) && s.containsPoint(tri.c))
              } else {
                if (!hit) tri.distanceToTriangle(face, point, other)
                mount = spheres.some(s => s.containsPoint(hit ? line.start : point) && s.containsPoint(hit ? line.end : other))
              }
            }
            const kind = crossing ? 'crossings' : distance <= EPS ? 'touches' : 'near'
            record(mount ? 'mount' + kind[0].toUpperCase() + kind.slice(1) : kind, surface, surface.first + id, distance)
            return false
          }
        })
        if (!result.complete) break
      }
    }
    if (probe && result.complete) {
      triangle = probeTriangle
      for (const surface of probes) if (surface.body && insideHint(T, surface.bvh, probe))
        record('suspectedInside', surface, null, null)
    }
  }
  if (!result.meshes || result.surfaces.some(s => s.minDistance === null)) {
    result.complete = false
    result.reason ??= 'No measurable visible triangles.'
  }
  result.samples = kinds.flatMap(k => samples.get(k)).slice(0, maxSamples)
  result.ok = result.complete && !(result.crossings || result.touches || result.near || result.collapsed ||
    result.stretched || result.groundPenetrations || result.suspectedInside)
  return result
}
