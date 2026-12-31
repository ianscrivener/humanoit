import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {registerHooks} from 'node:module'
import {gzipSync} from 'node:zlib'
import {unzlibSync} from 'fflate'
import {readMetaHumanProject,buildMetaHumanProject,capRows,capWarnings} from '../../src/metahuman/project.js'
import {noBodyColour,notCarried} from '../../src/metahuman/read.js'
import {readBodyState,readFaceState,writeFaceState,vertices,bones} from '../../src/state/binary.js'
import {int,float,bool,enumValue,struct,nameValue,character,body5,body15,face,png,path,decompress} from './fixture.mjs'

// The project and its check are the real ones. No character package is needed.
const tables={'posing/solver-data.js':{drivers:[],twists:[],count:0,packed:gzipSync(Buffer.alloc(0)).toString('base64')}}
const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default '+JSON.stringify(tables)}
  return next(url,ctx)
}})
const {project}=await import('../../src/app/models.js')
const {normalizeProject}=await import('../../src/app/storage.js')
hooks.deregister()

// The character runtime is not loaded here. These stand in for it.
const body={base:new Float32Array(3*vertices),basis:new Float32Array(0),basisIds:new Uint16Array(0),
  basisOffsets:new Uint32Array(vertices+1),rawNames:['a'],jointRotation:new Float32Array(4*bones),
  head:{reliefCount:4},native:{archiveRaw:()=>new Float32Array(429).fill(.5)},
  fitter:{fitter:{fromRaw:()=>new Float64Array(288).fill(.25)}}}
const tools=(changes={})=>({
  project,
  encodeBody:(b,frame,{type})=>({version:15,gui:new Float32Array(580),targets:[],v:new Float32Array(3*vertices),
    j:new Float32Array(3*bones),seam:new Float32Array(),positions:new Float32Array(3*vertices),
    joints:new Float32Array(3*bones),axes:new Float32Array(9*bones),delta:.5,floor:false,locks:[],faceBlend:1,
    faceState:null,scale:1,evaluatePose:false,type}),
  residuals:()=>({v:new Float32Array(3*vertices),j:new Float32Array(3*bones),seam:new Float32Array()}),
  savedTargets:(b,{targets})=>({0:targets.Height}),...changes
})
function store(){
  const files=new Map()
  return {files,save:async(bytes,name,meta)=>{
    const id=createHash('sha256').update(bytes).digest('hex')
    files.set(id,bytes)
    return {id,name,...meta}
  }}
}
async function build(bytes,{change,clone=false,...options}={}){
  const read=await readMetaHumanProject(bytes,{decompress})
  change?.(read)
  const kept=store()
  const out=await buildMetaHumanProject(clone?structuredClone(read):read,{body,tools:tools(),save:kept.save,...options})
  // Every built project is one which the editor opens without losing anything.
  const opened=normalizeProject(structuredClone(out.state))
  for(const key of ['name','prior','sourceRaw','solved','bodyDelta','targets','attachments'])
    assert.deepEqual(opened[key],out.state[key],key)
  for(const [key,value] of Object.entries(out.state.head))assert.deepEqual(opened.head[key],value,'head.'+key)
  for(const key of ['textureOverrides','textureDirectX','mapFaceDetail','creatorEyes','eyeSource'])
    assert.deepEqual(opened.look[key],out.state.look[key],key)
  return {...out,files:kept.files}
}
const states=(version=1)=>({body:body5({targets:[['Height',170]]}),face:face(version)})
const changedFace=changes=>writeFaceState({...readFaceState(face(2)),...changes})
const solid=(rgba=[10,20,30,255],size=32)=>({width:size,height:size,
  stored:Uint8Array.from({length:4*size*size},(_,i)=>rgba[[2,1,0,3][i%4]])})
const texture=solid()
const rows=(report,part)=>report.rows.filter(row=>row.part===part)
const settings=(face,index)=>({
  props:{FaceEvaluationSettings:struct('FaceEvaluationSettings',face)},
  skin:index===undefined?{}:{Skin:struct('SkinProperties',{FaceTextureIndex:int(index)})}
})
const withSettings=(values,index)=>character({states:states(),...settings(values,index)})
const firstPixel=bytes=>{
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  for(let p=8;p<bytes.length;p+=12+view.getUint32(p))
    if(String.fromCharCode(...bytes.subarray(p+4,p+8))==='IDAT')
      return Array.from(unzlibSync(bytes.subarray(p+8,p+8+view.getUint32(p))).subarray(1,4))
}
async function refused(bytes,message,options={}){
  const kept=store()
  await assert.rejects(build(bytes,{...options,save:kept.save}),error=>{
    assert.match(error.message,message)
    assert.ok(error.report.rows.length&&error.report.rows.every(row=>row.use==='not-applied'))
    return true
  })
  assert.equal(kept.files.size,0)
}

for(const version of [1,2])test('body and face '+version+' go into one neutral project with maps',async()=>{
  const {state,report,files}=await build(character({states:states(version),synthesized:{Normal:png(32,32)},
    overrides:{face:{Basecolor:path('T_D'),Basecolor_Animated_CM1:path('T_N')},
      body:{Body_Basecolor:path('T_D'),Body_Normal:path('T_N'),Chest_Basecolor:path('T_D')}},
    textures:{T_D:solid([10,20,30,128]),T_N:texture}}))
  assert.equal(state.preset,'neutral')
  assert.equal(state.name,'Hero')
  assert.equal(state.pose,'a')
  assert.equal(state.bodyDelta,.5)
  assert.ok(!('metahumanReport' in state))
  const saved=key=>files.get(state.attachments[key].id)
  assert.equal(readBodyState(saved('body')).version,15)
  assert.equal(readFaceState(saved('face')).version,3)
  assert.equal(state.head.preset,'dna:'+state.attachments.face.id)
  assert.deepEqual(Object.keys(state.attachments).sort(),
    ['body','face','mapBodyBaseColor','mapBodyNormal','mapFaceBaseColor','mapFaceNormal'])
  assert.equal(state.attachments.mapBodyBaseColor.id,state.attachments.mapFaceBaseColor.id)
  assert.deepEqual([state.attachments.mapFaceBaseColor.width,state.attachments.mapFaceNormal.width],[32,32])
  assert.deepEqual(firstPixel(saved('mapFaceBaseColor')),[10,20,30])
  assert.match(rows(report,'Basecolor')[0].deviation,/alpha is not kept/)
  assert.doesNotMatch(rows(report,'Body_Normal')[0].deviation??'',/alpha/)
  const {textureOverrides,textureDirectX,shade,mapFaceDetail}=state.look
  assert.deepEqual([textureOverrides,textureDirectX,shade,mapFaceDetail],[true,true,'studio',0])
  assert.ok(rows(report,'Basecolor_Animated_CM1').every(row=>row.use==='not-applied'))
  assert.equal(rows(report,'Chest_Basecolor')[0].reason,notCarried)
  assert.equal(rows(report,'body measurements')[0].reason,'Not carried over: Height 170.')
  assert.match(rows(report,'head seat')[0].deviation,/head comes from the face state.*neck transition/)
  assert.ok(!rows(report,'body type').length)
})

test('without maps the look stays, and a base color alone leaves the normal convention',async()=>{
  const fresh=project('neutral').look
  const plain=await build(character({states:states()}))
  assert.deepEqual(plain.state.look,fresh)
  const color=await build(character({states:states(),synthesized:{Basecolor:png(32,32)}}))
  assert.equal(color.state.look.textureOverrides,true)
  assert.equal(color.state.look.textureDirectX,fresh.textureDirectX)
})

test('a synthesized body colour is not drawn and its row says why',async()=>{
  const {state,report}=await build(character({states:states(),
    synthesized:{Basecolor:png(32,32),Body_Basecolor:png(33,33)}}))
  assert.equal(state.attachments.mapBodyBaseColor,undefined)
  assert.equal(state.attachments.mapFaceBaseColor.width,32)
  assert.deepEqual(rows(report,'Body_Basecolor').map(row=>[row.use,row.reason]),[['not-applied',noBodyColour]])
})

test('a current body keeps its measurements, and another type and symmetry are kept or named',async()=>{
  const current=body15({targets:[['Height',170]],delta:.25})
  const {state}=await build(character({states:{body:current,face:changedFace({symmetry:false})}}))
  assert.deepEqual(state.targets,{0:170})
  assert.equal(state.solved.length,429)
  assert.equal(state.bodyDelta,.25)
  assert.equal(state.head.symmetry,false)
  const other=await build(character({states:{body:body5({type:3}),face:face(1)}}))
  assert.equal(rows(other.report,'body type')[0].reason,'Type 3 is stored as a parametric body.')
  assert.deepEqual(other.state.targets,{})
  assert.equal(other.state.solved,null)
})

test('identity strength, head scale and relief are carried over',async()=>{
  const {state,report}=await build(withSettings({GlobalDelta:float(.5),HeadScale:float(1.25),HighFrequencyDelta:float(.75)},3))
  const {detailScale,globalDelta,scale,hfStrength,hfVariant}=state.head
  assert.deepEqual({detailScale,globalDelta,scale,hfStrength,hfVariant},
    {detailScale:.5,globalDelta:1,scale:1.25,hfStrength:.75,hfVariant:4})
  for(const part of ['GlobalDelta','HeadScale','HighFrequencyDelta','FaceTextureIndex'])
    assert.equal(rows(report,part)[0].use,'applied',part)
  assert.equal(rows(report,'settings')[0].use,'applied')
  assert.equal(rows(report,'GlobalDelta')[0].deviation,'The face state had 1.')
  assert.ok(!rows(report,'HeadScale')[0].deviation)
})

test('relief is off at strength zero, the first one without an index and refused when missing',async()=>{
  const off=await build(withSettings({HighFrequencyDelta:float(0)},2))
  assert.deepEqual([off.state.head.hfStrength,off.state.head.hfVariant],[0,0])
  assert.equal(rows(off.report,'HighFrequencyDelta')[0].use,'applied')
  assert.equal(rows(off.report,'FaceTextureIndex')[0].use,'not-applied')
  const absent=await build(withSettings({}))
  const {detailScale,scale,hfStrength,hfVariant}=absent.state.head
  assert.deepEqual({detailScale,scale,hfStrength,hfVariant},{detailScale:1,scale:1,hfStrength:1,hfVariant:1})
  assert.ok(!rows(absent.report,'HighFrequencyDelta').length&&!rows(absent.report,'GlobalDelta').length)
  const missing=await build(withSettings({},4))
  assert.equal(missing.state.head.hfVariant,0)
  assert.equal(rows(missing.report,'FaceTextureIndex')[0].reason,'This surface relief is not available.')
  const none=await build(withSettings({},0),{body:{...body,head:undefined}})
  assert.equal(none.state.head.hfVariant,0)
})

test('values outside the range are limited and invalid ones are named',async()=>{
  const {state,report}=await build(withSettings({GlobalDelta:float(5),HeadScale:float(.1),HighFrequencyDelta:float(-1)}))
  assert.deepEqual([state.head.detailScale,state.head.scale,state.head.hfStrength],[2,.75,0])
  assert.match(rows(report,'GlobalDelta')[0].deviation,/^Changed from 5 to 2\./)
  const bad=await build(withSettings({HeadScale:float(NaN)}))
  assert.equal(bad.state.head.scale,1)
  assert.deepEqual([rows(bad.report,'HeadScale')[0].use,rows(bad.report,'HeadScale')[0].reason],
    ['not-applied','The value is not valid.'])
})

test('the other settings are named by kind',async()=>{
  const group=struct('Group',{A:float(1)})
  const {report}=await build(character({states:states(),...settings({Unheard:float(1)},0),
    props:{FaceEvaluationSettings:struct('FaceEvaluationSettings',{Unheard:float(1)}),EyesSettings:group,MakeupSettings:group,
      ViewportSettings:group,ThumbnailAux_Face:nameValue('x'),SynthesizedFaceTexturesInfo:group,HeadModelSettings:group},
    skin:{Skin:struct('SkinProperties',{Roughness:float(1)})}}))
  for(const part of ['skin tone and material','makeup','editor data']){
    assert.equal(rows(report,part).length,1,part)
    assert.equal(rows(report,part)[0].reason,notCarried,part)
  }
  assert.equal(rows(report,'other settings')[0].reason,'Not carried over: Unheard, HeadModelSettings.')
  const bare=await build(character({states:states()}))
  assert.ok(!rows(bare.report,'skin tone and material').length&&!rows(bare.report,'eye settings').length)
  const unworn=await build(character({states:states(),
    props:{MakeupSettings:struct('Group',{A:float(0),B:nameValue('None')})}}))
  assert.ok(!rows(unworn.report,'makeup').length)
})

// A colour is stored in Unreal's own binary form, not as tagged properties.
const linear=(...rgba)=>[['StructProperty',['LinearColor']],8,w=>rgba.forEach(x=>w.f32(x))]
const group=values=>struct('Group',values)
const eyes=values=>({EyesSettings:group({EyeLeft:group(values),EyeRight:group(values)})})
const authored={Iris:group({IrisPattern:enumValue('EAnyEnum','EAnyEnum::Iris007'),GlobalTint:linear(.5,.25,.125,1)}),
  Pupil:group({Dilation:float(9)}),Sclera:group({Tint:linear(.75,.5,.25,1),bUseCustomTint:bool(false)})}
const eyeRows=report=>rows(report,'eye settings')

test('the eyes of the file go into the look',async()=>{
  const {state,report}=await build(character({states:states(),props:eyes(authored)}))
  assert.equal(state.look.eyeSource,'creator')
  for(const side of ['EyeLeft','EyeRight']){
    const {Iris,Pupil,Sclera}=state.look.creatorEyes[side]
    assert.deepEqual([Iris.IrisPattern,Iris.GlobalTint,Pupil.Dilation],['Iris007',[.5,.25,.125,1],1.2])
    assert.deepEqual([Sclera.Tint,Sclera.bUseCustomTint],[[.75,.5,.25,1],false])
  }
  // The missing names take more than one row.
  const found=eyeRows(report),[applied,missing]=found,limited=found.at(-1)
  assert.ok(found.length>3&&found.slice(1).every(row=>row.reason.length<=300&&row.reason.endsWith('.')))
  assert.ok(found.slice(1,-1).every(row=>row.use==='replaced'&&row.reason.startsWith('Not read from the file')))
  assert.ok(found.every(row=>row.source==='settings'&&row.read==='read'))
  assert.equal(applied.use,'applied')
  assert.equal(applied.deviation,'Drawn with Humanoit\'s own iris and sclera maps, so the eyes can differ from Unreal.')
  assert.equal(missing.use,'replaced')
  assert.match(missing.reason,/^Not read from the file, Humanoit's values are used: Iris\.IrisRotation, /)
  assert.deepEqual([limited.use,limited.reason],
    ['replaced','Outside the range of the editor, changed: Pupil.Dilation from 9 to 1.2.'])
  assert.equal(rows(report,'settings')[0].use,'applied')
  assert.ok(!rows(report,'other settings').length)
})

test('the eyes and the maps both change the look',async()=>{
  const {state}=await build(character({states:states(),synthesized:{Normal:png(32,32)},props:eyes(authored)}))
  const {textureOverrides,textureDirectX,eyeSource}=state.look
  assert.deepEqual([textureOverrides,textureDirectX,eyeSource],[true,true,'creator'])
  assert.equal(state.look.creatorEyes.EyeLeft.Iris.IrisPattern,'Iris007')
})

test('eyes without a valid value keep those of the project and are named',async()=>{
  const {state,report}=await build(character({states:states(),
    props:{EyesSettings:group({EyeLeft:group({Pupil:group({Dilation:float(NaN)})}),Lens:float(1)})}}))
  assert.deepEqual(state.look,project('neutral').look)
  assert.deepEqual(eyeRows(report).map(row=>[row.use,row.reason]),[
    ['replaced','Not read from the file, Humanoit\'s values are used: EyeLeft.Iris, EyeLeft.Pupil.Feather, EyeLeft.Cornea, EyeLeft.Sclera, EyeRight.'],
    ['not-applied','The value is not valid: EyeLeft.Pupil.Dilation.'],
    ['not-applied','Not carried over: Lens.']
  ])
})

test('a long list of eye names is split into rows within the limit',async()=>{
  const names=Array.from({length:60},(_,i)=>'Unheard'+i)
  const {report}=await build(character({states:states(),
    props:eyes(Object.fromEntries(names.map(name=>[name,float(1)])))}))
  const unknown=eyeRows(report).filter(row=>row.reason.startsWith('Not carried over: '))
  assert.ok(unknown.length>1)
  assert.ok(eyeRows(report).every(row=>row.reason.length<=300))
  assert.deepEqual(unknown.flatMap(row=>row.reason.slice(18,-1).split(', ')),names)
})

test('maps the editor does not open are left out',async()=>{
  const {state,report}=await build(character({states:states(),synthesized:{Normal:png(16,32),Basecolor:png(8192,8192)},
    overrides:{body:{Body_Basecolor:path('T_S')}},textures:{T_S:solid([1,2,3,255],16)}}))
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  for(const part of ['Normal','Basecolor','Body_Basecolor']){
    assert.equal(rows(report,part)[0].use,'not-applied',part)
    assert.match(rows(report,part)[0].reason,/32 px to 8K/)
  }
})

test('a map file above the limit and one which was not read are named',async()=>{
  const bytes=character({states:states(),overrides:{face:{Basecolor:path('T_D'),Normal:path('T_D')}},textures:{T_D:texture}})
  const large=await build(bytes,{change:({images})=>{images['Hero/T_D.uasset'].bytes={length:40e6+1}}})
  assert.equal(rows(large.report,'Basecolor')[0].reason,'The map file is larger than the editor accepts.')
  const lost=await build(bytes,{change:({images})=>{delete images['Hero/T_D.uasset']}})
  assert.equal(rows(lost.report,'Normal')[0].reason,'The map was not read.')
  assert.deepEqual(Object.keys(lost.state.attachments).sort(),['body','face'])
})

test('a missing body or face stops with a report and saves nothing',async()=>{
  for(const [kind,given] of [['body',{face:face(1)}],['face',{body:body5()}]])
    await refused(character({states:given}),new RegExp('Cannot import this character\\. '+kind+' state'))
})

test('a face or body the editor refuses stops before saving',async()=>{
  const given=changes=>character({states:{body:body5(),face:face(1),...changes}})
  await refused(given({face:changedFace({factor:3})}),/face detail scale/)
  await refused(given({face:changedFace({markers:Array.from({length:513},(_,i)=>i)})}),/512 landmarks/)
  await refused(given({body:body15({delta:2})}),/body delta/)
})

test('control vectors and measurements the editor refuses stop before saving',async()=>{
  const bytes=character({states:states()})
  const raw=value=>({...body,native:{archiveRaw:()=>value}})
  const prior=value=>({...body,fitter:{fitter:{fromRaw:()=>value}}})
  for(const value of [new Float32Array(428),new Float32Array(429).fill(NaN),new Float32Array(429).fill(500)])
    await refused(bytes,/body controls/,{body:raw(value)})
  for(const value of [new Float64Array(289),new Float64Array(288).fill(Infinity),new Float64Array(288).fill(-501)])
    await refused(bytes,/body controls/,{body:prior(value)})
  const measured=character({states:{body:body15({targets:[['Height',170]]}),face:face(1)}})
  for(const value of [NaN,1001])await refused(measured,/body controls/,{tools:tools({savedTargets:()=>({0:value})})})
})

test('a failed save carries the report',async()=>{
  const save=async()=>{throw Error('no space')}
  await assert.rejects(build(character({states:states()}),{save}),error=>{
    assert.equal(error.message,'Cannot import this character. no space')
    assert.ok(error.report.rows.length)
    return true
  })
})

test('an Epic texture is named',async()=>{
  const {state,report}=await build(character({states:states(),overrides:{face:{Basecolor:'/MetaHuman/Skin/T_D.T_D'}}}))
  assert.deepEqual(Object.keys(state.attachments).sort(),['body','face'])
  assert.equal(rows(report,'Basecolor')[0].read,'needs-epic')
  assert.ok(rows(report,'Basecolor').every(row=>row.use==='not-applied'))
})

test('a long report is cut and says so',async()=>{
  const overrides=Object.fromEntries(Array.from({length:260},(_,i)=>['Unknown'+i,path('T'+i)]))
  const {report}=await build(character({states:states(),overrides:{face:overrides}}))
  assert.equal(report.rows.length,200)
  assert.match(report.rows.at(-1).reason,/^\d+ more rows were left out\.$/)
  assert.ok(report.rows.every(row=>Object.values(row).every(value=>value.length<=300)))
})

test('rows and warnings are capped in number and length',()=>{
  const long='x'.repeat(301),many=Array.from({length:201},()=>({part:long,read:'unread',source:undefined}))
  const out=capRows(many)
  assert.equal(out.length,200)
  assert.deepEqual(Object.keys(out[0]),['part','read'])
  assert.equal(out[0].part.length,300)
  assert.equal(out.at(-1).reason,'2 more rows were left out.')
  assert.equal(capRows(many.slice(1)).length,200)
  assert.equal(capRows(many.slice(1)).at(-1).part.length,300)
  const warnings=capWarnings(Array(201).fill(long))
  assert.deepEqual([warnings.length,warnings[0].length],[200,300])
})

test('what was read survives a structured clone',async()=>{
  const bytes=character({states:states(),synthesized:{Normal:png(32,32)},
    overrides:{face:{Basecolor:path('T_D')},body:{Body_Basecolor:path('T_D')}},textures:{T_D:texture}})
  const read=await readMetaHumanProject(bytes,{decompress})
  assert.deepEqual(Object.keys(read.images),['Hero/T_D.uasset'])
  const direct=await build(bytes),cloned=await build(bytes,{clone:true})
  assert.deepEqual(cloned.state,direct.state)
  assert.equal(cloned.files.size,direct.files.size)
})
