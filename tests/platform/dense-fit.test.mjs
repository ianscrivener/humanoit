import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD} from '../../src/head/archive.js'
import {decodeWrap,encodeWrap} from '../../src/head/wrap.js'
import {limitBends} from '../../src/precision/solve/dense-bend.js'
import {fitDense} from '../../src/precision/solve/dense-fit.js'
import {denseMask} from '../../src/precision/solve/dense-mask.js'
import {vertexNormals} from '../../src/precision/solve/wrap-target.js'
import {fixture,mesh} from '../fixtures/dense-head.mjs'

const {data,rig,pose}=fixture(),head={preset:'neutral'}
const p=Float32Array.from(data.anchor,(v,j)=>1000*v-[0,1602,55][j%3]),t=data.triangles,n=vertexNormals(p,t)
const cheek=(x,y)=>{
  let best=Infinity,id
  for(let i=0;i<HEAD;i++){
    const j=3*i,d=Math.hypot(p[j]-x,p[j+1]-y)
    if(d<best&&p[j+2]>40){best=d;id=i}
  }
  return id
}
const a=cheek(36,-32),b=cheek(-36,-32),pin=cheek(24,-32),lock=cheek(34,-22)
const distance=(from,to,i)=>{
  const j=3*i
  return 1000*Math.hypot(from[j]-to[j],from[j+1]-to[j+1],from[j+2]-to[j+2])
}
const field=()=>new Float32Array(3*HEAD)
const solve=opts=>fitDense({data,rig,pose,head,...opts})

test('XYZ is registered travel through a scaled, rotated wearer, on top of the current layer and controls',()=>{
  const old=field(),aim={left:[1.25,-1.5],right:[-2,.8]}
  old[3*b]=.017;old[3*a]=.211;old[3*pin+1]=-.011
  const base={...head,wrap:encodeWrap(old,aim,1),expression:{blink:.5},rawExpression:{smile:.4},
    anatomy:{left:{jawSet:3}},values:{noseWidth:5},precision:{points:{[pin]:[0,0,0,5]}}}
  const saved=structuredClone(base)
  const wearer=h=>{
    const r=pose(h),ref=data.anchor
    for(let j=0;j<r.length;j+=3){
      const x=r[j]-ref[j],y=r[j+1]-ref[j+1],z=r[j+2]-ref[j+2]
      r[j]=ref[j]+1.3*z;r[j+1]=ref[j+1]+.8*y;r[j+2]=ref[j+2]-1.1*x
    }
    return r
  }
  const input=field().map((_,j)=>[.24,-.15,.42][j%3])
  const stroke={start:'empty',strokes:[{vertex:a,radiusMm:25,strength:.8},{vertex:b,radiusMm:8},{vertex:b,radiusMm:8,strength:-1}]}
  const options={...stroke,pins:[lock],strength:.7,offsetsMm:input,head:base,pose:wearer}
  const {head:next,report}=solve(options)
  assert.equal(report.applied,true,report.reason)
  assert.ok(report.matched>100&&report.after.maxMm<.0015)
  assert.equal(report.protectedMoveMm,0)
  assert.deepEqual(base,saved)
  assert.deepEqual(next,{...base,wrap:next.wrap})
  assert.deepEqual(next.wrap.aim,aim)
  assert.equal(next.wrap.version,1)
  const before=wearer(base),after=wearer(next),decoded=decodeWrap(next.wrap)
  const mask=denseMask({data,rig,head:base,positions:before,...stroke,pins:[pin,lock]})
  for(const i of [pin,lock,b])assert.equal(mask[i],0)
  assert.ok(mask[a]>.7)
  for(let i=0;i<HEAD;i++)for(let k=0;k<3;k++){
    const j=3*i+k,target=input[j]*mask[i]*options.strength
    if(!mask[i])assert.equal(decoded[j],old[j])
    assert.ok(Math.abs(1000*(after[j]-before[j])-target)<.001,'offset '+j)
  }
  assert.deepEqual(solve(options).head,next)
})

test('scan follows different left and right shapes, rejects a spike and leaves a painted-out patch fixed',()=>{
  const spike=cheek(42,-25),q=p.slice()
  for(let i=0;i<HEAD;i++){
    const j=3*i
    const height=i===spike?3.3:(p[j]>0 ? .76 : -.42)
    for(let k=0;k<3;k++)q[j+k]+=height*n[j+k]
  }
  const weights=new Float32Array(HEAD).fill(1)
  weights[lock]=0
  const result=solve({bvh:new MeshBVH(mesh(q,t.slice())),weights})
  const {report}=result
  assert.equal(report.applied,true,report.reason)
  assert.ok(report.matched>3500)
  assert.equal(Object.values(report.regions).reduce((s,r)=>s+r.matched,0),report.matched)
  assert.equal(report.matched+Object.values(report.rejected).reduce((s,x)=>s+x,0),report.eligible)
  assert.ok(report.after.meanMm<.3*report.before.meanMm)
  assert.equal(report.guard.clean,true)
  const after=pose(result.head)
  for(const [i,height] of [[a,.76],[b,-.42]]){
    const j=3*i
    const along=n.slice(j,j+3).reduce((s,u,k)=>s+1000*u*(after[j+k]-data.anchor[j+k]),0)
    assert.ok(Math.abs(along-height)<.015,'normal step '+along)
  }
  for(const i of [lock,spike])assert.equal(distance(after,data.anchor,i),0)
})

test('a second surface in the ray path is ambiguous even when very close to the head',()=>{
  const q=new Float32Array(2*p.length),triangles=new Uint32Array(2*t.length)
  q.set(p.map((x,i)=>x+.1*n[i]))
  q.set(p.map((x,i)=>x+1.1*n[i]),p.length)
  triangles.set(t);triangles.set(t.map(i=>i+HEAD),t.length)
  const result=solve({bvh:new MeshBVH(mesh(q,triangles)),start:'empty',strokes:[{vertex:a,radiusMm:18}]})
  assert.equal(result.head,head)
  assert.equal(result.report.applied,false)
  assert.ok(result.report.rejected.occluded>50)
})

test('failure in a non-neutral pose rejects an explicit field without altering any controls',()=>{
  const input=field().fill(.12),posed=h=>{
    const result=pose(h)
    if(h.wrap&&h.expression?.jawOpen===1)result.set(result.slice(3*(a+1),3*(a+2)),3*a)
    return result
  }
  const result=solve({pose:Object.assign(h=>pose(h),{posed}),offsetsMm:input})
  assert.equal(result.head,head)
  assert.equal(result.report.applied,false)
  assert.equal(result.report.guard.clean,false)
  assert.equal(result.report.guard.expression.jawOpen,1)
})

test('bad dimensions, non-finite input, bad ranges, mixed sources and empty gestures never change the head',()=>{
  for(const offsetsMm of [[1,2,3],field().fill(NaN,0,1),field().fill(3,0,3)])
    assert.throws(()=>solve({offsetsMm}),/XYZ|offset/)
  for(const options of [{},{bvh:{},offsetsMm:field()},{offsetsMm:field(),strength:-1},{offsetsMm:field(),maxDistanceMm:9}])
    assert.throws(()=>solve(options),/either|strength|distance/)
  assert.equal(solve({offsetsMm:field()}).head,head)
  assert.equal(solve({offsetsMm:field().fill(.4),strength:0}).head,head)
})

test('new creases are softened locally while a planar tilt and a locked patch stay exact',()=>{
  const width=21,count=width**2,positions=new Float64Array(3*count),direction=positions.slice()
  const tilt=positions.slice(),triangles=[],mask=new Float32Array(count).fill(1)
  for(let i=0;i<count;i++){
    const x=i%width,y=Math.floor(i/width)
    positions.set([x,y,0],3*i)
    direction[3*i+2]=1;tilt[3*i+2]=.2+.02*x
    if(x&&y)triangles.push(i-width-1,i-width,i,i-width-1,i,i-1)
  }
  const centre=(count-1)/2,lock=centre+1
  const scan={direction,ids:Array.from(mask.keys())},parts={outer:triangles}
  const same=tilt.slice()
  limitBends(positions,parts,scan,same,mask,1,4)
  assert.deepEqual(same,tilt)
  const peak=new Float64Array(tilt.length)
  mask[lock]=0;peak[3*centre+2]=.46
  limitBends(positions,parts,scan,peak,mask,1,4)
  assert.equal(peak[3*lock+2],0)
  assert.equal(peak[2],0)
  // Measure the angle itself, independent of how much neighbouring skin
  // rose to soften the peak. The initial kink here exceeded 40 degrees.
  const final=positions.map((v,i)=>v+peak[i]),edges=new Map()
  const point=i=>new Vector3().fromArray(final,3*i)
  let worst=0
  for(let f=0;f<triangles.length;f+=3){
    const ids=triangles.slice(f,f+3),[a,b,c]=ids.map(point)
    const normal=b.sub(a).cross(c.sub(a)).normalize()
    for(let j=0;j<3;j++){
      const x=ids[j],y=ids[(j+1)%3],other=edges.get(y*count+x)
      if(other)worst=Math.max(worst,normal.angleTo(other))
      edges.set(x*count+y,normal)
    }
  }
  assert.ok(worst<.17,'excess bend '+worst)
})

test('a scan restores a fragile jaw patch without losing the opposite cheek',()=>{
  const posed=h=>{
    const q=pose(h)
    if(h.expression?.jawOpen===1&&distance(q,data.anchor,a)>.02)
      q.set(q.slice(3*(a+1),3*(a+2)),3*a)
    return q
  }
  const surface=mesh(p.map((v,j)=>v+.55*n[j]),t.slice())
  const {head:next,report}=solve({pose:Object.assign(h=>pose(h),{posed}),bvh:new MeshBVH(surface)})
  assert.equal(report.applied,true,report.reason)
  assert.ok(report.guard.restorations>0)
  const q=pose(next)
  assert.equal(distance(q,data.anchor,a),0)
  assert.ok(distance(q,data.anchor,b)>.5)
})
