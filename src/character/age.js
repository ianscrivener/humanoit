// A relative adult shape layer. At 30 every field passes through, including
// older saves. Store only the age, never the derived settings or a mesh.
export const ageControl={id:'age',label:'Age',min:20,max:80,step:1,unit:'yr',default:30}
export const ageOf=s=>s.detail?.age??ageControl.default
export const validAge=age=>Number.isInteger(age)&&age>=ageControl.min&&age<=ageControl.max
export function setAge(s,years){
  if(years===ageControl.default)delete s.detail.age
  else s.detail.age=years
}

// Artistic weights in existing slider units, with a gentler slope around 30.
function amount(years){
  const t=(years-ageControl.default)/(ageControl.max-ageControl.default)
  return t<0?t*1.4:t*(.88+.12*t)
}
// Preserve fine adjustments even near a slider limit. A shift toward the
// nearer end uses the remaining range instead of pinning the result there.
function offset(base=0,delta,min=-100,max=100){
  const limit=delta<0?min:max
  return base+delta*(1-Math.max(0,base/limit))
}
function shifted(source,offsets,factor){
  const result={...source}
  for(const [id,delta] of Object.entries(offsets))result[id]=offset(source?.[id],factor*delta)
  return result
}
const tissue={
  temporalPad:-74,deepCheek:-37,malarShift:-57,cheekLift:-58,smileLine:48,
  jowlPad:88,submentalPad:72,underJaw:-45,masseterBulk:-45,mandibleBow:82,preJaw:-54,
  lidHood:86,lidFold:34,orbitalFullness:85,tearTrough:78,lidPad:39,outerCanthus:-36,
  nasalDrop:24,tipLift:-23,tipRound:33,cornerRise:-49,upperEdge:-26,lowerEdge:-32
}
const shape={earSize:40,earHeight:-17,upperLip:-48,lowerLip:-41,browHeight:-22}
export function ageHead(head,years,presetValues){
  const t=amount(years)
  const anatomy={...head.anatomy,ageFolds:100*Math.max(0,t)}
  for(const side of ['left','right'])anatomy[side]=shifted(anatomy[side],tissue,t)
  return {...head,anatomy,values:shifted({...presetValues,...head.values},shape,t)}
}

export function ageBody(detail,years){
  const t=amount(years)
  const out=shifted(detail,{posture:-28,abdomen:35,deltoid:-22},t)
  // Use the fitted proportion field for skeletal offsets so head and neck
  // move with the surface. Retain the original arm mask on older edits.
  const p=detail.proportions??{}
  out.proportions={...p,
    headZ:offset(p.headZ,17*t,-45,45),waist:offset(p.waist,6*t,-30,30),
    waistDepth:offset(p.waistDepth,8*t,-25,30),upper:offset(p.upper,-3*t,-30,30)
  }
  for(const key of ['left.upper','right.upper'])if(Object.hasOwn(p,key))
    out.proportions[key]=offset(p[key],-3*t,-30,30)
  if(!Object.keys(p).length)out.proportionVersion=2
  return out
}
