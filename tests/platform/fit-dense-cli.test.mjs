import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {strFromU8,strToU8,unzipSync,zipSync} from 'fflate'
import {Box3,Matrix4,Vector3} from 'three'
import {registerHooks} from 'node:module'
import {HEAD} from '../../src/head/archive.js'
import {encodeWrap} from '../../src/head/wrap.js'
import {faceDocument} from '../../src/precision/document.js'
import {anchors,featureMarks,point} from '../../src/precision/solve/surface.js'
import {commands} from '../../src/automation/headfit-protocol.js'
import {readDenseRegistration} from '../../src/precision/solve/dense-registration.js'
import {denseInputs,runDense,savedMarks} from '../../scripts/precision/fit-dense.mjs'
import {digest,privateProject,replayError} from '../../scripts/precision/dense-project.mjs'
import {fixture} from '../fixtures/dense-head.mjs'
import {validate} from '../../src/platform/project-file.js'

// Keep the actual project codec and synthetic wearer, without loading the
// private posing tables through the built-in model catalog on a clean host.
const hooks=registerHooks({load(url,context,next){
  if(url.endsWith('/src/epic/index.js'))return {format:'module',shortCircuit:true,source:
    "export const poses={relaxed:{}},presets={},loadEpic=()=>{throw Error('Unexpected private model request')}"}
  return next(url,context)
}})
const {project}=await import('../../src/app/models.js')
const {projectFiles,readProject}=await import('../../src/app/storage.js')
hooks.deregister()

const mesh='v 0 0 1\nv -1 -1 -1\nv 1 -1 -1\nv 0 1 -1\nf 1 2 3\nf 1 3 4\nf 1 4 2\nf 2 4 3\n'
const frame={sha256:digest(mesh),turn:270}
const matrix=new Matrix4().makeRotationY(.3).scale(new Vector3().setScalar(.25)).setPosition(0,-11,9).toArray()
const marks=[...anchors,...featureMarks].map((_,i)=>[100+10*i,150+i])
const readJSON=path=>JSON.parse(readFileSync(path,'utf8'))
function study(t){
  const dir=mkdtempSync(join(tmpdir(),'dense-fit-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=name=>join(dir,name)
  const save=(name,value)=>{
    const path=file(name)
    writeFileSync(path,typeof value==='object'&&!ArrayBuffer.isView(value)?JSON.stringify(value):value)
    return path
  }
  const source=save('source.humanoit',project('neutral')),scan=save('test.obj',mesh)
  const args=(...flags)=>[source,'--out',file('review'),...flags]
  return {dir,file,save,source,scan,args}
}

test('frozen registrations retain the original frame and reject changes of mesh, turn, scale axes or handedness',()=>{
  const offset=[.002,.06,-.01],context={...frame,offset}
  const registration={matrix,rms:2,landmarks:[{i:anchors[0][0],target:[1,2,3]}],offset}
  const input={...frame,registration:{...registration,privateNotes:'discard'}}
  const saved=readDenseRegistration(input,context)
  assert.deepEqual(saved,registration)
  assert.notEqual(saved.matrix,matrix)
  assert.deepEqual(readDenseRegistration({matrix},context),{matrix,offset})
  assert.throws(()=>readDenseRegistration(input,{...context,turn:0}),/orientation/)
  assert.throws(()=>readDenseRegistration(input,{...context,sha256:'other'}),/different scan/)
  assert.throws(()=>readDenseRegistration(input,{...context,offset:[0,0,0]}),/frames differ/)
  for(const [index,value] of [[3,.01],[4,.1],[5,0],[5,-.25],[5,.24],[6,Infinity],[15,0]]){
    const modified=matrix.slice()
    modified[index]=value
    assert.throws(()=>readDenseRegistration({matrix:modified}),/registration|Registration/)
  }
  assert.throws(()=>readDenseRegistration({matrix,rms:-1}),/RMS/)
  assert.throws(()=>readDenseRegistration({matrix,landmarks:[{i:1,target:[1,2,3]}]}),/landmark/)
})

test('the wizard and keyed marks documents place the same seven points and optional features',()=>{
  const points=savedMarks({marks,...frame},frame)
  assert.equal(Object.keys(points).length,13)
  assert.deepEqual(points[featureMarks.at(-1)[0]],marks.at(-1))
  assert.deepEqual(savedMarks({marks:points,...frame},frame),points)
  assert.equal(Object.keys(savedMarks(marks.slice(0,7),frame)).length,7)
  assert.throws(()=>savedMarks(marks.slice(0,6),frame),/seven/)
  assert.throws(()=>savedMarks(Array(7).fill([45,50]),frame),/distinct/)
  assert.throws(()=>savedMarks({marks,turn:90},frame),/orientation/)
  assert.throws(()=>savedMarks({marks,sha256:'wrong'},frame),/match this mesh/)
})

test('CLI selects one input mode, keeps the original turn, and reserves a fresh private folder',t=>{
  const {dir,file,save,source,scan,args}=study(t)
  const marked=save('marks.json',{marks,...frame})
  const frozen=save('registration.json',{registration:{matrix},...frame})
  const offsets=save('offsets.json',[0,0,.1])
  assert.equal(denseInputs(args(scan,'--marks',marked)).frame.turn,270)
  assert.deepEqual(denseInputs(args(scan,'--registration',frozen)).frame.registration,{matrix})
  assert.throws(()=>denseInputs(args(scan,'--registration',frozen,'--turn','90')),/orientation/)
  assert.throws(()=>denseInputs(args(scan,'--marks',marked,'--registration',frozen)),/fit-dense/)
  assert.throws(()=>denseInputs(args(scan,'--marks',marked,'--offsets',offsets)),/either/)
  assert.deepEqual(denseInputs(args('--offsets',offsets)).options.offsetsMm,[0,0,.1])
  const spec=denseInputs(args('--preview'))
  assert.throws(()=>statSync(spec.out),/ENOENT/)
  const write=spec.create()
  write('test','private')
  assert.equal(statSync(spec.out).mode&0o077,0)
  assert.equal(statSync(join(spec.out,'test')).mode&0o077,0)
  assert.throws(()=>write('test','replace'),/EEXIST/)
  assert.throws(()=>denseInputs(args('--preview')),/already exists/)
  mkdirSync(file('.git'))
  symlinkSync(dir,file('link'),'dir')
  assert.throws(()=>denseInputs([source,'--preview','--out',file('link/private')]),/outside Git/)
})

test('a native review copy retains the wardrobe, identity and non-reference assets and omits photos',async()=>{
  const doc=project('neutral')
  doc.wardrobe={version:2,items:[]}
  doc.head.expression={blink:.2}
  doc.head.anatomy={left:{}}
  const texture=strToU8('test asset'),photo=strToU8('private reference'),extra=strToU8('orphan')
  doc.attachments.outer={name:'material',id:digest(texture)}
  const aligned={id:digest(photo),height:.3,x:0,y:0,flip:false}
  doc.attachments.faceReferenceFront={name:'front',...aligned}
  doc.attachments.referenceSide={name:'side',...aligned}
  const files=await projectFiles(doc)
  const bytes=zipSync({...files,['assets/'+digest(texture)]:texture,['assets/'+digest(photo)]:photo,
    ['assets/'+digest(extra)]:extra,'thumbnail.jpg':photo,'unknown.jpg':photo})
  const hash=digest(bytes),original=unzipSync(bytes)
  const archive=privateProject(bytes)
  const offsets=new Float32Array(3*HEAD)
  offsets[6]=.3
  const wrap=encodeWrap(offsets)
  const candidate=archive.encode(wrap),output=unzipSync(candidate)
  assert.deepEqual(Object.keys(output).sort(),['assets/'+digest(texture),'project.json','wardrobe.json'])
  assert.deepEqual(output['wardrobe.json'],files['wardrobe.json'])
  assert.deepEqual(output['assets/'+digest(texture)],texture)
  const reopened=await readProject(candidate,null,{referencesOnly:true})
  assert.deepEqual(reopened.head.wrap,wrap)
  assert.deepEqual(reopened.head.expression,doc.head.expression)
  assert.deepEqual(reopened.head.anatomy,doc.head.anatomy)
  assert.deepEqual(reopened.wardrobe.items,[])
  assert.deepEqual(Object.keys(reopened.attachments),['outer'])
  assert.equal(digest(bytes),hash)
  assert.ok(JSON.parse(strFromU8(original['project.json'])).attachments.faceReferenceFront)
  const retained=archive.encode(wrap,{keepReferences:true}),entries=unzipSync(retained)
  const privateState=await readProject(retained,null,{faceOnly:true})
  assert.deepEqual(privateState.attachments,doc.attachments)
  assert.deepEqual(entries['assets/'+digest(photo)],photo)
  assert.deepEqual(entries['wardrobe.json'],files['wardrobe.json'])
  assert.ok(!entries['assets/'+digest(extra)]&&!entries['thumbnail.jpg'])
  const damaged=privateProject(zipSync({...original,['assets/'+digest(photo)]:extra}))
  assert.throws(()=>damaged.encode(wrap,{keepReferences:true}),/damaged reference/)
  assert.throws(()=>privateProject(zipSync({...original,['assets/'+digest(texture)]:photo})),/Damaged/)
  assert.throws(()=>privateProject(strToU8(JSON.stringify({...doc,rig:{version:2}}))),/unrigged/)
})

test('a native review copy retains the stored maps which its wardrobe names',async()=>{
  // The header of a 1 × 1 PNG.
  const map=new Uint8Array(24)
  map.set([0x89,0x50,0x4e,0x47,13,10,26,10,0,0,0,13,73,72,68,82])
  map[19]=map[23]=1
  const id=digest(map),name='assets/'+id,extra=strToU8('orphan')
  const wardrobe={version:3,items:[{regions:{whole:{material:{normalMap:'asset:'+id}}}}]}
  const sidecar=strToU8(JSON.stringify(wardrobe))
  const doc={...project('neutral'),wardrobeHash:digest(sidecar)}
  const pack=(doc,files)=>zipSync({'project.json':strToU8(JSON.stringify(doc)),...files})
  const files={'wardrobe.json':sidecar,[name]:map}
  const candidate=privateProject(pack(doc,{...files,['assets/'+digest(extra)]:extra})).encode()
  const output=unzipSync(candidate)
  assert.deepEqual(Object.keys(output).sort(),[name,'project.json','wardrobe.json'])
  assert.deepEqual(output[name],map)
  // The projects folder accepts the copy, including its garment maps.
  assert.equal(await validate(candidate,digest),false)
  const inline=pack({...project('neutral'),wardrobe},{[name]:map})
  assert.deepEqual(unzipSync(privateProject(inline).encode())[name],map)
  assert.throws(()=>privateProject(pack(doc,{'wardrobe.json':sidecar})),/Missing/)
  assert.throws(()=>privateProject(pack(doc,{...files,[name]:extra})),/Damaged/)
  const photo={...doc,attachments:{faceReferenceFront:{name:'front',id,height:.3,x:0,y:0,flip:false}}}
  assert.throws(()=>privateProject(pack(photo,files)),/reference photo/)
})

test('replay compares all head vertices in millimetres and rejects non-finite or missing data',()=>{
  const a=new Float64Array(3*HEAD),b=a.slice()
  b[b.length-1]=.000004
  assert.equal(replayError(a,b),.004)
  b[b.length-1]=.00002
  assert.throws(()=>replayError(a,b),/geometry/)
  b[0]=NaN
  assert.throws(()=>replayError(a,b),/geometry/)
  assert.throws(()=>replayError(a,b.subarray(3)),/Incomplete/)
})

async function syntheticWearer(archive){
  const {data,rig,pose}=fixture()
  Object.assign(rig,{hasIdentity:()=>true,neutral:()=>{}})
  const state=await readProject(archive.encode(),null,{referencesOnly:true})
  const doc=faceDocument(state.head,state.look,state.name)
  const replay=async bytes=>pose((await readProject(bytes,null,{referencesOnly:true})).head)
  return {data,rig,pose,doc,offset:[0,0,0],body:state.preset,restPositions:data.anchor,replay}
}

test('the CLI keeps --marks in the report and writes a reusable strict MCP frame',async t=>{
  const {save,args}=study(t)
  // Give each synthetic reference vertex a front-facing square. Pixel
  // picks hit these seven surfaces even on the back of the ellipsoid.
  const {data}=fixture(),points=anchors.map(([i])=>point(data.anchor,i))
  const bounds=new Box3().setFromPoints(points),center=bounds.getCenter(new Vector3())
  const size=bounds.getSize(new Vector3()),scale=864/(Math.max(size.x,size.y)+2)
  const picks=points.map(({x,y})=>[Math.floor(450+(x-center.x)*scale),Math.floor(450-(y-center.y)*scale)])
  const rows=[]
  for(const {x,y,z} of points){
    for(const [a,b] of [[-1,-1],[1,-1],[1,1],[-1,1]])rows.push('v '+(x+a)+' '+(y+b)+' '+z)
    rows.push('f -4 -3 -2 -1')
  }
  const scan=save('squares.obj',rows.join('\n')+'\n')
  const spec=denseInputs(args(scan,'--marks',save('picks.json',{marks:picks,turn:0}),'--preview'))
  const result=await runDense(spec,syntheticWearer)
  assert.equal(Object.keys(result.marks).length,7)
  const frame=readJSON(join(spec.out,'registration.json'))
  assert.deepEqual(Object.keys(frame).sort(),['registration','sha256','turn'])
  assert.equal(frame.registration.landmarks.length,7)
  const payload={frame,marks:picks,maskId:crypto.randomUUID(),overviewId:crypto.randomUUID()}
  assert.deepEqual(commands.humanoit_fit_dense_head.inputSchema.parse(payload).frame,frame)
})

test('synthetic mask-only review emits fixed-view PNGs and no candidate or body buffer',async t=>{
  const {file,source,args}=study(t),sourceHash=digest(readFileSync(source))
  const spec=denseInputs(args('--preview'))
  const result=await runDense(spec,syntheticWearer)
  assert.equal(result.preview,true)
  assert.equal(result.mask.vertices,HEAD)
  assert.ok(result.mask.active>0&&result.mask.active<HEAD)
  const names=readdirSync(file('review'))
  assert.equal(names.some(name=>name.startsWith('candidate')),false)
  for(const name of ['mask.png','mask-left.png','mask-right.png','mask-under.png']){
    const png=readFileSync(join(spec.out,name))
    assert.equal(png.readUInt32BE(16),900)
    assert.equal(png.readUInt32BE(20),900)
  }
  assert.ok(!Object.hasOwn(readJSON(join(spec.out,'baseline.face.json')),'restPositions'))
  assert.equal(digest(readFileSync(source)),sourceHash)
})

test('synthetic XYZ displacement is reviewed and reopens in both file formats',async t=>{
  const {source,args,save}=study(t),sourceHash=digest(readFileSync(source))
  // This synthetic wearer's neck is rigid. Request a small residual only
  // where its procedural weld factor is active.
  const {mask}=fixture()
  const offsets=Array.from({length:3*HEAD},(_,i)=>i%3===2 ? .18*mask[Math.floor(i/3)] : 0)
  const spec=denseInputs(args('--offsets',save('offsets.json',offsets)))
  const result=await runDense(spec,syntheticWearer)
  assert.equal(result.accepted,true,result.flags.join(', ')+' '+result.fit.reason)
  assert.equal(result.peakReplayMm,0)
  assert.ok(result.fit.guard.clean&&result.fit.moved>0)
  assert.equal(result.fit.protectedMoveMm,0)
  assert.ok(result.fit.after.meanMm<result.fit.before.meanMm)
  const native=readFileSync(join(spec.out,'candidate.humanoit'))
  const face=readJSON(join(spec.out,'candidate.face.json'))
  const candidate=await readProject(native,null,{referencesOnly:true})
  assert.deepEqual(candidate.head.wrap,face.head.wrap)
  assert.equal(digest(native),result.candidateSha256)
  assert.equal(digest(readFileSync(source)),sourceHash)
})

test('an inactive mask produces diagnostics and withholds both candidates',async t=>{
  const {args,save}=study(t)
  const spec=denseInputs(args('--options',save('options.json',{offsetsMm:Array(3*HEAD).fill(0),start:'empty'})))
  const result=await runDense(spec,syntheticWearer)
  assert.equal(result.accepted,false)
  assert.ok(result.flags.includes('noSafeChange'))
  assert.equal(readJSON(join(spec.out,'report.json')).accepted,false)
  assert.ok(!readdirSync(spec.out).some(name=>name.startsWith('candidate')))
})

test('a synthetic OBJ fit keeps its registration, measures the same samples and reopens',async t=>{
  const {args,save}=study(t)
  const {data,mask}=fixture()
  const {anchor:p,triangles:f}=data
  const rows=[]
  for(let i=0;i<p.length;i+=3)rows.push('v '+p[i]+' '+p[i+1]+' '+p[i+2])
  for(let i=0;i<f.length;i+=3)rows.push('f '+(1+f[i])+' '+(1+f[i+1])+' '+(1+f[i+2]))
  const text=rows.join('\n')+'\n'
  // The scanner normalizes the 220 mm vertical diameter to 960 units.
  // Move the analytic ellipsoid forward by a fraction of a millimetre.
  const scale=220/960
  const saved={sha256:digest(text),turn:0,registration:{
    matrix:new Matrix4().makeScale(scale,scale,scale).setPosition(0,0,.3).toArray()
  }}
  const spec=denseInputs(args(save('ellipsoid.obj',text),'--registration',save('fixed.json',saved),
    '--options',save('mask.json',{weights:Array.from(mask,v=>v>.1?v:0)})))
  const result=await runDense(spec,syntheticWearer)
  assert.equal(result.accepted,true,result.flags.join(', ')+' '+result.fit.reason)
  assert.equal(result.fit.mode,'scan')
  assert.equal(result.review.initial.All.n,result.review.final.All.n)
  assert.ok(result.review.final.All.mean<result.review.initial.All.mean)
  assert.deepEqual(readJSON(join(spec.out,'registration.json')).registration.matrix,saved.registration.matrix)
  assert.equal(result.peakReplayMm,0)
})
