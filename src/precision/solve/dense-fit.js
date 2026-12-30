// Refine a placed, editable identity. The scan and external XYZ residuals
// are in registered millimetres. Only the resulting head.wrap is persisted.
import {Matrix3,Vector3} from 'three'
import {HEAD} from '../../head/archive.js'
import {decodeWrap,encodeWrap,wrapLimit} from '../../head/wrap.js'
import {limitBends} from './dense-bend.js'
import {checkDenseFrame} from './dense-frame-check.js'
import {denseMask} from './dense-mask.js'
import {denseMaskOptions,readDenseOptions} from './dense-options.js'
import {limitGradient,matchSkin} from './dense-match.js'
import {headParts} from './head-parts.js'
import {newContacts,projectedAreas} from './expression-sweep.js'
import {point} from './surface.js'

const length=3*HEAD
const flat=p=>{
  const xyz=new Float64Array(length)
  for(let i=0;i<HEAD;i++)point(p,i).toArray(xyz,3*i)
  if(!xyz.every(Number.isFinite))throw Error('Invalid dense geometry.')
  return xyz
}
const norm=(v,i)=>Math.hypot(v[i],v[i+1],v[i+2])
const gap=(p,q,i)=>Math.hypot(p[i]-q[i],p[i+1]-q[i+1],p[i+2]-q[i+2])
function stats(errors){
  if(!errors.length)return null
  errors.sort((a,b)=>a-b)
  return {samples:errors.length,meanMm:errors.reduce((a,b)=>a+b,0)/errors.length,
    p90Mm:errors[Math.ceil(.9*errors.length)-1],maxMm:errors.at(-1)}
}

// The majority of adjacent template faces labels a vertex. The reporting
// set never depends on where a candidate moved the surface.
function regions(parts,mask,scan,ids){
  const votes=new Array(HEAD),labels=new Array(HEAD)
  for(const [f,name] of parts.regions.entries())for(let k=0;k<3;k++){
    const i=parts.outer[3*f+k]
    if(!mask[i])continue
    const row=votes[i]??={}
    row[name]=(row[name]??0)+1
    if(!labels[i]||row[name]>row[labels[i]])labels[i]=name
  }
  const rows={}
  for(let i=0;i<HEAD;i++)if(mask[i]){
    const row=rows[labels[i]??='Other']??={eligible:0,matched:0,rejected:{},before:null,after:null}
    row.eligible++
    const reason=scan?.reason[i]
    if(reason)row.rejected[reason]=(row.rejected[reason]??0)+1
  }
  const groups={}
  ids.forEach((i,k)=>(groups[labels[i]]??=[]).push(k))
  const record=(key,values)=>{
    for(const [name,indices] of Object.entries(groups)){
      rows[name].matched=indices.length
      rows[name][key]=stats(indices.map(i=>values[i]))
    }
    return stats(values)
  }
  return {rows,record,labels}
}

// The body, neck blend and local scale can change the direction and size
// of a stored displacement. Measure the actual response in this pose. A
// 3 mm probe is an exact number of storage steps in both wrap versions.
function calibrate(pose,head,move){
  const version=head.wrap?.version,aim=head.wrap?.aim
  const basis=k=>{
    const offsets=new Float64Array(length)
    if(k>=0)for(let j=k;j<length;j+=3)offsets[j]=3
    return flat(pose({...head,wrap:encodeWrap(offsets,aim,version)}))
  }
  const zero=basis(-1),x=basis(0),y=basis(1),z=basis(2)
  const matrix=new Matrix3(),v=new Vector3(),delta=new Float64Array(length)
  for(let i=0;i<length;i+=3){
    if(!norm(move,i))continue
    matrix.set(x[i]-zero[i],y[i]-zero[i],z[i]-zero[i],
      x[i+1]-zero[i+1],y[i+1]-zero[i+1],z[i+1]-zero[i+1],
      x[i+2]-zero[i+2],y[i+2]-zero[i+2],z[i+2]-zero[i+2])
    if(!(matrix.determinant()>.001))return null
    v.fromArray(move,i).applyMatrix3(matrix.invert()).multiplyScalar(3).toArray(delta,i)
  }
  return delta
}

// Compare the actual encoded result against the same original identity and
// pose. The caller's reviewDense performs the fine blink and jaw sweeps and
// checks for eyes, teeth and gums emerging through the surface.
function check({parts,pose,head,next,triangles,positions,result}){
  const guard={clean:false,poses:0,minRatio:1,contacts:null}
  const inspect=(a,b,expression)=>{
    const row=projectedAreas(triangles,a.subarray(0,length),b.subarray(0,length))
    guard.poses++
    if(row.min<guard.minRatio)Object.assign(guard,{minRatio:row.min,vertices:row.vertices,expression})
    return row.min>.15
  }
  if(!inspect(positions,result,{}))return guard
  for(const expression of [{blink:.5},{blink:1},'smile','laugh',{jawOpen:.65},{jawOpen:1},{jawOpen:.95},{jawOpen:.9}]){
    const a=pose({...head,expression}).slice()
    if(!inspect(a,pose({...next,expression}),expression))return guard
  }
  guard.contacts=newContacts(parts,positions,result)
  guard.clean=!Object.keys(guard.contacts).length
  return guard
}

// Keep the original identity on a patch whose motion is fragile and fade
// the restoration into its neighbours. Never introduce a new displacement.
function restore(delta,links,seeds){
  let ring=new Set(seeds)
  const seen=new Set(seeds)
  for(const gain of [0,.35,.8]){
    const next=new Set()
    for(const i of ring){
      for(let k=0;k<3;k++)delta[3*i+k]*=gain
      for(const j of links[i])if(!seen.has(j)){next.add(j);seen.add(j)}
    }
    ring=next
  }
}

export function fitDense({data,rig,pose,head,bvh,onStep=()=>{},...options}){
  const neutral={...head,expression:{},rawExpression:{}}
  const chosen=denseMaskOptions(rig,neutral,readDenseOptions(options))
  const {offsetsMm,strength,maxDistanceMm}=chosen
  if(!!bvh===(offsetsMm!==undefined))throw Error('Choose either a registered scan or a supplied dense offset field')
  const old=head.wrap?decodeWrap(head.wrap):new Float32Array(length)
  const positions=pose(neutral).slice(),base=flat(positions)
  const mask=denseMask({data,rig,positions,head:neutral,...chosen})
  const eligible=mask.reduce((n,v)=>n+(v>0),0),parts=headParts(data,rig)
  const report={mode:bvh?'scan':'offsets',eligible,matched:0,moved:0,maxMoveMm:0,protectedMoveMm:0,rejected:{},regions:{},
    applied:false,guard:{clean:false},before:null,after:null}
  const skip=reason=>({head,report:{...report,reason}})
  if(!eligible||!strength)return skip('No active skin in the mask.')
  if(bvh){
    onStep('Checking registration against the neutral face outside and inside the brush…')
    const check=report.frameCheck=checkDenseFrame(base,parts,bvh)
    if(check.status==='mismatch')
      return skip('Scan registration mismatch. A whole-face realignment would move held-out skin by '+
        check.displacementMm.toFixed(2)+' mm RMS. Check scan orientation, scale and marks, then register again.')
    if(check.status!=='pass')
      return skip('Insufficient agreement across the neutral face to verify registration. Check scan coverage and repeat the whole-head alignment before fitting detail.')
    onStep('Checking normals, depth and occlusion at vertices and inside triangles…')
  }
  const scan=bvh?matchSkin({bvh,base,mask,parts,maxDistanceMm}):null
  const source=scan?.offsets??offsetsMm
  const move=Float64Array.from(source,(v,j)=>v*mask[Math.floor(j/3)]*strength)
  if(scan){
    report.evidence=scan.evidence
    limitGradient(base,parts.links,move,scan.trust)
    limitBends(base,parts,scan,move,mask,strength,maxDistanceMm)
  }
  const ids=scan?.ids??[]
  if(!scan)for(let i=0;i<HEAD;i++)if(norm(move,3*i))ids.push(i)
  report.matched=ids.length
  report.rejected=scan?.rejected??{}
  const zones=regions(parts,mask,scan,ids)
  report.regions=zones.rows
  if(!ids.length)return skip(scan?'No reliable skin correspondence.':'No requested displacement on active skin.')
  // Supplied XYZ is measured against the permitted target (mask and strength
  // included), not against the unweighted field or the storage coordinates.
  const target=scan?null:base.map((v,i)=>v+move[i])
  const errors=scan?.errors??(p=>ids.map(i=>gap(p,target,3*i)))
  report.before=zones.record('before',errors(base))
  if(!move.some(Boolean))return skip('No residual displacement.')
  onStep('Baking displacements into the current identity…')
  const delta=calibrate(pose,neutral,move)
  if(!delta)return skip('The current head cannot carry the selected displacement.')
  const version=head.wrap?.version,limit=wrapLimit(version)
  onStep('Checking the baked skin and expression poses…')
  for(let pass=0;;pass++){
    const offsets=Float64Array.from(old,(v,i)=>v+delta[i])
    for(let j=0;j<length;j+=3)if(norm(delta,j)&&norm(offsets,j)>limit)
      return skip('Combined offsets exceed the existing wrap range.')
    const wrap=encodeWrap(offsets,head.wrap?.aim,version)
    const next={...neutral,wrap},result=pose(next).slice(),after=flat(result)
    report.after=zones.record('after',errors(after))
    let exceeds=false
    report.maxMoveMm=report.moved=report.protectedMoveMm=0
    for(let i=0;i<HEAD;i++){
      const d=gap(base,after,3*i)
      if(d>0)report.moved++
      report.maxMoveMm=Math.max(report.maxMoveMm,d)
      if(!mask[i])report.protectedMoveMm=Math.max(report.protectedMoveMm,d)
      if(d>maxDistanceMm*mask[i]*strength+.005)exceeds=true
    }
    if(!report.moved)return skip('Displacement below the storage resolution.')
    if(report.protectedMoveMm>.0001)return skip('The edit would move protected skin.')
    if(exceeds)return skip('The edit would exceed the weighted displacement limit.')
    if(!(report.after.meanMm<report.before.meanMm))return skip('The measured residual did not decrease.')
    const guard=check({parts,pose:pose.posed??pose,head:neutral,next,triangles:data.triangles,positions,result})
    report.guard={...guard,restorations:pass}
    if(guard.clean)return {head:{...head,wrap},report:{...report,applied:true,reason:null}}
    if(!scan||pass>=10)return skip('The edit introduces a collapse or a skin contact.')
    const seeds=guard.contacts?ids.filter(i=>guard.contacts[zones.labels[i]]):guard.vertices
    restore(delta,parts.links,seeds)
  }
}
