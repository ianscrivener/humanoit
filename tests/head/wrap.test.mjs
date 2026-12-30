import test from 'node:test'
import assert from 'node:assert/strict'
import {HEAD,JOINTS} from '../../src/head/archive.js'
import {checkWrap,decodeWrap,encodeWrap,maxAimDegrees,maxWrapMm,wrapLayer,wrapVersion,wrapLimit} from '../../src/head/wrap.js'
import {headCacheKey} from '../../src/head/cache-key.js'
import {metadata,restore} from '../../src/dna/state.js'
import {faceDonor} from '../../src/head/face-donor.js'
import {setFaceBlend} from '../../src/head/operations.js'
import {faceDocument,faceJSON,parseFace,readFaceFile} from '../../src/precision/document.js'
import {project} from '../../src/app/models.js'
import {bundle,normalizeProject,preflightProject,projectFiles,readProject} from '../../src/app/storage.js'
import {communityFile} from '../../src/content/community.js'

const field=()=>Float64Array.from({length:3*HEAD},(_,i)=>Math.sin(i*.37)*4)
const head={hasIdentity:()=>true,canDetail:()=>true,neutral(){}}
const state=()=>project('neutral')

test('offsets survive encoding within half a step, and one field always gives one text',()=>{
  const offsets=field(),layer=encodeWrap(offsets),read=decodeWrap(layer)
  assert.equal(layer.offsets.length,192392)
  assert.ok(offsets.every((v,i)=>Math.abs(v-read[i])<=.0015001))
  assert.deepEqual(encodeWrap(offsets),layer)
  assert.deepEqual(encodeWrap(read),layer)
})

test('fields stored with the first version still read in their own steps',()=>{
  const data=Buffer.alloc(6*HEAD)
  data.writeInt16LE(1500,0);data.writeInt16LE(-30000,6*HEAD-2)
  const read=decodeWrap({version:1,offsets:data.toString('base64')})
  assert.ok(Math.abs(read[0]-1.5)<1e-6&&Math.abs(read[3*HEAD-1]+30)<1e-5)
  const now=decodeWrap({version:wrapVersion,offsets:data.toString('base64')})
  assert.ok(Math.abs(now[0]-4.5)<1e-6)
})

test('invalid fields fail before they reach the head',()=>{
  const layer=encodeWrap(field()),far=Buffer.alloc(6*HEAD,0x7f).toString('base64')
  for(const [bad,reason] of [
    [null,/layer/],[[],/layer/],['x',/layer/],
    [{...layer,version:3},/version/],[{...layer,version:'2'},/version/],[{offsets:layer.offsets},/version/],
    [{...layer,scale:1},/unknown field/],
    [{version:2},/length/],[{...layer,offsets:layer.offsets.slice(4)},/length/],
    [{...layer,offsets:'='+layer.offsets.slice(1)},/length/],
    [{version:1,offsets:far},/offset range/],[{version:2,offsets:far},/offset range/]
  ]){
    assert.throws(()=>checkWrap(bad),reason)
    assert.throws(()=>parseFace({...faceDocument({}),head:{...faceDocument({}).head,wrap:bad}},head),/scan wrap/)
    const s=state();s.head.wrap=bad
    assert.throws(()=>normalizeProject(s),/scan wrap/)
  }
  checkWrap(undefined)
  const offsets=field()
  assert.throws(()=>encodeWrap(offsets.subarray(3)),/vertex count/)
  for(const bad of [NaN,Infinity,maxWrapMm+1]){
    offsets[7]=bad
    assert.throws(()=>encodeWrap(offsets),/offset range/)
  }
})

test('an eye aim is optional, rounds once, and is refused when it is not two sane pairs',async()=>{
  const offsets=field(),aim={left:[5.126,-0],right:[4,1.5]},layer=encodeWrap(offsets,aim)
  assert.deepEqual(layer.aim,{left:[5.13,0],right:[4,1.5]})
  assert.deepEqual(encodeWrap(offsets,layer.aim),layer)
  assert.equal('aim' in encodeWrap(offsets),false)
  assert.deepEqual(decodeWrap(layer),decodeWrap(encodeWrap(offsets)))
  const doc=faceDocument({wrap:layer}),face=parseFace(await readFaceFile(new Blob([faceJSON(doc)])),head)
  assert.deepEqual(face.head.wrap,layer)
  const s=state()
  s.head.wrap=layer
  const copy=await readProject(await bundle(s)),safe=normalizeProject(s)
  assert.deepEqual(copy.head.wrap,layer)
  // The copy shares nothing with its source.
  safe.head.wrap.aim.left[0]=1
  assert.equal(layer.aim.left[0],5.13)
  for(const bad of [null,[],{left:[0,0]},{left:[0,0],right:[0,0],both:[0,0]},{left:[0],right:[0,0]},{left:[0,'1'],right:[0,0]},
    {left:[0,NaN],right:[0,0]},{left:[0,maxAimDegrees+1],right:[0,0]}]){
    assert.throws(()=>checkWrap({...layer,aim:bad}),/eye aim/)
    assert.throws(()=>parseFace({...faceDocument({}),head:{...faceDocument({}).head,wrap:{...layer,aim:bad}}},head),/scan wrap/)
  }
})

test('the layer moves skin in the template frame, leaves the body seam and never edits its input',()=>{
  const mask=new Float32Array(HEAD).fill(1)
  mask[1]=0;mask[2]=.5
  // The template turns its axes and doubles its scale.
  const apply=wrapLayer({fit:[0,-2,0,5,2,0,0,6,0,0,2,7],mask})
  const offsets=new Float64Array(3*HEAD)
  for(const i of [0,1,2])offsets.set([6,3,-9],3*i)
  const delta=new Float64Array(3*(HEAD+JOINTS)).fill(1),saved=delta.slice(),at=3*JOINTS
  const out=apply(delta,encodeWrap(offsets)),moved=i=>Array.from(out.subarray(at+3*i,at+3*i+3),v=>Math.round((v-1)*1e6)/1e6)
  // Millimetres become centimetres through the inverse of that frame.
  assert.deepEqual(moved(0),[.15,-.3,-.45])
  assert.deepEqual(moved(1),[0,0,0])
  // A shared vertex is not amplified past the first tenth of the mask.
  assert.deepEqual(moved(2),[.166667,-.333333,-.5])
  assert.deepEqual(moved(3),[0,0,0])
  assert.deepEqual(delta,saved)
  assert.equal(apply(delta,undefined),delta)
  const cached=encodeWrap(offsets)
  assert.throws(()=>apply(delta,{...cached,aim:null}),/eye aim/)
  assert.throws(()=>apply(delta,{...cached,extra:true}),/unknown field/)
})

test('joints on the skin go with it, a pivot goes with its joints, and the rest stay',()=>{
  const mask=new Float32Array(HEAD).fill(1),native=new Float32Array(3*HEAD).fill(500)
  // Two patches of skin, each with a joint. The pivot behind turns both.
  native.set([0,0,0,.05,0,0,10,0,0])
  const names=Array.from({length:JOINTS},(_,i)=>'other_'+i),parents=new Int16Array(JOINTS),origin=new Float32Array(3*JOINTS).fill(-500)
  const place=(j,name,parent,at)=>{names[j]=name;parents[j]=parent;origin.set(at,3*j)}
  place(1,'FACIAL_C_FacialRoot',0,[5,0,-9])
  place(2,'FACIAL_L_Pivot',1,[5,0,-3])
  place(3,'FACIAL_L_LidA',2,[0,0,0]);place(4,'FACIAL_L_LidB',2,[10,0,0])
  place(5,'FACIAL_L_Eye',1,[5,0,-1]);place(6,'plain',0,[0,0,0])
  const apply=wrapLayer({fit:[1,0,0,0,0,1,0,0,0,0,1,0],mask,native,bindOrigin:origin,jointNames:names,parents})
  const offsets=new Float64Array(3*HEAD)
  offsets.set([0,3,0,0,3,0,0,9,0])
  const out=apply(new Float64Array(3*(HEAD+JOINTS)),encodeWrap(offsets)),up=j=>Math.round(out[3*j+1]*1e4)/1e4
  assert.deepEqual([1,2,3,4,5,6].map(up),[0,.6,.3,.9,0,0])
})

test('face files, projects, blends and structured copies keep the exact field',async()=>{
  const wrap=encodeWrap(field()),doc=faceDocument({wrap})
  const text=faceJSON(doc),face=parseFace(await readFaceFile(new Blob([text])),head)
  assert.deepEqual(face.head.wrap,wrap)
  assert.ok(text.length<3e5)
  assert.deepEqual(structuredClone(face.head).wrap,wrap)
  const s=state()
  s.head.wrap=wrap
  assert.deepEqual((await readProject(await bundle(s))).head.wrap,wrap)
  // As a donor, and as the finish of the face that receives a blend.
  const donor=faceDonor({id:'scan',name:'Scan',head:{preset:'neutral',wrap}},.5)
  setFaceBlend(s.head,structuredClone(s.head),'global',[donor])
  const copy=await readProject(await bundle(s)),texts=JSON.stringify(copy.head).split(wrap.offsets).length-1
  assert.ok(texts>=2)
  assert.deepEqual(copy.head.blendFinishes[0].wrap,wrap)
  copy.head.blendFinishes[0].wrap={...wrap,version:9}
  assert.throws(()=>normalizeProject(copy),/scan wrap/)
})

test('a large text outside the field is still refused, and scans stay out of shared presets',()=>{
  const wrap=encodeWrap(field()),s=state()
  s.look.wrap=wrap
  assert.throws(()=>normalizeProject(s),/Unexpected data/)
  delete s.look.wrap
  s.head.wrap=wrap
  assert.throws(()=>communityFile('characters',{name:'Scan',author:'Ana',description:'',data:s}),/fitted scan detail/)
})

test('a document without the field is written exactly as before',()=>{
  const doc=faceDocument({preset:'neutral',values:{noseWidth:12}})
  const read=parseFace(JSON.parse(faceJSON(doc)),head)
  assert.equal('wrap' in read.head,false)
  assert.equal(faceJSON(doc),JSON.stringify(doc,null,2))
  assert.equal('wrap' in normalizeProject(state()).head,false)
})

test('refining a v1 or v2 field preserves every unchanged integer at the storage boundary',()=>{
  assert.equal(wrapLimit(1),30)
  assert.equal(wrapLimit(),90)
  for(const version of [1,2]){
    const offsets=field(),radius=wrapLimit(version)-1e-8
    for(let i=0;i<300;i++)offsets.set([radius*Math.cos(i),radius*Math.sin(i),0],3*i)
    const layer=encodeWrap(offsets,undefined,version)
    assert.deepEqual(encodeWrap(decodeWrap(layer),undefined,version),layer)
    offsets.set([wrapLimit(version)+1,0,0])
    assert.throws(()=>encodeWrap(offsets,undefined,version),/offset range/)
  }
  assert.throws(()=>encodeWrap(field(),undefined,3),/version/)
  assert.throws(()=>encodeWrap(field(),{left:Array(2),right:[0,0]}),/eye aim/)
  const text=Array.from(field())
  text[0]='1'
  assert.throws(()=>encodeWrap(text),/offset range/)
})

test('warm caches compare complete fields, including equal-length replacements and saved donors',()=>{
  const key=headCacheKey(),a=encodeWrap(field()),b=encodeWrap(new Float64Array(3*HEAD))
  const h={wrap:a,blendFinishes:[{wrap:b}],blend:{global:[{recipe:[{wrap:b}]}]}}
  const saved=key(h,'view')
  assert.ok(saved.length<200)
  assert.equal(key(structuredClone(h),'view'),saved)
  h.blend.global[0].recipe[0].wrap=a
  const donor=key(h,'view')
  assert.notEqual(donor,saved)
  h.wrap.offsets=b.offsets
  const replaced=key(h,'view')
  assert.notEqual(replaced,donor)
  h.wrap.version=1
  const legacy=key(h,'view')
  assert.notEqual(legacy,replaced)
  h.wrap.aim={left:[1,2],right:[3,4]}
  const aimed=key(h,'view')
  h.wrap.aim.left[1]=0
  assert.notEqual(key(h,'view'),aimed)
  assert.notEqual(key(h,'view'),key(h,'other'))
})

test('only real finishes and donor recipes can carry a field through project and face readers',()=>{
  const wrap=encodeWrap(field()),s=state()
  s.head.values.wrap=wrap
  assert.throws(()=>normalizeProject(s),/Unexpected data/)
  delete s.head.values.wrap
  const donor=faceDonor({id:'face',name:'Face',head:{preset:'neutral',wrap}},.4)
  setFaceBlend(s.head,structuredClone(s.head),'global',[donor])
  const record=s.head.blend.global[0].recipe[0]
  record.receiver={wrap}
  assert.deepEqual(normalizeProject(s).head.blend.global[0].recipe[0].receiver.wrap,wrap)
  for(const node of [record,record.receiver]){
    node.wrap={...wrap,version:-1}
    assert.throws(()=>normalizeProject(s),/scan wrap/)
    assert.throws(()=>parseFace(faceDocument(s.head),head),/scan wrap/)
    node.wrap=wrap
  }
})

test('preflight matches the compact UTF-8 save budget with detached assets and rejects an overflow',async()=>{
  const s=state()
  s.name='Ö · 𐍈'
  s.head.wrap=encodeWrap(field())
  const measured=preflightProject(s)
  const files=await projectFiles(s),compact=JSON.stringify(JSON.parse(new TextDecoder().decode(files['project.json'])))
  assert.equal(measured.bytes,new TextEncoder().encode(compact).length)
  const oversized={...s,notes:'x'.repeat(measured.limit-measured.bytes)}
  assert.throws(()=>preflightProject(oversized),/project budget/)
  await assert.rejects(projectFiles(oversized),/project budget/)
  assert.equal(preflightProject({...s,wardrobe:{contents:'x'.repeat(3e6)}}).bytes,
    preflightProject({...s,wardrobe:{}}).bytes)
})

test('a scan layer fits alongside a near-limit editable face without increasing the ordinary budget',async()=>{
  const wrap=encodeWrap(field()),doc=faceDocument({wrap,blendFinishes:Array.from({length:6},()=>({wrap}))})
  const text=faceJSON(doc)
  assert.ok(text.length>1.2e6)
  assert.deepEqual(parseFace(await readFaceFile(new Blob([text])),head).head.wrap,wrap)
  doc.head.blendFinishes.push({wrap})
  assert.throws(()=>faceJSON(doc),/too large/)
})

test('body DNA metadata preserves a dense field and rejects extra unrelated controls',async()=>{
  const s=normalizeProject(state())
  s.head.wrap=encodeWrap(field())
  const body={fitter:{fitter:{D:1}},poses:{[s.pose]:{}},presets:{},jointNames:[],contours:[]}
  const layers={defn:Uint8Array.of(1),geom:Uint8Array.of(2),bhvr:Uint8Array.of(3)}
  const input=new Map(Object.entries(layers).map(([id,payload])=>[id,{payload}]))
  const encode=()=>metadata(body,{rest:{x:[1]}},s,layers)
  const meta=await encode(),copy=await restore(body,{meta},input)
  assert.deepEqual(copy.state.head,s.head)
  s.head.values=Object.fromEntries(Array.from({length:700},(_,i)=>['control'+i,'x'.repeat(110)]))
  assert.equal((await encode()).size,0)
  const key='forma.body.v1',record=JSON.parse(meta.get(key))
  record.state.head.wrap.version=9
  meta.set(key,JSON.stringify(record))
  assert.equal((await restore(body,{meta},input)).state,null)
})
