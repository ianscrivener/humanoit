import {z} from 'zod'

const region=z.enum(['brows','beard','mustache','fuzz'])
const tool=z.enum(['erase','restore','density','length','diameter','elevation','gray','clump','dye','comb','part','guide'])
const color=z.string().regex(/^#[0-9a-fA-F]{6}$/)
const percent=z.number().min(0).max(100)
const coordinate=z.number().min(0).max(1)
const index=z.int().min(0).max(255)
const revision=z.uuidv4()
const summary=z.strictObject({
  revision,enabled:z.boolean(),
  strokes:z.array(z.strictObject({
    index,region,tool,radiusMm:z.number(),strength:percent,softness:percent,
    target:z.number().optional(),dyeColor:color.optional(),tipColor:color.optional(),points:z.int().positive()
  })).max(256)
})
const ranges={density:[0,200],length:[0,200],diameter:[10,200],elevation:[-60,60],gray:[-100,100],clump:[0,100]}

export const commands={
  humanoit_list_face_groom:{
    description:'List editable facial hair strokes in drawing order. Indices are global. Mirrored strokes have their own indices. Requires control.',
    inputSchema:z.strictObject({}),outputSchema:summary,readOnly:true
  },
  humanoit_clear_face_groom:{
    description:'Remove one listed stroke by index or omit index to clear the selected region. Supply the latest revision as expected. Undoable. Requires control.',
    inputSchema:z.strictObject({region,expected:revision,index:index.optional()}),outputSchema:summary
  },
  humanoit_paint_face_hair:{
    description:'Paint on the fitted face. Enable appearance.faceFidelity and use the faceBrush from the latest humanoit_capture (current or single head, eyes or mouth view). Auto picks intersected hair layers, using fuzz as a fallback. Erase removes roots, restore recovers original density. Clump groups nearby strands. Dye paints local root and tip colors. Comb, part and guide require a drag. Preview checks surface hits without committing. One undo step, including mirror. Requires control and viewport capture.',
    inputSchema:z.strictObject({
      faceBrush:revision,region:z.enum(['auto',...region.options]).default('auto'),tool,
      path:z.array(z.strictObject({x:coordinate,y:coordinate})).min(1).max(256)
        .describe('Points on the captured PNG between 0 and 1 from top left, x right, y down. One point for a dab.'),
      radiusMm:z.number().min(.2).max(25).default(4),strength:percent.min(1).default(100),
      softness:percent.default(65).describe('Feather from 0 (hard) to 100 (soft).'),
      mirror:z.boolean().default(false),reverse:z.boolean().default(false).describe('Comb only.'),
      target:z.number().optional().describe('Required for density and length (0–200%), diameter (10–200%), elevation (−60 to 60 degrees), gray (−100 to 100%) and clump (0–100%). Omit for other tools.'),
      dyeColor:color.optional().describe('Required for dye only. Root color as #RRGGBB.'),
      tipColor:color.optional().describe('Dye only. Tip color as #RRGGBB. Omit for solid dyeColor.'),
      preview:z.boolean().default(false)
    }).refine(({tool,path,target,reverse,dyeColor,tipColor})=>{
      if(reverse&&tool!=='comb'||path.length<2&&['comb','part','guide'].includes(tool))return false
      if(tool==='dye')return dyeColor!==undefined&&target===undefined
      if(dyeColor!==undefined||tipColor!==undefined)return false
      const range=ranges[tool]
      return range?target>=range[0]&&target<=range[1]:target===undefined
    }),
    outputSchema:z.strictObject({applied:z.boolean(),revision,hits:z.int().positive(),misses:z.int().nonnegative(),
      regions:z.array(region).min(1).max(4),rootDelta:z.int().nullable().describe('Signed root count change across targeted regions. Null for preview.'),
      strokesAdded:z.int().positive(),totalStrokes:z.int().positive()})
  }
}
