import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {controls,defaults} from '../../src/body/parameters.js'
import {createRanges} from '../../src/epic/ranges.js'
import {fittedHeight} from '../../src/character/global-scale.js'
import {bodyControl,bodyFrameScore} from '../../src/character/body-controls.js'

const hooks=registerHooks({load(url,context,next){
  if(url.endsWith('/app/models.js'))return {format:'module',shortCircuit:true,source:'export const momentumPoseControls=[]'}
  return next(url,context)
}})
const {bodyControls}=await import('../../src/app/auto-align/controls.js')
hooks.deregister()

function fit(body,values,marks,regions,targets={},bounds=[]){
  const view={marks:marks.map(key=>({key})),spans:regions.map(region=>({region}))}
  return bodyControls({body,bounds},{targets},{values},[view])
}

test('a fit follows the measurements in control order and writes the original IDs',()=>{
  const body={controls:[{id:4,measure:'chest'},{id:'belt',measure:'waist',metric:true,pinnable:true},
    {id:0,measure:'shoulders',metric:true,pinnable:true}]}
  const values={4:90,belt:65,0:40}
  const bounds={4:{min:70,max:120},belt:{min:54,max:88},0:{min:34,max:48}}
  const match=fit(body,values,[11,12],['torso0.6','torso0.95'],{},bounds)
  assert.deepEqual(match.params.map(p=>p.id),['belt',0])
  const next=match.change([1,-1])
  assert.deepEqual(next.targets,{belt:65.35,0:39.84})
  assert.deepEqual(next.fitTargets,next.targets)
  const pinned=fit(body,values,[],['torso0.6'],{belt:66},bounds)
  assert.deepEqual(pinned.params,[])
  assert.deepEqual(fit({controls:[body.controls[0]]},values,[],['torso0.6'],{},bounds).params,[])
})

test('pins and estimates work without a range table',()=>{
  const body={controls:[{id:'belt',measure:'waist',min:50,max:95,metric:true,pinnable:true}]}
  const view={marks:[],spans:[{region:'torso0.6'}]}
  const match=state=>bodyControls({body},state,{values:{belt:65}},[view])
  assert.deepEqual(match({targets:{belt:66}}).params,[])
  const free=match({targets:{}})
  assert.equal(free.quantum,.5)
  const next=free.change([1])
  assert.deepEqual(next.targets,{belt:65.35})
  assert.deepEqual(next.fitTargets,next.targets)
  assert.equal(match(next).params[0].id,'belt')
})

test('only pinnable controls keep estimates, even when both use centimetres',()=>{
  const body={controls:[
    {id:'bust',measure:'chest',metric:true,min:70,max:115,pinnable:true},
    {id:'belt',measure:'waist',metric:true,min:50,max:95}
  ]}
  const match=fit(body,{bust:90,belt:65},[],['torso0.2','torso0.6'],{belt:66})
  const next=match.change([1,1])
  assert.deepEqual(next.targets,{bust:90.35,belt:66.35})
  assert.deepEqual(next.fitTargets,{bust:90.35})
})

test('limits on a unitless chest slider do not turn its value into a pin',()=>{
  const body={controls:[{id:'width',measure:'chest',metric:false,min:-100,max:100}]}
  const match=fit(body,{width:0},[],['torso0.2'],{width:10},{width:{min:-20,max:20}})
  assert.deepEqual(match.params.map(p=>p.id),['width'])
  assert.equal(match.quantum,1)
  assert.deepEqual(match.change([1]).targets,{width:12})
  assert.equal(match.change([1]).fitTargets,undefined)
  assert.equal(match.params[0].hi,5)
  assert.equal(bodyControl(body,'chest',{metric:true}),undefined)
  body.controls.push({id:'girth',measure:'chest',metric:true})
  assert.equal(bodyControl(body,'chest',{metric:true}).id,'girth')
})

test('a narrower range lets a direct slider return one step at a time',()=>{
  const body={controls:[{id:'width',measure:'chest',min:-100,max:100}]}
  const match=fit(body,{width:90},[],['torso0.2'],{},{width:{min:-20,max:20}})
  assert.equal(match.change([-1]).targets.width,88)
  assert.equal(match.params[0].hi,0)
})

test('control IDs may also be method names on the range table',()=>{
  const body={controls:[{id:'fill',measure:'waist',min:-100,max:100}]}
  const match=fit(body,{fill:55},[],['torso0.6'])
  assert.equal(match.quantum,1)
  assert.deepEqual(match.change([1]).targets,{fill:57})
})

test('an absent height or frame never reads an unrelated slot',()=>{
  const body={controls:[{id:'size',measure:'height',metric:true},{id:0,measure:'frame',frameScale:-.5}]}
  const model={values:{size:171,0:1,28:2,height:99,frame:77}}
  assert.equal(fittedHeight(body,model),171)
  assert.equal(fittedHeight({controls},{values:defaults}),defaults.height)
  assert.equal(bodyFrameScore(body,model),-.5)
  assert.equal(fittedHeight({controls:[]},model),undefined)
  assert.equal(fittedHeight({controls:[{id:0,measure:'height',metric:false}]},model),undefined)
  assert.equal(bodyFrameScore({controls:[]},model),0)
  assert.equal(bodyFrameScore(body,{values:{}}),0)
})

test('each visible arm segment selects its own length or the single arm control',()=>{
  const contours=Array.from({length:30},(_,i)=>({name:i?'Test':'Height',minInputValue:0,maxInputValue:200}))
  const body=createRanges({contours},{fitter:{}})
  const values=contours.map(()=>50),bounds=body.ranges(values)
  for(const [marks,ids] of [[[11,13],[15]],[[13,15],[16]],[[11,13,15],[15,16]]]){
    const split=fit(body,values,marks,[],{},bounds)
    assert.deepEqual(split.params.map(p=>p.id),ids)
    assert.deepEqual(fit(body,values,marks,[],{15:50,16:50},bounds).params,[])
    const single=fit({controls},defaults,marks,[],{armLength:10})
    assert.deepEqual(single.params.map(p=>p.id),['armLength'])
    assert.deepEqual(single.change([1]).targets,{armLength:12})
    assert.equal(single.change([1]).fitTargets,undefined)
  }
  assert.equal(bodyFrameScore(body,{values:{28:1}}),-.5)
  assert.equal(bodyFrameScore({controls},{values:{frame:50}}),.5)
})
