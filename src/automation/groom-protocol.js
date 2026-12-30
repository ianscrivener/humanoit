import {z} from 'zod'
import {curlSchema} from '../hair-studio/design/schema.js'

const revision=z.uuidv4()
const id=z.string().min(1).max(96)
const color=z.string().regex(/^#[\da-f]{6}$/i)
const percent=z.number().min(0).max(100)
const shape=z.strictObject({
  length:z.number().min(35).max(160),volume:z.number().min(-30).max(100),
  curl:percent,part:z.number().min(-100).max(100),hold:z.number().min(0).max(98)
}).partial()
const finish=shape.extend({
  width:z.number().min(30).max(210),coverage:z.number().min(0).max(150),
  density:z.int().min(1).max(20000),clump:percent,frizz:percent,gloss:percent,roots:percent,tips:percent,
  strandDetail:z.boolean(),strandDepth:percent,strandChroma:percent,tipFullness:percent,
  rootFade:z.number().min(0).max(24),rootLength:z.number().min(0).max(120),
  rootFeather:z.number().min(1).max(80),rootColor:color
}).partial()
const current=z.strictObject({
  revision,groups:z.array(z.string()).max(128),cut:z.string().max(64),visible:z.boolean(),color:color.nullable(),researchOnly:z.boolean(),
  trim:z.strictObject({mm:z.number(),maxMm:z.int().nonnegative()}).nullable(),
  settings:finish.nullable(),zones:z.strictObject({fringe:shape,sides:shape,back:shape})
})
const mm=z.number().min(-60).max(60)

export const commands={
  humanoit_list_hairstyles:{
    description:'Read current hair and list editable cuts, installed package styles and authorized Projects/Hairstyles .hair files. Requires editor control and Allow project files. Check humanoit_inspect for files=true first. Use current.revision as expected for edits.',
    inputSchema:z.strictObject({offset:z.int().nonnegative().optional()}),
    outputSchema:z.strictObject({
      current,styles:z.array(z.strictObject({id,name:z.string().max(255),source:z.enum(['preset','package','workspace'])})).max(100),
      nextOffset:z.int().nonnegative().nullable(),workspaceAvailable:z.boolean(),packagesAvailable:z.boolean()
    }),readOnly:true
  },
  humanoit_apply_hairstyle:{
    description:'Replace the active hairstyle with a listed style, binding it to the head. Undoable. The none choice removes hair. Check researchOnly before using or exporting. Requires editor control and Allow project files. Check humanoit_inspect for files=true first.',
    inputSchema:z.strictObject({id,expected:revision}),outputSchema:current
  },
  humanoit_curl_hair:{
    description:'Add coherent curls to existing visible hair, including custom paths, in one undoable edit. List hairstyles for current.revision and groups. Scope by name or zone. Omit groups to protect short locks. Pitch and radius in mm, start and flatness 0–1. Repeated calls stack. Capture both settled views. Requires editor control and Allow project files. Check humanoit_inspect for files=true first.',
    inputSchema:z.strictObject({expected:revision,zone:z.enum(['all','fringe','sides','back']).default('all'),curl:curlSchema}),
    outputSchema:z.strictObject({current,changed:z.int(),limited:z.int()})
  },
  humanoit_groom_hair:{
    description:'Change applied Hair Studio sliders or comb guides in one undo step. Zones accept length, volume, curl, part (sweep) and hold. Other settings are global. Root lengths use mm. Enable strandDetail for dye and strand detail. Requires editor control and Allow project files. Check humanoit_inspect for files=true first.',
    inputSchema:z.strictObject({
      expected:revision,zone:z.enum(['all','fringe','sides','back']).default('all'),
      changes:finish.optional(),
      trimMm:z.int().nonnegative().optional().describe('Global trim from the original ends up to current.trim.maxMm. Use 0 to restore. Only available on finished strand-only styles.'),
      comb:z.strictObject({
        t:z.number().min(0).max(1).describe('Center of stroke from root (0) to tip (1).'),
        deltaMm:z.tuple([mm,mm,mm]).describe('Portrait-local movement, X across, Y up, Z forward.'),
        side:z.enum(['left','right']).optional().describe('Left selects negative portrait X, right positive X. Omit for both.')
      }).optional()
    }).refine(({changes,zone,comb,trimMm})=>
      (!!comb||trimMm!==undefined||!!changes&&Object.keys(changes).length>0)&&
      (!comb||comb.deltaMm.some(Boolean))&&(zone==='all'||trimMm===undefined&&(!changes||shape.safeParse(changes).success))),
    outputSchema:current
  }
}

export const settingNames=Object.keys(finish.shape)
