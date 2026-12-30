import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolveAsset} from '../../services/epic-paths.mjs'
import {rig} from '../../scripts/qa/shape.mjs'
import {fittedHead} from '../../src/head/performance.js'
import {writeDNA} from '../../src/epic/package-writer.js'
import {faceSettings} from '../../src/app/models.js'
import {importFaceDNA,exportFaceDNA} from '../../src/dna/face.js'
import {importBodyDNA,sniffDNA} from '../../src/dna/index.js'
import {directory,descriptor,equalBytes} from '../../src/dna/format.js'

const b=await rig()
const model=await b.enableHead({bytes:readFileSync(resolveAsset('public/head/model-v1.bin'))})
const head={...faceSettings('kai'),values:{eyeTilt:12,chinWidth:14},teeth:{spacing:.3,variant:2,variation:.6},
  lashes:'ShortThin',expression:{smile:.42},rawExpression:{browDownL:.35},
  edits:{landmark_02:[.5,.6,1.1]},pins:['landmark_01'],added:[21734],removed:['landmark_03'],
  transforms:{cheek_L:{translation:[.36,.2,.11],rotation:[1,.8,1.2],scale:1.03}},
  blend:{nose:[{preset:'ari',weight:.24}]},
  precision:{version:1,strength:.8,points:{2935:[1,-1,.5,22],2910:[0,0,0,17]}},
  hfVariant:23,hfStrength:.7,hfIterations:5,hfRegions:{jaw_L:.48,cheek_R:.7}}
const file=await exportFaceDNA(b,{name:'Studio 03',head})
const layer=(bytes,k)=>directory(bytes).layers.get(k).payload

test('face DNA carries every neutral surface and all eight LODs',async()=>{
  const desc=descriptor(layer(file,'desc'),8)
  assert.equal(desc.lods,8)
  assert.equal(await sniffDNA(file),'face')
  const doc=await importFaceDNA(b,new File([file],'Face.dna'))
  assert.equal(doc.name,'Studio 03')
  assert.equal(doc.info.joints,870)
  assert.equal(doc.info.meshes,50)
  assert.equal(doc.info.rawControls,263)
  assert.deepEqual(Array.from({length:8},(_,i)=>doc.meshes.filter(m=>m.lod===i).length),[9,9,8,7,5,4,4,4])
  assert.deepEqual(doc.head,head)
  const fit=model.neutral(head)
  for(const [i,name]of [[0,'head'],[1,'teeth'],[3,'eyeLeft'],[4,'eyeRight'],[6,'eyelashes']]){
    assert.deepEqual(doc.meshes[i].positions,fit[name])
  }
  for(let i=0;i<fit.joints.length;i++)assert.ok(Math.abs(doc.joints[i]-fit.joints[i])<.0001)
  const fresh=await exportFaceDNA(b,{name:doc.name,head:doc.head})
  assert.ok(equalBytes(fresh,file))
})
test('regional relief, precision edits and cinematic expressions survive a fresh head engine',async()=>{
  assert.ok(model.reliefCount>=23)
  const fresh=await rig()
  const doc=await importFaceDNA(fresh,file,{headOptions:{bytes:readFileSync(resolveAsset('public/head/model-v1.bin'))}})
  assert.deepEqual(doc.head,head)
  const previous=b.evaluate({},'a',{head}).head
  const next=fresh.evaluate({},'a',{head:doc.head}).head
  for(const key of ['raw','anchor','teeth','eyeLeft','eyeRight','lashes'])assert.deepEqual(next[key],previous[key])
  assert.equal(next.raw[0],Math.fround(.35))
  const diffuse=model.neutral({...head,hfStrength:0})
  assert.ok(diffuse.head.some((x,i)=>Math.abs(x-doc.meshes[0].positions[i])>.0001))
  const soft=model.neutral({...head,precision:null})
  assert.ok(soft.head.some((x,i)=>Math.abs(x-doc.meshes[0].positions[i])>.0001))
})
test('expressions stay editable and are excluded from the native neutral',async()=>{
  const changed=await exportFaceDNA(b,{head:{...head,expression:{smile:.92},rawExpression:{brow:1}}})
  for(const k of ['geom','defn','bhvr','rbfe','rbfb','jbmd','twsw'])assert.ok(equalBytes(layer(file,k),layer(changed,k)))
  assert.ok(!equalBytes(layer(file,'desc'),layer(changed,'desc')))
})
test('a calibrated neutral opens without editor fields, preserving native geometry until edited',async()=>{
  const bare=await exportFaceDNA(b,{name:'Neutral',head,includeMetadata:false})
  assert.equal(descriptor(layer(bare,'desc'),8).meta.size,0)
  const doc=await importFaceDNA(b,bare)
  assert.equal(doc.info.hasState,false)
  assert.match(doc.info.identity,/^dna:[0-9a-f]{64}$/)
  assert.ok(model.hasIdentity(doc.head.preset))
  const restarted=await exportFaceDNA(b,{name:'Neutral',head:doc.head,includeMetadata:false})
  assert.ok(equalBytes(bare,restarted))
  const edited=await exportFaceDNA(b,{head:{...doc.head,values:{jawWidth:35}}})
  assert.ok(!equalBytes(layer(edited,'geom'),layer(bare,'geom')))
  assert.ok(equalBytes(layer(edited,'bhvr'),layer(bare,'bhvr')))
  assert.deepEqual((await importFaceDNA(b,edited)).head,{...doc.head,values:{jawWidth:35}})
})
test('a stale descriptor cannot replace a newly calibrated mesh',async()=>{
  const changed=file.slice(),body=layer(changed,'geom')
  const view=new DataView(body.buffer,body.byteOffset,body.byteLength)
  const x=view.getFloat32(12)
  view.setFloat32(12,x+.03)
  const doc=await importFaceDNA(b,changed)
  assert.equal(doc.info.hasState,false)
  assert.equal(model.neutral(doc.head).head[0],Math.fround(x+.03))
})
test('the read-only inspector needs no head engine or rendering context',async()=>{
  const doc=await importFaceDNA(null,file,{inspect:true})
  assert.equal(doc.head,null)
  assert.equal(doc.joints.length,2610)
  assert.equal(doc.meshes.at(-1).lod,7)
})
test('body DNA, corruption and untrusted rig edits are rejected safely',async()=>{
  await assert.rejects(importBodyDNA(b,file),/Body DNA/)
  for(const invalid of [file.subarray(0,12),file.subarray(0,file.length-1),new Uint8Array([1,2,3]),new Uint8Array(0)]){
    await assert.rejects(importFaceDNA(b,invalid),/Face DNA/)
  }
  for(const [key,location]of [['defn',0],['bhvr',444],['jbmd',100],['geom',300000],['geom',layer(file,'geom').length-1]]){
    const damaged=file.slice()
    layer(damaged,key)[location]^=1
    await assert.rejects(importFaceDNA(b,damaged),/Face DNA/)
  }
  const damaged=file.slice(),data=layer(damaged,'geom')
  new DataView(data.buffer,data.byteOffset,data.length).setFloat32(12,NaN)
  await assert.rejects(importFaceDNA(b,damaged),/Face DNA/)
  await assert.rejects(exportFaceDNA(b,{head:{preset:'dna:'+'a'.repeat(64)}}),/reopened/)
})
test('a sculpt made on an imported neutral is portable to a fresh, offline editor',async()=>{
  const original=await exportFaceDNA(b,{name:'Calibrated',head:faceSettings('mira'),includeMetadata:false})
  const base=await importFaceDNA(b,original)
  const state={...head,preset:base.head.preset}
  const saved=await exportFaceDNA(b,{name:'Personalized',head:state})
  const metadata=descriptor(layer(saved,'desc'),8).meta
  assert.ok(metadata.get('forma.face.neutral.v1').length<550000)
  const originalState=await importFaceDNA(b,saved)
  assert.deepEqual(originalState.head,state)
  const fresh=await rig()
  const reopened=await importFaceDNA(fresh,saved,{headOptions:{bytes:readFileSync(resolveAsset('public/head/model-v1.bin'))}})
  assert.equal(reopened.info.hasState,true)
  assert.ok(fresh.head.hasIdentity(reopened.head.preset))
  const {preset,...settings}=reopened.head
  assert.deepEqual({...settings,preset:state.preset},state)
  const m=b.evaluate({},'a',{head:state})
  const n=fresh.evaluate({},'a',{head:reopened.head})
  assert.deepEqual(m.head.anchor,n.head.anchor)
  assert.deepEqual(m.head.raw,n.head.raw)
  const output=await exportFaceDNA(fresh,{name:'Personalized',head:reopened.head})
  assert.ok(equalBytes(output,saved))
  const without=await exportFaceDNA(fresh,{name:'Personalized',head:reopened.head,includeMetadata:false})
  assert.equal(descriptor(layer(without,'desc'),8).meta.size,0)
  assert.ok(equalBytes(layer(output,'geom'),layer(without,'geom')))
})

test('rig face DNA matches the aged neutral surface and keeps authored controls intact',async()=>{
  const state={engine:'epic',name:'Adult',detail:{age:74},head:faceSettings('kai')}
  const original=structuredClone(state)
  const bytes=await writeDNA(b,'face',null,state)
  const result=await importFaceDNA(b,bytes)
  const expected=model.neutral(fittedHead(state))
  assert.notDeepEqual(expected.head,model.neutral(state.head).head)
  assert.deepEqual(result.meshes[0].positions,expected.head)
  assert.deepEqual(state,original)
})
