import {createExportConsent} from '../epic/export-terms.js'
import {characterNotice} from '../character/export-source.js'
import {exportGroom,hairExportConsent} from '../hair-studio/export-terms.js'

export const confirmExport=createExportConsent()

export function pendingExportTerms(ctx,kind){
  const terms=[]
  const notice=characterNotice(ctx.runtime?.root,ctx.s,kind)
  if(notice&&!confirmExport.accepted())terms.push(Object.assign(()=>confirmExport(notice),{title:confirmExport.title}))
  const studio=ctx.stage?.figure?.studio
  const hair=hairExportConsent(exportGroom(ctx.s.look,studio,kind),studio?.asset,studio?.assetId)
  if(hair&&!hair.accepted())terms.push(hair)
  return terms
}

export async function download(data,name,type='application/octet-stream',{kind,covered=/\.(?:glb|gltf|vrm|obj|zip|face|body|mhb|mha|uhmotion)$/i.test(name)||type==='application/zip'}={}){
  if(/\.dna$/i.test(name))return false
  if(covered&&!await confirmExport(kind))return false
  const blob=data instanceof Blob?data:new Blob([data],{type})
  const a=document.createElement('a')
  a.download=name
  a.href=URL.createObjectURL(blob)
  document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
  return true
}
