import assert from 'node:assert/strict'
import {test} from 'node:test'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strToU8,zipSync} from 'fflate'
import {Matrix4} from 'three'
import {HEAD} from '../../src/head/archive.js'
import {encodeWrap} from '../../src/head/wrap.js'
import {png} from '../../src/hair-studio/locks/game-glb.js'
import {readBundle,sha256} from '../../scripts/fit/normal-study/project.mjs'
import {privateProject} from '../../scripts/precision/dense-project.mjs'
import {fitScanDetail,runStage} from '../../scripts/precision/fit-scan-detail.mjs'

const get=(args,key)=>args[args.indexOf('--'+key)+1]
const load=file=>JSON.parse(readFileSync(file))
const size=512
function normalImage(){
  const data=new Uint8Array(4*size*size)
  for(let k=0;k<data.length;k+=4)data.set([128,128,255,255],k)
  data.set([128,204,230,255],4*size)
  return png(size,data)
}
const image=normalImage()
function study(t){
  const dir=mkdtempSync(join(realpathSync(tmpdir()),'scan-detail-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=name=>join(dir,name)
  const save=(name,data)=>{
    const path=file(name)
    writeFileSync(path,ArrayBuffer.isView(data)?data:JSON.stringify(data))
    return path
  }
  const wardrobe=strToU8('{"version":2,"items":[]}'),photo=strToU8('synthetic photo')
  const doc={engine:'epic',version:3,head:{preset:'neutral'},look:{shade:'studio'},
    attachments:{faceReferenceLeft:{id:sha256(photo),name:'test',height:.3,x:0,y:0,flip:false}},
    wardrobeHash:sha256(wardrobe)}
  const bytes=zipSync({'project.json':strToU8(JSON.stringify(doc)),'wardrobe.json':wardrobe,
    ['assets/'+sha256(photo)]:photo})
  const source=save('source.humanoit',bytes)
  const scan=save('shape.obj',strToU8('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'))
  const frame={sha256:sha256(readFileSync(scan)),turn:90,registration:{matrix:new Matrix4().toArray()}}
  const registration=save('registration.json',frame)
  const options=save('recipe.json',{strength:.45,featherMm:7})
  const args=(out,...extra)=>[source,scan,'--registration',registration,'--out',file(out),
    '--size',String(size),'--options',options,'--normal-strength','.8','--reach','1.5',...extra]
  const calls=[]
  // The scanner and wearer are covered independently. Provide small synthetic
  // manifests here to exercise orchestration, then use the real attachment CLI.
  function stages(change=()=>{}){
    return (name,flags)=>{
      calls.push(name)
      if(name==='attach')return runStage(name,flags)
      const dest=get(flags,'out')
      mkdirSync(dest)
      const write=(file,data)=>writeFileSync(join(dest,file),ArrayBuffer.isView(data)?data:JSON.stringify(data))
      const recipe=get(flags,'options')
      assert.equal(load(recipe).strength,.45)
      const status=report=>{
        const code=change(name,report,flags)??0
        write('report.json',report)
        return code
      }
      if(name==='geometry'){
        const xyz=new Float32Array(3*HEAD)
        xyz[9]=.2
        const fitted=privateProject(bytes).encode(encodeWrap(xyz),{keepReferences:flags.includes('--keep-references')})
        write('candidate.humanoit',fitted)
        write('registration.json',frame)
        return status({...frame,preview:false,accepted:true,peakReplayMm:0,flags:[],review:{safetyFlags:[]},
          mask:{views:['front','left','right','under']},projectSha256:sha256(bytes),candidateSha256:sha256(fitted),
          optionsSha256:sha256(readFileSync(recipe)),fit:{mode:'scan',applied:true,frameCheck:{status:'pass'},guard:{clean:true},
            before:{meanMm:.7},after:{meanMm:.3}}})
      }
      assert.equal(name,'bake')
      assert.equal(flags[1],scan)
      assert.equal(get(flags,'registration'),join(dest,'..','geometry','registration.json'))
      assert.deepEqual(load(get(flags,'registration')),frame)
      assert.equal(flags[0],join(dest,'..','geometry','candidate.humanoit'))
      write('normal.png',image)
      return status({projectSha256:sha256(readFileSync(flags[0])),scanSha256:frame.sha256,
        normalSha256:sha256(image),turn:frame.turn,registration:frame.registration,chart:'original',
        matched:1024,coverage:.95,meanBeforeDeg:8,meanEncodedDeg:2,size:+get(flags,'size'),
        strength:+get(flags,'strength'),reachMm:+get(flags,'reach'),
        format:'Face 1001, OpenGL +Y, linear RGBA8, opaque, top row v=1'})
    }
  }
  return {source,scan,file,save,args,stages,calls}
}

test('one offline run preserves geometry, reuses the frozen frame and attaches a fresh map deterministically',async t=>{
  const {file,source,args,stages,calls}=study(t),hash=sha256(readFileSync(source))
  const run=name=>fitScanDetail(args(name,'--scatter','75'),stages())
  const report=await run('first')
  assert.deepEqual(calls,['geometry','bake','attach'])
  assert.equal(report.accepted,true)
  assert.equal(report.scatter,75)
  assert.equal(report.bake.strength,.8)
  assert.equal(report.bake.reachMm,1.5)
  assert.equal(report.bake.encodedDeg,2)
  const output=file('first/candidate.humanoit')
  const {doc,files}=readBundle(readFileSync(output))
  assert.equal(doc.look.mapFaceScatter,75)
  assert.equal(doc.attachments.faceReferenceLeft,undefined)
  assert.equal(doc.attachments.mapFaceNormal.id,sha256(image))
  assert.deepEqual(files['assets/'+sha256(image)],image)
  assert.deepEqual(doc.head,readBundle(readFileSync(file('first/geometry/candidate.humanoit'))).doc.head)
  assert.equal(statSync(file('first')).mode&0o077,0)
  assert.equal(statSync(output).mode&0o077,0)
  assert.deepEqual(await run('second'),report)
  assert.deepEqual(load(file('first/report.json')),report)
  assert.equal(sha256(readFileSync(source)),hash)
  await assert.rejects(run('first'),/new private/)
  const stale=args('third')
  stale[0]=output
  await assert.rejects(fitScanDetail(stale,stages()),/previous face normal/)
})

test('marks and an explicit turn run once, with private reference retention only on request',async t=>{
  const {file,save,args,stages}=study(t)
  const command=args('review','--turn','90','--keep-references')
  command[2]='--marks'
  command[3]=save('marks.json',{marks:Array.from({length:7},(_,i)=>[i,i+1])})
  await fitScanDetail(command,stages((name,report,flags)=>{
    if(name==='geometry'){
      assert.equal(get(flags,'marks'),command[3])
      assert.equal(get(flags,'turn'),'90')
    }else assert.ok(!flags.includes('--marks'))
  }))
  assert.ok(readBundle(readFileSync(file('review/candidate.humanoit'))).doc.attachments.faceReferenceLeft)
})

test('withheld geometry cannot start the normal bake or publish a candidate',async t=>{
  const {file,args,stages,calls}=study(t)
  const result=await fitScanDetail(args('blocked'),stages((name,report)=>{
    Object.assign(report,{accepted:false,flags:['motion']})
    return 1
  }))
  assert.deepEqual(calls,['geometry'])
  assert.deepEqual(result.flags,['motion'])
  assert.equal(load(file('blocked/report.json')).accepted,false)
  assert.ok(!existsSync(file('blocked/candidate.humanoit')))
})

test('failed guards, stale files and poor bakes stop before attachment',async t=>{
  const {args,file,stages,calls}=study(t)
  for(const [stage,mutate,reason] of [
    ['geometry',r=>{r.fit.guard.clean=false},/geometry did not pass/i],
    ['geometry',r=>{delete r.fit.frameCheck},/geometry did not pass/i],
    ['geometry',r=>{r.fit.frameCheck.status='mismatch'},/geometry did not pass/i],
    ['geometry',r=>{r.fit.frameCheck.status='insufficient'},/geometry did not pass/i],
    ['geometry',r=>{r.flags.push('motion')},/geometry did not pass/i],
    ['geometry',r=>{r.candidateSha256='changed'},/fitted project changed/],
    ['bake',r=>{r.projectSha256='changed'},/different geometry/],
    ['bake',r=>{r.registration={matrix:[]}},/different geometry/],
    ['bake',r=>{r.scanSha256='other'},/different geometry/],
    ['bake',r=>{r.meanEncodedDeg=9},/did not improve/],
    ['bake',r=>{r.coverage=.1},/lacked coverage/]
  ]){
    const name='trial-'+calls.length
    await assert.rejects(fitScanDetail(args(name),stages((s,report)=>{if(stage===s)mutate(report)})),reason)
    assert.ok(!existsSync(file(name+'/candidate.humanoit')))
  }
  assert.ok(!calls.includes('attach'))
})

test('invalid options, nonlocal verification and Git output fail before starting any stage',async t=>{
  const {args,file,stages,calls}=study(t)
  for(const flags of [['--scatter','105'],['--web-url','http://localhost:1'],['--verify-url','https://example.org'],
    ['--verify-url','http://127.0.0.1@example.org'],['--marks','other']])
    await assert.rejects(fitScanDetail(args('invalid',...flags),stages()))
  mkdirSync(file('.git'))
  await assert.rejects(fitScanDetail(args('invalid'),stages()),/outside Git/)
  assert.deepEqual(calls,[])
})

test('the actual command rejects a mismatched scan before any package, browser or map work',t=>{
  const {args,file}=study(t)
  writeFileSync(file('shape.obj'),'v 0 0 0\nv 2 0 0\nv 0 1 0\nf 1 2 3\n')
  const cli=fileURLToPath(new URL('../../scripts/precision/fit-scan-detail.mjs',import.meta.url))
  const child=spawnSync(process.execPath,[cli,...args('bad-scan')],{encoding:'utf8'})
  assert.equal(child.status,2)
  assert.match(child.stderr,/different scan/)
  assert.doesNotMatch(child.stderr,/Loading the saved wearer/)
  assert.ok(!existsSync(file('bad-scan/bake')))
  assert.ok(!existsSync(file('bad-scan/candidate.humanoit')))
})
