import {Matrix4,Quaternion} from 'three'
import {HEAD} from '../head/archive.js'
import {headLandmarks} from '../epic/head-landmarks.js'
import {headFrame} from '../head/projection.js'
import {portraitVertex} from '../head/body-surface.js'
import {poseFromFit} from '../head/index.js'
import {facePlayer} from './face-player.js'
import {faceSample} from '../head/performance.js'

// A loop needs just one reference to recover its unposed facial surface
// at each recorded expression. Leave the original solver offsets intact.
export function faceReference(model,body){
  return {points:model.restPositions.slice(0,3*HEAD),anchor:model.head.anchor,
    projection:model.rest.headProjection??headFrame(model.restPositions,headLandmarks).multiply(headFrame(body.anchor,headLandmarks).invert()).elements}
}

// Re-evaluate only the recorded facial controls. Rotate the difference
// through the baked rig so skin corrections, balance and the collar stay put.
export function refitPreviewFace({body,model,db,fit,state},reference,prior=new WeakMap()){
  const head={previewPose:settings=>poseFromFit(db,body.anchor,settings,fit)}
  const face=facePlayer({head,anchor:body.anchor},model,state.head,true)
  const {offsets,jointIds,weights}=model.skin
  const ids=new Set(jointIds.subarray(0,offsets[HEAD]))
  const palette=[],inverse=[],turn=new Quaternion()
  for(const id of ids){
    palette[id]=new Matrix4()
    inverse[id]=new Quaternion().fromArray(model.restRotations,id*4).normalize().invert()
  }
  const next=faceReference(model,body)
  return sample=>{
    if(prior.get(sample)===next)return
    const raw=faceSample(sample.raw,model.head.raw)
    if(!face||!raw)return
    const surface=face(raw,0),src=surface.positions,dst=sample.positions[0]
    const {points,anchor:base,projection:f}=prior.get(sample)??reference
    const old=sample.positions[1]
    for(const id of ids)palette[id].makeRotationFromQuaternion(turn.fromArray(sample.rotations,id*4).normalize().multiply(inverse[id]))
    for(let i=0,k=0;i<HEAD;i++,k+=3){
      if(!portraitVertex(body.anchor,i))continue
      const u=old[k]-base[k],v=old[k+1]-base[k+1],w=old[k+2]-base[k+2]
      const x=src[k]-points[k]-(f[0]*u+f[4]*v+f[8]*w)
      const y=src[k+1]-points[k+1]-(f[1]*u+f[5]*v+f[9]*w)
      const z=src[k+2]-points[k+2]-(f[2]*u+f[6]*v+f[10]*w)
      let a=0,b=0,c=0
      for(let j=offsets[i];j<offsets[i+1];j++){
        const m=palette[jointIds[j]].elements,weight=weights[j]
        a+=weight*(m[0]*x+m[4]*y+m[8]*z)
        b+=weight*(m[1]*x+m[5]*y+m[9]*z)
        c+=weight*(m[2]*x+m[6]*y+m[10]*z)
      }
      dst[k]+=a;dst[k+1]+=b;dst[k+2]+=c
    }
    const {anchor,teeth,eyeLeft,eyeRight,lashes}=surface.head
    for(const [i,part] of [anchor,teeth,eyeLeft,eyeRight,lashes].entries())sample.positions[i+1].set(part)
    prior.set(sample,next)
  }
}
