import {Matrix4,Vector3} from 'three'
import {readPins} from './scan-pins.js'
import {contourSamples} from '../character/contour-samples.js'

// Registration is a similarity transform on the original working mesh.
// Changing units or orientation must move the pins and camera together.
export function movePins(pins,from,to){
  const matrix=to.clone().multiply(from.clone().invert())
  return pins.map(pin=>({...pin,position:new Vector3().fromArray(pin.position).applyMatrix4(matrix).toArray()}))
}
export function viewPins(payload,target,available){
  if(payload.keypoints===undefined)return null
  const old=new Matrix4().fromArray(payload.matrix)
  const pins=movePins(readPins(payload,available),old,target.matrix)
  return new Map(readPins(pins,available).map(p=>[p.index,p.position]))
}

// Count a named feature only once, even if paired in multiple views or in
// both 2D and 3D. Actual ray hits and non-collinearity are checked at solve.
export function hasHeadMatches(pins,views,paths){
  const ids=new Set(pins.keys())
  for(const v of views){
    for(const mark of v.landmarks)if(mark.confidence>0&&mark.weight>0)ids.add(mark.index)
    if(v.alignCurves===false)continue
    for(const c of v.curves??[]){
      if(c.reviewOnly||!(c.confidence>0))continue
      const path=paths.find(p=>p.name===c.name)
      if(!path)continue
      for(let i=0;i<c.points.length&&i<path.indices.length;i++)ids.add(path.indices[i])
    }
  }
  return ids.size>=3
}

// A guide starts at zero weight. Project the actual ordered template path
// to preserve the per-knot ray correspondence when the author enables it.
export function contourGuide(view,path,guide){
  const matrix=new Matrix4().fromArray(view.projectionMatrix)
  const points=contourSamples(path,guide).map(point=>{
    const p=point.applyMatrix4(matrix)
    if(![p.x,p.y,p.z].every(v=>Number.isFinite(v)&&Math.abs(v)<=1))
      throw Error('Frame the entire feature and lock a new view before adding this contour.')
    return [(1+p.x)*view.width/2,(1-p.y)*view.height/2]
  })
  if(points.length<2||points.every(([x,y])=>x===points[0][0]&&y===points[0][1]))
    throw Error('This view hides the contour. Try a different angle.')
  return {name:path.name,confidence:0,points}
}

// Measure against line segments in the locked camera. The artist and the
// template may sample the same curve at different densities.
function meanSquaredGap(source,target,loop){
  let sum=0
  for(const [x,y] of source){
    let best=Infinity
    for(let i=1;i<target.length+(loop?1:0);i++){
      const [a,b]=target[i-1],[u,v]=target[i%target.length]
      const dx=u-a,dy=v-b
      const t=Math.max(0,Math.min(1,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1)))
      best=Math.min(best,(x-a-t*dx)**2+(y-b-t*dy)**2)
    }
    sum+=best
  }
  return sum/source.length
}
export function reviewContours(views,paths,positions){
  const rows=[]
  for(const [i,view] of views.entries())for(const c of view.curves??[]){
    if(!c.reviewOnly||!(c.confidence>0))continue
    const path=paths.find(p=>p.name===c.name)
    if(!path)continue
    const row={view:i+1,name:c.name,rmsPixels:null}
    rows.push(row)
    let projected
    try{projected=contourGuide(view,path,positions).points}
    catch{continue} // A cropped or edge-on curve has no reliable score.
    const a=meanSquaredGap(c.points,projected,path.loop)
    const b=meanSquaredGap(projected,c.points,path.loop)
    row.rmsPixels=Math.sqrt((a+b)/2)
  }
  return rows
}
