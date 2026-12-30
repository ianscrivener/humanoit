import {test} from 'node:test'
import assert from 'node:assert/strict'
import {footBinding} from '../../scripts/foot-binding.mjs'
import {bindFootAnatomy} from '../../src/extremities/foot-anatomy.js'
import {padStops} from '../../src/extremities/foot-anatomy-spacing.js'
import {footCageMap} from '../../src/extremities/foot-anatomy-map.js'

// Two small asymmetric tetrahedra with an intentional UV seam. The outer
// cage covers three structures and the right side reverses the winding.
function fixture(){
  const position=new Float32Array([0,0,0,30,0,0,0,22,0,0,0,20])
  const tri=new Uint16Array([0,2,1,0,1,3,0,3,2,1,2,3])
  const fit={position,tri,left:{map:[0,2,1,0,3]},right:{map:[0,1,2,0,3]}}
  const anchor=new Float32Array(24)
  for(let k=0;k<12;k++){
    anchor[k]=position[k]*.001+(k%3===0?.15:0)
    anchor[k+12]=k%3===0?-anchor[k]:anchor[k]
  }
  const body={anchor,indices:[0,2,1,4,1,3,0,3,2,1,2,3,5,6,7,9,8,6,5,7,8,6,8,7],
    baseIndex:[0,1,2,3,0,4,5,6,7,4]}
  const pts=position.map((v,i)=>v*.4+[4.5,3.3,3][i%3])
  const parts=['bone','pad','muscle'].map((kind,id)=>({id,kind,pts,faces:tri,name:'Left '+kind,
    joint:0,expand:new Float32Array(12).fill(.5)}))
  const atlas={parts,sha256:'synthetic'}
  const link={gap:new Float32Array(4).fill(3),point:pts,offset:new Float32Array(12),
    weight:Float32Array.from({length:16},(_,i)=>i%5===0?.55:.15),
    index:Uint16Array.from({length:16},(_,i)=>i%4)}
  const links={stencil:4,parts:[link,link,link],anatomy:atlas.sha256}
  return {body,fit,atlas,links,bind:side=>bindFootAnatomy(body,side,fit,atlas,links)}
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' vs '+b)
const length=p=>Math.hypot(p[0]-p[3],p[1]-p[4],p[2]-p[5])

test('rebuilds both UV splits and refuses mismatched topology and tissue data',()=>{
  const {body,fit,links,bind}=fixture()
  assert.deepEqual([...footCageMap(body,fit,'left')],[0,1,2,3])
  assert.deepEqual([...footCageMap(body,fit,'right')],[4,5,6,7])
  fit.left.map[3]=2
  assert.throws(()=>bind('left'),/topology/)
  links.anatomy='stale'
  assert.throws(()=>bind('right'),/different fits/)
})

test('mirrors anatomy and follows translation, support, rigid rotation and direct seeks',()=>{
  const {body,bind}=fixture()
  const left=bind('left'),right=bind('right')
  const original=body.anchor.slice(),frame={positions:original}
  left.update(frame)
  right.update(frame)
  for(const [i,p] of left.parts.entries()){
    const other=right.parts[i]
    assert.equal(other.label,'Right '+p.kind)
    assert.deepEqual([...other.indices.slice(0,3)],[0,1,2])
    assert.ok(p.thickness>0&&p.thickness<10)
    for(let k=0;k<p.positions.length;k++)near(other.positions[k],p.positions[k]*(k%3?1:-1))
  }
  const [bone,pad,muscle]=left.parts
  const neutral=bone.positions.slice()
  const positions=original.map((v,i)=>i%3===0?-original[i+2]:i%3===2?original[i-2]:v+.25)
  const pressure=new Float32Array(8).fill(.7,0,4)
  left.update({positions,footPressure:pressure})
  near(pad.pressure,.7)
  near(muscle.activation,0)
  near(bone.ground*.001,neutral[1]+.25)
  near(bone.positions[0],-neutral[2])
  near(bone.positions[5],neutral[3])
  left.update(frame)
  assert.deepEqual(bone.positions,neutral)
  assert.equal(pad.pressure,0)
  assert.deepEqual(original,body.anchor)
})

test('preserves bone lengths during soft deformation and refits changed rest dimensions',()=>{
  const {body,bind}=fixture(),model=bind('left')
  const [bone,pad,muscle]=model.parts
  model.update({positions:body.anchor})
  const baseline=length(bone.positions)
  const positions=body.anchor.map((v,i)=>i%3===0?v*.8:v)
  model.update({positions})
  near(length(bone.positions),baseline)
  const compressed=length(pad.positions)
  assert.ok(compressed>0&&compressed<baseline*.8)
  assert.ok(muscle.activation>.5)
  model.update({positions,restPositions:positions})
  near(length(bone.positions),baseline*.8)
  near(muscle.activation,0)
  model.update({positions,restPositions:positions},{left:{footFat:100}})
  assert.ok(length(pad.positions)>compressed)
})

test('adjacent pad chambers yield under their own cortical stops after a quarter turn',()=>{
  const parts=[]
  function box(kind,cx,cy,size){
    const pts=[]
    for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1])pts.push(cx+size*x,cy+size*y,4*z)
    parts.push({id:parts.length,kind,pts:Float32Array.from(pts)})
  }
  box('bone',0,9,2)
  box('bone',8,9,2)
  box('pad',0,5,5)
  box('pad',8,5,5)
  const posed=parts.map(({id,pts})=>({id,positions:pts.map((v,i)=>.001*(i%3===0?-pts[i+1]:i%3===1?pts[i-1]:v))}))
  const settle=padStops(parts,posed)
  settle()
  const values=(index,axis)=>posed[index].positions.filter((_,i)=>i%3===axis)
  assert.ok(Math.min(...values(2,0))>Math.max(...values(0,0)))
  assert.ok(Math.min(...values(3,0))>Math.max(...values(1,0)))
  assert.ok(Math.max(...values(2,1))<Math.min(...values(3,1)))
})

test('reusing the same rest buffer after a shape edit updates the bone fit',()=>{
  const {body,bind}=fixture(),model=bind('left')
  const rest=body.anchor.slice(),frame={restPositions:rest,positions:rest}
  model.update(frame)
  const bone=model.parts[0].positions
  const baseline=length(bone)
  for(let i=0;i<rest.length;i+=3)rest[i]*=.7
  model.update(frame)
  near(length(bone),baseline*.7)
})

test('compact study follows both feet exactly without carrying the source mesh or skeleton',()=>{
  const {body,fit,atlas,links,bind}=fixture()
  body.triangles=body.indices.map(i=>body.baseIndex[i])
  Object.assign(fit,{normal:fit.position,toe:new Uint8Array(4)})
  for(const side of ['left','right'])fit[side].joints=[0,0,0,0,0,0,0,0,.11]
  const compact=JSON.parse(JSON.stringify(footBinding(body,fit,atlas,links)))
  assert.deepEqual(Object.keys(compact),['topology','left','right'])
  // The fitted surface regroups the triangles. The binding's corner
  // numbers must still select the same material witnesses on both feet.
  const indices=body.indices.slice(12).concat(body.indices.slice(0,12))
  const fitted={...body,surfaceFlow:2,indices,triangles:indices.map(i=>body.baseIndex[i]),
    chartSource:{indices:body.indices,triangles:body.triangles}}
  for(const side of ['left','right']){
    assert.deepEqual(Object.keys(compact[side]),['map','cover','toeBase','arm'])
    assert.ok(compact[side].cover[0].length>0)
    const a=bind(side),b=bindFootAnatomy(body,side,compact,atlas,links)
    const c=bindFootAnatomy(fitted,side,compact,atlas,links)
    for(const offset of [0,.03]){
      const positions=body.anchor.map((x,i)=>i%3===1?x+offset:x)
      for(const model of [a,b,c])model.update({positions})
      assert.deepEqual(b.parts,a.parts)
      assert.deepEqual(c.parts,a.parts)
    }
  }
  const stale={...fitted,triangles:fitted.triangles.slice().reverse()}
  assert.throws(()=>bindFootAnatomy(stale,'left',compact,atlas,links),/topology/)
  compact.topology++
  assert.throws(()=>bindFootAnatomy(body,'left',compact,atlas,links),/topology/)
})
