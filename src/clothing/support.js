import {characterProblem} from '../character/support.js'
import {framePoints} from '../head/projection.js'
import {surfaceFamily,templates} from './definitions.js'
import {wearerProblem} from './garment-wearer.js'
import {skinProblem} from './own-skin.js'

const available={status:'available',reason:'The character supplies the measurements for this garment.'}
const unsupported=reason=>({status:'unsupported',reason})

// Whether this body can wear a garment with its own skin. Asked on every frame.
const checked=new WeakMap()
function ownProblem(body,model,geometry){
  const {skin,wearer}=geometry??{}
  if(!skin)return ''
  const {jointNames}=body,count=wearer?model.positions.length/3:0
  let known=checked.get(geometry)
  if(known?.jointNames!==jointNames||known.count!==count){
    const problem=wearer&&wearerProblem(body,wearer,count)||skinProblem(body,skin)
    checked.set(geometry,known={jointNames,count,problem})
  }
  return known.problem
}

export function hasWaistTape(model){
  const waist=model.tapes?.waist
  return waist?.samples?.length>0&&waist.cm>0
}

export function garmentSupport(body,model,item,engine){
  const problem=characterProblem(body,engine)
  if(problem)return problem
  const own=ownProblem(body,model,item.geometry)
  if(own)return unsupported(own)
  const {type}=item,family=surfaceFamily(item)
  if(family==='tailored'&&(type==='beanie'||type==='glasses')){
    const {landmarks,headRanges,jointNames}=body,n=model.positions?.length/3
    const valid=i=>Number.isInteger(i)&&i>=0&&i<n
    if(!landmarks||!framePoints(landmarks).every(valid))return unsupported('This garment needs head landmarks.')
    if(type==='glasses'){
      const {left,right,noseBridge}=landmarks
      const temple=s=>[s.eyeOuter,s.cheekbone,s.earTop,s.hinge].every(valid)
      if(!valid(noseBridge)||!temple(left)||!temple(right))return unsupported('Glasses need nose, eye, cheekbone, ear and hinge landmarks.')
    }else{
      if(!jointNames?.includes('head'))return unsupported('The beanie needs a head joint.')
      if(!headRanges?.length||!headRanges.every(([a,b])=>valid(a)&&Number.isInteger(b)&&a<b&&b<=n))
        return unsupported('The beanie needs head vertex ranges.')
    }
    return available
  }
  if(type==='trousers'||type==='warmup'){
    if(!(model.tapes?.hips?.cm>0))return unsupported('This garment needs a hip measurement.')
    return available
  }
  const template=templates[type]
  const tailored=family==='tailored'&&!template.geometry&&template.slot!=='feet'&&template.slot!=='collar'
  if(tailored||family==='loose'||type==='longskirt'||type==='suntunic'){
    if(!hasWaistTape(model))return unsupported('This garment needs a waist tape.')
  }
  return available
}

export function supportedGarments({runtime,s,model},frame=model){
  return (s.wardrobe?.items??[]).filter(item=>garmentSupport(runtime.root,frame,item,s.engine).status==='available')
}

export function fittingBody({triangles,jointNames,landmarks,headRanges}){
  return {triangles,jointNames,landmarks,headRanges}
}
