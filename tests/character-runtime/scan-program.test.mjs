import test from 'node:test'
import assert from 'node:assert/strict'
import {installScanProgram,scanSpacing} from '../../scripts/character-runtime/scan-program.mjs'
import {buildScanPasses,sampleTemplate,scanProgram} from '../../src/character/scan-program.js'
import {templateFittingRecord} from '../../src/character/components.js'

test('native OBJ drops and the Conform menu need no legacy samples on a rebuilt profile',()=>{
  assert.equal(templateFittingRecord({scanProgram:1},true),null)
  assert.equal(templateFittingRecord({},true),'samples')
  assert.equal(templateFittingRecord(undefined,true),'samples')
  assert.equal(templateFittingRecord({scanProgram:1},false),'layout-combined')
})

function fixture(scale=1){
  // Three disconnected right triangles model the three resolution bands.
  const base=Float32Array.of(0,145,0, .2,145,0, 0,145.2,0,
    0,0,0, 1,0,0, 0,1,0, 8,3,0, 8.5,3,0, 8,3.5,0)
  const vertexCount=base.length/3,triangles=Uint32Array.from({length:vertexCount},(_,i)=>i)
  const originMesh=base.map(v=>v*scale/100)
  const hand=Float32Array.of(0,0,0,0,0,0,1,1,1),foot=new Float32Array(vertexCount)
  const masks=Uint8Array.from([...hand,...foot],x=>255*x)
  const regions={hand,foot},regionNames=['hand','foot']
  const jointNames=['root','pelvis','spine_01','hand_l','index_01_l','foot_l']
  const jointIds=Uint16Array.of(2,2,2,1,1,1,3,4,4)
  const offsets=Uint32Array.from({length:vertexCount+1},(_,i)=>i)
  const weights=new Float32Array(vertexCount).fill(1)
  const rawNames=Array.from({length:549},(_,i)=>'local_arm_'+i)
  const body={base,triangles,vertexCount,originMesh,masks,regions,regionNames,jointNames,jointIds,weights,offsets,rawNames,
    shapeCount:2,basisOffsets:offsets,basisIds:Uint16Array.of(0,0,0,0,0,0,1,1,1),basis:new Float32Array(3*vertexCount).fill(1)}
  const scan={anchorFit:1,faceVertexCount:3,locations:{version:1},scheduleFit:1,pipelines:{combined:[{}]},maskNames:['old'],controlGroups:{old:[1]}}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify({scan,body:{headCount:3}}))]])
  return {body,assets}
}

const stored=m=>JSON.parse(m.assets.get('model.json')).scan
function installed(scale){
  const m=fixture(scale)
  installScanProgram(m)
  return {...m,scan:scanProgram(stored(m))}
}

test('the fitted scan program discards serialized plans and works without any prior settings',()=>{
  const m=fixture(),bare=fixture(),scan=stored(bare)
  for(const key of ['controlGroups','maskNames','pipelines','scheduleFit'])delete scan[key]
  bare.assets.set('model.json',Buffer.from(JSON.stringify({body:{headCount:3},scan})))
  installScanProgram(m)
  installScanProgram(bare)
  assert.deepEqual(stored(m),stored(bare))
  const spec=stored(m)
  assert.equal(spec.pipelines,undefined)
  assert.equal(spec.maskNames,undefined)
  assert.equal(spec.scheduleFit,undefined)
  assert.equal(spec.controlGroups.old,undefined)
  const {pipelines,maskNames,locations}=scanProgram(spec)
  assert.deepEqual(locations,scan.locations)
  assert.deepEqual(Object.keys(pipelines).sort(),['body','combined','head','head_body'])
  assert.equal(new Set(maskNames).size,6)
  assert.equal(pipelines.body.some(s=>s.kind===1),false)
  assert.ok(pipelines.head.some(s=>s.kind===1))
  for(const steps of Object.values(pipelines))for(const stage of steps){
    if(stage.kind===0)assert.ok(spec.controlGroups[stage.active].length)
    if(stage.kind===0||stage.kind===4)assert.ok(maskNames[stage.mask])
    if(stage.settings)assert.ok(stage.settings.iterations>0)
  }
  assert.throws(()=>installScanProgram(m),/calibrated scan/)
  assert.throws(()=>scanProgram({...spec,pipelines}),/scan program/)
  assert.throws(()=>scanProgram({...spec,program:{...spec.program,version:2}}),/scan program/)
  assert.throws(()=>scanProgram({...spec,controlGroups:{...spec.controlGroups,full:[580]}}),/control group/)
  assert.equal(scanProgram(scan),scan)
})

test('scan correspondence distances follow physical scale while alignment work follows resolution',()=>{
  const m=installed(1),n=installed(2)
  const a=m.scan.pipelines.combined,b=n.scan.pipelines.combined
  assert.deepEqual(a.map(s=>s.settings?.iterations),b.map(s=>s.settings?.iterations))
  for(const [i,s] of a.entries())if(s.settings)
    assert.equal(s.settings.icpTol*2,b[i].settings.icpTol)
  assert.equal(scanSpacing(m.body,3).body,scanSpacing(n.body,3).body/2)
  const p=stored(m)
  assert.throws(()=>scanProgram({...p,program:{...p.program,face:0}}),/scan program/)
  assert.throws(()=>scanSpacing({...m.body,triangles:[-1,0,1]},3),/calibration mesh/)
})

test('masks follow skinning and geometry, keep fingers separate from palms, and can be transferred repeatedly',()=>{
  const {body,scan:{maskNames:names}}=installed()
  const passes=()=>new Float32Array(buildScanPasses(body,3,names).buffer)
  const a=passes(),b=passes()
  const at=(x,key)=>(v)=>x[body.vertexCount*names.indexOf(key)+v]
  assert.deepEqual(a,b)
  assert.notEqual(a.buffer,b.buffer)
  assert.equal(at(a,'wholeSurface')(0),1)
  assert.equal(at(a,'bodySurface')(0),0)
  assert.equal(at(a,'bodySurface')(4),1)
  assert.equal(at(a,'handsAndFeet')(6),1)
  assert.equal(at(a,'digits')(6),0)
  assert.equal(at(a,'digits')(7),1)
  for(let i=0;i<body.vertexCount;i++)assert.equal(at(a,'digits')(i)+at(a,'withoutDigits')(i),1)
  body.jointIds[7]=3
  assert.equal(at(passes(),'digits')(7),0)
  assert.equal(at(a,'digits')(7),1)
  assert.throws(()=>buildScanPasses(body,3,[...names.slice(1),names[2]]),/fields/)
  body.jointIds[1]=300
  assert.throws(passes,/influence/)
})

test('template samples are spatial, deterministic and confined to measurements',()=>{
  const vertexCount=200,base=Float32Array.from({length:3*vertexCount},(_,k)=>k%3===0?k/3:0)
  const b={base,vertexCount},known=Uint8Array.from({length:vertexCount},(_,i)=>+(i%2===1))
  const result=sampleTemplate(b,known)
  assert.deepEqual(sampleTemplate(b,known),result)
  assert.equal(result.reduce((a,x)=>a+x,0),10)
  assert.ok(result.every((v,i)=>!v||known[i]))
  const moved=base.map((x,i)=>i%3===0?x*3+8:x)
  assert.deepEqual(sampleTemplate({base:moved,vertexCount},known),result)
  const sparse=known.map((v,i)=>+(v&&i<15))
  assert.deepEqual(sampleTemplate(b,sparse),sparse)
  assert.throws(()=>sampleTemplate(b,new Uint8Array(vertexCount)),/Too few/)
  assert.throws(()=>sampleTemplate(b,sparse.slice(1)),/sample surface/)
})
