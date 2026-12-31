import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {dressForm} from '../../scripts/clothing-cards/form.mjs'
import {headFrame} from '../../src/head/projection.js'
import {nightPresets} from '../../src/content/night.js'
import {garmentSupport,supportedGarments} from '../../src/clothing/support.js'

// The card studio needs no character or textile package.
registerHooks({load(url,context,next){
  if(url.endsWith('/src/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default {textiles:[]}'}
  return next(url,context)
}})
const {garmentContacts}=await import('../../src/clothing/contact.js')
const {createGarment}=await import('../../src/clothing/wardrobe.js')
const {cutPanels}=await import('../../src/clothing/stretch-fit.js')
const {addGarmentPreset}=await import('../../src/clothing/atelier.js')
const piece=id=>addGarmentPreset({look:{}},id)

function reordered({body,frame}){
  const count=frame.positions.length/3,joints=body.jointNames.length
  const [[,end]]=body.headRanges
  // Reverse both arrays, then exchange the crown with a torso point.
  // Neither range alone now contains both the crown and the hat band.
  const vertex=i=>count-1-(i===0?end+1:i===end+1?0:i)
  const joint=i=>joints-1-i
  function reorder(array,width,index){
    const out=array.slice()
    for(let i=0;i<array.length/width;i++)out.set(array.subarray(i*width,(i+1)*width),index(i)*width)
    return out
  }
  function remap(points){
    return Object.fromEntries(Object.entries(points).map(([k,v])=>[k,typeof v==='number'?vertex(v):remap(v)]))
  }
  const {samples,cm}=frame.tapes.waist
  const waist={cm,samples:samples.map(([a,b,c,...weights])=>[vertex(a),vertex(b),vertex(c),...weights])}
  return {
    body:{jointNames:body.jointNames.toReversed(),triangles:body.triangles.map(vertex),
      landmarks:remap(body.landmarks),headRanges:[[vertex(0),vertex(0)+1],[vertex(end-1),vertex(1)+1]]},
    frame:{stature:frame.stature,tapes:{waist},positions:reorder(frame.positions,3,vertex),
      joints:reorder(frame.joints,3,joint),rotations:reorder(frame.rotations,4,joint)}
  }
}

test('a head frame requires the supplied landmarks',()=>{
  const {body,frame}=dressForm()
  const {positions}=frame
  assert.throws(()=>headFrame(positions),/landmarks/)
  assert.throws(()=>headFrame(positions,{...body.landmarks,chin:undefined}),/landmarks/)
  const other=reordered({body,frame})
  assert.deepEqual(headFrame(other.frame.positions,other.body.landmarks),headFrame(positions,body.landmarks))
})

test('the same 29 cuts fit reversed vertices and joints and a split head',()=>{
  const form=dressForm(),other=reordered(form)
  const ids=['sandTop','sandShorts',...nightPresets.map(p=>p.id)]
  assert.equal(ids.length,29)
  for(const id of ids){
    const item=piece(id)
    const a=cutPanels(form.body,form.frame,item),b=cutPanels(other.body,other.frame,item)
    for(const key of ['positions','indices','uv','occlusion']){
      if(a[key])assert.ok(Buffer.from(a[key].buffer).equals(Buffer.from(b[key].buffer)),id+' '+key)
    }
    assert.deepEqual(a.groups,b.groups,id)
    assert.deepEqual(a.regions,b.regions,id)
  }
})

test('a skirt with a partial tape cannot press on the wearer',()=>{
  const {frame}=dressForm()
  const wardrobe={items:[createGarment('skirt')]}
  assert.equal(garmentContacts(wardrobe,frame).length,1)
  delete frame.tapes.waist.cm
  assert.deepEqual(garmentContacts(wardrobe,frame),[])
})

test('a garment with its own skin names the joint a character lacks and leaves the others on',()=>{
  const {body,frame}=dressForm()
  const zeros=Buffer.alloc(6).toString('base64'),ones=Buffer.alloc(6,255).toString('base64')
  const item=createGarment('projectGarment',{geometry:{version:3,
    parts:[{region:'cloth',positions:[0,900,120,100,900,120,0,1000,120],indices:[0,1,2]}],
    skin:{version:1,joints:['missing_joint'],bindJoints:[0,.9,0],influences:1,indices:zeros,weights:ones}}})
  const ctx={runtime:{root:body},model:frame,s:{wardrobe:{items:[item,piece('boots')]}}}
  const support=garmentSupport(body,frame,item)
  assert.equal(support.status,'unsupported')
  assert.match(support.reason,/no missing_joint joint/)
  assert.deepEqual(supportedGarments(ctx).map(i=>i.type),['boots'])
  assert.equal(garmentSupport({...body,jointNames:[...body.jointNames,'missing_joint']},frame,item).status,'available')
})

test('missing measurements exclude only the affected layers without editing the outfit',()=>{
  const {body,frame}=dressForm()
  const items=['plaidDress','glasses','beanie','boots','choker'].map(piece)
  const saved=structuredClone(items)
  const ctx={runtime:{root:body},model:frame,s:{wardrobe:{items}}}
  const worn=()=>supportedGarments(ctx).map(i=>i.type)
  assert.equal(garmentSupport(null,frame,items[0]).status,'requires-package')
  assert.equal(garmentSupport(body,frame,items[0],'other').status,'incompatible')
  assert.match(garmentSupport(body,frame,{type:'trousers'}).reason,/hip/)
  const {tapes}=frame
  delete frame.tapes
  assert.deepEqual(worn(),['glasses','beanie','boots','choker'])
  assert.throws(()=>cutPanels(body,frame,items[0]),/waist tape/)
  for(const item of items.slice(1))cutPanels(body,frame,item)
  frame.tapes={waist:{samples:[],cm:70}}
  assert.deepEqual(worn(),['glasses','beanie','boots','choker'])
  for(const item of items.slice(1))cutPanels(body,frame,item)
  frame.tapes=tapes
  delete body.landmarks.left.hinge
  assert.deepEqual(worn(),['plaidDress','beanie','boots','choker'])
  assert.throws(()=>cutPanels(body,frame,items[1]),/hinge/)
  delete body.headRanges
  assert.throws(()=>cutPanels(body,frame,items[2]),/head vertex ranges/)
  delete body.landmarks
  assert.deepEqual(worn(),['plaidDress','boots','choker'])
  assert.throws(()=>cutPanels(body,frame,items[2]),/head landmarks/)
  assert.deepEqual(items,saved)
})
