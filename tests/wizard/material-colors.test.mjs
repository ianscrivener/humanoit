import assert from 'node:assert/strict'
import test from 'node:test'
import {commands} from '../../src/automation/controls-protocol.js'
import {run} from '../../src/automation/controls.js'
import {checkedPair,defaultEyes} from '../../src/portrait/creator-eyes.js'
import {eyeLook} from '../../src/portrait/eye-settings.js'
import {restoreTab} from '../../src/app/reset.js'

function fixture(settings={}){
  const ctx={
    s:{engine:'epic',digits:{left:{},right:{}},detail:{},layers:[],rig:{version:1,mode:'joints'},
      look:{shade:'wire',skin:'#f8a050',...settings},head:{values:{},teeth:{},expression:{},rawExpression:{}}},
    body:{controls:[],head:{controls:[],expressions:[],rawControls:[],teethControls:[]}},
    undo:[],edit(write,phase,{panel,measure,resetFit}){
      assert.equal(phase,'commit')
      assert.equal(panel,true)
      assert.equal(measure||resetFit,false)
      this.undo.push(structuredClone(this.s))
      write(this.s)
    }
  }
  function call(name,input){
    const spec=commands[name]
    const result=run(ctx,name,spec.inputSchema.parse(input),{signal:new AbortController().signal,progress(){}})
    return spec.outputSchema.parse(result)
  }
  const list=query=>call('humanoit_list_controls',{query}).controls
  const set=(...changes)=>call('humanoit_set_controls',{changes})
  return {ctx,list,set}
}

test('color bytes use the active per-eye overrides and share one undo with skin, brow and lip edits',()=>{
  const {ctx,list,set}=fixture({eyeColor:'#aabbcc',eyeSides:{left:{eyeColor:'#010203',eyeWetness:78}}})
  const before=structuredClone(ctx.s)
  assert.deepEqual(list('iris.left.color').map(c=>c.value),[1,2,3])
  assert.deepEqual(list('iris.right.color').map(c=>c.value),[170,187,204])
  assert.deepEqual(list('baseColor').map(c=>c.value),[248,160,80])
  assert.ok(list('lipColor').every(c=>!c.readOnly&&c.step===1&&c.max===255&&c.min===0&&c.unit==='sRGB'))
  assert.deepEqual(ctx.s,before)
  set({id:'iris.left.color.b',value:0},{id:'iris.left.color.r',value:255,expected:1},
    {id:'iris.right.innerColor.r',value:0},{id:'iris.right.innerMix',value:40},
    {id:'skin.baseColor.r',value:202},{id:'skin.baseColor.b',value:122},
    {id:'appearance.browColor.b',value:170},{id:'appearance.lipColor.r',value:197},
    {id:'appearance.lipLowerColor.b',value:24},{id:'appearance.lipLowerMix',value:50})
  const {look}=ctx.s
  assert.deepEqual(ctx.undo,[before])
  assert.equal(look.shade,'studio')
  assert.equal(look.skin,'#caa07a')
  assert.equal(look.browColor,'#3923aa')
  assert.equal(look.lipColor,'#c5565f')
  assert.equal(look.lipLowerColor,'#af5618')
  assert.equal(look.lipLowerMix,50)
  assert.equal(eyeLook(look,'left').eyeColor,'#ff0200')
  assert.equal(eyeLook(look,'left').eyeWetness,78)
  assert.equal(eyeLook(look,'right').eyeColor,'#aabbcc')
  assert.equal(eyeLook(look,'right').eyeInnerColor,'#00843e')
  assert.equal(eyeLook(look,'right').eyeInnerMix,40)
  ctx.s=ctx.undo.pop()
  assert.deepEqual(ctx.s,before)
})

test('Creator uses native palette controls and converts individual sRGB bytes to linear tint components',()=>{
  const creatorEyes=checkedPair(defaultEyes)
  creatorEyes.EyeLeft.Iris.GlobalTint=[1,.12345,1,.5]
  const {ctx,list,set}=fixture({eyeSource:'creator',creatorEyes})
  const previous=structuredClone(ctx.s)
  assert.equal(list('iris.left.color.r').length,0)
  assert.equal(list('iris.left.tint.g')[0].value,99)
  assert.equal(list('iris.left.GlobalSaturation')[0].max,4)
  set({id:'iris.left.PrimaryColorU',value:.35},{id:'iris.left.SecondaryColorV',value:.67},
    {id:'iris.left.tint.r',value:128},{id:'iris.left.tint.b',value:12},{id:'iris.left.ringColor.g',value:0})
  const {look}=ctx.s
  assert.equal(look.eyeSource,'creator')
  assert.equal(look.shade,'studio')
  const iris=look.creatorEyes.EyeLeft.Iris
  assert.equal(iris.PrimaryColorU,.35)
  assert.equal(iris.SecondaryColorV,.67)
  assert.equal(iris.LimbalRingColor[1],0)
  assert.ok(Math.abs(iris.GlobalTint[0]-.2158605)<1e-6)
  assert.equal(iris.GlobalTint[1],.12345)
  assert.equal(iris.GlobalTint[3],.5)
  assert.deepEqual(list('iris.left.tint').map(c=>c.value),[128,99,12])
  assert.equal(iris.IrisPattern,creatorEyes.EyeLeft.Iris.IrisPattern)
  assert.deepEqual(look.creatorEyes.EyeRight,previous.look.creatorEyes.EyeRight)
  assert.deepEqual(ctx.undo,[previous])
})

test('stale, duplicate, unavailable or out-of-range colors reject the complete batch before commit',()=>{
  const {ctx,set}=fixture()
  const before=structuredClone(ctx.s)
  const first={id:'skin.baseColor.r',value:175}
  for(const invalid of [first,{id:'iris.left.color.r',value:2.5},{id:'iris.left.innerMix',value:101},
    {id:'appearance.browColor.b',value:256},{id:'appearance.lipColor.r',value:-1},
    {id:'iris.right.PrimaryColorU',value:.5},{id:'iris.left.color.r',value:3,expected:0}]){
    assert.throws(()=>set(first,invalid))
  }
  assert.deepEqual(ctx.s,before)
  assert.equal(ctx.undo.length,0)
  ctx.s.look.eyeSource='creator'
  ctx.s.look.creatorEyes=checkedPair(defaultEyes)
  assert.throws(()=>set(first,{id:'iris.left.color.r',value:200}),/Unknown/)
  assert.throws(()=>set(first,{id:'iris.left.PrimaryColorV',value:1.1}),/outside/)
  assert.equal(ctx.undo.length,0)
})

test('fitted face hair, lash shape and dyes share one reversible edit and honor rig locks',()=>{
  const {ctx,list,set}=fixture()
  const shape=list('lashes.style')[0]
  assert.equal(shape.readOnly,true)
  assert.throws(()=>set({id:shape.id,value:2}),/locked/)
  delete ctx.s.rig
  assert.ok(list('eyebrow').some(c=>c.id==='anatomy.left.hairGauge'))
  assert.equal(list('lashes.UpperLength')[0].value,.5)
  const before=structuredClone(ctx.s)
  const edits=[
    {id:'lashes.style',value:7,expected:0},{id:'lashes.UpperLength',value:.8},
    {id:'lashes.DyeColor.r',value:128},{id:'lashes.grooms',value:1},
    {id:'appearance.beardColor.b',value:196},{id:'appearance.beardDensity',value:90,expected:0},
    {id:'anatomy.left.hairGauge',value:15}
  ]
  assert.throws(()=>set(...edits,{id:'lashes.Curl',value:0,expected:1}),/changed/)
  assert.deepEqual(ctx.s,before)
  set(...edits)
  assert.equal(ctx.s.head.lashes,'LongThickCurl')
  assert.equal(list('lashes.DyeColor.r')[0].value,128)
  assert.equal(ctx.s.look.beardColor,'#3923c4')
  assert.equal(ctx.s.look.beardDensity,90)
  assert.equal(ctx.s.head.anatomy.left.hairGauge,15)
  assert.equal(ctx.s.look.shade,'studio')
  assert.deepEqual(ctx.undo,[before])
})

test('editing one lash dye channel preserves exact linear neighbors and alpha',()=>{
  const {ctx,list,set}=fixture()
  set({id:'lashes.Melanin',value:.2})
  const original=[.351245,.173371,.607541,.42315]
  ctx.s.look.creatorLashes.DyeColor=original.slice()
  set({id:'lashes.DyeColor.r',value:94})
  assert.equal(list('lashes.DyeColor.r')[0].value,94)
  const [red,...other]=ctx.s.look.creatorLashes.DyeColor
  assert.deepEqual(other,original.slice(1))
  set({id:'lashes.DyeColor.g',value:75},{id:'lashes.DyeColor.b',value:80})
  assert.deepEqual(list('lashes.DyeColor').map(c=>c.value),[94,75,80])
  assert.equal(ctx.s.look.creatorLashes.DyeColor[0],red)
  assert.equal(ctx.s.look.creatorLashes.DyeColor[3],original[3])
})

test('natural lashes cannot disable grooms in either batch order',()=>{
  const {ctx,set}=fixture()
  delete ctx.s.rig
  const style={id:'lashes.style',value:0},off={id:'lashes.grooms',value:0}
  const before=structuredClone(ctx.s)
  for(const pair of [[off,style],[style,off]]){
    assert.throws(()=>set({id:'lashes.Melanin',value:.9},...pair),/Natural lashes/)
    assert.deepEqual(ctx.s,before)
    assert.equal(ctx.undo.length,0)
  }
  set(off,{id:'lashes.style',value:3})
  assert.equal(ctx.s.look.creatorLashes.bEnableGrooms,false)
  set(style)
  assert.equal(ctx.s.look.creatorLashes.bEnableGrooms,true)
})

test('facial accents are independently editable on a fitted head and reset with the relevant group',()=>{
  const {ctx,list,set}=fixture({browFill:90,browDensity:100,browColor:'#17130f',lipDepth:8})
  const before=structuredClone(ctx.s)
  const names=['browFill','lidShade','liner','jawContour','smileShade','cheekWarmth','lipDepth','lowerLipShade']
  const changes=names.map((key,i)=>{
    const id='appearance.'+key,[c]=list(id)
    assert.equal(c.id,id)
    assert.deepEqual([c.min,c.max,c.step,c.readOnly],[0,100,1,false])
    return {id,value:i*10,expected:before.look[key]??0}
  })
  for(const invalid of [{expected:1},{value:-1},{value:101},{value:3.5}]){
    assert.throws(()=>set(changes[0],{...changes[1],...invalid}))
    assert.deepEqual(ctx.s,before)
    assert.equal(ctx.undo.length,0)
  }
  set(...changes)
  assert.deepEqual(ctx.undo,[before])
  for(const {id,value} of changes)assert.equal(list(id)[0].value,value)
  assert.equal(ctx.s.look.shade,'studio')
  assert.equal(ctx.s.look.browDensity,100)
  assert.equal(ctx.s.look.browColor,before.look.browColor)
  restoreTab(ctx.s,before,'Hair','Brows & lashes')
  assert.equal(ctx.s.look.browFill,90)
  assert.equal(ctx.s.look.lipDepth,60)
  delete ctx.body.head
  assert.deepEqual(list('browFill'),[])
})

test('chin coverage and independent mustache density share a reversible MCP edit',()=>{
  const {ctx,list,set}=fixture({beardDensity:35,beardMustache:60})
  const before=structuredClone(ctx.s)
  const [chin]=list('appearance.beardChin'),[mustache]=list('appearance.beardMustacheDensity')
  assert.equal(chin.value,100)
  assert.equal(mustache.value,-1)
  set({id:chin.id,value:15,expected:100},{id:mustache.id,value:90,expected:-1})
  assert.equal(ctx.s.look.beardChin,15)
  assert.equal(ctx.s.look.beardMustacheDensity,90)
  assert.equal(ctx.s.look.beardMustache,60)
  assert.equal(ctx.s.look.beardDensity,35)
  assert.deepEqual(ctx.undo,[before])
  restoreTab(ctx.s,before,'Hair','Brows & lashes')
  assert.equal(list(chin.id)[0].value,100)
  assert.equal(list(mustache.id)[0].value,-1)
})

test('under-lip stubble is independently editable, undoable and resettable',()=>{
  const {ctx,list,set}=fixture({beardDensity:0,beardChin:30,beardMustacheDensity:64})
  const before=structuredClone(ctx.s),id='appearance.beardSoulPatchDensity'
  const [control]=list(id)
  assert.equal(control.value,-1)
  assert.equal(control.min,-1)
  set({id,value:85,expected:-1})
  assert.equal(ctx.s.look.beardSoulPatchDensity,85)
  assert.equal(ctx.s.look.beardChin,30)
  assert.equal(ctx.s.look.beardMustacheDensity,64)
  assert.deepEqual(ctx.undo,[before])
  restoreTab(ctx.s,before,'Hair','Brows & lashes')
  assert.equal(list(id)[0].value,-1)
})

test('fidelity eye controls edit one eye without replacing its pattern or the other eye',()=>{
  const source=checkedPair(defaultEyes)
  const {ctx,list,set}=fixture({eyeSource:'creator',creatorEyes:source,faceFidelity:true})
  const before=structuredClone(ctx.s)
  assert.equal(list('iris.left.Relief')[0].value,1)
  assert.equal(list('sclera.right.customTint')[0].value,0)
  assert.throws(()=>set({id:'iris.left.Relief',value:1.4},{id:'pupil.left.Feather',value:1.1}))
  assert.deepEqual(ctx.s,before)
  set({id:'iris.left.Relief',value:1.4},{id:'pupil.left.Feather',value:.8},
    {id:'cornea.left.LimbusSoftness',value:.1},{id:'sclera.left.customTint',value:1},
    {id:'sclera.left.tint.g',value:133},{id:'sclera.left.TransmissionSpread',value:.14},
    {id:'iris.left.structural',value:1},{id:'iris.left.pupilResponse',value:0,expected:60})
  assert.equal(list('iris.left.pupilResponse')[0].value,0)
  assert.equal(list('iris.right.pupilResponse')[0].value,60)
  const {EyeLeft,EyeRight}=ctx.s.look.creatorEyes
  assert.deepEqual(EyeRight,source.EyeRight)
  assert.equal(EyeLeft.Iris.Relief,1.4)
  assert.equal(EyeLeft.Iris.IrisPattern,source.EyeLeft.Iris.IrisPattern)
  assert.equal(EyeLeft.Iris.BlendMethod,'Structural')
  assert.equal(EyeLeft.Pupil.Feather,.8)
  assert.equal(EyeLeft.Cornea.LimbusSoftness,.1)
  assert.equal(EyeLeft.Sclera.bUseCustomTint,true)
  assert.equal(EyeLeft.Sclera.TransmissionSpread,.14)
  assert.equal(list('sclera.left.tint.g')[0].value,133)
  assert.deepEqual(ctx.undo,[before])
})

test('eyes tab reset restores saved gaze overrides independently of a smile',()=>{
  const {ctx}=fixture({faceFidelity:true})
  const saved=structuredClone(ctx.s)
  saved.head.rawExpression={'CTRL_expressions.eyeLookDownR':.34}
  ctx.s.head.rawExpression={eyeLookRightL:.1,eyeLookLeftR:.15,mouthCornerPullR:.2}
  restoreTab(ctx.s,saved,'Eyes','Motion',ctx.body.head)
  assert.deepEqual(ctx.s.head.rawExpression,{'CTRL_expressions.eyeLookDownR':.34,mouthCornerPullR:.2})
})

test('automation replaces only the targeted gaze axis and honors explicit raw overrides in either order',async()=>{
  const {writeGaze}=await import('../../src/posing/gaze-target.js')
  const {expressionMap}=await import('../../src/head/rig.js')
  for(const order of ['shared','raw-first','raw-last']){
    const {ctx,set}=fixture({faceFidelity:true})
    const {head}=ctx.s
    writeGaze(head,{x:0,y:.1,left:{x:.23,y:.11},right:{x:-.2,y:.09}})
    head.rawExpression['CTRL_expressions.eyeLookLeftL']=.07
    head.rawExpression.eyeBlinkR=.31
    const rig=ctx.body.head
    rig.expressions=['lookX','lookY'].map(id=>({id,label:id,min:-1,max:1,step:.01,group:'Eyes'}))
    rig.rawControls=['eyeLookLeftL','eyeLookLeftR','eyeLookRightL','eyeLookRightR',
      'eyeLookUpL','eyeLookUpR','eyeLookDownL','eyeLookDownR','eyeBlinkR']
    ctx.model={head:{}}
    const evaluate=expressionMap({raw:rig.rawControls})
    ctx.gazeGoal={point:[0,0,.35]}
    const original=structuredClone(ctx.s)
    const x={id:'expression.lookX',value:.8}
    const raw={id:'activation.eyeLookRightL',value:.45}
    assert.throws(()=>set(x,{...raw,value:1.2}))
    assert.deepEqual(ctx.s,original)
    assert.ok(ctx.gazeGoal)
    set(...(order==='shared'?[x]:order==='raw-first'?[raw,x]:[x,raw]))
    assert.equal(ctx.gazeGoal,null)
    const strength=order==='shared' ? .8 : .45
    assert.deepEqual(evaluate(head).slice(0,9),Float32Array.of(0,0,strength,.8,.11,.09,0,0,.31))
    assert.deepEqual(ctx.undo,[original])
    set({id:'expression.lookY',value:-.6})
    assert.deepEqual(evaluate(head).slice(0,9),Float32Array.of(0,0,strength,.8,0,0,.6,.6,.31))
  }
})
