import {softBodyMotion,cageMotion} from './soft-body.js'
import {poseDelta,surfacePreview} from './surface-preview.js'
import {normals} from '../math/mesh.js'
import {readMeasures,tapeSamples,namedTapes} from './tapes.js'
import {shapeBreasts} from './breasts.js'
import {shapeGlutes} from './glutes.js'
import {Quaternion} from 'three'

// One measurement gesture changes the body underneath a fixed sculpt and
// pose. Keep the settled displacements relative to the first sample. Never
// accumulate them on top of a previous preview or mutate the solver buffers.
export function displacement(before,after){
  const delta=new Float32Array(before.length)
  for(let i=0;i<delta.length;i++)delta[i]=after[i]-before[i]
  return positions=>{
    for(let i=0;i<delta.length;i++)positions[i]+=delta[i]
  }
}

export function poseTorso(body,rest,frame,preview){
  if(!frame.skinMatrices||!rest.breastCages&&!rest.gluteCages)return
  if(preview?.posed)return preview.posed(frame.positions)
  const before=preview&&frame.positions.slice()
  softBodyMotion(body,rest).apply(frame)
  if(preview)preview.posed=displacement(before,frame.positions)
}

// Both sculpt passes consume positions. Only the final surface needs
// normals and tape intersections, including on imported DNA bodies.
export function shapeTorso(body,rest,breasts,glutes,native,preview){
  let shaped=rest
  if(preview?.bind){
    const positions=rest.positions.slice()
    preview.bind(positions)
    shaped={...rest,positions,...preview.cages}
  }else{
    if(breasts)shaped=shapeBreasts(body,shaped,breasts)
    if(glutes)shaped=shapeGlutes(body,shaped,glutes)
    if(shaped===rest)return rest
    if(preview&&(shaped.breastCages||shaped.gluteCages)){
      preview.bind=displacement(rest.positions,shaped.positions)
      preview.cages={breastCages:shaped.breastCages,gluteCages:shaped.gluteCages}
    }
  }
  const p=shaped.positions
  const cm=new Float32Array(p.length)
  for(let i=0;i<p.length;i++)cm[i]=100*p[i]
  if(preview&&rest.samples){
    return {...shaped,values:readMeasures(body,rest.samples,cm,rest.raw)}
  }
  const n=normals(p,body.triangles)
  const measured=native?.measure(cm,rest.raw)
  const samples=measured?.samples??tapeSamples(body,cm,n)
  const values=measured?.values??readMeasures(body,samples,cm,rest.raw)
  return {...shaped,torsoBase:rest.positions,normals:n,samples,values}
}

// The two sculpts have disjoint patches and attachment joints. During a
// drag only the edited region needs to be shaped and settled. Preserve
// bilateral contact, the chosen physics settings and the existing pose.
export function torsoPreview(body,model,displayed,region,start){
  const chest=region==='breasts'
  const shape=chest?shapeBreasts:shapeGlutes
  const joint=chest?'spine_04':'pelvis'
  const base={positions:model.rest.torsoBase??model.restPositions}
  const delta=new Float32Array(displayed.length)
  const preview=surfacePreview(body,displayed,delta)
  // Material coordinates are fixed throughout a drag. Keep their weights
  // local to this gesture so the final solve always uses the new dimensions.
  const bindings=new Map()
  const initial=shape(body,base,start,bindings)
  // The upright sculpt has already settled under gravity. For a nearly
  // upright joint keep its small pose correction from the displayed body.
  // A bent pose needs the second equilibrium throughout the gesture.
  const index=4*body.jointNames.indexOf(joint)
  const rotation=new Quaternion().fromArray(model.rotations,index).normalize()
  const bind=new Quaternion().fromArray(model.rest.rotations,index).normalize()
  const bent=model.skinMatrices&&rotation.angleTo(bind)>Math.PI/90
  function posed(sculpt,positions){
    if(!bent)return
    const cages=chest?sculpt.breastCages:sculpt.gluteCages
    if(cages)cageMotion(body,model.rest,cages,joint).apply({...model,positions})
  }
  const offset=new Float32Array(delta.length),cm=new Float32Array(delta.length)
  posed(initial,offset)
  return settings=>{
    const sculpt=shape(body,base,settings,bindings)
    for(let i=0;i<delta.length;i++){
      delta[i]=sculpt.positions[i]-initial.positions[i]
      cm[i]=100*(model.restPositions[i]+delta[i])
    }
    poseDelta(model,delta)
    posed(sculpt,delta)
    for(let i=0;i<delta.length;i++)delta[i]-=offset[i]
    const frame=preview()
    // The existing tape anchors move with the preview. Resample the
    // intersections and all native measurements on release.
    frame.values=readMeasures(body,model.samples,cm,model.raw)
    frame.tapes=namedTapes({samples:model.samples,values:frame.values})
    return frame
  }
}
