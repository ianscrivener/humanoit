import {readArray} from '../../src/character/arrays.js'
import {balanceSkinRow} from '../../src/character/skin-balance.js'

// Use the same fitted calibration on the fallback skin used for binding and
// on the shape-dependent skin in the poser. Leave the artist's bind intact.
export function balanceBind(body){
  const {originMesh,originJoints,vertexCount:n,offsets,jointIds,weights}=body
  if(!Number.isSafeInteger(n)||n<1||originMesh.length!==3*n||originJoints.length%3||
     !originMesh.every(Number.isFinite)||!originJoints.every(Number.isFinite)||
     !(weights instanceof Float32Array)||weights.length!==jointIds.length||
     offsets.length!==n+1||offsets[0]!==0||offsets[n]!==weights.length)
    throw Error('Invalid bind dimensions')
  const fitted=weights.slice()
  let rigid=0,changed=0,peak=0
  for(let v=0;v<n;v++){
    const a=offsets[v],b=offsets[v+1]
    if(b<=a||b-a>12)throw Error('Invalid skin span')
    let sum=0
    for(let i=a;i<b;i++){
      if(!(jointIds[i]<originJoints.length/3&&weights[i]>0&&weights[i]<=1)||
         i>a&&weights[i]>weights[i-1])throw Error('Invalid skin influence')
      sum+=weights[i]
    }
    if(Math.abs(sum-1)>1e-6)throw Error('Unnormalized bind')
    if(b-a===1){rigid++;continue}
    const delta=balanceSkinRow(originMesh,originJoints,v,jointIds,fitted,a,b)
    if(delta){changed++;peak=Math.max(peak,delta)}
    let total=0
    for(let i=a;i<b;i++){
      if(i>a&&Math.sign(weights[i-1]-weights[i])!==Math.sign(fitted[i-1]-fitted[i]))
        throw Error('Skin influence ordering changed')
      total+=fitted[i]
    }
    if(total!==sum)throw Error('Skin influence sum changed')
  }
  return {fitted,summary:{rigid,changed,peak}}
}

export function installBodySkin({assets,body}){
  const spec=JSON.parse(assets.get('model.json'))
  if(spec.body.skinBalance!==undefined||!spec.rigVariation)throw Error('Expected a fitted body rig')
  const bytes=Buffer.from(assets.get('body.student')),span=spec.body.parameters.weights
  const values=readArray(bytes,span)
  if(span[1]<spec.body.layerBytes||span[0]!=='f4'||values.length!==body.weights.length||
     !values.every((v,i)=>v===body.weights[i]))throw Error('Stale body bind')
  const {fitted,summary}=balanceBind(body)
  bytes.set(new Uint8Array(fitted.buffer,fitted.byteOffset,fitted.byteLength),span[1])
  spec.body.skinBalance=1
  assets.set('body.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return summary
}
