import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strToU8,zipSync} from 'fflate'
import {png} from '../../src/hair-studio/locks/game-glb.js'
import {linearPng} from '../../src/platform/linear-png.js'
import {transferPlan} from '../../src/character/texture-transfer.js'
import {directionCheck,discrepancy} from '../../scripts/fit/normal-study/directions.mjs'
import {faceTile} from '../../scripts/fit/normal-study/uv.mjs'
import {decodeNormal,composeNormal} from '../../scripts/fit/normal-study/normal.mjs'
import {attachNormal,readBundle,sha256,verifyGroomTarget} from '../../scripts/fit/normal-study/project.mjs'

test('web chart conversion never reinterprets indexed facial hair on a different mesh',()=>{
  for(const key of ['beardSites','mustacheSites']){
    const look={faceGroomPhoto:{[key]:{sites:[1,3,8]}}}
    assert.throws(()=>verifyGroomTarget(look,'old','new'),/different mesh/)
    assert.throws(()=>verifyGroomTarget(look,undefined,'new'),/different mesh/)
    assert.doesNotThrow(()=>verifyGroomTarget(look,'same','same'))
    look.fiberRecipe={topology:'saved'}
    assert.throws(()=>verifyGroomTarget(look,'new','new'),/different mesh/)
    assert.doesNotThrow(()=>verifyGroomTarget(look,'old','saved'))
  }
  assert.doesNotThrow(()=>verifyGroomTarget({faceGroomPhoto:{brow:[]}},'old','new'))
  const browOnly={faceGroomPhoto:{lengths:{brow:{version:1,data:['AAAA']}}}}
  assert.throws(()=>verifyGroomTarget(browOnly,'new','new'),/different mesh/)
  browOnly.fiberRecipe={version:1,topology:'old'}
  assert.throws(()=>verifyGroomTarget(browOnly,'old','new'),/different mesh/)
  assert.doesNotThrow(()=>verifyGroomTarget(browOnly,'old','old'))
})

const n=32,flat=[128,128,255],up=[128,204,230],right=[204,128,230]
function image(first=up,last=flat,{size=n,alpha=255}={}){
  const bytes=new Uint8Array(4*size*size)
  for(let i=0;i<bytes.length;i+=4)bytes.set([...flat,255],i)
  bytes.set([...first,alpha])
  bytes.set([...last,255],bytes.length-4)
  return png(size,bytes)
}
function fixture(look={},maps={}){
  const groom=strToU8('existing hair'),library=strToU8('{"wardrobe":[]}')
  const doc={version:3,engine:'epic',head:{identity:[.7,.22]},wardrobeHash:sha256(library),
    look:{shade:'studio',renderStyle:'realistic',skinNormal:89,skinLines:100,skinTexture:84,...look},
    attachments:{groom:{id:sha256(groom),name:'existing style'}}}
  const files={'wardrobe.json':library,['assets/'+sha256(groom)]:groom}
  for(const [name,data] of Object.entries(maps)){
    const id=sha256(data)
    doc.attachments[name]={id,name,width:n,height:n}
    files['assets/'+id]=data
  }
  files['project.json']=strToU8(JSON.stringify(doc))
  return zipSync(files)
}
function manifest(source,normal){
  return {chart:'original',format:'Face 1001, OpenGL +Y, linear RGBA8, opaque, top row v=1',
    projectSha256:sha256(source),normalSha256:sha256(normal),size:n}
}

test('split UVs preserve native +V, separate the body tile and require correct welds',()=>{
  const uv=[.75,1,.2,.3,.1,.1,1.1,.2,1.25,.5,1.3,.2]
  const mesh={indices:[0,1,2,3,5,4],baseIndex:[7,8,9,9,3,4],triangles:[7,8,9,9,4,3],uv}
  const a=faceTile(mesh),b=faceTile({...mesh,nativeOnly:true,tileUV:uv.map((v,i)=>i%2?v:v/2)})
  assert.equal(a.chart,'original')
  assert.equal(b.chart,'petite-v1')
  assert.deepEqual(a.uv,Float32Array.from(uv))
  assert.deepEqual(a.uv,b.uv)
  assert.deepEqual([...b.face],[1,0])
  assert.throws(()=>faceTile({...mesh,triangles:[7,8,9,9,3,4]}),/correspondence/)
})

test('RGB and RGBA readback retains signed directions and rejects invalid vectors or PNGs',()=>{
  const data=image(up,right),{rgb,active}=decodeNormal(data)
  assert.equal(active,2)
  assert.deepEqual([...rgb.slice(0,3)],up)
  assert.deepEqual([...rgb.slice(-3)],right)
  assert.deepEqual(decodeNormal(linearPng(rgb,n,n,3)).rgb,rgb)
  assert.throws(()=>decodeNormal(image([128,128,0])),/Invalid tangent/)
  assert.throws(()=>decodeNormal(image([255,255,255])),/Invalid tangent/)
  assert.throws(()=>decodeNormal(image(up,right,{alpha:254})),/opaque/)
  assert.throws(()=>decodeNormal(image(up,right,{size:31})),/square/)
  assert.throws(()=>decodeNormal(linearPng(rgb.slice(n*3),n,n-1,3)),/square/)
  data[15]^=1
  assert.throws(()=>decodeNormal(data),/Damaged PNG/)
})

test('only the requested normal attachment and controls change, with deterministic replay',()=>{
  const src=fixture(),normal=image(),bake=manifest(src,normal),before=readBundle(src)
  const {bytes,report}=attachNormal(src,normal,bake,{strength:65})
  assert.equal(sha256(src),bake.projectSha256)
  assert.equal(sha256(bytes),report.candidateSha256)
  assert.equal(sha256(attachNormal(src,normal,bake,{strength:65}).bytes),report.candidateSha256)
  const {files,doc}=readBundle(bytes)
  const slot=doc.attachments.mapFaceNormal
  assert.equal(slot.chart,undefined)
  assert.equal(slot.id,bake.normalSha256)
  assert.deepEqual(files['assets/'+slot.id],normal)
  assert.deepEqual(doc.look,{...before.doc.look,textureOverrides:true,mapFaceStrength:65,mapFaceDetail:100})
  assert.deepEqual(doc.head,before.doc.head)
  assert.deepEqual(doc.attachments.groom,before.doc.attachments.groom)
  for(const [name,data] of Object.entries(before.files))
    if(name!=='project.json')assert.deepEqual(files[name],data)
})

test('DirectX remains enabled and file green is flipped without reversing scanlines',()=>{
  const src=fixture({textureDirectX:true}),normal=image(up,right)
  const {bytes,report}=attachNormal(src,normal,{...manifest(src,normal),chart:'petite-v1'})
  const {files,doc}=readBundle(bytes),rgb=decodeNormal(files['assets/'+report.assetSha256]).rgb
  assert.equal(doc.attachments.mapFaceNormal.chart,'petite-v1')
  assert.equal(doc.look.textureDirectX,true)
  assert.deepEqual([...rgb.slice(0,3)],[128,51,230])
  assert.deepEqual([...rgb.slice(-3)],[204,127,230])
  const repeated={...manifest(bytes,normal),chart:'petite-v1'}
  assert.throws(()=>attachNormal(bytes,normal,repeated),/already attached/)
})

test('face scattering is opt-in, independent of strength, and preserves existing settings',()=>{
  const src=fixture(),normal=image(),bake=manifest(src,normal)
  const initial=attachNormal(src,normal,bake)
  assert.equal(readBundle(initial.bytes).doc.look.mapFaceScatter,undefined)
  assert.equal(initial.report.scatter,0)
  const next=attachNormal(src,normal,bake,{strength:65,scatter:100})
  assert.equal(next.report.scatter,100)
  const {look}=readBundle(next.bytes).doc
  assert.equal(look.mapFaceScatter,100)
  assert.equal(look.mapFaceStrength,65)
  const existing=fixture({mapFaceScatter:42})
  assert.equal(attachNormal(existing,normal,manifest(existing,normal)).report.scatter,42)
  for(const scatter of [-1,101,Infinity,NaN,'100'])
    assert.throws(()=>attachNormal(src,normal,bake,{scatter}),/scatter/)
})

test('signed world-space check detects flipped channels on rotated and mirrored UV charts',()=>{
  const positions=new Float32Array([0,0,0,1,0,.18,.2,1,.3])
  const triangles=Uint32Array.of(0,1,2),source={indices:triangles,uv:[0,0,1,0,0,1]}
  const changed=positions.slice()
  changed[0]=.003
  assert.ok(Math.abs(discrepancy(positions,changed).max-3)<1e-5)
  assert.throws(()=>discrepancy(positions,changed.slice(1)),/Mismatched/)
  for(const directX of [true,false])for(const uv of [[1,0,1,1,0,0],[1,0,0,0,1,1]]){
    const target={indices:triangles,uv}
    const original=new Uint8Array(n*n*4)
    for(let i=0;i<original.length;i+=4)original.set([168,directX?77:178,237,255],i)
    const transfer=transferPlan(source,target,n,0,null,{positions,triangles})
    const {data}=transfer({data:original,size:n,channels:4,normal:true,directX})
    const native=data.filter((_,i)=>i%4!==3)
    const check=()=>directionCheck({positions,triangles,source,target,original,native,size:n,directX})
    const good=check()
    assert.ok(good.signedDegrees.max<.5)
    assert.ok(good.signedDegrees.samples>400)
    assert.ok(good.invertedGreenDegrees.mean>20)
    assert.ok(good.invertedRedDegrees.mean>20)
    for(let i=1;i<native.length;i+=3)native[i]=255-native[i]
    const wrong=check()
    assert.ok(wrong.signedDegrees.mean>20)
    assert.ok(wrong.invertedGreenDegrees.max<.5)
  }
})

test('existing normal directions compose, leaving inactive areas and previous finish intact',()=>{
  const base=image(right,up),normal=image(up),settings={textureOverrides:true,mapFaceDetail:40,mapFaceStrength:77}
  const src=fixture(settings,{mapFaceNormal:base})
  const {bytes,report}=attachNormal(src,normal,manifest(src,normal))
  const {files,doc}=readBundle(bytes),rgb=decodeNormal(files['assets/'+report.assetSha256]).rgb
  assert.equal(report.combinedWith,sha256(base))
  assert.equal(doc.look.mapFaceDetail,40)
  assert.equal(doc.look.mapFaceStrength,77)
  assert.equal(files['assets/'+sha256(base)],undefined)
  assert.ok(rgb[0]>185&&rgb[1]>200&&rgb[2]<215)
  assert.deepEqual([...rgb.slice(-3)],up)
  const strong=decodeNormal(image([238,128,191]))
  assert.throws(()=>composeNormal(strong,strong),/behind/)
  assert.throws(()=>composeNormal(decodeNormal(base),decodeNormal(image(up,flat,{size:64}))),/size/)
})

test('source hashes, chart, size, original library, active materials and shared controls are enforced',()=>{
  const src=fixture(),normal=image(),bake=manifest(src,normal)
  for(const patch of [{chart:'body'},{format:'sRGB'},{size:64},{projectSha256:''},{normalSha256:''}])
    assert.throws(()=>attachNormal(src,normal,{...bake,...patch}))
  for(const strength of [0,NaN,101])assert.throws(()=>attachNormal(src,normal,bake,{strength}),/strength/)
  const empty=image(flat)
  assert.throws(()=>attachNormal(src,empty,manifest(src,empty)),/Missing detail/)
  const inactive=fixture({}, {mapFaceRoughness:normal})
  assert.throws(()=>attachNormal(inactive,normal,manifest(inactive,normal)),/inactive maps/)
  const mapped=fixture({textureOverrides:true},{mapFaceRoughness:normal})
  assert.throws(()=>attachNormal(mapped,normal,manifest(mapped,normal),{strength:50}),/shared/)
  assert.throws(()=>attachNormal(mapped,normal,{...manifest(mapped,normal),chart:'petite-v1'}),/same UV chart/)
  const anime=fixture({renderStyle:'anime'})
  assert.throws(()=>attachNormal(anime,normal,manifest(anime,normal)),/Realistic Full/)
  const {files,doc}=readBundle(src)
  assert.throws(()=>readBundle(zipSync({...files,'wardrobe.json':strToU8('changed')})),/wardrobe/)
  assert.throws(()=>readBundle(zipSync({...files,['assets/'+doc.attachments.groom.id]:strToU8('changed')})),/Damaged/)
  assert.throws(()=>readBundle(zipSync({...files,'extra.txt':strToU8('unused')})),/Unexpected/)
})

test('CLI writes a private copy and never overwrites source or an existing output',t=>{
  const dir=mkdtempSync(join(tmpdir(),'normal-study-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const src=fixture(),normal=image(),source=join(dir,'source.humanoit'),out=join(dir,'new')
  writeFileSync(source,src)
  writeFileSync(join(dir,'normal.png'),normal)
  writeFileSync(join(dir,'report.json'),JSON.stringify(manifest(src,normal)))
  const run=()=>spawnSync(process.execPath,[fileURLToPath(new URL('../../scripts/fit/normal-study/attach.mjs',import.meta.url)),source,dir,'--out',out,'--scatter','100'],{encoding:'utf8'})
  const first=run()
  assert.equal(first.status,0,first.stderr)
  const output=join(out,'candidate.humanoit'),hash=sha256(readFileSync(output))
  assert.equal(hash,JSON.parse(first.stdout).candidateSha256)
  assert.equal(JSON.parse(first.stdout).scatter,100)
  assert.equal(statSync(output).mode&0o077,0)
  assert.equal(statSync(out).mode&0o077,0)
  const again=run()
  assert.notEqual(again.status,0)
  assert.match(again.stderr,/new output folder/)
  assert.equal(sha256(readFileSync(output)),hash)
  assert.equal(sha256(readFileSync(source)),sha256(src))
})
