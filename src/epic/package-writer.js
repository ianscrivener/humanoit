import {nativeTemplates} from '../character/components.js'

// Package writers produce bytes in memory. The caller controls the local save,
// download gate and filename. None of these paths writes to the installed pack.
export async function writeDNA(root,kind,model,state,{includeMetadata=true}={}){
  const {name}=state
  if(kind==='face'){
    const {exportFaceDNA}=await import('../dna/face.js')
    const {fittedHead}=await import('../head/performance.js')
    return exportFaceDNA(root,{head:fittedHead(state),name,includeMetadata})
  }
  if(kind!=='combined'&&kind!=='body')throw Error('Unknown character DNA layout.')
  const {exportBodyDNA}=await import('../dna/index.js')
  return exportBodyDNA(root,model,{variant:kind,name,state,includeMetadata})
}

export async function writeRecords(ctx,kinds){
  const {creatorFiles}=await import('../state/index.js')
  return creatorFiles(ctx,kinds)
}

export async function editableFace(ctx){
  const {faceJSON,faceDocument}=await import('../precision/document.js')
  const {head,look,name}=ctx.s
  return {bytes:new TextEncoder().encode(faceJSON(faceDocument(head,look,name))),suffix:'.face.json',type:'application/json'}
}

// Only portable editing records and templates are standalone downloads.
const kinds=new Set(['bodyState','faceState','templates'])
export function isCharacterFile(kind){return kinds.has(kind)}
export async function writeCharacterFile(ctx,kind){
  if(!isCharacterFile(kind))throw Error('Unsupported character package output.')
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY&&!(nativeTemplates&&kind==='templates')){
    const {inventory}=await import('../character/compatibility.js')
    const pins=await inventory()
    if(kind==='faceState'&&!pins.normals)return editableFace(ctx)
    if(kind==='templates'&&!pins['layout-combined'])throw Error('Template meshes are unavailable in this build.')
  }
  if(kind==='templates'){
    const {templates}=await import('../conform/apply.js')
    return {bytes:await templates(ctx),suffix:'-templates.zip',type:'application/zip'}
  }
  const part=kind==='bodyState'?'body':'face'
  const files=await writeRecords(ctx,[part])
  return {bytes:files[part],suffix:'.'+part}
}
