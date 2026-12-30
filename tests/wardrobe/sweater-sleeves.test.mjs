import test from 'node:test'
import assert from 'node:assert/strict'
import {sweaterSleeves} from '../../src/clothing/sweater-sleeves.js'

test('sweaterSleeves produces finite coordinates when distal arm slices are empty', () => {
  const body = {
    jointNames: ['upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r']
  }
  const joints = new Float32Array([
     0.18, 1.40, 0.0,   0.40, 1.40, 0.0,   0.615, 1.40, 0.0,
    -0.18, 1.40, 0.0,  -0.40, 1.40, 0.0,  -0.615, 1.40, 0.0
  ])
  const pts = []
  for (const sign of [-1, 1]) {
    for (let s = 0; s <= 40; s++) {
      const x = sign * (0.20 + 0.415 * s / 40)
      for (let a = 0; a < 12; a++) {
        const th = (a / 12) * Math.PI * 2
        pts.push(x, 1.40 + 0.04 * Math.cos(th), 0.04 * Math.sin(th))
      }
    }
  }
  const frame = {joints, positions: new Float32Array(pts)}
  const item = {regions: {sleeves: {fit: {ease: 0, length: 110}}, cuffs: {fit: {length: 100}}}}
  const verts = {sleeves: [], cuffs: []}
  const builder = {
    armhole: (sign, u, back) => [sign * 0.22, 1.40 + 0.06 * (u - 0.5), back ? -0.05 : 0.05],
    vertex: (region, p) => {
      verts[region].push(p)
      return verts[region].length - 1
    },
    quad: () => {}
  }

  sweaterSleeves(builder, body, frame, item)

  assert.ok(verts.sleeves.length > 0)
  assert.ok(verts.cuffs.length > 0)
  for (const region of ['sleeves', 'cuffs']) {
    for (const p of verts[region]) {
      assert.ok(p.every(Number.isFinite), `expected finite ${region} vertex, got ${JSON.stringify(p)}`)
    }
  }
})
