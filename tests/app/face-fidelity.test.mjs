import test from 'node:test'
import assert from 'node:assert/strict'
import {project} from '../../src/app/models.js'
import {normalizeProject,bundle,readProject,checkedRecipe} from '../../src/app/storage.js'
import {captureFace,sameFace,useFace} from '../../src/app/face-recipe.js'
import {restoreTab} from '../../src/app/reset.js'
import {faceDocument,faceJSON,readFaceFile,parseFace,applyFace} from '../../src/precision/document.js'
import {beardPresets,browPresets,fuzzPresets,fidelityControls,fidelityDefaults,fidelitySettings} from '../../src/portrait/fidelity-settings.js'
import {readFidelity} from '../../src/portrait/fidelity-file.js'
import {controlCatalog,setControls} from '../../src/automation/controls-catalog.js'
import {faceFidelityStudy} from '../../src/content/face-fidelity.js'
import {semantics} from '../../src/head/catalog.js'
import {EYE} from '../../src/head/archive.js'

const head={neutral(){},hasIdentity:()=>true}
const stroke=()=>({region:'beard',tool:'density',value:.52,radius:4,strength:.83,points:[[.03,1.52,.09]]})
function edited(){
  const s=project('neutral')
  Object.assign(s.look,{
    ...fidelityDefaults,faceFidelity:true,fiberQuality:'high',fiberOutput:'bake',
    fiberBakeMode:'exterior',fiberBakeReachMm:.2,fiberRootSize:4096,
    ...beardPresets.Shaved,mustacheLinked:false,mustacheLengthMm:4.1,
    mustacheColor:'#aa9988',browGray:13,browRoughness:74,fuzzDensity:0,skinMotionColor:172,
    faceGroom:[stroke()],faceGroomPhoto:{mustache:[Array(165).fill(20),null]}
  })
  s.head.expression.smileR=.7
  return s
}

test('legacy looks stay sparse and opt in explicitly, with separate bare and shaved cuts',()=>{
  const s=project('neutral')
  assert.deepEqual(readFidelity(normalizeProject(s).look),{})
  assert.deepEqual(fidelitySettings(s.look),fidelityDefaults)
  assert.equal(fidelityDefaults.faceFidelity,false)
  assert.equal(fidelitySettings({faceFidelity:'true'}).faceFidelity,false)
  assert.deepEqual(readFidelity(faceDocument(s.head,s.look).look),{})
  for(const recipes of [beardPresets,browPresets,fuzzPresets]){
    for(const patch of Object.values(recipes))assert.doesNotThrow(()=>readFidelity(patch))
  }
  assert.equal(beardPresets.Bare.beardDensity,0)
  assert.ok(beardPresets.Shaved.beardDensity>0)
  assert.equal(beardPresets.Shaved.beardLengthMm,0)
  assert.equal(beardPresets.Mustache.beardDensity,0)
  assert.ok(beardPresets.Mustache.beardMustacheDensity>0)
})

test('portable project, face preset and precision paths preserve edits without sharing brush data',async()=>{
  const s=edited()
  const other=project('neutral')
  const archive=await readProject(await bundle(s))
  const preset=checkedRecipe(captureFace(s))
  useFace(other,preset)
  assert.ok(sameFace(other,preset))
  const file=new Blob([faceJSON(faceDocument(s.head,s.look))])
  const decoded=parseFace(await readFaceFile(file),head)
  const applied=project('neutral')
  applyFace(applied,decoded)
  for(const state of [other,archive,applied]){
    assert.deepEqual(readFidelity(state.look),readFidelity(s.look))
    assert.equal(state.look.beardDensity,85)
    state.look.faceGroom[0].points[0][0]=0
    state.look.faceGroomPhoto.mustache[0][0]=0
  }
  for(const state of [s,preset,decoded]){
    assert.equal(state.look.faceGroom[0].points[0][0],.03)
    assert.equal(state.look.faceGroomPhoto.mustache[0][0],20)
  }
  assert.equal(applied.head.expression.smileR,.7)
  assert.equal(other.head.expression.smileR,undefined)
  applyFace(applied,faceDocument())
  assert.deepEqual(readFidelity(applied.look),{})
  useFace(other,captureFace(project('neutral')))
  assert.deepEqual(readFidelity(other.look),{})
})

test('default lashes and teeth replace edits only for an opted-in precision transfer',()=>{
  const s=project('neutral')
  s.look.creatorLashes={Lightness:.1,SaltAndPepper:.99}
  s.look.creatorDental={OralWetness:.9}
  applyFace(s,parseFace(faceDocument(),head))
  assert.equal(s.look.creatorLashes.SaltAndPepper,.99)
  assert.equal(s.look.creatorDental.OralWetness,.9)
  applyFace(s,parseFace(faceDocument({},{faceFidelity:true}),head))
  assert.equal(s.look.creatorLashes,undefined)
  assert.equal(s.look.creatorDental,undefined)
  const custom=faceDocument({},{faceFidelity:true,creatorLashes:{Lightness:.7},creatorDental:{OralWetness:.28}})
  applyFace(s,parseFace(custom,head))
  assert.equal(s.look.creatorLashes.Lightness,.7)
  assert.equal(s.look.creatorDental.OralWetness,.28)
})

test('the hair reset restores the saved cut, mode and strokes independently of skin motion and scalp',()=>{
  const base=edited(),s=project('neutral')
  Object.assign(s.look,{hairColor:'#334455',beardDensity:5,skinMotionColor:11})
  restoreTab(s,base,'Hair','Brows & lashes')
  assert.equal(s.look.faceFidelity,true)
  assert.equal(s.look.beardLengthMm,0)
  assert.equal(s.look.beardDensity,85)
  assert.equal(s.look.mustacheLengthMm,4.1)
  assert.equal(s.look.skinMotionColor,11)
  assert.equal(s.look.hairColor,'#334455')
  s.look.faceGroom.pop()
  assert.equal(base.look.faceGroom.length,1)
  const clean=project('neutral')
  restoreTab(s,clean,'Hair','Brows & lashes')
  assert.deepEqual(readFidelity(s.look),{skinMotionColor:11})
  restoreTab(s,clean,'Style','Skin')
  assert.deepEqual(readFidelity(s.look),{})
})

test('Style reset keeps the global switch and all hair edits while restoring the skin',()=>{
  const saved=project('neutral'),s=edited()
  Object.assign(s.look,{browFill:21,beardColor:'#112233',browDensity:32})
  const hair=readFidelity(s.look)
  for(const key of ['skinMotion','skinMotionColor','skinMotionProcedural','skinMotionRelief'])delete hair[key]
  restoreTab(s,saved,'Style','Skin')
  assert.equal(s.look.skinMotionColor,undefined)
  assert.deepEqual(readFidelity(s.look),hair)
  assert.equal(s.look.browFill,21)
  assert.equal(s.look.browDensity,32)
  assert.equal(s.look.beardDensity,85)
  assert.equal(s.look.beardColor,'#112233')
  restoreTab(s,saved,'Hair','Brows & lashes')
  assert.deepEqual(readFidelity(s.look),{})
})

test('malformed settings and attachments fail before changing the selected face',()=>{
  for(const bad of [
    {faceFidelity:1},{beardLengthMm:61},{mustacheLengthMm:-.2},{browDiameterMm:0},
    {mustacheLinked:null},{mustacheColor:'black'},{browDyeColor:123},
    {fiberQuality:'ultra'},{fiberRootSize:'2048'},{fiberBakePadding:4.1},
    {skinMotionColor:203},{skinPorePattern:1.1},{skinLocalEyeRFlush:200},{faceGroom:[{...stroke(),points:[[.1,8,0]]}]},{faceGroomPhoto:{brow:[[1],null]}}
  ]){
    const s=project('neutral')
    Object.assign(s.look,bad)
    assert.throws(()=>normalizeProject(s))
    const doc=faceDocument()
    Object.assign(doc.look,bad)
    assert.throws(()=>parseFace(doc,head))
  }
  const s=edited()
  s.head.expression.seal=-1
  assert.throws(()=>normalizeProject(s),/expression/)
  s.head.expression.seal=0
  s.head.partOffsets={eyeLeft:btoa('\0'.repeat(EYE*12))}
  assert.deepEqual(normalizeProject(s).head.partOffsets,s.head.partOffsets)
  assert.throws(()=>normalizeProject({...s,head:{partOffsets:{eyeLeft:'bad'}}}),/offsets/)
  assert.throws(()=>normalizeProject({...s,head:{other:s.head.partOffsets.eyeLeft}}),/Unexpected data/)
})

test('automation exposes all controls and accepts one atomic activation and expression edit',()=>{
  const s=project('neutral')
  const ctx={s,edit:fn=>fn(s),body:{controls:[],head:{controls:[],expressions:[],rawControls:[],teethControls:[]}}}
  const initial=controlCatalog(ctx)
  for(const c of fidelityControls){
    const id='appearance.'+c.id+(c.type==='color'?'.r':'')
    const entry=initial.get(id)?.info
    assert.ok(entry,id)
    assert.ok(Number.isFinite(entry.value)&&entry.value>=entry.min&&entry.value<=entry.max,id)
  }
  assert.equal(initial.has('expression.smileL'),false)
  assert.equal(initial.has('lashes.Lightness'),false)
  setControls(ctx,[
    {id:'expression.smileL',value:.25},
    {id:'lashes.Lightness',value:.7},
    {id:'lashes.SaltAndPepper',value:.13},
    {id:'appearance.faceFidelity',value:1,expected:0},
    {id:'appearance.fiberOutput',value:1},
    {id:'appearance.mustacheLinked',value:0},
    {id:'appearance.mustacheColor.r',value:150},
    {id:'appearance.mustacheColor.g',value:26},
    {id:'appearance.fuzzLengthMm',value:0}
  ])
  assert.equal(s.look.faceFidelity,true)
  assert.equal(s.head.expression.smileL,.25)
  assert.equal(s.look.creatorLashes.Lightness,Math.fround(.7))
  assert.equal(s.look.creatorLashes.SaltAndPepper,Math.fround(.13))
  assert.throws(()=>setControls(ctx,[
    {id:'appearance.faceFidelity',value:0},
    {id:'lashes.Lightness',value:.1}
  ]),/Unknown slider/)
  assert.equal(s.look.faceFidelity,true)
  assert.equal(s.look.creatorLashes.Lightness,Math.fround(.7))
  assert.equal(s.look.fiberOutput,'bake')
  assert.equal(s.look.mustacheLinked,false)
  assert.equal(s.look.mustacheColor,'#961a22')
  assert.equal(s.look.fuzzLengthMm,0)
  assert.throws(()=>setControls(ctx,[
    {id:'appearance.browLengthMm',value:3},
    {id:'appearance.mustacheLengthMm',value:-.1}
  ]))
  assert.equal(s.look.browLengthMm,undefined)
})

test('the neutral stubble study uses editable controls and leaves later neutral starters unchanged',async()=>{
  const original=project('neutral')
  const s=faceFidelityStudy(project('neutral'))
  assert.ok(s.look.faceFidelity)
  assert.ok(s.look.clothing)
  assert.equal(s.look.beardLengthMm,beardPresets.Stubble.beardLengthMm)
  assert.ok(s.head.anatomy.left.lidUpper<0)
  assert.ok(s.head.values.jawWidth>0)
  for(const key of Object.keys(s.head.values))assert.ok(semantics.some(([,id])=>id===key),key)
  const copy=await readProject(await bundle(s))
  const doc=parseFace(faceDocument(s.head,s.look),head)
  assert.deepEqual(doc.head.anatomy,s.head.anatomy)
  assert.deepEqual(doc.look.creatorLashes,s.look.creatorLashes)
  assert.deepEqual(readFidelity(doc.look),readFidelity(s.look))
  assert.deepEqual(copy.head.values,s.head.values)
  assert.deepEqual(readFidelity(copy.look),readFidelity(s.look))
  assert.deepEqual(project('neutral'),original)
})

test('inspection isolates visible layers, suspends for output, and never writes to the look',async()=>{
  const {startGroomInspection}=await import('../../src/app/groom-inspection.js')
  const {groomVisibility}=await import('../../src/portrait/fiber-visibility.js')
  const s=edited()
  s.look.browFill=43
  const original=structuredClone(s)
  const stage={model:{},onUpdate:new Set(),update(model,look){
    for(const fn of this.onUpdate)look=fn(model,look)??look
    this.look=look
  }}
  const ctx={s,stage,origin:{},tab:'Hair',sub:'Brows & lashes'}
  const view=startGroomInspection(ctx)
  view.solo('mustache')
  const visibility=()=>stage.look[groomVisibility]
  assert.equal(visibility().mustache,true)
  assert.equal(visibility().beard,false)
  assert.equal(visibility().shadow,false)
  assert.equal(visibility().follicles,false)
  assert.equal(stage.look.browFill,0)
  view.toggle('tint')
  assert.equal(stage.look.browFill,43)
  view.solo('follicles')
  assert.equal(visibility().folliclesOnly,true)
  view.solo('shadow')
  assert.equal(visibility().shadowOnly,true)
  const restore=view.suspend()
  assert.equal(stage.look,s.look)
  assert.equal(view.suspend(),undefined)
  restore()
  assert.equal(visibility().shadowOnly,true)
  view.solo(null)
  assert.ok(Object.values(visibility()).every(v=>!v))
  view.restore()
  assert.equal(stage.look,s.look)
  view.solo('brow')
  ctx.tab='Eyes'
  assert.equal(view.here(),false)
  view.dispose()
  assert.equal(stage.look,s.look)
  assert.equal(stage.onUpdate.size,0)
  assert.deepEqual(s,original)
})
