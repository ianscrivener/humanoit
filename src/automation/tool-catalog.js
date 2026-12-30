import {z} from 'zod'
import {commands,state} from './protocol.js'

// The same metadata is used for offline discovery and by the running editor.
// Only JSON crosses the bridge. The tab owns handlers, validation and grants.
const describe=(schema,io)=>z.toJSONSchema(schema,{target:'draft-7',io})
export function toolCatalog(){
  return Object.entries(commands).map(([name,{description,inputSchema,outputSchema=state,readOnly=false}])=>{
    const output=outputSchema.shape?.image?outputSchema.omit({image:true}):outputSchema
    return {name,description,inputSchema:describe(inputSchema,'input'),outputSchema:describe(output,'output'),
      annotations:{readOnlyHint:readOnly,
        destructiveHint:['humanoit_save_project','humanoit_remove_garment','humanoit_wizard_update'].includes(name),
        openWorldHint:name==='humanoit_wizard_update'}}
  })
}

export const guidePaths={
  guide:'mcp/SKILL.md',beard:'skills/humanoit-hair/references/beard.md',hair:'skills/humanoit-hair/references/photo.md',
  clothing:'skills/humanoit-clothing/SKILL.md','clothing-materials':'skills/humanoit-clothing/references/materials.md',
  wizard:'skills/humanoit-wizard/SKILL.md',fitting:'skills/humanoit-fitting/SKILL.md',face:'skills/humanoit-face/SKILL.md',
  body:'skills/humanoit-body/SKILL.md',hands:'skills/humanoit-hands/SKILL.md',feet:'skills/humanoit-feet/SKILL.md',
  stylization:'skills/humanoit-stylization/SKILL.md',anime:'skills/humanoit-anime/SKILL.md',
  tripo:'skills/humanoit-tripo/SKILL.md',smoothing:'skills/humanoit-smoothing/SKILL.md',
  'first-pass':'skills/humanoit-fitting/references/first-pass.md',portrait:'skills/humanoit-face/references/style.md'
}
