// Offline scan calibration. Saved point IDs belong to the import protocol.
// Resolve positions and matching support on the installed bind in metres.
import {controls} from '../../src/conform/fit-controls.js'
import {scanDistance as surface,fitAnchors,fitScanCurves} from '../../src/character/scan-geometry.js'
import {scanRole} from '../../src/conform/custom/regions.js'

export {fitAnchors,fitScanCurves}

// Measure how much of each local deformation acts on hands and feet.
// Share controls at the wrist/ankle transition between both solves.
// Proportion and pose channels follow the anatomical joint hierarchy.
export function scanControls(body,names){
  const {regionNames,masks,vertexCount:n,shapeCount,basisOffsets,basisIds,basis}=body
  const hand=regionNames.indexOf('hand'),foot=regionNames.indexOf('foot')
  if(hand<0||foot<0||masks.length!==n*regionNames.length||basisOffsets.length!==n+1||
     basisOffsets[n]!==basisIds.length||basis.length!==3*basisIds.length)throw Error('Invalid scan motion support')
  const total=new Float64Array(shapeCount),local=total.slice()
  for(let i=0;i<n;i++){
    const w=Math.min(1,(masks[n*hand+i]+masks[n*foot+i])/255)
    for(let j=basisOffsets[i];j<basisOffsets[i+1];j++){
      const id=basisIds[j]
      if(id>=shapeCount)continue
      const k=3*j,e=basis[k]**2+basis[k+1]**2+basis[k+2]**2
      local[id]+=w*e
      total[id]+=e
    }
  }
  const full=[],bodyOnly=[],extremities=[]
  for(const [i,name] of names.entries()){
    const share=total[i]?local[i]/total[i]:0
    const digit=/^pose_driver_(ball|thumb|index|middle|ring|pinky)_/.test(name)
    const endJoint=/^local_joint_(hand|foot)_/.test(name)
    const endPose=/^pose_driver_(hand|foot)_/.test(name)
    const upper=/^(local_(joint_)?(head|neck)_|pose_driver_(head\.|neck_|spine_05\.))/.test(name)
    if(!digit&&!endJoint&&share<.99)full.push(i)
    // Without head support, a free wrist can trade a large torso rotation
    // for a tiny improvement in finger alignment. Keep the feet grounded
    // and defer all hand and wrist motion to the extremity solve.
    if(!upper&&!/^(local_(joint_)?(hand|wrist)_|pose_driver_(hand|thumb|index|middle|ring|pinky)_)/.test(name)&&
       share<.99)bodyOnly.push(i)
    if(digit||endJoint||endPose||share>.05)extremities.push(i)
  }
  return {full,bodyOnly,extremities}
}

export function installScanAnchors({assets,body}){
  const spec=JSON.parse(assets.get('model.json')),{scan}=spec
  if(!scan?.customKeypoints?.length||!scan.customFaceLandmarks?.length||scan.anchorFit!==undefined||
     scan.faceVertexCount!==spec.body.headCount)throw Error('Expected an uncalibrated scan profile')
  const pins=fitAnchors(body,scan.faceVertexCount,scan.customKeypoints)
  const face=fitAnchors(body,scan.faceVertexCount,scan.customFaceLandmarks)
  const groups=scanControls(body,controls(body).names)
  const curves=fitScanCurves(body,scan.customFaceCurves,scan.faceVertexCount)
  const masks=scan.maskNames.map(scanRole)
  if(new Set(masks).size!==6||!['bodySurface','bodyWithoutDigits','wholeSurface','handsAndFeet','digits','withoutDigits']
    .every(k=>masks.includes(k)))throw Error('Invalid scan mask roles')
  let removed=0
  for(const [name,steps] of Object.entries(scan.pipelines)){
    // prepareFit already registers head pins or full bounds before the
    // first iteration. Keep only the passes executed by the fitter.
    scan.pipelines[name]=steps.filter(stage=>{
      if(stage.kind===2){removed++;return false}
      if(stage.kind===0&&stage.active){
        stage.active=stage.name==='finger_foot'?'extremities':name==='body'?'bodyOnly':'full'
      }
      return true
    })
  }
  scan.maskNames=masks
  scan.controlGroups=groups
  scan.customKeypoints=pins.marks
  scan.customFaceLandmarks=face.marks
  scan.anchorFit=1
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {pins:pins.summary,face:face.summary,curves,masks:masks.length,
    groups:Object.fromEntries(Object.entries(groups).map(([k,a])=>[k,a.length])),removed}
}

// Relax the low-detail template samples on the actual bind. Geodesic cells
// prevent a point from jumping across a lip, a finger gap or a folded ear.
// The split mesh shares its neck ring, so keep that ring fixed in both sets.
export function fitTemplateSamples(body,input){
  const length=surface(body),{vertexCount:n,triangles:t,originMesh:p,headEnd}=body
  const {combined,body:lower}=input
  if(input.version!==undefined||!Number.isInteger(headEnd)||headEnd%3||headEnd<=0||headEnd>=t.length||
    ![combined,lower].every(a=>a instanceof Uint8Array&&a.length===n&&a.every(x=>x<=1)))
    throw Error('Invalid template sampling masks')
  const domain=new Uint8Array(n),area=new Float64Array(n)
  const neighbors=Array.from({length:n},()=>new Map())
  for(let h=0;h<t.length;h+=3){
    const a=length(t[h],t[h+1]),b=length(t[h+1],t[h+2]),c=length(t[h+2],t[h])
    const s=(a+b+c)/2,mass=Math.sqrt(Math.max(0,s*(s-a)*(s-b)*(s-c)))
    for(let k=0;k<3;k++){
      const i=t[h+k],j=t[h+(k+1)%3],d=[a,b,c][k]
      domain[i]|=h<headEnd?1:2
      area[i]+=mass
      if(d>0){neighbors[i].set(j,d);neighbors[j].set(i,d)}
    }
  }
  const initial=[]
  for(let i=0;i<n;i++){
    if(!domain[i]||!area[i]||lower[i]!==+(combined[i]&&!!(domain[i]&2)))
      throw Error('Inconsistent template sampling domain')
    if(combined[i])initial.push(i)
  }
  let seeds=initial
  for(let pass=0;pass<3;pass++){
    const distance=new Float64Array(n).fill(Infinity),owner=new Int32Array(n).fill(-1)
    const queue=seeds.slice()
    for(const [slot,i] of seeds.entries()){distance[i]=0;owner[i]=slot}
    for(let h=0;h<queue.length;h++){
      const i=queue[h]
      for(const [j,d] of neighbors[i]){
        if(domain[i]!==domain[j]||distance[i]+d>=distance[j])continue
        distance[j]=distance[i]+d;owner[j]=owner[i]
        queue.push(j)
      }
    }
    const sums=new Float64Array(4*seeds.length)
    for(let i=0;i<n;i++){
      if(domain[i]===3)continue
      if(owner[i]<0)throw Error('Uncovered template surface')
      const h=4*owner[i]
      for(let j=0;j<3;j++)sums[h+j]+=area[i]*p[3*i+j]
      sums[h+3]+=area[i]
    }
    const best=new Float64Array(seeds.length).fill(Infinity),next=seeds.slice()
    for(let i=0;i<n;i++){
      if(domain[i]===3)continue
      const slot=owner[i],h=slot*4
      let cost=0
      for(let j=0;j<3;j++)cost+=(p[3*i+j]-sums[h+j]/sums[h+3])**2
      if(cost<best[slot]){best[slot]=cost;next[slot]=i}
    }
    seeds=next
  }
  const record={version:1,combined:new Uint8Array(n),body:new Uint8Array(n)}
  for(const i of seeds){
    if(record.combined[i])throw Error('Duplicate fitted template sample')
    record.combined[i]=1
    if(domain[i]&2)record.body[i]=1
  }
  const summary={}
  for(const key of ['combined','body']){
    const selected=record[key]
    summary[key]={count:selected.reduce((s,v)=>s+v,0),replaced:selected.reduce((s,v,i)=>s+(!input[key][i]&&v),0)}
  }
  return {record,summary}
}
