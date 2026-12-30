import {isDeepStrictEqual} from 'node:util'
import {strToU8,zipSync} from 'fflate'
import {readBundle,sha256} from '../normal-study/project.mjs'
import {validateFaceChroma,validateFaceChromaPNG} from '../../../src/skin/face-chroma.js'

// A different runtime has its own generated root indices and rotated
// normal map. Only colour is transferred. Keep those bindings exactly as
// they are in the independently prepared target document.
export function verifySiblings(a,b){
  const source=readBundle(a).doc,target=readBundle(b).doc
  if((source.attachments.mapFaceNormal?.chart??'original')!=='original'||
    target.attachments.mapFaceNormal?.chart!=='petite-v1'||source.attachments.mapFaceChroma||
    target.attachments.mapFaceChroma)throw Error('Use the original and Web baselines with their own normals.')
  for(const item of [source,target]){
    delete item.attachments.mapFaceNormal
    delete item.look.fiberRecipe
    delete item.look.faceGroomPhoto
  }
  if(!isDeepStrictEqual(source,target))throw Error('Web and original baseline differ beyond runtime-specific groom and normal fields.')
}

// A trial is staged outside Git for reopening in a disposable profile.
// The caller publishes it only after measuring the native readback.
export function stageChroma(source,png,{size,chart,active}){
  if(!['original','petite-v1'].includes(chart)||!(active>0)||png.length>40e6)
    throw Error('Missing chroma atlas or chart.')
  const {files,doc}=readBundle(source)
  validateFaceChromaPNG(png)
  if(new DataView(png.buffer,png.byteOffset,png.byteLength).getUint32(16)!==size)throw Error('Chroma size does not match the manifest.')
  const id=sha256(png),attachments=doc.attachments
  if(attachments.mapFaceChroma)throw Error('Use a clean baseline. Existing chroma will not be replaced.')
  if(attachments.mapFaceNormal&&(attachments.mapFaceNormal.chart??'original')!==chart)
    throw Error('Normal and chroma charts do not match.')
  const meta={id,name:'Fitted face chroma.png',width:size,height:size}
  if(chart==='petite-v1')meta.chart=chart
  validateFaceChroma(meta)
  attachments.mapFaceChroma=meta
  doc.look.mapFaceChromaStrength=100
  files['assets/'+id]=png
  files['project.json']=strToU8(JSON.stringify(doc))
  const bytes=zipSync(files,{level:1,mtime:new Date(2000,0,1)})
  if(!isDeepStrictEqual(readBundle(bytes).doc,doc))throw Error('Staged chroma changed while bundling.')
  return {bytes,id,hashes:{project:sha256(source),png:id,candidate:sha256(bytes)}}
}
