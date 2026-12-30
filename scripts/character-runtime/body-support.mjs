import {readArray} from '../../src/character/arrays.js'
import {repack} from './procedural-mouth.mjs'

// Smooth sparse support across the shoulder and hip. Keep the dominant
// influences and all existing rank boundaries fixed. The added weight
// comes from one representable step on the weakest eligible influence.
function segment(name){
  const match=/^(clavicle|upperarm|thigh)(?:_.*)?_([lr])$/.exec(name)
  return match&&(match[1]==='thigh'?'hip':'shoulder')+'_'+match[2]
}

function proximal(points,v,joints,start,end){
  if(start<0||end<0)return false
  let distance=0,extent=0,along=0
  for(let k=0;k<3;k++){
    const d=points[3*v+k]-joints[3*start+k],axis=joints[3*end+k]-joints[3*start+k]
    distance+=d*d
    extent+=axis*axis
    along+=d*axis
  }
  return distance<extent&&along<.6*extent
}

export function fitBodySupport(body,headCount){
  const {vertexCount:n,jointNames:names,quads,offsets:o,jointIds:ids,weights:w,
    originMesh:points,originJoints:joints}=body
  if(!(o instanceof Uint32Array)||!(ids instanceof Uint16Array)||!(w instanceof Float32Array)||
     !Number.isSafeInteger(n)||n<1||o.length!==n+1||o[0]||o[n]!==w.length||ids.length!==w.length||
     !Number.isSafeInteger(headCount)||headCount<0||headCount>n||points.length!==3*n||
     joints.length!==3*names.length||!points.every(Number.isFinite)||!joints.every(Number.isFinite)||
     !quads.length||quads.length%4||quads.some(x=>!Number.isInteger(x)||x<0||x>=n))
    throw Error('Invalid fitted body support dimensions')
  const regions=names.map(segment),limbs=new Map()
  for(const side of ['l','r'])for(const [region,a,b] of [['shoulder','upperarm','lowerarm'],['hip','thigh','calf']])
    limbs.set(region+'_'+side,[names.indexOf(a+'_'+side),names.indexOf(b+'_'+side)])
  const candidates=new Map()
  for(let v=0;v<n;v++){
    const a=o[v],b=o[v+1]
    if(b<=a||b-a>12)throw Error('Invalid fallback skin span')
    let sum=0,region
    const used=new Set()
    for(let k=a;k<b;k++){
      const id=ids[k]
      if(id>=names.length||used.has(id)||!(w[k]>0&&w[k]<=1)||k>a&&w[k]>w[k-1])
        throw Error('Invalid fallback skin influence')
      if(k<a+4)region??=regions[id]
      used.add(id)
      sum+=w[k]
    }
    if(Math.abs(sum-1)>1e-6)throw Error('Invalid fallback skin sum')
    if(v<headCount||b-a<5||b-a>11||!region||w[b-1]===w[b-2])continue
    if(proximal(points,v,joints,...limbs.get(region)))candidates.set(v,{region,used,neighbors:new Set()})
  }
  // Use only the original quad edges. No contribution travels more than
  // one edge, and choosing the other render diagonal changes nothing.
  for(let k=0;k<quads.length;k++){
    const v=quads[k],u=quads[k%4===3?k-3:k+1]
    candidates.get(v)?.neighbors.add(u)
    candidates.get(u)?.neighbors.add(v)
  }
  const offsets=new Uint32Array(n+1),jointIds=new Uint16Array(ids.length+candidates.size)
  const weights=new Float32Array(jointIds.length)
  const step=new Float32Array(1),bits=new Uint32Array(step.buffer)
  let end=0,peak=0,shoulder=0,hip=0
  for(let v=0;v<n;v++){
    const a=o[v],b=o[v+1],row=candidates.get(v)
    for(let k=a;k<b;k++){jointIds[end]=ids[k];weights[end++]=w[k]}
    offsets[v+1]=end
    if(!row)continue
    const scores=new Map()
    for(const u of row.neighbors){
      const distance=Math.hypot(points[3*v]-points[3*u],points[3*v+1]-points[3*u+1],points[3*v+2]-points[3*u+2])
      if(!distance)continue
      for(let k=o[u];k<o[u+1];k++){
        const id=ids[k]
        if(row.used.has(id)||regions[id]!==row.region)continue
        scores.set(id,(scores.get(id)??0)+w[k]/distance)
      }
    }
    let best=0,joint
    for(const [id,s] of scores)if(s>best){joint=id;best=s}
    if(joint===undefined)continue
    step[0]=w[b-1]
    bits[0]--
    const delta=w[b-1]-step[0]
    if(!(delta>0&&delta<=1e-8&&Math.fround(delta)===delta&&step[0]>delta))continue
    weights[end-1]=step[0]
    weights[end]=delta
    jointIds[end++]=joint
    offsets[v+1]=end
    let prior=0,updated=0
    for(let k=a;k<b;k++)prior+=w[k]
    for(let k=offsets[v];k<end;k++)updated+=weights[k]
    if(updated!==prior)throw Error('Fallback row sum changed')
    peak=Math.max(peak,delta)
    if(row.region.startsWith('hip'))hip++
    else shoulder++
  }
  return {result:{offsets,jointIds:jointIds.slice(0,end),weights:weights.slice(0,end)},
    summary:{shoulder,hip,added:end-w.length,peak}}
}

export function installBodySupport({body,assets}){
  const spec=JSON.parse(assets.get('model.json')),shape=spec.body
  if(shape.bodySupport!==undefined||shape.bodyFrames?.version!==1||shape.surfaceFit!==1||
     shape.skinBalance!==1||shape.vertexCount!==body.vertexCount||
     shape.jointNames.length!==body.jointNames.length||shape.jointNames.some((name,i)=>name!==body.jointNames[i]))
    throw Error('Expected a fitted body surface and frames')
  const source=assets.get('body.student')
  for(const [key,type] of Object.entries({offsets:'u4',jointIds:'u2',weights:'f4',parents:'i2',jointRotation:'f8'})){
    const span=shape.parameters[key],input=readArray(source,span)
    if(span[0]!==type||span[1]<shape.layerBytes||input.length!==body[key].length||
       !input.every((v,i)=>v===body[key][i]))throw Error('Stale fallback field '+key)
  }
  const {result,summary}=fitBodySupport(body,shape.headCount)
  if(!summary.added)throw Error('No eligible fallback skin support')
  const bytes=repack(shape,source,source.subarray(0,shape.layerBytes),result)
  shape.bodySupport=1
  assets.set('body.student',bytes)
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return summary
}
