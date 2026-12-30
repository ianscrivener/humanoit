import test from 'node:test'
import assert from 'node:assert/strict'
import {installFaceControls} from '../../scripts/character-runtime/face-controls.mjs'
import {resolveFaceControls} from '../../src/character/face-controls.js'
import {attachPortrait} from '../../src/character/portrait.js'
import {markerSet,measurements} from '../../src/head/landmarks.js'

// Synthetic surface with two tight folds, five bilateral pairs, two centre
// points and a rig joint that must never be selected by a surface control.
const pairs=[[1,6,1],[2,6,1],[1,6,2],[3,2,0],[4,1,2]]
const points=[...pairs.flatMap(([x,y,z])=>[[x,y,z],[-x,y,z]]),[0,2,6],[0,1,5]]
const identity=points.map((_,i)=>i)
const mirror=i=>i<2*pairs.length?i^1:i
const limits={min:[-1,-1,-1],max:[1,1,1],minRotation:[-5,-5,-5],maxRotation:[5,5,5],minScale:.75,maxScale:1.25}
function surface(order=identity){
  const remap=v=>order.indexOf(v)
  const symmetry={size:order.length,vertex:v=>remap(mirror(order[v]))}
  const native=Float64Array.from(order.flatMap(v=>points[v]))
  const patch=(id,rows,w)=>({id,ids:[0,...rows.map(v=>1+remap(v))],weights:[1,...rows.map(()=>w)]})
  const patches=[patch('nose',identity,.4),patch('jaw_L',[6,8],.6),patch('jaw_R',[7,9],.6)]
  return {native,patches,jointNames:['base'],symmetry}
}

function fixture(){
  const head=surface()
  const portrait={surfaceMirror:1,fit:{gains:points.map(()=>1),transform:[]},
    assetLashes:[],roots:[],rootOffsets:[],layout:{eyeLeft:[],eyeRight:[],teeth:[],toothUV:[],
      strips:[],stripCounts:[],stripTop:[],cardvertex:[],cardfaces:[],carduv:[]},
    markers:[{id:'landmark_01',vertex:0},{id:'landmark_34',vertex:1},{id:'landmark_68',vertex:10}],
    handles:[{id:'jaw_L',vertex:8,limits},{id:'jaw_R',vertex:9,limits},{id:'nose',vertex:11,limits}],
    gauges:[{id:'innerEyes',a:0,b:1},{id:'outerEyes',a:2,b:3},{id:'mouthWidth',a:6,b:7},{id:'lipHeight',a:10,b:11}]}
  attachPortrait(head,{...portrait,symmetry:head.symmetry})
  return {head,assets:new Map([['model.json',Buffer.from(JSON.stringify({portrait}))]])}
}
const read=model=>JSON.parse(model.assets.get('model.json')).portrait

test('fitted face controls reconstruct skin attachments without retaining indexed control tables',()=>{
  const model=fixture(),old=model.head
  assert.deepEqual(installFaceControls(model),{markers:3,handles:3,points:8,targets:9})
  const portrait=read(model)
  for(const key of ['markers','handles','gauges'])assert(!Object.hasOwn(portrait,key))
  for(const target of portrait.faceControls.targets){
    assert.deepEqual(Object.keys(target).sort(),['at','names','region','view'])
    assert.equal(target.at.length,2)
  }
  const next=surface()
  attachPortrait(next,{...portrait,symmetry:next.symmetry})
  for(const key of ['markers','points','patches'])assert.deepEqual(next[key],old[key])
  assert.throws(()=>installFaceControls(model),/fitted portrait/)
})

test('new indexing, anisotropic scale, translations and row order resolve to the same anatomical points',()=>{
  const model=fixture(),order=[5,3,11,0,9,4,7,2,8,6,1,10],head=surface(order)
  installFaceControls(model)
  head.native=head.native.map((v,i)=>v*[3,.25,.5][i%3]+[11,-4,12][i%3])
  for(const p of head.patches){p.ids.reverse();p.weights.reverse()}
  attachPortrait(head,{...read(model),symmetry:head.symmetry})
  for(const key of ['markers','points']){
    for(const [id,v] of Object.entries(model.head[key]))assert.equal(order[head[key][id]],v,id)
  }
  Object.assign(head,{identities:new Map(),strongest:new Uint8Array(points.length)})
  const list=markerSet(head)
  head.identities.set('partial',{id:'partial',markers:[head.markers.landmark_01]})
  assert.equal(list.markers({preset:'partial'})[0].label,'Forehead side · L')
  const state={pins:['landmark_01','landmark_34']}
  assert.ok(list.writeLayout(state,head.markers.landmark_34,false))
  assert.deepEqual(state.pins,[])
  assert.equal(list.markers(state).length,1)
  assert.ok(list.writeLayout(state,head.markers.landmark_34,true))
  assert.equal(list.markers(state).length,3)
  assert.ok(list.writeLayout(state,order.indexOf(4),true))
  assert.equal(list.markers(state).filter(m=>m.custom).length,2)
  assert.equal(list.markers({added:[order.indexOf(4)],symmetry:false}).filter(m=>m.custom).length,1)
  // The named gauge follows its selected vertex even after renumbering.
  head.markers.landmark_07=order.indexOf(3)
  const nose=measurements(head)({positions:head.native}).find(m=>m.id==='noseLength')
  assert.equal(nose.a,order.indexOf(3))
  assert.equal(nose.b,order.indexOf(10))
})

test('migration leaves the old profile intact when a pair is missing or a surface fold is ambiguous',()=>{
  for(const change of [
    h=>{delete h.markers.landmark_34},
    h=>{h.native.copyWithin(6,0,6)}
  ]){
    const m=fixture(),before=m.assets.get('model.json')
    change(m.head)
    assert.throws(()=>installFaceControls(m),/mirrored face controls|unambiguous landmark/)
    assert.equal(m.assets.get('model.json'),before)
  }
})

test('the resolver rejects stale tables, incomplete controls and invalid projections',()=>{
  const m=fixture()
  installFaceControls(m)
  for(const change of [
    p=>{p.markers=[]},
    p=>{p.faceControls.version++},
    p=>{p.faceControls.targets.shift()},
    p=>{p.faceControls.targets[0].region='missing'},
    p=>{p.faceControls.targets[0].view='missing'},
    p=>{p.faceControls.targets[0].at[1]=NaN},
    p=>{p.faceControls.targets[0].at=[12,17]},
    p=>{p.faceControls.targets[0].names[1]=p.faceControls.targets[0].names[0]},
    p=>{p.faceControls.limits.nose.maxScale=Infinity}
  ]){
    const p=read(m)
    change(p)
    assert.throws(()=>resolveFaceControls(m.head,{...p,symmetry:m.head.symmetry}),/face control|landmark placements|handle limits/)
  }
})
