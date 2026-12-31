import {z} from 'zod'

export const families=['bob','straight','layers','waves','curls','crop','ponytail','bun','braid']
const color=z.string().regex(/^#[a-fA-F0-9]{6}$/)
const mm=z.number().min(-850).max(850)
const title=z.string().min(1).max(64).regex(/^[^\x00-\x1f\x7f]+$/)
export const curlSchema=z.strictObject({
  preset:z.enum(['blowout','hollywood','beach','ringlets','coils']).optional(),
  radius:z.number().min(.1).max(36).optional().describe('Radius in mm'),
  pitch:z.number().min(24).max(400).optional().describe('mm of guide per turn'),
  start:z.number().min(0).max(.94).optional().describe('Fraction of arc to leave untouched'),
  phase:z.number().min(-360).max(360).optional().describe('Tip phase in degrees'),
  direction:z.enum(['mirror','reverse','left','right']).optional(),
  flatness:z.number().min(0).max(1).optional(),
  roll:z.number().min(-35).max(45).optional().describe('Turn the ends inward and up in mm. Negative flicks outward.'),
  tip:z.number().min(0).max(2).optional().describe('Radius multiplier at ends'),
  variation:z.number().min(0).max(1).optional(),
  keepLength:z.boolean().optional(),
  groups:z.array(title).min(1).max(128).optional().describe('Exact lock names, default to long locks')
})
const row=z.tuple([mm,mm,mm]).refine(([,a,b])=>b>a)
const sections=z.array(z.tuple([z.number().positive().max(1),z.number().min(1).max(100),
  z.number().min(1).max(60),z.number().min(-180).max(180)])).min(1).max(23)
  .refine(rows=>rows.every(([u],i)=>!i||u>rows[i-1][0]),'Use increasing root-to-tip arc fractions.')
const path=z.strictObject({
  sections:sections.optional().describe('Rows of [arc fraction, width mm, depth mm, roll degrees]. The root stays fixed.'),
  curled:z.boolean().optional().describe('Preserve existing bends during shoulder contact without adding curl.'),
  variation:z.number().min(0).max(1).optional(),
  name:title,points:z.array(z.tuple([mm,mm,mm])).min(2).max(64),
  width:z.number().min(1).max(100),depth:z.number().min(1).max(60),
  weight:z.number().min(.01).max(1000).optional(),rootLength:z.number().min(0).max(120).optional(),
  stagger:z.number().min(0).max(40).optional(),scatter:z.number().min(0).max(40).optional(),
  tint:z.number().min(0).max(1).optional(),pin:z.number().min(0).max(1).optional()
})
export const designSchema=z.strictObject({
  curl:curlSchema.optional().describe('Coherent curl after fitting, including explicit locks.'),
  family:z.enum([...families,'reference']).describe('reference uses only the supplied lock paths, with no generated base.'),name:title.optional(),seed:z.int().min(0).max(4294967295).optional(),
  variation:z.number().min(0).max(1).optional(),
  part:z.number().min(-48).max(48).optional().describe('Part X in mm, positive to viewer right.'),
  fringe:z.enum(['open','curtain','wispy','blunt']).optional(),
  tuck:z.enum(['none','left','right','both']).optional().describe('Ear exposed in the front image.'),
  ends:z.tuple([mm,mm]).optional().describe('Left/right tip heights in mm, negative below scalp center.'),
  backEnd:mm.optional(),lift:z.number().min(0).max(40).optional(),
  wave:z.number().min(0).max(32).optional(),period:z.number().min(55).max(300).optional(),
  spread:z.number().min(-12).max(40).optional(),forward:z.number().min(-40).max(50).optional(),
  color:color.optional(),rootColor:color.optional(),accent:color.optional(),
  rootLength:z.number().min(0).max(100).optional(),gloss:z.number().min(0).max(100).optional(),
  front:z.array(row).max(32).optional().describe('Rows of [height, left X, right X] in scalp-relative mm.'),
  profile:z.array(row).max(32).optional().describe('Rows of [height, back Z, front Z] in mm, positive toward nose.'),
  cheek:z.number().min(-15).max(18).optional().describe('Face-frame clearance at cheek level in mm.'),
  opening:z.number().min(-15).max(26).optional(),turnIn:z.number().min(-16).max(36).optional(),
  tipFullness:z.number().min(0).max(100).optional(),width:z.number().min(30).max(210).optional(),
  strandDepth:z.number().min(0).max(100).optional(),frizz:z.number().min(0).max(100).optional(),
  locks:z.array(path).max(128).optional().describe('Extra or replacement named 3D paths in mm. Outline fitting preserves these. The optional curl pass can edit them.'),
  omit:z.array(title).max(128).optional()
}).refine(s=>s.family!=='reference'||(s.locks?.length&&!s.omit?.length),{
  message:'Reference designs require explicit locks and no omissions.'
})
