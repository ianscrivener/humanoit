import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {createPatch,reconstruct} from '../../src/dynamics/refine.js'
import {normals} from '../../src/math/mesh.js'
import {toes} from '../../src/extremities/controls.js'
import {beds,nailBeds} from '../../src/epic/digits.js'
import {syncToePlates,disposeToePlates} from '../../src/extremities/toe-plates.js'
import {createToeRefinement} from '../../src/extremities/toe-refinement.js'

// Ten independent shallow curved grids. Each triangle also has its own UVs.
function subject(){
  const anchor=[],triangles=[],jointNames=[],jointBase=[],jointRotation=[],offsets=[],jointIds=[],nailMask=[]
  const n=13
  for(const sign of [1,-1])for(const toe of toes){
    const id=jointNames.length
    const [lo,hi,x,r]=beds[toe+'_02']
    const z=.055*id
    jointNames.push(toe+'_02_'+(sign===1?'l':'r'))
    jointBase.push(0,3,z*100)
    jointRotation.push(0,0,0,1)
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const u=(i-6)/4,v=(j-6)/4,index=anchor.length/3
      anchor.push(sign*(lo+(v+1)*(hi-lo)*.5)*.001,.03-sign*.0007*u*u,z+(x*sign+u*r)*.001)
      offsets.push(jointIds.length)
      jointIds.push(id)
      nailMask.push(Math.abs(u)<=1&&Math.abs(v)<=1?1:0)
      if(i&&j)triangles.push(index-n-1,index-n,index,index-n-1,index,index-1)
    }
  }
  const body={nailBeds,engine:'epic',jointNames,jointBase,jointRotation,jointIds,offsets,nailMask,
    triangles:Uint32Array.from(triangles),anchor:Float32Array.from(anchor),
    baseIndex:Uint32Array.from(triangles),indices:Uint32Array.from(triangles,(_,i)=>i)}
  const mesh=new T.Mesh()
  const frame={restPositions:body.anchor,positions:body.anchor.slice(),normals:normals(body.anchor,body.triangles),
    digits:{left:{toePlates:100,bigtoeNailSeat:100},right:{toePlates:100}}}
  const tips=createToeRefinement(body)
  function update(smooth=0,extra={}){
    const look={...extra,footDetail:{left:{tipSmoothness:smooth}}}
    const plates=syncToePlates({body,mesh,m:frame,look})
    return tips.update(frame,look,plates)
  }
  return {body,mesh,frame,update,dispose(){disposeToePlates(mesh);tips.dispose()}}
}

function checkPatch(patch){
  const uv=patch.uvLayout()
  assert.equal(patch.parents.length,2*(patch.count-patch.base))
  assert.equal(uv.index.length,patch.index.length)
  for(let i=0;i<uv.index.length;i++)assert.equal(uv.weld[uv.index[i]],patch.index[i])
  assert.ok(patch.positions.every(Number.isFinite))
  assert.ok(patch.normals.every(Number.isFinite))
}

test('the nail recess follows its plate with or without tip smoothing and resets without touching the source',()=>{
  const {body,frame,update,dispose}=subject()
  const original=frame.positions.slice(),shading=frame.normals.slice()
  for(const smooth of [0,100]){
    const patch=update(smooth)
    checkPatch(patch)
    assert.equal(patch.seated.positions.length,original.length)
    let lowest=0
    for(let i=0;i<body.jointIds.length;i++){
      const delta=patch.seated.positions[i*3+1]-original[i*3+1]
      if(body.jointIds[i]!==0)assert.equal(delta,0)
      else lowest=Math.min(lowest,delta)
    }
    assert.ok(lowest<-.0004)
    const p=patch.positions.slice()
    assert.equal(update(smooth),patch)
    assert.deepEqual(patch.positions,p)
  }
  frame.digits.left.bigtoeNailSeat=0
  assert.equal(update(),null)
  assert.deepEqual(frame.positions,original)
  assert.deepEqual(frame.normals,shading)
  dispose()
})

test('a seated plate layers over existing pressure topology and tracks a rigid pose',()=>{
  const {body,frame,update,dispose}=subject()
  const pressure=createPatch(body,1)(Uint8Array.from(body.jointIds,id=>id===0||id===2?1:0))
  const fill=()=>reconstruct(pressure,frame.positions,frame.normals,new Float32Array(pressure.base))
  fill()
  frame.refinement=pressure
  const original=pressure.positions.slice()
  const seated=update()
  checkPatch(seated)
  assert.deepEqual(pressure.positions,original)
  assert.deepEqual(seated.parents.slice(0,pressure.parents.length),pressure.parents)
  const rotation=new T.Matrix4().makeRotationY(.52)
  const pose=rotation.clone().setPosition(.012,.001,-.017)
  const expected=new T.BufferAttribute(seated.positions.slice(),3).applyMatrix4(pose).array
  new T.BufferAttribute(frame.positions,3).applyMatrix4(pose)
  new T.BufferAttribute(frame.normals,3).applyMatrix4(rotation)
  fill()
  const current=update(100)
  assert.equal(current,seated)
  for(let i=0;i<expected.length;i++)assert.ok(Math.abs(current.positions[i]-expected[i])<2e-5)
  frame.digits.left.toePlates=0
  assert.equal(update(),pressure)
  dispose()
})

test('seating can switch digits and sides, with no stale groove after a reset or coverage',()=>{
  const {body,frame,update,dispose}=subject()
  const before=update()
  frame.digits.left.bigtoeNailSeat=0
  frame.digits.right.indextoeNailSeat=55
  const after=update()
  assert.notEqual(after,before)
  let touched=0
  for(let i=0;i<body.jointIds.length;i++){
    if(body.jointIds[i]===6){
      if(after.positions[3*i+1]!==frame.positions[3*i+1])touched++
      continue
    }
    for(let k=3*i;k<3*i+3;k++){
      assert.equal(after.positions[k],frame.positions[k])
      assert.equal(after.normals[k],frame.normals[k])
    }
  }
  assert.ok(touched>0)
  assert.equal(update(0,{stockings:100}),null)
  assert.deepEqual(update().positions,after.positions)
  dispose()
})

test('warm and fresh nail seats agree after local pad motion and a new outline',()=>{
  const {body,frame,update,mesh,dispose}=subject()
  const retained=update()
  for(const [shift,edge] of [[.000015,0],[.00085,0],[-.00042,.5],[0,0]]){
    frame.digits.left.bigtoeNailEdge=edge
    for(let i=0;i<body.jointIds.length;i++)if(body.jointIds[i]===0)
      frame.positions[3*i]=body.anchor[3*i]+shift*Math.cos(i*.4)
    const current=update()
    assert.equal(current,retained)
    const tips=createToeRefinement(body)
    const fresh=tips.update(frame,{},mesh.getObjectByName('Toe nail plates'))
    assert.deepEqual(current.positions,fresh.positions)
    assert.deepEqual(current.normals,fresh.normals)
    tips.dispose()
  }
  dispose()
})

test('each nail margin trims only the plate and follows the same seated pad',()=>{
  const {frame,mesh,update,dispose}=subject()
  const original=frame.positions.slice(),digits=frame.digits.left
  digits.indextoeNailSeat=25
  const geometry=name=>mesh.getObjectByName(name+' nail').geometry
  function plateBounds(){
    const g=geometry('left indextoe'),box=new T.Box3(),v=new T.Vector3()
    const {start,count}=g.groups[0]
    for(let i=start;i<start+count;i++)
      box.expandByPoint(v.fromBufferAttribute(g.attributes.position,g.index.getX(i)))
    return box
  }
  const initial=update().positions.slice()
  const before=plateBounds()
  const other=geometry('right indextoe').attributes.position.array.slice()
  const neighbor=geometry('left middletoe').attributes.position.array.slice()
  digits.indextoeNailInset=.4
  const current=update()
  checkPatch(current)
  const after=plateBounds()
  assert.ok(Math.abs(after.min.x-before.min.x-.0004)<1e-6)
  assert.ok(Math.abs(before.max.x-after.max.x-.0004)<1e-6)
  assert.equal(after.min.y,before.min.y)
  assert.equal(after.max.y,before.max.y)
  assert.deepEqual(frame.positions,original)
  assert.notDeepEqual(current.positions,initial)
  assert.deepEqual(geometry('right indextoe').attributes.position.array,other)
  assert.deepEqual(geometry('left middletoe').attributes.position.array,neighbor)
  digits.indextoeNailInset=0
  assert.deepEqual(update().positions,initial)
  assert.deepEqual(plateBounds(),before)
  dispose()
})
