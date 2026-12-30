// Existing projects store one value for both arms. A side key overrides
// just that arm, including an explicit zero on a nonzero shared fit.
const armFields=new Set(['underarm','arm','upper','lower','hand','upperArmLength','forearmLength','rearArm'])
export const armControl=id=>armFields.has(id)||/^Arm(outside|inside|depth)\d+$/.test(id)

export function sharedControl(id){
  const field=id.replace(/^(left|right)\./,'')
  return armControl(field)?field:id
}

export function armValue(values,id,side){
  return values?.[side+'.'+id]??values?.[id]??0
}

export function setArmValue(values,id,side,value){
  if(side==='both'){
    delete values['left.'+id]
    delete values['right.'+id]
    // Keep an authored zero. Emptying a legacy proportions record would
    // select the newer hand/hip mapping on the next slider event.
    values[id]=value
  }else if(value===(values[id]??0))delete values[side+'.'+id]
  else values[side+'.'+id]=value
}

// Resolve the sparse overrides once when building a field, never per vertex.
// The common symmetric case still uses just one field.
export function splitArms(values){
  let pair
  for(const key of Object.keys(values)){
    const id=sharedControl(key)
    if(id===key)continue
    pair??={left:{...values},right:{...values}}
    pair[key.slice(0,key.indexOf('.'))][id]=values[key]
  }
  return pair
}
