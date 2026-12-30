import assert from 'node:assert/strict'
import test from 'node:test'
import {Matrix4,Vector3} from 'three'
import {applyFaceRelax,createFaceRelax} from '../../src/app/face-relax.js'
import {captureFace,useFace} from '../../src/app/face-recipe.js'
import {project} from '../../src/app/models.js'
import {bundle,checkedRecipe,normalizeProject,readProject} from '../../src/app/storage.js'
import {HEAD,JOINTS} from '../../src/head/archive.js'
import {maxPoints} from '../../src/head/precision.js'
import {frameVertices} from '../../src/epic/head-landmarks.js'
import {checkSmoothing,relaxWeight,smoothingLayer} from '../../src/head/smoothing.js'
import {lipMapHeight,lipMapWidth,packLipMap} from '../../src/lips/map.js'
import {faceDocument,faceJSON,parseFace,readFaceFile} from '../../src/precision/document.js'
import {relaxFixture} from '../fixtures/face-relax.mjs'

test('a dab flattens peaks and valleys in the connected patch and leaves flat skin alone',()=>{
  for(const height of [0,.0008,-.0008]){
    const {ctx,center}=relaxFixture({height}),before=ctx.body.anchor.slice()
    const result=createFaceRelax(ctx,{radius:8}).dab(center)
    if(!height){assert.equal(result,null);continue}
    assert.ok(Math.abs(height*1000+result.offsets[center][2])<Math.abs(height*1000))
    assert.equal(result.count,Object.keys(result.offsets).length)
    const origin=new Vector3().fromArray(before,3*center)
    for(const [id,d] of Object.entries(result.offsets)){
      assert.ok(new Vector3().fromArray(before,3*id).distanceTo(origin)<.008)
      assert.ok(Math.hypot(...d)<=result.peakMm+1e-9)
    }
    assert.deepEqual(ctx.body.anchor,before)
    assert.deepEqual(ctx.s.head,{})
  }
})

test('one hold settles, distinct dabs and batched passes agree, and old snapshots do not drift',()=>{
  const {ctx,center}=relaxFixture(),stroke=createFaceRelax(ctx)
  const first=stroke.dab(center),before=structuredClone(first)
  for(let i=0;i<6;i++)stroke.dab(center)
  const eighth=stroke.dab(center)
  assert.deepEqual(eighth.offsets,createFaceRelax(ctx).dab(center,8).offsets)
  const last=stroke.dab(center,32)
  assert.deepEqual(last.offsets,createFaceRelax(ctx,{mirror:true}).dab(center,32).offsets)
  assert.equal(stroke.dab(center,32),null)
  assert.deepEqual(first,before)
  assert.ok(Math.abs(last.offsets[center][2])>Math.abs(first.offsets[center][2]))
})

test('a very close disconnected sheet cannot pull the fit or receive smoothing',()=>{
  const {ctx,center}=relaxFixture(),{body,model}=ctx
  const {offsets}=createFaceRelax(ctx).dab(center)
  const other=body.anchor.map((x,i)=>i%3===2?x+.0001:x)
  const n=body.anchor.length/3
  body.anchor=model.head.anchor=model.restPositions=new Float32Array([...body.anchor,...other])
  body.triangles=[...body.triangles,...body.triangles.map(i=>i+n)]
  body.head.canDetail=i=>i<2*n
  assert.deepEqual(createFaceRelax(ctx).dab(center).offsets,offsets)
  body.head.mirrorVertex=i=>i+n
  for(let i=0;i<other.length;i+=3){
    body.anchor[3*n+i]+=.055
    if(i===3*center)body.anchor[3*n+i+2]-=.0016
  }
  const both=createFaceRelax(ctx,{mirror:true}).dab(center)
  assert.ok(both.offsets[center][2]<0&&both.offsets[center+n][2]>0)
  assert.deepEqual(both.offsets[center],offsets[center])
})

test('live expression is removed before fitting and a rotated, scaled head gets local millimetres',()=>{
  const {ctx,center}=relaxFixture(),{model,body,s}=ctx
  const transform=new Matrix4().makeRotationY(Math.PI/2).scale(new Vector3(1.25,1.25,1.25))
  model.rest.headProjection=transform.elements
  const rest=new Float64Array(body.anchor.length),a=new Vector3()
  for(let i=0;i<rest.length;i+=3)a.fromArray(body.anchor,i).applyMatrix4(transform).toArray(rest,i)
  model.restPositions=rest.slice()
  const expected=createFaceRelax(ctx).dab(center,3)
  assert.ok(Math.abs(expected.offsets[center][0])<1e-5&&expected.offsets[center][2]<0)
  assert.ok(Math.abs(1.25*Math.hypot(...expected.offsets[center])-expected.peakMm)<1e-6)
  s.head.expression={smile:.5};s.head.rawExpression={jaw:.1}
  model.head.anchor=Float64Array.from(body.anchor)
  model.head.anchor[3*center+2]+=.01
  model.restPositions[3*center]+=.0125
  body.head.apply=({positions},settings)=>{
    assert.equal(positions,body.anchor)
    assert.deepEqual(settings.expression,{})
    assert.deepEqual(settings.rawExpression,{})
    return {head:{anchor:body.anchor}}
  }
  assert.deepEqual(createFaceRelax(ctx).dab(center,3),expected)
  assert.equal(s.head.expression.smile,.5)
})

test('neither skin protection nor pins depend on the posed vertex position',()=>{
  for(const xyz of [[.032,1.608,.1],[.024,1.535,.115],[0,1.536,.092],[.04,1.47,.04],[.015,1.48,.105]])
    assert.equal(relaxWeight(xyz,0),0)
  const a=new Float32Array(3*HEAD)
  for(const id of frameVertices){
    a.set([.045,1.55,.1],3*id)
    assert.equal(relaxWeight(a,id),0)
  }
  const {ctx,center}=relaxFixture()
  ctx.body.head.markers=()=>[{id:'lock',vertex:center}]
  ctx.s.head.pins=['lock']
  assert.equal(createFaceRelax(ctx).canDab(center),false)
  ctx.s.head.pins=[]
  ctx.s.head.precision={points:{[center]:[0,0,0,12]}}
  for(const mode of ['Smooth','Restore']){
    const brush=createFaceRelax(ctx,{mode})
    assert.equal(brush.dab(center),null)
    assert.equal(brush.dab(center+1)?.offsets[center],undefined)
  }
  ctx.s.head.precision.strength=0
  assert.ok(createFaceRelax(ctx).canDab(center))
})

test('native replay inverts the fit and mask once after regional smoothing, with joints unchanged',()=>{
  const {ctx,center}=relaxFixture(),{anchor,triangles}=ctx.body
  const base=new Float32Array(3*HEAD),mask=new Float64Array(HEAD)
  base.set(anchor);mask.fill(.92,0,anchor.length/3)
  const fit=[0,0,2,1,0,2,0,1,-2,0,0,1]
  const solve=smoothingLayer({fit,mask},base,triangles),delta=new Float64Array(3*(HEAD+JOINTS))
  delta[0]=7
  const local={[center]:[.23,.46,-.69]},pins=new Set(),i=3*(JOINTS+center)
  const before=solve(delta,{cheeks:70},pins)
  const after=solve(delta,{cheeks:70},pins,{},local)
  assert.deepEqual(after.slice(0,i),before.slice(0,i))
  assert.deepEqual(after.slice(i+3),before.slice(i+3))
  for(const [c,mm] of [.69,.46,.23].entries())assert.ok(Math.abs((after[i+c]-before[i+c])*18.4-mm)<1e-10)
  assert.deepEqual(solve(delta,{cheeks:70},pins,{},local),after)
  assert.equal(solve(delta,undefined,new Set([center]),{},local),delta)
  assert.equal(delta[0],7)
})

test('edits survive face documents, library swaps and project archives even with a full precision set',async()=>{
  const {ctx,center}=relaxFixture({size:17})
  ctx.s=project('neutral')
  const h=ctx.s.head
  h.precision={version:1,strength:1,points:Object.fromEntries(Array.from({length:maxPoints},(_,i)=>[i,[.2,0,0,12]]))}
  h.smoothing={chin:40,paint:{3:-10}}
  const before=structuredClone(h)
  const stroke=createFaceRelax(ctx).dab(center)
  applyFaceRelax(ctx.s,stroke)
  assert.deepEqual(h.precision,before.precision)
  assert.deepEqual(h.smoothing,before.smoothing)
  const card=checkedRecipe(captureFace(ctx.s))
  const other=project('asian')
  useFace(other,card)
  const doc=faceDocument(h)
  const parsed=parseFace(doc,{...ctx.body.head,neutral(){},hasIdentity:()=>true})
  const copy=await readProject(await bundle(ctx.s))
  for(const head of [copy.head,parsed.head,card.head,other.head]){
    assert.deepEqual(head.localSmoothing,stroke.offsets)
    assert.notEqual(head.localSmoothing,stroke.offsets)
  }
  const restore=createFaceRelax(ctx,{radius:40,strength:100,mode:'Restore'}).dab(center,32)
  applyFaceRelax(ctx.s,restore)
  assert.deepEqual(ctx.s.head,before)
})

test('Face Studio accepts a dense brush with a full lip chart while retaining the ordinary file limit',async()=>{
  const lipMap=packLipMap(new Uint8Array(4*lipMapWidth*lipMapHeight),'generated')
  const localSmoothing=Object.fromEntries(Array.from({length:HEAD},(_,i)=>[i,[.12345,-.00123,-.23456]]))
  const doc=faceDocument({localSmoothing},{lipMap})
  const file=new Blob([faceJSON(doc)])
  assert.ok(file.size>1.2e6)
  const parsed=parseFace(await readFaceFile(file),{neutral(){},hasIdentity:()=>true})
  assert.deepEqual(parsed.head.localSmoothing,localSmoothing)
  assert.equal(parsed.look.lipMap,lipMap)
  const oversized=new Blob([JSON.stringify({...doc,extra:'x'.repeat(520000)})])
  await assert.rejects(readFaceFile(oversized),/too large/)
  await assert.rejects(readFaceFile(new Blob(['x'.repeat(2500000)])),/too large/)
})

test('face export fits the byte budget by removing only whitespace and counts multibyte text',async()=>{
  const doc=faceDocument()
  doc.extra='x'.repeat(1.2e6-new Blob([JSON.stringify({...doc,extra:''})]).size)
  assert.ok(new Blob([JSON.stringify(doc,null,2)]).size>1.2e6)
  const file=new Blob([faceJSON(doc)])
  assert.equal(file.size,1.2e6)
  assert.deepEqual(await readFaceFile(file),doc)
  doc.extra=doc.extra.slice(1)+'é'
  assert.throws(()=>faceJSON(doc),/too large/)
})

test('invalid layers and unsupported states are refused before editing',()=>{
  for(const bad of [null,[],{[HEAD]:[0,0,0]},{'01':[1,0,0]},{1:[1,2]},{1:[0,0,NaN]},{1:[2,2,2]},{1:'oops'}]){
    assert.throws(()=>checkSmoothing(undefined,bad),/smoothing/)
    assert.throws(()=>normalizeProject({engine:'epic',preset:'neutral',head:{localSmoothing:bad}}),/smoothing|Invalid project value/)
  }
  const {ctx,center}=relaxFixture()
  for(const options of [{radius:1},{radius:41},{strength:0},{strength:NaN},{mirror:1},{mode:'Paint'}])
    assert.throws(()=>createFaceRelax(ctx,options),/brush/)
  assert.throws(()=>createFaceRelax(ctx).dab(center,33),/pass/)
  ctx.model.rest.headProjection=new Matrix4().makeScale(0,0,0).elements
  assert.throws(()=>createFaceRelax(ctx),/projection/)
  ctx.s.rig={version:1,mode:'joints'}
  assert.throws(()=>createFaceRelax(ctx),/rig/)
  assert.throws(()=>createFaceRelax({s:{}}),/editable/)
})
