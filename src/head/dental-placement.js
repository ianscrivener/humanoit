import {Matrix4,Vector3} from 'three'
import {remapDental} from './dental-edits.js'
import {HEAD,JOINTS,TEETH} from './archive.js'
import {dentalFrames,jawMatrix,transferJawPins} from './dental-frame.js'

const start=3*(JOINTS+HEAD)
const toAnchor=db=>new Matrix4().makeScale(.01,.01,.01).multiply(new Matrix4().set(...db.fit,0,0,0,1))

// A gum sample is usually a few millimetres from the location at which
// the anatomy sliders were calibrated. Evaluate those fields on a separate
// set of six control sites, then carry their motion onto the generated gums.
// The editable mesh, skin palette and animation all use the actual samples.
export function jawCalibration(db){
  if(!db.dentalPins)return {model:db,place:(_,out)=>out}
  const frame=toAnchor(db),inverse=frame.clone().invert()
  const points=new Float64Array(3*TEETH),p=new Vector3(),q=p.clone()
  const model=Object.create(db)
  model.native=db.native.slice()
  const ids=db.dentalPins.flat()
  for(const [i,id] of ids.entries()){
    p.fromArray(db.jawSites,3*i).toArray(points,3*id)
    p.applyMatrix4(inverse).toArray(model.native,3*(HEAD+id))
  }
  const controls=dentalFrames(model,points),moved=points.slice()
  const rest=points.slice(),posed=points.slice()
  for(const id of ids)p.fromArray(db.native,3*(HEAD+id)).applyMatrix4(frame).toArray(rest,3*id)
  function place(before,out){
    if(before===out)return out
    for(const id of ids){
      const k=start+3*id
      p.fromArray(model.native,3*(HEAD+id))
      p.add(q.fromArray(out,k)).sub(q.fromArray(before,k))
      p.applyMatrix4(frame).toArray(moved,3*id)
    }
    for(const guide of controls){
      transferJawPins(guide,moved,rest,posed)
      for(const id of guide.ids){
        const k=start+3*id
        p.fromArray(posed,3*id).applyMatrix4(inverse).sub(q.fromArray(db.native,3*(HEAD+id)))
        p.add(q.fromArray(before,k)).toArray(out,k)
      }
    }
    return out
  }
  return {model,place}
}

// Only an older attachment or template supplies points in the former order.
// Decode its two local jaw frames at import, never as a source of geometry.
export function migrateDentalPoints(db,old,frames,edits){
  if(old?.length!==3*TEETH||!old.every(Number.isFinite)||!Array.isArray(frames)||frames.length!==2)
    throw Error('Invalid dental migration input')
  const frame=toAnchor(db),inverse=frame.clone().invert()
  const pins=new Float64Array(3*TEETH),rest=pins.slice(),placed=pins.slice(),p=new Vector3()
  const transforms=frames.map((f,j)=>{
    if(f.ids.length!==3||f.ids.some((id,k)=>id!==db.dentalPins[j][k]))throw Error('Invalid jaw registration')
    for(const id of f.ids){
      p.fromArray(old,3*id).applyMatrix4(frame).toArray(pins,3*id)
      p.fromArray(db.native,3*(HEAD+id)).applyMatrix4(frame).toArray(rest,3*id)
    }
    const m=jawMatrix(f,pins)
    if(!(m.determinant()>1e-8)||!m.elements.every(Number.isFinite))throw Error('Invalid jaw placement')
    transferJawPins(f,pins,rest,placed)
    return inverse.clone().multiply(m).multiply(frame)
  })
  const out=db.native.slice(3*HEAD,3*(HEAD+TEETH))
  const sculpt=edits&&remapDental(db,old,edits,transforms)
  for(let i=0;i<TEETH;i++){
    if(!db.teethMask[i])continue
    if(sculpt)p.fromArray(sculpt,3*i).toArray(out,3*i)
    else p.fromArray(out,3*i).applyMatrix4(transforms[db.toothUV[2*i+1]>.801?0:1]).toArray(out,3*i)
  }
  for(const {ids} of frames)for(const id of ids)
    p.fromArray(placed,id*3).applyMatrix4(inverse).toArray(out,id*3)
  return out
}
