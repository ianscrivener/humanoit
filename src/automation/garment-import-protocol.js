import {z} from 'zod'

export const maxBytes=32_000_000
const version=z.uuidv4()
const id=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
const region=z.string().min(1).max(80)
const offset=z.int().min(0).max(Math.ceil(maxBytes/3)*4)
export const chunk=z.strictObject({
  offset,data:z.string().min(1).max(49152).regex(/^[A-Za-z0-9+/]+={0,2}$/),final:z.boolean()
})

export const commands={
  humanoit_import_garment:{
    description:'Import one authorized .garment.json or .zmod as an editable project layer, or apply .zfab physical properties to a sewn layer by id and optional region (default whole). Use projectGarment for flexible geometry (absolute mm in the spread-arm fitting pose, geometry version 1 parts without anchor). Saved version 3 files import unchanged. Reserve projectProp for rigid objects. No paths. Use the version from humanoit_list_outfit. Send base64 file bytes in consecutive chunks up to 49152 characters, starting at offset 0 and continuing at nextOffset until final. Limit 32 MB. Only final commits. Requires control. Undoable.',
    inputSchema:z.strictObject({
      version,format:z.enum(['garment.json','zmod','zfab']),chunk,id:id.optional(),region:region.optional()
    }).refine(a=>a.format==='zfab'?!!a.id:!a.id&&!a.region,'Specify a worn id and optional panel only for zfab.'),
    outputSchema:z.strictObject({
      version,nextOffset:offset.optional(),added:id.optional(),id:id.optional(),region:region.optional(),
      omittedJoins:z.int().nonnegative().optional(),skippedParts:z.int().nonnegative().optional()
    })
  }
}
