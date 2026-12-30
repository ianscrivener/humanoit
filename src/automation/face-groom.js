import {Raycaster} from 'three'
import {appendGroomPoint,groomRootCount,groomSteps,pickGroomPoint,regionPaths} from '../app/groom-path.js'
import {groomMismatch} from '../portrait/fiber-recipe.js'
import {validateFaceGroom} from '../portrait/face-groom.js'
import {CommandError} from './errors.js'

const revisions=new WeakMap(),views=new WeakMap()

function revision({s}){
  const key=JSON.stringify(Object.entries(s.look).filter(([id])=>/^(faceFidelity|faceGroom|fiberSeed|fiberRecipe|beard|mustache|brow|fuzz)/.test(id)))
  if(revisions.get(s)?.key!==key)revisions.set(s,{key,id:crypto.randomUUID()})
  return revisions.get(s).id
}

export {revision as groomRevision}
export function forgetBrushView(ctx){views.delete(ctx.s)}

function list(ctx){
  const {look}=ctx.s
  return {revision:revision(ctx),enabled:look.faceFidelity===true,
    strokes:(look.faceGroom??[]).map(({tool,region,radius,strength,softness=.65,value,dyeColor,tipColor,points},index)=>{
      const erase=tool==='density'&&value===0
      return {index,region,tool:erase?'erase':tool,radiusMm:radius,strength:strength*100,softness:softness*100,
        ...(tool==='dye'&&{dyeColor,tipColor:tipColor??dyeColor}),
        ...(!erase&&value!==undefined&&{target:value*(tool==='elevation'?180/Math.PI:100)}),points:points.length}
    })}
}

// The PNG can use a different aspect, lens and framing than the live view.
// Retain only its camera and the identity of the surface it was drawn on.
function surfaceKey(ctx,current){
  const {stage,s}=ctx,{camera}=stage
  const view=current&&[...camera.position,...camera.quaternion,...camera.projectionMatrix.elements].map(n=>n.toPrecision(10))
  return JSON.stringify([revision(ctx),s.head,s.pose,stage.figure.group.position,view])
}

export function rememberBrushView(ctx,camera,{width,height,angle}){
  const {s,body,model,origin}=ctx,current=angle==='current'
  const id=crypto.randomUUID()
  views.set(s,{id,camera,width,height,body,model,origin,current,key:surfaceKey(ctx,current)})
  return id
}

function checkedView(ctx,id){
  const view=views.get(ctx.s)
  if(view?.id!==id||view.body!==ctx.body||view.model!==ctx.model||view.origin!==ctx.origin||
    view.key!==surfaceKey(ctx,view.current))
    throw new CommandError('The brush view is stale. Capture the face again and use the returned faceBrush.')
  if(ctx.motion?.active||ctx.view.spin||ctx.fullImage||ctx.dom?.references?.active||ctx.dom?.finder?.active)
    throw new CommandError('Pause motion and turntable, exit References and return to the character view.')
  return view
}

function trace(ctx,{camera,width,height},{path,radiusMm}){
  const ray=new Raycaster(),drag={paths:[]}
  let hits=0,misses=0
  function dab(x,y,final){
    const hit=pickGroomPoint(ctx,ray,camera,x,y)
    if(hit)hits++
    else misses++
    appendGroomPoint(drag,hit,radiusMm,final)
  }
  // Sample along the surface as in the viewport brush. Split at every miss
  // or depth discontinuity, and bound picker work for large zigzag paths.
  dab(path[0].x,path[0].y,false)
  for(let i=1;i<path.length;i++){
    const {x,y}=path[i-1],dx=path[i].x-x,dy=path[i].y-y
    const steps=groomSteps(dx*width,dy*height)
    if(hits+misses+steps>1024)throw new CommandError('Brush path too long. Split it into shorter strokes.')
    for(let j=1;j<=steps;j++)dab(x+dx*j/steps,y+dy*j/steps,i===path.length-1&&j===steps)
  }
  if(!hits)throw new CommandError('The brush missed the face. Choose visible skin in the captured view.')
  return {hits,misses,paths:drag.paths}
}

function commit(ctx,next){
  const {s}=ctx,painting=next.length>(s.look.faceGroom?.length??0)
  ctx.edit(state=>{
    if(next.length)state.look.faceGroom=next
    else delete state.look.faceGroom
    if(painting)state.look.shade='studio'
  },'commit',{panel:true})
  if(ctx.s!==s||s.look.faceGroom!==(next.length?next:undefined))throw new CommandError('The editor rejected the brush edit.')
  views.delete(s)
}

export async function run(ctx,name,args,{guard}){
  if(ctx.s.engine!=='epic'||!ctx.body?.head||!ctx.model?.head)throw new CommandError('Choose a character with a fitted face.')
  if(name==='humanoit_list_face_groom')return list(ctx)
  if(!ctx.s.look.faceFidelity)throw new CommandError('Enable appearance.faceFidelity before grooming.')
  if(groomMismatch(ctx.s.look,ctx.body))throw new CommandError('Rebind groom under Hair → Brows & lashes before painting or clearing.')
  const strokes=ctx.s.look.faceGroom??[]
  if(name==='humanoit_clear_face_groom'){
    if(ctx.motion?.active)throw new CommandError('Pause playback before editing facial hair.')
    if(args.expected!==revision(ctx))throw new CommandError('Groom changed. List facial strokes again.')
    const next=strokes.filter((s,i)=>s.region!==args.region||args.index!==undefined&&i!==args.index)
    if(next.length===strokes.length)throw new CommandError('No matching stroke in this region.')
    commit(ctx,next)
    return list(ctx)
  }
  checkedView(ctx,args.faceBrush)
  await ctx.body.head.enablePicking()
  guard()
  const view=checkedView(ctx,args.faceBrush)
  if(!ctx.body.head.picker)throw new CommandError('Face picking is unavailable.')
  const {paths,hits,misses}=trace(ctx,view,args)
  if(['comb','part','guide'].includes(args.tool)&&paths.every(path=>path.length<2))
    throw new CommandError('Drag across connected skin to set a direction.')
  const extra=regionPaths(ctx,paths,{...args,radius:args.radiusMm,...(args.target!==undefined&&{[args.tool]:args.target})})
  if(!extra.length)throw new CommandError('No matching follicles. Check the path and radius or try region auto.')
  const next=[...strokes,...extra]
  try{validateFaceGroom(next)}catch(error){throw new CommandError(error.message)}
  const regions=[...new Set(extra.map(s=>s.region))]
  let rootDelta=null
  if(!args.preview){
    const before=groomRootCount(ctx,regions)
    commit(ctx,next)
    rootDelta=groomRootCount(ctx,regions)-before
  }
  return {applied:!args.preview,revision:revision(ctx),hits,misses,regions,rootDelta,
    strokesAdded:extra.length,totalStrokes:next.length}
}
