import {guidePaths,toolCatalog} from './tool-catalog.js'
import {hairBrief} from './hair-guidance.js'

// Only the published guides. Never enumerate a workspace or private files.
const files=import.meta.glob([
  '/mcp/SKILL.md','/skills/humanoit-hair/references/photo.md',
  '/skills/humanoit-hair/references/beard.md',
  '/skills/humanoit-{clothing,wizard,fitting,body,hands,feet,face,stylization,anime,tripo,smoothing}/SKILL.md',
  '/skills/humanoit-clothing/references/materials.md','/skills/humanoit-fitting/references/first-pass.md',
  '/skills/humanoit-face/references/style.md'
],{query:'?raw',import:'default',eager:true})

export function liveCatalog(){
  const guides=Object.fromEntries(Object.entries(guidePaths).map(([name,path])=>[name,files['/'+path]]))
  return {version:1,tools:toolCatalog(),guides,hairBrief}
}
