import {Vector3} from 'three'
const finite=Number.isFinite
const vec=a=>Array.isArray(a)&&a.length===3&&a.every(finite)?new Vector3(...a):null
const range=(a,b)=>finite(a)&&finite(b)&&a<=b
const nonnegative=x=>finite(x)&&x>=0

// Only explicit corresponding samples are accepted. These are localized
// checks, not a global nearest-point search or a mesh collision solver.
function contact(samples,limits){
  if(!Array.isArray(samples)||!samples.length||
    !range(limits.minGap,limits.maxGap)||!nonnegative(limits.maxTangent))return null
  let minGap=Infinity,maxGap=-Infinity,maxTangent=0
  for(const sample of samples){
    const a=vec(sample?.surface),b=vec(sample?.part),n=vec(sample?.normal)
    if(!a||!b||!n||n.lengthSq()===0)return null
    n.normalize()
    const d=b.sub(a),gap=d.dot(n),tangent=d.addScaledVector(n,-gap).length()
    minGap=Math.min(minGap,gap);maxGap=Math.max(maxGap,gap);maxTangent=Math.max(maxTangent,tangent)
  }
  return {sampleCount:samples.length,minGap,maxGap,maxTangent,
    pass:minGap>=limits.minGap&&maxGap<=limits.maxGap&&maxTangent<=limits.maxTangent}
}

function seam(samples,limits){
  if(!Array.isArray(samples)||!samples.length||!nonnegative(limits.maxGap))return null
  let maxGap=0
  for(const pair of samples){
    const a=vec(pair?.a),b=vec(pair?.b)
    if(!a||!b)return null
    maxGap=Math.max(maxGap,a.distanceTo(b))
  }
  return {sampleCount:samples.length,maxGap,pass:maxGap<=limits.maxGap}
}

function band(data,limits){
  const o=vec(data?.origin),n=vec(data?.axis),points=data?.points
  if(!o||!n||n.lengthSq()===0||!Array.isArray(points)||points.length<3||
    !nonnegative(limits.maxAxialSpread))return null
  n.normalize()
  let lo=Infinity,hi=-Infinity
  for(const point of points){
    const p=vec(point)
    if(!p)return null
    const axial=p.sub(o).dot(n)
    lo=Math.min(lo,axial);hi=Math.max(hi,axial)
  }
  const axialSpread=hi-lo
  return {sampleCount:points.length,axialSpread,pass:axialSpread<=limits.maxAxialSpread}
}

function rigidScale(data,limits){
  const {source,fitted,edges,orientation,scale}=data??{}
  if(!Array.isArray(source)||!Array.isArray(fitted)||source.length!==fitted.length||
    !Array.isArray(edges)||!edges.length||!range(limits.minScale,limits.maxScale)||
    limits.minScale<=0||!nonnegative(limits.maxEdgeError)||!finite(scale)||scale<=0)return null
  const a=source.map(vec),b=fitted.map(vec)
  if(a.some(x=>!x)||b.some(x=>!x))return null
  const validIndex=i=>Number.isInteger(i)&&i>=0&&i<a.length
  let maxEdgeError=0
  for(const edge of edges){
    if(!Array.isArray(edge)||edge.length!==2||!edge.every(validIndex))return null
    const [i,j]=edge,original=a[i].distanceTo(a[j])
    if(original<=0)return null
    maxEdgeError=Math.max(maxEdgeError,Math.abs(b[i].distanceTo(b[j])-scale*original))
  }
  // Use a declared non-coplanar witness when orientation must be preserved.
  let mirrored=null
  if(orientation!==undefined){
    if(!Array.isArray(orientation)||orientation.length!==4||!orientation.every(validIndex))return null
    const volume=p=>{
      const [i,j,k,l]=orientation
      return p[j].clone().sub(p[i]).dot(p[k].clone().sub(p[i]).cross(p[l].clone().sub(p[i])))
    }
    const va=volume(a),vb=volume(b)
    if(va===0||vb===0)return null
    mirrored=Math.sign(va)!==Math.sign(vb)
  }
  return {sampleCount:edges.length,scale,maxEdgeError,mirrored,
    pass:scale>=limits.minScale&&scale<=limits.maxScale&&maxEdgeError<=limits.maxEdgeError&&mirrored!==true}
}

function floor(samples,limits){
  if(!Array.isArray(samples)||!samples.length||!range(limits.minGap,limits.maxSupportGap))return null
  let minGap=Infinity
  for(const sample of samples){
    if(!finite(sample))return null // signed distance to authored support plane
    minGap=Math.min(minGap,sample)
  }
  return {sampleCount:samples.length,minGap,pass:minGap>=limits.minGap&&minGap<=limits.maxSupportGap}
}

// Seat rigid bands against an authored axial interval on the actual digit
// segment. A collision-free band can still ride on the wrong knuckle.
function axialSeat(data,limits){
  const o=vec(data?.origin),end=vec(data?.end),points=data?.points
  if(!o||!end||!Array.isArray(points)||points.length<3||
    !range(limits.minFraction,limits.maxFraction)||limits.minFraction<0||limits.maxFraction>1)return null
  const axis=end.sub(o),length=axis.length()
  if(!(length>0))return null
  axis.divideScalar(length)
  let minFraction=Infinity,maxFraction=-Infinity
  for(const point of points){
    const p=vec(point)
    if(!p)return null
    const v=p.sub(o).dot(axis)/length
    minFraction=Math.min(minFraction,v);maxFraction=Math.max(maxFraction,v)
  }
  const centerFraction=(minFraction+maxFraction)*.5
  return {sampleCount:points.length,minFraction,maxFraction,centerFraction,
    pass:minFraction>=limits.minFraction&&maxFraction<=limits.maxFraction}
}
const measures={contact,seam,band,axialSeat,rigidScale,floor}

// Recipe templates name the types needed for a regional check. All numerical
// limits, samples, and required poses must be explicitly supplied by caller.
export const regionalFitRecipes=Object.freeze({
  'elastic-band':Object.freeze(['contact','band','seam']),
  'collar-or-necklace':Object.freeze(['contact','seam']),
  'garter-or-belt':Object.freeze(['contact','seam']),
  'headwear':Object.freeze(['contact','seam']),
  'bow-or-fastener':Object.freeze(['contact','seam']),
  'layered-hem':Object.freeze(['contact','seam']),
  'rigid-shoe':Object.freeze(['rigidScale','contact','floor']),
  'rigid-accessory':Object.freeze(['rigidScale','contact']),
  'finger-ring':Object.freeze(['contact','axialSeat','rigidScale'])
})

// Each check refers to an explicit local input key and declares the poses
// it must cover. Fail closed if any measurement or required pose is missing.
export function evaluateRegionalFit(recipe,frames){
  if(!Array.isArray(recipe?.checks)||!recipe.checks.length||!frames||typeof frames!=='object')return null
  const rows=[],ids=new Set()
  for(const check of recipe.checks){
    if(typeof check?.id!=='string'||!check.id||ids.has(check.id)||!Object.hasOwn(measures,check.kind)||
      typeof check.input!=='string'||!check.input||!check.limits||
      !Array.isArray(check.poses)||!check.poses.length||new Set(check.poses).size!==check.poses.length||
      check.poses.some(p=>typeof p!=='string'||!p))return null
    ids.add(check.id)
    for(const pose of check.poses){
      const frame=Object.hasOwn(frames,pose)?frames[pose]:null
      const data=frame&&Object.hasOwn(frame,check.input)?frame[check.input]:undefined
      const result=data===undefined?null:measures[check.kind](data,check.limits)
      rows.push({id:check.id,kind:check.kind,pose,...(result??{pass:false,missingOrInvalid:true})})
    }
  }
  return {pass:rows.every(r=>r.pass),rows}
}
