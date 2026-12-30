import test from 'node:test'
import assert from 'node:assert/strict'
import {DoubleSide,Ray,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD} from '../../src/head/archive.js'
import {fitDense} from '../../src/precision/solve/dense-fit.js'
import {denseMask} from '../../src/precision/solve/dense-mask.js'
import {point} from '../../src/precision/solve/surface.js'
import {fixture,globe,mesh,size,template} from '../fixtures/dense-head.mjs'

// Use analytic normals on an ellipsoid. The scan is sampled on a rotated,
// denser grid, so no fitted vertex can simply take the matching scan index.
const normal=v=>v.clone().divide(size).divide(size).normalize()
const surface=(x,y)=>new Vector3(x,y,size.z*Math.sqrt(1-(x/size.x)**2-(y/size.y)**2))
function feature(x,y,angle,amplitude,width,length){
  const center=surface(x,y),n=normal(center)
  const across=new Vector3(1,0,0).projectOnPlane(n).normalize().applyAxisAngle(n,angle*Math.PI/180)
  const along=n.clone().cross(across)
  // One slope is steeper than the other. Each ridge or trough has a
  // continuous footprint across many independently sampled scan triangles.
  const height=v=>{
    if(v.distanceToSquared(center)>45**2)return 0
    const d=v.clone().sub(center),a=d.dot(across),b=d.dot(along)
    const sigma=width*(1+.17*Math.tanh(a/width))
    return amplitude*Math.exp(-.5*((a/sigma)**2+(b/length)**2))
  }
  return {angle,height,core:v=>Math.abs(height(v))>=.5*Math.abs(amplitude)}
}
const features=[
  feature(-38,-30,32,1.8,1.85,11),feature(37,-37,-48,-2.05,2.28,10),
  feature(-19,34,7,-1.5,1.92,9),feature(29,33,67,1.75,1.85,10)
]
const {data,rig,pose}=fixture(),head={preset:'neutral'}
const before=data.anchor,spot=surface(1,3)
function nearest(count,at,target){
  let best=Infinity,id
  for(let i=0;i<count;i++){
    const d=at(i).distanceToSquared(target)
    if(d<best){best=d;id=i}
  }
  return id
}
const spike=nearest(HEAD,i=>point(before,i),surface(0,-27))
function scan(){
  const axis=new Vector3(.4,.7,-.9).normalize()
  const {p,t}=globe(213,269,u=>{
    const v=template(u.applyAxisAngle(axis,.37))
    return v.addScaledVector(normal(v),features.reduce((sum,f)=>sum+f.height(v),0))
  })
  // Put a single needle on a ray through an editable vertex. Add a thin
  // second sheet elsewhere, over a real bump which would otherwise fit.
  const apex=point(before,spike),at=i=>new Vector3().fromArray(p,3*i)
  const tip=nearest(p.length/3,at,apex)
  apex.clone().addScaledVector(normal(apex),3.4).toArray(p,3*tip)
  const copy=new Map(),extra=[],faces=[]
  for(let i=0;i<p.length/3;i++){
    const v=at(i),gap=v.distanceTo(spot)
    if(gap>15)continue
    v.addScaledVector(normal(v),.8*Math.exp(-.5*(gap/5)**2)).toArray(p,3*i)
    if(gap>10)continue
    copy.set(i,(p.length+extra.length)/3)
    extra.push(...v.addScaledVector(normal(v),.47))
  }
  for(let j=0;j<t.length;j+=3){
    const a=copy.get(t[j]),b=copy.get(t[j+1]),c=copy.get(t[j+2])
    if(a!==undefined&&b!==undefined&&c!==undefined)faces.push(a,b,c)
  }
  const positions=new Float32Array(p.length+extra.length),triangles=new Uint32Array(t.length+faces.length)
  positions.set(p);positions.set(extra,p.length)
  triangles.set(t);triangles.set(faces,t.length)
  return new MeshBVH(mesh(positions,triangles))
}

const ray=(v,n)=>new Ray(v.clone().addScaledVector(n,4),n.clone().negate())
let sample
function fitted(){
  if(sample)return sample
  const bvh=scan(),{head:candidate,report}=fitDense({data,rig,pose,head,bvh})
  assert.ok(report.applied,report.reason)
  assert.ok(report.guard.clean)
  assert.equal(report.protectedMoveMm,0)
  return sample={bvh,after:pose(candidate)}
}

// Compare all half-height samples, including any the matcher discarded.
// Retention is signed travel regressed on true depth through the original
// point. Triangle centres test the surface between the solved vertices.
function measure({bvh,after,shapes=features},triangles){
  const rows=shapes.map(({angle})=>({angle,count:0,cross:0,power:0,error:0}))
  function record(v,read){
    for(const [k,f] of shapes.entries())if(f.core(v)){
      const n=normal(v),hit=bvh.raycastFirst(ray(v,n),DoubleSide,0,8)
      assert.ok(hit)
      const wanted=4-hit.distance,moved=read().sub(v).dot(n),row=rows[k]
      row.count++
      row.cross+=wanted*moved
      row.power+=wanted*wanted
      row.error+=Math.abs(wanted-moved)
    }
  }
  if(triangles){
    const t=data.triangles
    for(let j=0;j<t.length;j+=3){
      const mid=p=>point(p,t[j]).add(point(p,t[j+1])).add(point(p,t[j+2])).multiplyScalar(1/3)
      record(mid(before),()=>mid(after))
    }
  }else for(let i=0;i<HEAD;i++)record(point(before,i),()=>point(after,i))
  return rows.map(({angle,count,cross,power,error})=>({angle,count,retained:cross/power,meanMm:error/count}))
}

test('the automatic fit retains smooth narrow detail of either sign at independent orientations',()=>{
  const result=fitted()
  const vertices=measure(result,false),centres=measure(result,true)
  const report=JSON.stringify({vertices,centres},(_,v)=>typeof v==='number'?+v.toFixed(4):v)
  assert.ok(vertices.every(r=>r.count>=10&&r.retained>=.8&&r.retained<=1.15&&r.meanMm<.3),report)
  assert.ok(centres.every(r=>r.count>=20&&r.retained>=.74&&r.retained<=1.15&&r.meanMm<.37),report)
})

test('an isolated spike and two deep crossings stay excluded next to genuine detail',()=>{
  const {bvh,after}=fitted(),mask=denseMask({data,rig,positions:before,head})
  const apex=point(before,spike)
  assert.ok(mask[spike]>.99)
  assert.ok(4-bvh.raycastFirst(ray(apex,normal(apex)),DoubleSide,0,8).distance>3)
  assert.equal(apex.distanceTo(point(after,spike)),0)
  let checked=0
  for(let i=0;i<HEAD;i++){
    const v=point(before,i)
    if(v.distanceTo(spot)>5)continue
    assert.ok(mask[i]>.99)
    const depths=bvh.raycast(ray(v,normal(v)),DoubleSide,0,8).map(h=>4-h.distance)
    assert.ok(Math.min(...depths)>.3&&Math.max(...depths)-Math.min(...depths)>.4)
    assert.equal(v.distanceTo(point(after,i)),0)
    checked++
  }
  assert.ok(checked>=10)
})

const sites=[[-38,-30],[37,-37],[-19,34],[29,33]]
test('a coarse scan with one-vertex cones cannot corroborate itself through its own triangle fan',()=>{
  // Same amplitude, both signs. An independent wide feature at the same
  // height must survive, so rejecting the whole scan cannot pass this check.
  const at=i=>point(before,i)
  const spikes=sites.map(([x,y])=>nearest(HEAD,at,surface(x,y)))
  const peak=nearest(HEAD,at,spot),p=new Float32Array(before.length)
  for(let i=0;i<HEAD;i++){
    const v=at(i),j=spikes.indexOf(i),r=v.distanceTo(spot)
    const bump=r<20?.8*Math.exp(-.5*(r/6)**2):0
    const height=j<0?bump:j%2?-.8:.8
    v.addScaledVector(normal(v),height).toArray(p,3*i)
  }
  const bvh=new MeshBVH(mesh(p,data.triangles.slice()))
  const {head:next,report}=fitDense({data,rig,pose,head,bvh})
  assert.ok(report.applied,report.reason)
  assert.ok(report.guard.clean)
  const after=pose(next),mask=denseMask({data,rig,positions:before,head})
  assert.ok(point(after,peak).sub(at(peak)).dot(normal(at(peak)))>.7)
  for(const i of spikes)assert.ok(mask[i]>.99)
  const travel=spikes.map(i=>point(after,i).distanceTo(at(i)))
  assert.ok(travel.every(mm=>mm<.03),'isolated cone travel in mm '+travel.join(', '))
})

// This finer scan resolves details smaller than an editor edge. Vary
// sampling phase and flip alternate diagonals to avoid favouring any axis.
function valleys(angles,width,phase=0){
  const shapes=sites.map(([x,y],i)=>feature(x,y,angles[i],-1.65,width,8.5))
  const step=.58,x0=-56+.29*Math.sin(phase*3.1),y0=-64+.27*Math.cos(phase*3.9)
  const cols=Math.floor(112/step)+1,rows=Math.floor(128/step)+1
  const p=new Float32Array(3*rows*cols),t=[]
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const at=j*cols+i
    const x=x0+step*(i+.17*Math.sin(j*3+phase)),y=y0+step*(j+.15*Math.cos(i*3+phase))
    const v=surface(x,y)
    v.addScaledVector(normal(v),shapes.reduce((s,f)=>s+f.height(v),0)).toArray(p,3*at)
    if(i&&j){
      const a=at-cols-1,b=at-cols,c=at,d=at-1
      if((i+j)%2)t.push(a,b,c,a,c,d)
      else t.push(a,b,d,d,b,c)
    }
  }
  const bvh=new MeshBVH(mesh(p,Uint32Array.from(t)))
  const {head:next,report}=fitDense({data,rig,pose,head,bvh})
  assert.ok(report.applied,report.reason)
  assert.ok(report.guard.clean)
  assert.equal(report.protectedMoveMm,0)
  const result={bvh,after:pose(next),shapes}
  return {vertices:measure(result,false),centres:measure(result,true)}
}

test('a finely sampled valley survives a change in orientation at unequal mesh resolutions',()=>{
  const {vertices,centres}=valleys([30,75,120,165],1.45,2)
  const report=JSON.stringify({vertices,centres},(_,v)=>typeof v==='number'?+v.toFixed(4):v)
  assert.ok(vertices.every(r=>r.count>=5&&r.retained>=.75&&r.retained<=1.15&&r.meanMm<.4),report)
  assert.ok(centres.every(r=>r.count>=10&&r.retained>=.65&&r.retained<=1.15&&r.meanMm<.48),report)
})

// Optional directional diagnostic. Hold sampling phase and position fixed,
// turn each valley through a half-circle and report every site separately.
if(process.env.HUMANOIT_DENSE_SWEEP==='1')test('valley orientation sweep',t=>{
  const line=rows=>rows.map(r=>r.retained.toFixed(3)).join(' ')
  for(const width of [1.85,1.45])for(let angle=0;angle<180;angle+=15){
    const {vertices,centres}=valleys(Array(4).fill(angle),width)
    t.diagnostic('Width '+width+' angle '+angle+' vertices '+line(vertices)+' centres '+line(centres))
  }
})
