import test from 'node:test'
import assert from 'node:assert/strict'
import {fillPipelines,previewModes,activePipeline,selectFillPipeline,selectPreviewMode,
  pipelineValues,resolvePipeline,checkPipelines,setPipelineValues} from '../../src/studio/preview-pipelines.js'
import {previewStyles,fillChoices} from '../../src/app/preview-styles.js'
import {project} from '../../src/app/models.js'
import {normalizeProject,bundle,readProject} from '../../src/app/storage.js'

const owners=[...fillPipelines,...previewModes.filter(m=>m.id!=='studio')]

test('viewport and fill lists derive from distinct registries and Full delegates its settings',()=>{
  assert.deepEqual(previewStyles,previewModes.map(m=>[m.id,m.label,m.icon]))
  assert.deepEqual(fillChoices,fillPipelines.map(p=>[p.id,p.label]))
  const choices=[...previewModes,...fillPipelines]
  for(const key of ['id','label'])assert.equal(new Set(choices.map(p=>p[key])).size,choices.length)
  for(const mode of previewModes)for(const fill of fillPipelines){
    const look={}
    selectPreviewMode(look,mode.id)
    selectFillPipeline(look,fill.id)
    const p=mode.id==='studio'?fill:mode
    assert.equal(activePipeline(look),p)
    assert(p.fields.length&&p.description)
    const defaults=pipelineValues(p)
    assert.equal(Object.keys(defaults).length,p.fields.length)
    for(const field of p.fields)assert.equal(defaults[field.id],field.default)
    setPipelineValues(look,p,defaults)
    assert.equal(look.pipelineSettings,undefined)
    const result=resolvePipeline(look)
    assert.equal(result.id,p.id)
    assert.deepEqual(result.settings,defaults)
    assert.equal(result.look.shade,mode.id)
    assert.equal(result.look.renderStyle,fill.id)
  }
})

test('a material-only draft leaves authored light levels, rig data and saved values alone',()=>{
  const look={shade:'studio',light:'sand',exposure:.3,keyPower:85,fillPower:38,edgePower:50,
    ambientPower:61,rimPower:123,rimIndependent:true,animeFace:true,pipelineSettings:{anime:{ink:69}}}
  const original=structuredClone(look),settings={...pipelineValues(activePipeline(look)),exposure:-.5,key:125,edge:60,ambient:50}
  const frame=resolvePipeline(look,{id:'realistic',settings})
  assert.equal(frame.look.exposure,-.2)
  assert.equal(frame.look.keyPower,106.25)
  assert.equal(frame.look.fillPower,38)
  assert.equal(frame.look.edgePower,30)
  assert.equal(frame.look.rimPower,73.8)
  assert.equal(frame.look.ambientPower,30.5)
  assert.deepEqual(look,original)
  selectFillPipeline(look,'anime')
  const next=resolvePipeline(look,{id:'realistic',settings})
  assert.equal(next.look.keyPower,85)
  assert.equal(next.look.animeShading.ink,69)
  assert.equal(next.look.animeFace,true)
  selectPreviewMode(look,'wire')
  const wire=resolvePipeline(look,{id:'anime',settings:next.settings})
  assert.equal(wire.id,'wire')
  assert.equal(wire.look.animeShading,undefined)
  selectPreviewMode(look,'studio')
  assert.equal(resolvePipeline(look).look.animeShading.ink,69)
  selectFillPipeline(look,'realistic')
  assert.equal(resolvePipeline(look).look.exposure,.3)
})

// Exercise every registered control, including any new renderer fields.
function nondefault(field,index){
  if(field.type==='boolean')return !field.default
  if(field.type==='color')return field.default==='#F89830'?'#C9D4BE':'#F89830'
  assert.equal(field.type,'number')
  const value=Math.min(field.max,field.min+index*field.step)
  if(value!==field.default)return value
  return field.default===field.max?field.min:field.max
}

test('all controls and a remembered fill survive a project archive and reset independently',async()=>{
  const s=project('asian')
  selectFillPipeline(s.look,'anime')
  selectPreviewMode(s.look,'clay')
  const expected={}
  for(const p of owners){
    expected[p.id]=Object.fromEntries(p.fields.map((f,i)=>[f.id,nondefault(f,i)]))
    setPipelineValues(s.look,p,expected[p.id])
  }
  const {look}=await readProject(await bundle(s))
  assert.equal(look.shade,'clay')
  assert.equal(look.renderStyle,'anime')
  assert.deepEqual(look.pipelineSettings,expected)
  assert.deepEqual(resolvePipeline(look).look.clayShading,expected.clay)
  selectPreviewMode(look,'studio')
  assert.deepEqual(resolvePipeline(look).look.animeShading,expected.anime)
  for(const p of owners){
    assert.deepEqual(pipelineValues(p,look),expected[p.id])
    delete expected[p.id]
    setPipelineValues(look,p,pipelineValues(p))
    assert.deepEqual(look.pipelineSettings??{},expected)
    assert.equal(activePipeline(look).id,'anime')
  }
  assert(!Object.hasOwn(look,'pipelineSettings'))
})

test('legacy Anime settings migrate without overwriting rig or reference preferences',()=>{
  const look={shade:'studio',renderStyle:'anime',animeShading:{shadow:87,ink:50},animeFace:true,calibrateDrawings:false}
  checkPipelines(look)
  assert.deepEqual(look,{shade:'studio',renderStyle:'anime',pipelineSettings:{anime:{shadow:87}},animeFace:true,calibrateDrawings:false})
  checkPipelines(look)
  assert.equal(resolvePipeline(look).look.animeShading.shadow,87)
})

test('invalid saved selections fall back independently and leave valid settings intact',()=>{
  const state=project('asian'),pipelineSettings={anime:{ink:88},wire:{opacity:17}}
  for(const [shade,style,mode,fill,active] of [
    ['old','gone','studio','realistic','realistic'],
    ['anime','anime','studio','anime','anime'],
    ['wire','clay','wire','realistic','wire'],
    ['rig',undefined,'rig',undefined,'rig']
  ]){
    const {look}=normalizeProject({...state,look:{...state.look,shade,renderStyle:style,pipelineSettings}})
    assert.equal(look.shade,mode)
    assert.equal(look.renderStyle,fill)
    assert.equal(activePipeline(look).id,active)
    assert.deepEqual(look.pipelineSettings,pipelineSettings)
  }
})

test('reject invalid saved pipeline fields before they reach WebGL or SVG',()=>{
  const state=project('asian')
  for(const data of [[],null,true,{wire:null},{bad:{}},{studio:{}},{clay:{tint:'url(bad)'}},{wire:{xray:0}},
    {anime:{shadow:'10'}},{rig:{joints:0}},{rig:{width:NaN}},{realistic:{exposure:2.1}},
    {wire:{opacity:-1}},{rig:{width:'100" onclick="x'}},{anime:{unknown:1}},{anime:{ink:101}}]){
    assert.throws(()=>normalizeProject({...state,look:{...state.look,pipelineSettings:data}}),/Invalid|Unknown/)
  }
})

test('realistic pigment separation survives a native archive and stays absent when disabled',async()=>{
  const s=project('neutral'),real=activePipeline(s.look)
  assert.equal(real.id,'realistic')
  assert.equal(pipelineValues(real,s.look).dermisSplit,false)
  for(const enabled of [true,false]){
    setPipelineValues(s.look,real,{diffusion:54,deepDiffusion:true,dermisSplit:enabled})
    const {look}=await readProject(await bundle(s))
    assert.equal(resolvePipeline(look).look.realisticShading.dermisSplit,enabled)
    assert.deepEqual(look.pipelineSettings.realistic,
      {diffusion:54,deepDiffusion:true,...(enabled&&{dermisSplit:true})})
  }
  assert.throws(()=>setPipelineValues(s.look,real,{dermisSplit:'true'}),/Invalid Realistic/)
})
