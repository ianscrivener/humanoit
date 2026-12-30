import test from 'node:test'
import assert from 'node:assert/strict'
import {createToeSurfaceContact,webLimit} from '../../src/extremities/toe-contact.js'

// Two welded patches with outward normals facing one another. A smooth
// bump in one wall approaches the middle of a triangle in the other.
function pair(pinned=false){
  const points=[],triangles=[],rays=[]
  for(let d=0;d<2;d++){
    const walls=[[],[]]
    const n=d?4:3
    for(let y=0;y<n;y++)for(let z=0;z<n;z++){
      const k=points.length,i=k/3
      points.push(d?.001:0,.02+(y-(n-1)/2)*.002,(z-(n-1)/2)*.002)
      walls[1-d].push({k,mobility:1})
      if(y*z)triangles.push(...(d?[i,i-1,i-n,i-1,i-1-n,i-n]:[i,i-n,i-1,i-n,i-1-n,i-1]))
    }
    rays.push({walls})
  }
  const rest=Float32Array.from(points)
  const solve=createToeSurfaceContact(triangles,rays,pinned?{4:1}:null)
  return (bump,level=1,ground=false)=>{
    const p=rest.slice()
    p[12]=bump
    if(ground)for(let i=1;i<p.length;i+=3)p[i]-=.02
    const before=p.slice()
    solve(p,level,ground)
    return {p,before}
  }
}

test('a curled fifth toe yields before its own web but an open toe keeps its travel',()=>{
  const limit=webLimit({surface:[{k:0,rayWeight:1},{k:3,rayWeight:.25}]})
  const axis={x:1,y:0,z:0}
  assert.equal(limit([.001,.02,0,0,.02,.004],axis,-.0018),-.0018)
  const travel=limit([.001,.02,0,0,.02,0],axis,-.0018)
  assert.ok(Math.abs(.001+.75*travel-.00046)<1e-10)
})

test('disjoint patches, zero contact and a scrubbed release preserve the input',()=>{
  const solve=pair()
  for(const [bump,level] of [[0,1],[.0011,0]]){
    const {before,p}=solve(bump,level)
    assert.deepEqual(p,before)
  }
  const first=solve(.0011)
  const released=solve(0)
  assert.deepEqual(released.p,released.before)
  assert.deepEqual(solve(.0011),first)
})

test('shallow penetration compresses both walls and redistributes material to free neighbors',()=>{
  const solve=pair(),{before,p}=solve(.0011)
  const half=solve(.0011,.5).p
  assert.ok(p[12]<half[12]&&half[12]<before[12])
  assert.ok(p[12]<.001)
  assert.ok(p[0]>0||p[3]>0||p[9]>0)
  assert.ok(p[42]>before[42]||p[45]>before[45])
  assert.ok(p.every(Number.isFinite))
})

test('fixed nail samples remain colliders and grounded points cannot move',()=>{
  const {before,p}=pair(true)(.0009)
  assert.equal(p[12],before[12])
  assert.ok(p[42]>before[42]||p[45]>before[45])
  const grounded=pair()(.0009,1,true)
  assert.equal(grounded.p[12],grounded.before[12])
})

test('deep pressure refits the triangle contact until the crossing clears',()=>{
  const {p}=pair()(.003,.95)
  // The center faces the shared edge between the two middle triangles.
  assert.ok(p[12]<(p[45]+p[54])*.5)
})

test('plantar load has a stable per-pose pressure map and releases off the floor',async()=>{
  const {createFootRig}=await import('../../src/extremities/foot-rig.js')
  const {toes}=await import('../../src/extremities/controls.js')
  const jointNames=['l','r'].flatMap(side=>['foot','ball',...toes.flatMap(id=>[id+'_01',id+'_02'])].map(id=>id+'_'+side))
  const jointBase=jointNames.flatMap(()=>[0,0,0]),jointRotation=jointNames.flatMap(()=>[0,0,0,1])
  const anchor=[.1,0,.14,-.1,0,.14]
  const data={jointNames,jointBase,jointRotation,anchor,offsets:[0,1,2],weights:[1,1],
    jointIds:['bigtoe_02_l','bigtoe_02_r'].map(id=>jointNames.indexOf(id))}
  const {soleMap}=await import('../../src/epic/soles.js')
  data.soles=soleMap(data)
  const deform=createFootRig(data)
  const frame=()=>({positions:anchor.slice(),joints:jointBase.slice(),rotations:jointRotation})
  const a=deform(frame(),{left:{padCompression:100}})
  const b=deform(frame(),{right:{padCompression:100}})
  assert.deepEqual([...a.footPressure],[1,0])
  assert.deepEqual([...b.footPressure],[0,1])
  deform(a,{padCompression:100},{ground:false})
  assert.equal(a.footPressure,undefined)
})
