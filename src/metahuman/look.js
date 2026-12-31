// The eye settings of a MetaHuman package as the Creator eyes of a project.
// Field names, ranges and the values which stand in for missing ones are those
// of the editor. Only the conversion is here, the report words what it lists.
import {eyeLimits,eyeReset,eyeGroups,checkedPair} from '../portrait/creator-eyes.js'

const sides=['EyeLeft','EyeRight']
// A field of Humanoit which the MetaHuman file does not have.
const own='Iris.Relief'
const channels=['R','G','B','A']
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const round=v=>+v.toPrecision(6)

// Whether the editor accepts this value in this field.
function accepted(group,key,value){
  const eye={...eyeReset,[group]:{...eyeReset[group],[key]:value}}
  try{checkedPair({EyeLeft:eye,EyeRight:eye})}catch{return false}
  return true
}

// {value} in the form of the editor, with from when it was limited to the range,
// or nothing when the value is not valid.
function converted(group,key,given){
  const limits=eyeLimits[group]?.[key]
  if(limits){
    if(!Number.isFinite(given))return
    const [low,high]=limits
    // The editor itself takes a value which is this close to its range.
    return accepted(group,key,given)?{value:given}:{value:Math.min(high,Math.max(low,given)),from:given}
  }
  const original=eyeReset[group][key]
  let value=given
  if(Array.isArray(original)){
    if(!plain(given))return
    value=channels.map(c=>given[c])
  }else if(typeof original==='string'){
    if(typeof given!=='string')return
    value=given.replace(/^\w+::/,'')
  }
  if(accepted(group,key,value))return {value}
}

// Each name once, with the eye only when it concerns just one.
function named(entries){
  const found=new Map()
  for(const [side,name] of entries){
    if(!found.has(name))found.set(name,[])
    found.get(name).push(side)
  }
  return Array.from(found,([name,on])=>on.length===1&&on[0]?on[0]+'.'+name:name)
}

// input is settings.EyesSettings. eyes is a pair which the editor accepts, or
// undefined when no value was read and the eyes of the project stay. The other
// members list the names of what was not taken as it is.
export function readEyes(input){
  const missing=[],limited=[],invalid=[],unknown=[]
  const eyes={EyeLeft:structuredClone(eyeReset),EyeRight:structuredClone(eyeReset)}
  let taken=false
  const object=(value,side,name)=>{
    if(plain(value))return value
    const list=value===undefined?missing:invalid
    list.push([side,name])
  }
  const strangers=(value,known,side,prefix='')=>{
    for(const key of Object.keys(value))if(!known.includes(key))unknown.push([side,prefix+key])
  }
  if(input!==undefined&&object(input,'','EyesSettings')){
    strangers(input,sides,'')
    for(const side of sides){
      const eye=object(input[side],'',side)
      if(!eye)continue
      strangers(eye,eyeGroups,side)
      for(const group of eyeGroups){
        const values=object(eye[group],side,group)
        if(!values)continue
        const keys=Object.keys(eyeReset[group]),out=eyes[side][group]
        strangers(values,keys,side,group+'.')
        const tinted=group==='Sclera'&&converted(group,'Tint',values.Tint)
        for(const key of keys){
          const path=group+'.'+key
          if(!Object.hasOwn(values,key)){
            if(path!==own&&!(tinted&&key==='bUseCustomTint'))missing.push([side,path])
            continue
          }
          const made=converted(group,key,values[key])
          if(!made){
            invalid.push([side,path])
            continue
          }
          out[key]=made.value
          taken=true
          if(made.from!==undefined)limited.push([side,path+' from '+round(made.from)+' to '+made.value])
        }
        // A stored color can be the last skin-derived result. Only infer
        // an override for a file that omitted the switch.
        if(tinted&&!Object.hasOwn(values,'bUseCustomTint'))out.bUseCustomTint=true
      }
    }
  }
  return {eyes:taken?checkedPair(eyes):undefined,missing:named(missing),limited:named(limited),
    invalid:named(invalid),unknown:named(unknown)}
}
