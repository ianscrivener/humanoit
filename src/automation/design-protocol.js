import {z} from 'zod'
import {designSchema} from '../hair-studio/design/schema.js'

const token=z.uuidv4()
const groups=z.array(z.string().max(64)).max(128)
const change=z.strictObject({affected:groups,reason:z.enum(['not-requested','explicit-paths','uncovered','no-improvement','outside-region','zero']).optional()})
const controls=z.strictObject({explicit:groups,front:change,profile:change,cheek:change,curl:change})
const delta=z.number().nullable()
const report=z.strictObject({meanMm:z.number().nullable(),uncovered:z.int(),rows:z.array(z.tuple([z.number(),delta,delta]))})
const fit=z.strictObject({before:report,after:report})
const applied=z.strictObject({revision:token,groups,researchOnly:z.boolean(),visible:z.boolean()})
const limit=(min,max)=>z.number().min(min).max(max)
const xyz=z.tuple([z.number(),z.number(),z.number()])
export const commands={
  humanoit_measure_hair_guides:{
    description:'Inspect named settled lock centers in scalp-relative XYZ mm, root to tip. Peak and tip displacement include binding, edits and contact against source guides. Check both rendered views. Requires editor control and Allow project files. Check humanoit_inspect for files=true first.',
    inputSchema:z.strictObject({groups:groups.min(1).optional()}),
    outputSchema:z.strictObject({locks:z.array(z.strictObject({
      name:z.string(),points:z.array(xyz),tipDelta:xyz,peakMm:z.number(),station:z.int()
    }))}),readOnly:true
  },
  humanoit_design_hair:{
    description:'Propose a new editable cut from a design, no project edit. Read humanoit://hair first. Use scalp-relative mm from approved portraits. For photo paths from reference-hair.py use family reference with explicit locks. Returns a single-use proposal, lock names and estimated signed edge errors before settling. No row means unmeasured. Full strand expansion and validation run on apply. After settling check both edges on each side for extra bends. Read controls for affected names and no-op reasons. Rows and cheek skip explicit paths. For a local change adjust lock points or sections. Requires editor control and Allow project files. Check humanoit_inspect for files=true first.',
    inputSchema:z.strictObject({design:designSchema}),
    outputSchema:z.strictObject({proposal:token,groups,controls,front:fit,profile:fit,warnings:z.array(z.string()),curls:z.strictObject({changed:z.int(),limited:z.int()}),researchOnly:z.boolean()}),readOnly:true
  },
  humanoit_apply_hair_design:{
    description:'Replace active hair using the last proposal, preserving headwear. Checkpoint first. The cut carries no research-only terms. Undoable. Capture both views after settling. Requires editor control and Allow project files. Check humanoit_inspect for files=true first.',
    inputSchema:z.strictObject({proposal:token}),outputSchema:applied
  },
  humanoit_fit_hair_groups:{
    description:'Reshape applied strands in one edit using revision from apply or fit. Exact group names or omit groups for all. Width, lower, depth and crests are percentages. Other adjustments are mm. Positive drop extends ends. Requires editor control and Allow project files. Check humanoit_inspect for files=true first.',
    inputSchema:z.strictObject({revision:token,groups:groups.optional(),adjust:z.strictObject({
      width:limit(-35,55),lower:limit(-45,65),depth:limit(-35,60),crests:limit(-45,55),
      crown:limit(-30,45),front:limit(-25,35),drop:limit(-80,160),forward:limit(-100,100),part:limit(-18,25)
    }).partial()}),outputSchema:applied
  }
}
