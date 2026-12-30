import {readArray} from '../../src/character/arrays.js'
import {fitLashGuides} from '../../src/head/lash-guides.js'

// Private, offline variation of existing guides. The two rest arrays are
// distinct: attachments locate the follicles while assetLashes drives the
// style solver. Retain the strip order, UVs, bindings and style responses.
export function installLashes({assets}){
  const spec=JSON.parse(assets.get('model.json'))
  const {portrait,face}=spec,{layout}=portrait
  if(layout.lashVariation!==undefined)throw Error('Lash variation already installed')
  const bytes=Buffer.from(assets.get('face.student'))
  const ref=face.parameters.attachments
  if(!face.petiteFrame||ref[0]!=='f4'||ref[1]<face.layerBytes||ref[1]%4||
     ref[2]-face.parameters.fitAttachments[2]!==portrait.assetLashes.length)
    throw Error('Incompatible lash attachments')
  const attachments=readArray(bytes,ref)
  const base=attachments.subarray(face.parameters.fitAttachments[2])
  let maxMM=0
  function refit(points){
    const source=Float32Array.from(points)
    const result=fitLashGuides(layout,source)
    for(let i=0;i<result.length;i+=3){
      const movement=10*Math.hypot(result[i]-source[i],result[i+1]-source[i+1],result[i+2]-source[i+2])
      if(!(movement>0&&movement<=.001))throw Error('Lash variation outside tolerance')
      maxMM=Math.max(maxMM,movement)
    }
    return result
  }
  base.set(refit(base))
  portrait.assetLashes=Array.from(refit(portrait.assetLashes))
  layout.lashVariation=1
  assets.set('face.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {points:layout.strips.length,cards:layout.stripCounts.length,maxMM}
}
