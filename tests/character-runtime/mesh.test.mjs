import test from 'node:test'
import assert from 'node:assert/strict'
import { auditMesh } from '../../src/character/audit-mesh.js'

const CUBE = [0, 3, 2, 1, 4, 5, 6, 7, 0, 1, 5, 4, 1, 2, 6, 5, 2, 3, 7, 6, 3, 0, 4, 7]
const mesh = (...faces) => new Uint32Array(faces.flat())
const shift = (k) => CUBE.map((i) => i + k)
const bad = (name, n, quads) =>
  test(name, () => assert.throws(() => auditMesh(n, quads)))

test('oriented cube passes', () => {
  assert.deepEqual(auditMesh(8, mesh(CUBE)), { vertices: 8, edges: 12, faces: 6, euler: 2 })
})

test('cube with every face reversed still passes', () => {
  const flipped = []
  for (let i = 0; i < 24; i += 4) flipped.push(...CUBE.slice(i, i + 4).reverse())
  assert.equal(auditMesh(8, mesh(flipped)).euler, 2)
})

bad('boundary edge (missing face)', 8, mesh(CUBE.slice(0, 20)))
bad('bad winding (one face flipped)', 8, mesh(CUBE.slice(0, 20), [7, 4, 0, 3]))
bad('duplicate quad', 8, mesh(CUBE, CUBE.slice(0, 4)))
bad('duplicate quad, rotated corners', 8, mesh(CUBE, [3, 2, 1, 0]))
bad('repeated edge (extra face on cube edges)', 8, mesh(CUBE, [0, 1, 2, 3]))
bad('unused vertex', 9, mesh(CUBE))
bad('index out of range', 7, mesh(CUBE))
bad('length not a multiple of four', 8, mesh(CUBE).subarray(0, 23))
bad('degenerate quad with repeated corner', 8, mesh(CUBE.slice(0, 20), [3, 0, 4, 4]))
bad('empty mesh', 0, new Uint32Array(0))
bad('disconnected pair of cubes', 16, mesh(CUBE, shift(8)))
bad(
  'bowtie: two cubes sharing one vertex',
  15,
  mesh(CUBE, shift(8).map((i) => (i === 8 ? 6 : i - 1)))
)
