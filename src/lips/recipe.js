import {controls,expressions,allExpressionPresets,allPresets} from '../head/catalog.js'
import {anatomy} from '../head/anatomy.js'
import {accents} from '../portrait/accents.js'
import {appearanceControls} from '../portrait/complexion.js'
import {validateLipLook} from './map.js'

// Only the named lip controls travel between characters. The same id can
// appear in two domains, e.g. upperLip means fullness or movement.
const mouth=controls.filter(c=>c.group==='Mouth').map(c=>c.id)
const profile=anatomy.Lips.map(c=>c.id)
const pose=[...expressions.filter(c=>c.group==='Mouth'||c.id==='jawOpen').map(c=>c.id),'seal']
const finish=[...appearanceControls,...accents].filter(c=>c.group==='Lips')
const sides=['left','right']
const pick=(keys,obj,defaults)=>Object.fromEntries(keys.map(k=>[k,obj?.[k]??defaults?.[k]??0]))
const expression=head=>typeof head.expression==='string'?allExpressionPresets[head.expression]?.values:head.expression
const invalid=()=>Error('Invalid lip preset.')
const object=v=>v&&typeof v==='object'&&!Array.isArray(v)

export function captureLipPreset(s){
  if(s.engine!=='epic'||!s.head)throw Error('Select a Creator face to save lips.')
  const {head,look}=s
  const material=Object.fromEntries(finish.map(c=>[c.id,look[c.id]??c.default??0]))
  if(look.lipMap!=null)material.lipMap=look.lipMap
  return {
    values:pick(mouth,head.values,allPresets[head.preset]?.values),
    anatomy:Object.fromEntries(sides.map(side=>[side,pick(profile,head.anatomy?.[side])])),
    expression:pick(pose,expression(head)),
    look:material
  }
}

function checkedFields(src,keys,min,max){
  if(!object(src))throw invalid()
  const values=pick(keys,src)
  for(const n of Object.values(values))if(!Number.isFinite(n)||n<min||n>max)throw invalid()
  return values
}

export function checkedLipRecipe(row){
  if(!object(row)||!object(row.anatomy)||!object(row.look))throw invalid()
  const values=checkedFields(row.values,mouth,-100,100)
  const layers=Object.fromEntries(sides.map(k=>[k,checkedFields(row.anatomy[k],profile,-100,100)]))
  const expression=checkedFields(row.expression,pose,0,1)
  validateLipLook(row.look)
  const look={}
  for(const c of finish){
    const v=row.look[c.id]??c.default??0
    if(c.type==='color'?typeof v!=='string'||!/^#[0-9a-f]{6}$/i.test(v):!Number.isFinite(v)||v<(c.min??0)||v>(c.max??100))throw invalid()
    look[c.id]=v
  }
  if(row.look.lipMap!=null)look.lipMap=row.look.lipMap
  return {values,anatomy:layers,expression,look}
}

export function checkedLipPreset(row){
  if(!object(row)||typeof row.id!=='string'||!/^[a-f0-9-]{36}$/.test(row.id)||
    typeof row.name!=='string'||!row.name.trim()||row.name.length>64||
    typeof row.thumb!=='string'||row.thumb.length>64000||!/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(row.thumb))throw invalid()
  return {id:row.id,name:row.name.trim(),thumb:row.thumb,...checkedLipRecipe(row)}
}

export function applyLipPreset(s,recipe,withPose=true){
  const {head}=s
  const next=checkedLipRecipe(recipe)
  // Omit explicit zeros where the current identity has no nonzero default.
  // Restoring a neutral preset on an identity with naturally full lips
  // requires an explicit zero on its fullness sliders.
  const base=allPresets[head.preset]?.values
  const write=(dest,source,defaults)=>{
    for(const [key,v] of Object.entries(source)){
      if(v===(defaults?.[key]??0))delete dest[key]
      else dest[key]=v
    }
  }
  write(head.values??={},next.values,base)
  const layers=head.anatomy??={}
  for(const k of sides)write(layers[k]??={},next.anatomy[k])
  if(withPose){
    head.expression={...expression(head)}
    write(head.expression,next.expression)
  }
  delete s.look.lipMap
  Object.assign(s.look,next.look)
}

const same=(a,b)=>Object.keys(a).every(k=>a[k]===b[k])
export function matchesLipPreset(current,recipe,withPose=true){
  return same(current.values,recipe.values)&&
    sides.every(k=>same(current.anatomy[k],recipe.anatomy[k]))&&
    (!withPose||same(current.expression,recipe.expression))&&
    current.look.lipMap===recipe.look.lipMap&&same(current.look,recipe.look)
}
