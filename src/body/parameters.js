import { angles } from './pose-data.js'

const rows = {
  Body: [
    ['height', 'Height'],
    ['frame', 'Frame'],
    ['fullness', 'Fullness'],
    ['muscle', 'Muscle'],
  ],
  Torso: [
    ['shoulders', 'Shoulder width'],
    ['chest', 'Chest width'],
    ['bust', 'Bust'],
    ['waist', 'Waist'],
    ['hips', 'Hip width'],
    ['seat', 'Seat'],
    ['depth', 'Torso depth'],
    ['torsoLength', 'Torso length'],
  ],
  Legs: [
    ['legLength', 'Leg length'],
    ['thighLength', 'Thigh length'],
    ['thighs', 'Thighs'],
    ['knees', 'Knees'],
    ['calves', 'Calves'],
    ['ankles', 'Ankles'],
    ['footLength', 'Foot length'],
    ['footWidth', 'Foot width'],
    ['arch', 'Arch'],
  ],
  Arms: [
    ['armLength', 'Arm length'],
    ['upperArms', 'Upper arms'],
    ['forearms', 'Forearms'],
    ['wrists', 'Wrists'],
    ['handSize', 'Hand size'],
  ],
  Head: [
    ['neckLength', 'Neck length'],
    ['neckWidth', 'Neck width'],
    ['headSize', 'Head size'],
  ],
}
const neutral = Object.fromEntries(
  Object.values(rows)
    .flat()
    .map(([id]) => [id, id === 'height' ? 173 : 0])
)
// Momentum is a blank parametric rig. Its controls start at zero offsets.
export const defaults = Object.freeze(neutral)
export const presets = Object.freeze({})
export const controls = Object.freeze(
  Object.entries(rows).flatMap(([group, list]) =>
    list.map(([id, label]) =>
      Object.freeze({
        id,
        measure: id,
        metric: id === 'height',
        ...(id === 'frame' ? { frameScale: 0.01 } : {}),
        label,
        group,
        min: id === 'height' ? 145 : -100,
        max: id === 'height' ? 210 : 100,
        step: 1,
        default: defaults[id],
      })
    )
  )
)
export const poses = Object.freeze({
  a: 'A-pose',
  t: 'T-pose',
  relaxed: 'Relaxed',
  contrapposto: 'Contrapposto',
  stride: 'Stride',
  squat: 'Squat',
  reach: 'Reach',
})
export function normalized(values) {
  const u = {}
  for (const { id, min, max, default: reset } of controls) {
    const value = values?.[id]
    u[id] = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : reset
    if (id !== 'height') u[id] *= 0.01
  }
  return u
}

export function configure(u, pose, p, id) {
  p.fill(0)
  id.fill(0)
  const F = u.frame,
    W = u.fullness,
    M = u.muscle
  // Statistical body, face and hand identity coefficients in the MHR basis.
  id[0] = W * (W < 0 ? 2.48 : 1.87) - 0.2 * M - 0.1
  id[1] = -1.74 * F - 0.39 * M + 0.27 * u.hips
  id[2] = -0.64 * M + 0.39 * u.depth + 0.27 * u.bust
  id[3] = -0.46 * u.seat - 0.32 * M
  id[4] = 0.68 * F - 0.46 * u.bust + 0.36 * u.waist
  id[5] = 0.49 * M - 0.28 * u.depth
  id[6] = -0.71 * M - 0.48 * u.upperArms
  id[7] = 0.29 * u.calves - 0.19 * W
  id[8] = 0.39 * u.knees + 0.28 * u.thighs
  id[9] = 0.55 * u.calves + 0.19 * M
  id[10] = 0.41 * u.thighs
  id[11] = 0.36 * M
  id[12] = 0.21 * u.seat
  id[20] = 0.8 * F + 0.25 * W + 0.16 * M
  id[21] = -0.25 * F - 0.14 * W
  id[22] = -0.21 * F
  id[23] = 0.3 * F
  id[24] = 0.31 * W
  id[40] = u.handSize
  // The rig exposes actual bone-length parameters. Symmetric values keep
  // bilateral end points aligned while independent regions remain editable.
  p[139] = 0.74 * u.torsoLength - 0.12 * u.legLength + 0.06 * F
  p[140] = 0.225 * u.neckLength - 0.033 * M
  // On a very broad rib cage, compressing the clavicle without bound would
  // put the shoulder socket inside the rib cage. Ease the negative range.
  const ribs = Math.max(0, Math.min(1, W + 0.24 + 0.54 * u.chest + 0.25 * M + 0.21 * u.upperArms))
  p[141] = 0.275 * u.shoulders + 0.151 * F + 0.032 * M + 0.162 * ribs * Math.max(0, -u.shoulders - 0.29)
  p[142] = 0.392 * u.armLength + 0.025 * F
  p[143] = 0.356 * u.armLength + 0.016 * F
  p[144] = p[145] = 0.18 * u.handSize + 0.022 * F
  p[146] = 0.14 * u.hips - 0.041 * F
  p[149] = 0.52 * u.legLength + 0.317 * u.thighLength
  p[150] = 0.588 * u.legLength - 0.369 * u.thighLength
  // The native foot-length channel moves the ankle vertically. Counter that
  // component so the metatarsals advance without lifting the heel.
  p[153] = -0.147 * u.footLength
  p[152] = 0.931 * p[153] - 0.049 * u.legLength
  // Larger upper arms and rib cages need additional abduction. Keep this
  // change in the pose so the bone lengths stay fixed when posing a body.
  const narrow = Math.max(0, -0.2 - u.shoulders) * Math.max(0, Math.min(1, 2.7 * (W + 0.53 + 0.14 * M)))
  const cushion =
    (0.176 + 0.24 * Math.max(0, M - 0.25)) * narrow +
    0.074 * Math.max(0, u.waist) +
    0.071 * Math.max(0, 0.32 + W) * Math.max(0, -u.chest)
  const room = Math.max(
    0.068,
    Math.min(
      0.625,
      0.157 +
        0.235 * W +
        0.096 * M +
        0.09 * u.upperArms +
        0.082 * u.chest +
        0.178 * Math.max(0, u.chest - 0.1) -
        0.103 * u.shoulders -
        0.023 * F +
        Math.max(0, M - 0.7) * 0.22 +
        cushion
    )
  )
  const opening = {
    a: Math.max(0, 0.84 * (room - 0.145)),
    relaxed: room,
    forward: room + 0.058,
    backward: room + 0.006,
    squat: Math.max(0, (room - 0.148) * 1.37),
  }
  const arm = (right, left = right) => {
    p.set(angles[right], 31)
    p.set(angles[left], 41)
    p[34] += opening[right] || 0
    p[44] += opening[left] || 0
  }
  const legs = (right, left = right) => {
    p.set(angles[right], 50)
    p.set(angles[left], 59)
  }
  switch (pose) {
    case 't':
      arm('t')
      legs('narrow')
      break
    case 'relaxed':
      arm('relaxed')
      legs('narrow')
      break
    case 'contrapposto':
      arm('relaxed', 'a')
      legs('narrow', 'soft')
      p[5] = -0.025
      p[9] = 0.042
      p[7] = 0.053
      p[27] = -0.09
      break
    case 'stride':
      arm('forward', 'backward')
      legs('behind', 'ahead')
      p[55] += 0.47
      p[58] = -0.48
      p[7] = -0.15
      p[13] = -0.06
      p[27] = 0.18
      break
    case 'squat':
      arm('squat')
      legs('low')
      p[11] = 0.27
      p[17] = 0.14
      p[26] = -0.26
      p[29] = -0.12
      p[55] -= 0.016
      p[64] -= 0.016
      break
    case 'reach':
      arm('a', 'reach')
      legs('narrow', 'side')
      p[7] = 0.16
      p[9] = -0.08
      p[29] = -0.24
      break
    default:
      arm('a')
      legs('narrow')
  }
  // Moderate leg abduction on larger bodies keeps the thigh surface separate.
  const inner = Math.max(0, -u.hips - 0.28) * Math.max(0, W + 0.15) * (0.285 + 0.055 * u.thighs)
  const extra =
    pose === 'squat'
      ? Math.max(0, (W + 0.1) * 0.045 + 0.083 * u.thighs - 0.052 * u.hips)
      : Math.max(-0.03, 0.01 + (W + 0.38) * 0.064 + u.thighs * 0.082 + M * 0.025 + u.hips * 0.008 + inner)
  p[51] -= extra
  p[60] -= extra
  p[56] += extra
  p[65] += extra
  if (pose === 'relaxed' || pose === 'contrapposto' || pose === 'stride') {
    const bend = 0.08
    for (const i of [79, 106])
      for (let d = 0; d < 4; d++) {
        p[i + d * 3] = bend + d * 0.025
        p[i + d * 3 + 1] = 0.14 + d * 0.03
        p[i + d * 3 + 2] = 0.075
      }
  }
  return p
}
