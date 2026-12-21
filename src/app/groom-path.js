import {groomStrokes} from '../portrait/face-groom.js'
import {groomRegions} from '../portrait/groom-regions.js'

// Viewport, reference board and MCP use fractions of the same camera frame.
// Preserve the world hit for the cursor and store the neutral template point.
export function pickGroomPoint(ctx,ray,camera,x,y){
  const {stage}=ctx
  ray.setFromCamera({x:2*x-1,y:1-2*y},camera)
  const hit=ctx.body.head.picker.query(stage.model??ctx.model,ray.ray,stage.figure.group.position,true)
  if(!hit?.template||hit.normal.dot(ray.ray.direction)>=0)return
  return {point:hit.template.map(v=>Math.round(v*1e6)/1e6),world:hit.point}
}

export function groomSteps(dx,dy){
  return Math.min(32,Math.ceil(Math.hypot(dx,dy)/12))
}

// Split across gaps or depth jumps. Keep the final sample for short guides.
export function appendGroomPoint(drag,hit,radiusMm,final){
  if(!hit){drag.last=null;return false}
  const {last,paths}=drag
  const d=last?Math.hypot(...hit.point.map((v,i)=>v-last.point[i])):Infinity
  if(d<(final?.00005:Math.min(.0007,radiusMm*.0002)))return false
  if(d>.02)paths.push([])
  paths.at(-1).push(hit.point)
  drag.last=hit
  return true
}

// Keep a connected gesture intact so overlapping dabs share one opacity.
// Auto covers intersected layers together, preferring coarse hair over fuzz.
// A single guide binds its root only, even when the tip crosses another layer.
export function regionPaths(ctx,paths,brush){
  const face=ctx.stage.figure.portrait?.face
  const {region,radius,tool}=brush
  if(!face)return []
  const strokes=[]
  for(const path of paths){
    const layers=new Set()
    for(const [i,point] of path.entries()){
      for(const hit of groomRegions(face,point,radius,region,path[i-1])){
        if(region!=='auto'&&region!==hit)continue
        layers.add(hit)
        if(tool==='guide')break
      }
      if(tool==='guide'||region!=='auto'&&layers.size)break
    }
    if(layers.size>1)layers.delete('fuzz')
    for(const layer of layers)strokes.push(...groomStrokes([path],{...brush,region:layer}))
  }
  return strokes
}

export function groomRootCount(ctx,layers){
  let count=0
  ctx.stage.figure.portrait?.face?.traverse(obj=>{
    const f=obj.userData.faceFibers
    if(f&&layers.includes(f.layer==='vellus'?'fuzz':f.layer))count+=f.roots.length+f.shavedRoots.length
  })
  return count
}
