import test from 'node:test'
import assert from 'node:assert/strict'
import {editProportions,shapeProportions} from '../../src/epic/proportions.js'
import {activeDetail} from '../../src/epic/breasts.js'
import {project} from '../../src/app/models.js'
import {bundle,normalizeProject,readProject} from '../../src/app/storage.js'
import {rigSignature} from '../../src/rig/schema.js'

// In a relaxed bind, fingertips can hang below the hip pivots. Each test
// landmark is also a skin sample so the two paths must stay coincident.
const points={
  root:[0,0,0],head:[0,1.6,0],upperarm_l:[.18,1.4,0],lowerarm_l:[.33,1.2,0],
  hand_l:[.45,.98,.12],thigh_l:[.10,.90,0],calf_l:[.10,.46,0],foot_l:[.10,.08,0],
  thigh_out_l:[.18,.94,.03],index_03_l:[.5,.88,.2],index_03_r:[-.5,.88,.2],
  tricep_l:[.30,1.3,.04],sternum:[0,1.34,.12]
}
const names=Object.keys(points)
const positions=Float32Array.from(Object.values(points).flat())
const data={jointNames:names,anchor:positions,jointBase:positions.map(x=>x*100),contours:[],triangles:[0,1,2]}
const rest={positions,joints:positions.slice()}
function read(settings,key){
  const {positions,joints}=shapeProportions(data,rest,settings)
  const i=names.indexOf(key)*3
  const value=positions.slice(i,i+3)
  assert.deepEqual(value,joints.slice(i,i+3))
  return value
}

test('hip changes preserve low fingers on both sides while still moving the pelvis',()=>{
  for(const settings of [{hip:10},{pelvisY:30},{seatDepth:15},{seatZ:-20}]){
    for(const name of ['hand_l','index_03_l','index_03_r'])
      assert.deepEqual(read(settings,name),read({},name))
    assert.notDeepEqual(read(settings,'thigh_out_l'),read({},'thigh_out_l'))
  }
})

test('arm controls leave the hip alone and carry the full hand transform through the fingertips',()=>{
  for(const settings of [{upper:15},{arm:12},{shoulder:10},{hand:20}]){
    assert.deepEqual(read(settings,'thigh_out_l'),read({},'thigh_out_l'))
    const target=settings.upper?'tricep_l':'index_03_l'
    assert.notDeepEqual(read(settings,target),read({},target))
  }
  assert.ok(Math.abs(read({hand:20},'index_03_l')[0]-.51)<1e-6)
  assert.ok(Math.abs(read({shoulderY:-30},'index_03_r')[1]-.85)<1e-6)
  assert.ok(Math.abs(read({ribDepth:10},'sternum')[2]-.132)<1e-6)
})

test('new fits keep the independent mapping through a save with Sculpt off',async()=>{
  const state=project('neutral')
  editProportions(state.detail).hip=10
  const saved=await readProject(await bundle(state))
  const detail=activeDetail(saved)
  assert.equal(detail.proportionVersion,2)
  assert.deepEqual(detail.proportions,{hip:10})
  saved.detail.proportionVersion=3
  assert.throws(()=>normalizeProject(saved),/proportion version/)
})

test('an original rig keeps its signature and mapping until explicit conversion',async()=>{
  const state=project('neutral')
  state.detail.proportions={hip:10}
  state.rig={version:1,mode:'joints'}
  state.attachments={rigBody:{id:'a'.repeat(64),bytes:500},rigFace:{id:'b'.repeat(64),bytes:500}}
  state.rig.signature=await rigSignature(state)
  const saved=normalizeProject(state)
  assert.equal(await rigSignature(saved),state.rig.signature)
  assert.equal(saved.detail.proportionVersion,undefined)
  const index=names.indexOf('index_03_l')*3
  const x=detail=>shapeProportions(data,rest,detail.proportions,detail.proportionVersion??1).positions[index]
  assert.ok(Math.abs(x(saved.detail)-.52392578125)<1e-6)
  const editable=structuredClone(saved.detail)
  editProportions(editable).foot=2
  assert.equal(x(editable),x(saved.detail))
  editable.proportionVersion=2
  assert.equal(x(editable),rest.positions[index])
})

test('right-only reach moves low fingertips with their bind joints and participates in rig signatures',async()=>{
  const state=project('neutral')
  state.rig={version:1,mode:'joints'}
  const initial=await rigSignature(state)
  const values=editProportions(state.detail)
  values['right.arm']=12
  assert.deepEqual(read(values,'index_03_r'),read({arm:12},'index_03_r'))
  assert.deepEqual(read(values,'index_03_l'),read({},'index_03_l'))
  assert.deepEqual(read(values,'thigh_out_l'),read({},'thigh_out_l'))
  const longer=await rigSignature(state)
  assert.notEqual(initial,longer)
  values['right.arm']=10
  assert.notEqual(await rigSignature(state),longer)
  state.detail.localContours={'left.forearmLength':8}
  const contour=await rigSignature(state)
  state.detail.localContours={'right.forearmLength':8}
  assert.notEqual(await rigSignature(state),contour)
})
