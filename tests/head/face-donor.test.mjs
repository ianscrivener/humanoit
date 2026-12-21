import test from 'node:test'
import assert from 'node:assert/strict'
import {createIdentity,shapeDelta} from '../../src/head/identity.js'
import {faceDonor} from '../../src/head/face-donor.js'
import {createRegions,hasRegions} from '../../src/head/regions.js'
import {blendSources,commitBlend,hasBlend,removeBlendStep,setBlendMode,setFaceBlend} from '../../src/head/operations.js'
import {importedNeutral} from '../../src/head/library.js'
import {markerSet} from '../../src/head/landmarks.js'
import {HEAD,JOINTS,LIDS} from '../../src/head/archive.js'
import {createRelief} from '../../src/head/relief.js'
import {bindLidTravel,lidClosure,storeLidTravel} from '../../src/head/precision.js'
import {makeStrokeTool,readStroke} from '../../src/head/strokes.js'
import {encodeMarkers} from '../../src/head/dmt.js'
import {project} from '../../src/app/models.js'
import {bundle,normalizeProject,readProject} from '../../src/app/storage.js'
import {editableFace} from '../../src/epic/package-writer.js'
import {faceDocument,faceJSON,readFaceFile} from '../../src/precision/document.js'

const zero=()=>[0,0,0]
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,x+' vs '+y)

// A tiny patch layout in the solver's normal address space. Only nose and
// chin overlap, at the second sample. No downloaded model is required.
function rig(){
  const names=['nose','chin','neck','cheek_L','cheek_R']
  const patches=Array.from({length:22},(_,index)=>{
    const id=names[index]??'patch'+index
    const ids=(index===0?[0,1]:index===1?[1,2]:[index+1]).map(v=>JOINTS+v)
    const weights=ids.map(v=>v===JOINTS+1?.5:1)
    const limits={min:[-20,-20,-20],max:[20,20,20],minRotation:[-40,-40,-40],maxRotation:[40,40,40],minScale:.5,maxScale:2}
    const pca=ids.flatMap(()=>[0,0,.1])
    const row=new Int32Array(HEAD).fill(-1)
    ids.forEach((i,j)=>row[i-JOINTS]=j)
    return {index,id,modes:1,ids,weights,origin:zero(),limits,pca,quant:[1],row}
  })
  const mean=new Float32Array((JOINTS+LIDS)*3)
  const db={patches,mean,identities:new Map(),byName:Object.fromEntries(patches.map(p=>[p.id,p])),
    markers:{},mirror:[0,2,1,4,3,5],strongest:[0,1,1,2,3,4],native:new Float32Array(18)}
  const listing=markerSet(db)
  db.regions=createRegions(db,db)
  const identity=createIdentity(db,listing,(delta,h)=>{
    if(!h.precision)return {shape:delta}
    const shape=delta.slice()
    shape[JOINTS*3+2]+=h.precision.points[0][2]*.1
    return {shape}
  })
  return {db,listing,identity}
}
function donor(nose={},rest={}){
  const head={preset:'neutral',...rest,transforms:{nose,...rest.transforms}}
  return faceDonor({head,id:'s',name:'Source'},1)
}
const preview=(mode,rows,id='global',overrides={})=>({preset:'neutral',creatorBlend:true,blendMode:mode,blend:{[id]:rows},...overrides})

test('saved faces replace the existing finish once, including self-blends and nested history',()=>{
  const {identity,db}=rig()
  const edited=z=>({preset:'neutral',precision:{version:1,points:{0:[0,0,z,18]}}})
  const tip=h=>shapeDelta(db,identity(h),h)[JOINTS*3+2]*10+h.precision.points[0][2]
  const h={...edited(2),expression:{smile:.5},teeth:{private:true},attachments:{private:true}}
  const before=structuredClone(h)
  const apply=(head,weight)=>setFaceBlend(h,before,'global',[faceDonor({id:'test',name:'Source',head},weight)])
  apply(h,1)
  near(tip(h),2)
  apply(edited(4),1)
  near(tip(h),4)
  apply(edited(4),.5)
  near(tip(h),3)
  assert.doesNotMatch(JSON.stringify(h.blend),/private|expression|teeth|attachments/)
  commitBlend(h,h)
  h.precision.points[0][2]=3
  near(tip(h),4)
  const nested=JSON.parse(JSON.stringify(h))
  const reuse=blendSources(h,'global').map(x=>({...x,weight:1}))
  setFaceBlend(h,structuredClone(h),'global',reuse)
  near(tip(h),4)
  h.blend={}
  removeBlendStep(h,0)
  near(tip(h),3)
  assert.equal(h.blendFinishes,undefined)
  setFaceBlend(h,structuredClone(h),'global',[faceDonor({id:'a',name:'Nested',head:nested},1)])
  near(tip(h),4)
  near(tip(before),2)
})

test('invalid finish references and offsets fail while opening active and applied blends',()=>{
  const s=project('neutral'),h=s.head
  h.localSmoothing={0:[.01,0,0]}
  setFaceBlend(h,structuredClone(h),'global',[donor()])
  for(const sealed of [false,true]){
    if(sealed)commitBlend(h,h)
    for(const value of [null,{},[],[null],[{localSmoothing:{0:[100,200,300]}}]]){
      assert.throws(()=>normalizeProject({...s,head:{...h,blendFinishes:value}}),/snapshot|smoothing/)
    }
  }
})

test('three sources and repeated Apply share a dense smoothing snapshot across archives',async()=>{
  const s=project('neutral'),h=s.head
  h.localSmoothing=Object.fromEntries(Array.from({length:8000},(_,i)=>[i,[.03257,-.00123,.00477]]))
  const items=['a','b','c'].map(id=>faceDonor({id,name:id,head:{preset:'neutral'}},.25))
  for(let i=0;i<7;i++){
    setFaceBlend(h,structuredClone(h),'global',items)
    commitBlend(h,h)
  }
  const projectCopy=await readProject(await bundle(s))
  delete h.localSmoothing
  const faceCopy=await readFaceFile(new Blob([faceJSON(faceDocument(h))]))
  for(const copy of [faceCopy.head,projectCopy.head]){
    assert.equal(copy.blendFinishes.length,1)
    assert.equal(Object.keys(copy.blendFinishes[0].localSmoothing).length,8000)
    assert.ok(copy.appliedBlends.every(step=>step.blend.global.every(x=>x.receiver===0)))
    while(copy.appliedBlends)removeBlendStep(copy,0)
    assert.equal(copy.blendFinishes,undefined)
  }
})

test('face downloads reject oversized distinct finishes before writing, and undo restores export',async()=>{
  const s=project('neutral'),h=s.head
  h.localSmoothing=Object.fromEntries(Array.from({length:8000},(_,i)=>[i,[.03257,-.00123,.00477]]))
  for(let i=0;i<5;i++){
    h.localSmoothing[i][0]+=.001
    setFaceBlend(h,structuredClone(h),'global',[donor()])
    commitBlend(h,h)
  }
  const before=structuredClone(h),tooLarge=/too large.*blend/i
  await assert.rejects(readFaceFile(new Blob([JSON.stringify(faceDocument(h))])),/too large/)
  assert.throws(()=>faceJSON(faceDocument(h)),tooLarge)
  await assert.rejects(editableFace({s}),tooLarge)
  assert.deepEqual(h,before)
  removeBlendStep(h,4)
  const {bytes}=await editableFace({s})
  const copy=await readFaceFile(new Blob([bytes]))
  assert.deepEqual(copy.head.blendFinishes,h.blendFinishes)
})

test('eye volume blends replace existing blink travel and obey separate side and strength',()=>{
  const db={raw:['eyeBlinkL','eyeBlinkR'],byName:{eye_L:{index:0},eye_R:{index:1}}}
  const anchor=new Float32Array(HEAD*3)
  anchor[0]=.03;anchor[3]=-.03
  const close=lidClosure(db,anchor),patches=[{},{}],j=3*JOINTS
  function fit(travel){
    const shape=new Float32Array((HEAD+JOINTS)*3),rest=shape.slice()
    rest[j+1]=rest[j+4]=travel
    return {shape,eyes:{open:shape,rest,mobile:[[j,0],[j+3,1]]}}
  }
  const target=fit(-.15),receiver=fit(-.05)
  storeLidTravel(db,anchor,close,patches,target,receiver)
  const state=patches.map((patch,i)=>({details:[{patch,amount:i?.5:1}]}))
  bindLidTravel(db,receiver.eyes,state,{})
  const blink=raw=>close(receiver.shape,receiver.shape,raw,receiver.eyes)
  near(blink([1,0])[j+1],-.15)
  near(blink([1,0])[j+4],0)
  near(blink([.5,1])[j+1],-.075)
  near(blink([.5,1])[j+4],-.1)
  assert.equal(blink([0,0]),receiver.shape)
})

test('placement and volume isolate translation, rotation, uniform size, sculpt and precision',()=>{
  const {identity,db}=rig()
  const move=donor({translation:[0,5,0],rotation:[15,0,0]})
  const size=donor({scale:1.2},{strokes:{a:{vector:[0,0,1],regions:[[0,2]]}},precision:{points:{0:[0,0,1,5]}}})
  const placement=identity(preview('placement',[move,size].map(s=>({...s,weight:.5}))))[0]
  near(placement.translation[1],2.5)
  near(placement.rotation[0],7.5)
  near(placement.scale,1)
  near(placement.weights[0],0)
  assert.equal(placement.details.length,0)
  const s=preview('volume',[size])
  const state=identity(s)
  near(state[0].scale,1.2)
  near(state[0].weights[0],2)
  near(shapeDelta(db,state,s)[JOINTS*3+2],.34)
  near(shapeDelta(db,state,{...s,detailScale:0})[JOINTS*3+2],.24)
  const separate=identity(preview('separate',[{...move,volumeWeight:0},{...size,weight:0,volumeWeight:.5}]))
  near(separate[0].translation[1],5)
  near(separate[0].rotation[0],15)
  near(separate[0].scale,1.1)
  near(separate[0].weights[0],1)
  const keep=identity(preview('volume',[move]))[0]
  near(keep.translation[1],0)
  near(keep.rotation[0],0)
  near(identity(preview('placement',[size]))[0].scale,1)
})

test('local placement follows neighbours, mirrored and unilateral edits work, whole head keeps its neck',()=>{
  const {identity}=rig()
  const src=donor({translation:[0,7,0]},{transforms:{chin:{translation:[0,3,0]},neck:{translation:[0,9,0]},cheek_L:{translation:[4,0,0]}}})
  const target={transforms:{chin:{translation:[0,2,0]},neck:{translation:[0,1,0]}}}
  const local=identity(preview('placement',[src],'nose',target))
  near(local[0].translation[1],6)
  near(local[1].translation[1],2)
  const global=identity(preview('both',[src],'global',target))
  near(global[0].translation[1],7)
  near(global[2].translation[1],1)
  for(const symmetry of [true,false]){
    const cheeks=identity(preview('placement',[src],'cheek_L',{symmetry}))
    near(cheeks[3].translation[0],4)
    near(cheeks[4].translation[0],symmetry?-4:0)
  }
})

test('independent volume can be the sole influence, history and repeated previews restore the exact start',()=>{
  const {identity,db}=rig()
  const h={preset:'neutral',blend:{}}
  setBlendMode(h,'nose','separate')
  const before=structuredClone(h)
  const source={...donor({scale:1.2}),weight:0}
  for(const volumeWeight of [.4,.7,.4]){
    setFaceBlend(h,before,'nose',[{...source,volumeWeight}],{restart:true})
    near(identity(h)[0].scale,1+.2*volumeWeight)
    assert.ok(hasBlend(h)&&hasRegions(h))
  }
  setFaceBlend(h,before,'nose',[{...source,volumeWeight:0}],{restart:true})
  assert.deepEqual(h,before)
  setFaceBlend(h,before,'nose',[{...source,volumeWeight:1}])
  commitBlend(h,h)
  assert.equal(blendSources(h,'nose')[0].volumeWeight,0)
  near(identity(JSON.parse(JSON.stringify(h)))[0].scale,1.2)
  removeBlendStep(h,0)
  near(identity(h)[0].scale,1)
  db.identities.set('dna:synthetic',{imported:{}})
  assert.ok(importedNeutral(db,{preset:'dna:synthetic',blend:{nose:[source]}}).clean)
})

test('stored sources omit presentation and private references, flatten nested blends and survive deletion',()=>{
  const {identity}=rig()
  const child=donor({translation:[0,7,0]})
  const h=preview('both',[child])
  commitBlend(h,h)
  h.expression={smile:.6};h.hfVariant=3;h.teeth={overbite:.5}
  h.partOffsets='private';h.attachments={image:'private'}
  const src=faceDonor({id:'m',name:'Second',head:h,look:{image:'private'},thumb:'private'},1)
  h.appliedBlends=[]
  child.recipe[0].transforms.nose.translation[1]=12
  assert.equal(src.recipe.length,2)
  assert.doesNotMatch(JSON.stringify(src),/private|hfVariant|expression|teeth|attachments/)
  const restored=JSON.parse(JSON.stringify(preview('both',[src])))
  near(identity(restored)[0].translation[1],7)
  src.recipe[1].appliedBlends[0].blend.global[0].sourceIndex=1
  assert.throws(()=>identity(preview('both',[src])),/donor reference/)
  assert.throws(()=>faceDonor({head:{preset:'dna:external'}}),/external attachments/)
  assert.throws(()=>faceDonor({head:preview('both',[{preset:'dna:external',weight:1}])}),/external attachments/)
  const repeated=faceDonor({name:'Repeat',id:'r',head:preview('both',[child,child])})
  assert.equal(repeated.recipe.length,2)
})

test('paired landmark layout rejects duplicates, removes both pins and constrains the centreline',()=>{
  const {db,listing,identity}=rig()
  const h={symmetry:true,added:[],removed:[],pins:[],strokes:{}}
  assert.ok(listing.writeLayout(h,1,true))
  assert.equal(listing.writeLayout(h,2,true),false)
  assert.ok(listing.writeLayout(h,0,true))
  const marks=listing.markers(h)
  assert.equal(marks.length,3)
  assert.equal(encodeMarkers(marks).length,6)
  const [first,second,center]=marks
  const apply=makeStrokeTool(db,listing,identity)
  db.dmt={forward:()=>{}}
  const before=structuredClone(h)
  apply(h,before,first,[1,2,3])
  assert.deepEqual(readStroke(h,second.id),[-1,2,3])
  apply(h,before,first,zero())
  assert.deepEqual(h,before)
  apply(h,before,center,[7,1,2])
  assert.deepEqual(readStroke(h,center.id),[0,1,2])
  h.symmetry=false
  apply(h,structuredClone(h),first,[1,2,3])
  assert.deepEqual(readStroke(h,second.id),zero())
  h.pins=[first.id,second.id,center.id]
  assert.ok(listing.writeLayout(h,2,false))
  assert.deepEqual(h.pins,[center.id])
  assert.deepEqual(listing.markers(h).map(m=>m.vertex),[0])
})

test('shallow relief removes common displacement and caps local detail without altering the fit',()=>{
  const {db}=rig(),offset=3*JOINTS
  const source=new Float32Array(db.mean.length)
  source[offset+2]=.9
  const row=new Uint32Array(HEAD+1).fill(4)
  row.set([0,1,3])
  const settings={hfFine:true,hfVariant:1,hfIterations:0}
  assert.equal(createRelief(db)(source,settings),source)
  Object.assign(db,{reliefIds:[0,1,2],reliefRow:row,reliefIndex:[1,0,2,1],reliefMask:[1,1,1],reliefCount:2,
    reliefModel:{evaluate:id=>Float32Array.from([1,0,0,1,0,id,1,0,0])}})
  assert.equal(createRelief({...db,reliefModel:{evaluate:()=>null}})(source,settings),source)
  const relief=createRelief(db)
  assert.deepEqual(relief(source,settings),source)
  const choice={...settings,hfVariant:2}
  const fine=relief(source,choice)
  near(fine[offset+5],.035)
  near(fine[offset+2],.865)
  near(relief(source,{...choice,hfStrength:.5})[offset+5],.0175)
  near(relief(source,{...choice,hfRegions:{nose:0}})[offset+2],.9)
  near(relief(source,{...choice,hfFine:false})[offset+5],1)
  assert.equal(relief(source,{...choice,hfStrength:0}),source)
  assert.equal(relief(source,{...choice,hfVariant:0}),source)
  assert.deepEqual(relief(source,choice),fine)
  near(source[offset+2],.9)
})
