import * as Three from 'three'
import {MeshBVH,ExtendedTriangle} from 'three-mesh-bvh'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {inspectContact} from '../../src/accessories/contact.mjs'

const T={...Three, MeshBVH, ExtendedTriangle}
function geometry(points, index) {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  if (index) g.setIndex(index)
  return g
}
const chest = () => geometry([-1,.2,0, 1,.2,0, 0,1,0], [0,1,2])
const parallel = z => new T.Mesh(geometry([-.1,.4,z, .1,.4,z, 0,.7,z]))
const piercing = () => new T.Mesh(geometry([0,.4,-.2, 0,.4,.2, 0,.7,.2]))
const run = (mesh, options) => inspectContact(T, [mesh], chest(), options)

test('crossing between triangles with no close vertices, tangent and positive gap are distinct', () => {
  const hit = run(piercing())
  assert.equal(hit.crossings, 1)
  assert.equal(hit.touches, 0)
  assert.equal(hit.minDistance, 0)
  assert.equal(hit.ok, false)
  assert.equal(hit.samples[0].face, 0)
  const tangent = run(parallel(0))
  assert.equal(tangent.crossings, 0)
  assert.equal(tangent.touches, 1)
  const gap = run(parallel(.001))
  assert.equal(gap.near, 1)
  assert.ok(Math.abs(gap.minDistance - .001) < 1e-7)
  assert.equal(run(parallel(.003)).ok, true)
})

test('mount exemptions are explicit, bounded by the entire segment and scoped to the body and mesh', () => {
  const mesh = piercing()
  mesh.name = 'rib'
  const mount = {center:[0,.475,0], radius:.076, mesh:'rib'}
  const contact = run(mesh, {mounts:[mount]})
  assert.equal(contact.mountCrossings, 1)
  assert.equal(contact.crossings, 0)
  assert.equal(contact.ok, true)
  assert.equal(run(mesh, {mounts:[{...mount,radius:.01}]}).crossings, 1)
  assert.equal(run(mesh, {mounts:[{...mount,mesh:'other'}]}).crossings, 1)
  const coat = new T.Mesh(chest())
  coat.name = 'coat'
  const dressed = run(mesh, {mounts:[mount], garments:[coat]})
  assert.equal(dressed.surfaces[1].name, 'coat')
  assert.equal(dressed.crossings, 1)
  assert.equal(dressed.mountCrossings, 1)
  assert.equal(dressed.ok, false)
})

test('evaluated skin changes the same triangle, with stage transforms removed, then recovers', () => {
  const parent = new T.Group()
  parent.rotation.x = 1.1
  parent.position.set(3, -1, .9)
  parent.scale.setScalar(2)
  const g = parallel(.2).geometry
  const source = g.attributes.position.array.slice()
  g.setAttribute('skinIndex', new T.Uint16BufferAttribute([1,0,0,0, 0,0,0,0, 0,0,0,0], 4))
  g.setAttribute('skinWeight', new T.Float32BufferAttribute([1,0,0,0, 1,0,0,0, 1,0,0,0], 4))
  const mesh = new T.SkinnedMesh(g)
  const base = new T.Bone(), tip = new T.Bone()
  base.add(tip)
  mesh.add(base)
  mesh.bind(new T.Skeleton([base,tip]))
  parent.add(mesh)
  assert.equal(run(mesh, {parent}).ok, true)
  tip.position.z = -.4
  const hit = run(mesh, {parent})
  assert.equal(hit.crossings, 1)
  assert.equal(hit.stretched, 1)
  assert.equal(hit.worstStretch.triangle, 0)
  assert.deepEqual(hit.worstStretch.edge, [0,1])
  assert.ok(Math.abs(hit.worstStretch.ratio - Math.sqrt(5)) < 1e-6)
  assert.ok(Math.abs(hit.worstStretch.posedLength - Math.sqrt(.2)) < 1e-6)
  assert.equal(hit.surfaces[0].closest.face, 0)
  tip.position.set(.2,0,0)
  assert.equal(run(mesh, {parent}).collapsed, 1)
  tip.position.set(0,0,0)
  const recovered = run(mesh, {parent})
  assert.equal(recovered.ok, true)
  assert.equal(recovered.worstStretch, null)
  assert.ok(Math.abs(recovered.groundMin - .4) < 1e-6)
  assert.deepEqual(g.attributes.position.array, source)
  assert.equal(mesh.parent, parent)
})

test('ground penetration counts referenced vertices, never hidden meshes or unreferenced points', () => {
  const g = geometry([0,-.1,.5, .4,.1,.5, .8,.1,.5, 0,-2,0], [0,1,2])
  const mesh = new T.Mesh(g)
  const hit = run(mesh)
  assert.equal(hit.groundPenetrations, 1)
  assert.ok(Math.abs(hit.groundMin + .1) < 1e-6)
  assert.equal(hit.ok, false)
  mesh.visible = false
  assert.equal(run(mesh).complete, false)
  assert.equal(run(mesh).ok, false)
})

test('a fully enclosed part warns even with no surface intersection', () => {
  const body = new T.BoxGeometry(1,1,1).translate(0,.5,0)
  const report = inspectContact(T, [parallel(.02)], body)
  assert.equal(report.crossings, 0)
  assert.equal(report.suspectedInside, 1)
  assert.equal(report.ok, false)
})

test('acceleration does not reorder or annotate the editor geometry, incomplete scans fail closed', () => {
  const body = new T.PlaneGeometry(2,1,70,50).translate(0,.5,0)
  const original = body.index.array.slice()
  const report = inspectContact(T, [piercing()], body, {maxSamples:2})
  assert.ok(report.checkedPairs < 1500)
  assert.ok(report.touches + report.crossings > 2)
  assert.equal(report.samples.length, 2)
  assert.equal(body.boundingBox, null)
  assert.deepEqual(body.index.array, original)
  const limit = inspectContact(T, [parallel(.2)], body, {maxPairs:1})
  assert.equal(limit.checkedPairs, 1)
  assert.equal(limit.complete, false)
  assert.equal(limit.ok, false)
  assert.match(limit.reason, /budget/)
})

test('invalid options, indices, transforms and non-finite positions cannot pass', () => {
  assert.throws(() => run(piercing(), {mounts:[{center:[0,0,0],radius:Infinity}]}), /sphere/)
  assert.throws(() => run(piercing(), {maxSamples:-1}), /options/)
  assert.throws(() => run(parallel(NaN)), /finite/)
  const mesh = piercing()
  mesh.geometry.setIndex([0,1,3])
  assert.throws(() => run(mesh), /index/)
  const parent = new T.Group()
  parent.scale.x = 0
  assert.throws(() => run(piercing(), {parent}), /singular/)
})

test('edge-to-edge minimum is found even when all vertices lie outside the clearance band', () => {
  const body = geometry([-.5,.8,0, .5,.8,0, 0,.9,0])
  const mesh = new T.Mesh(geometry([0,.799,-.5, 0,.799,.5, 0,.7,0]))
  const report = inspectContact(T, [mesh], body)
  assert.equal(report.near, 1)
  assert.equal(report.crossings, 0)
  assert.ok(Math.abs(report.minDistance - .001) < 1e-7)
  assert.equal(report.ok, false)
})

test('subset draw ranges preserve face IDs and skip unused vertex data', () => {
  const body = geometry([-1,.2,0, 1,.2,0, 0,1,0], [0,1,2, 0,1,2])
  body.setDrawRange(3,3)
  const mesh = piercing()
  mesh.geometry.setIndex([0,2,1, 0,1,2])
  mesh.geometry.setDrawRange(3,3)
  const report = inspectContact(T, [mesh], body, {maxSamples:0})
  assert.equal(report.crossings, 1)
  assert.equal(report.triangles, 1)
  assert.equal(report.surfaces[0].closest.triangle, 1)
  assert.equal(report.surfaces[0].closest.face, 1)
  assert.deepEqual(report.samples, [])
})
