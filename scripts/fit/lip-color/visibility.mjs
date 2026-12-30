import {readHit} from '../skin-transfer/projection.mjs'
import {Vector3} from 'three'

const smooth=x=>{
  const s=Math.min(1,Math.max(0,x))
  return s*s*(3-2*s)
}

// Rays in different views rarely hit the same exact subpixel. Reproject
// barycentrically and check the depth buffer and undeformed tissue position
// together. A distant occluder must not veto a one-sided surface.
export function guardOtherCamera({positions,index,...fields},source,other){
  const mesh={positions,index,...fields}
  const {ray,camera}=other,{width:w,height:h}=ray
  const point=new Vector3(),vertex=new Vector3(),hit={}
  const samples=new Map(other.rows.map(r=>[r.j/4,r]))
  for(const r of source.rows){
    const f=r.triangle*3
    point.fromArray(positions,3*index[f]).multiplyScalar(1-r.u-r.v)
    point.addScaledVector(vertex.fromArray(positions,3*index[f+1]),r.u)
    point.addScaledVector(vertex.fromArray(positions,3*index[f+2]),r.v)
    point.applyMatrix4(camera.matrixWorldInverse)
    const depth=-1000*point.z
    point.applyMatrix4(camera.projectionMatrix)
    const x=(1+point.x)*w*.5-.5,y=(1-point.y)*h*.5-.5
    let mass=0,valid=0,visibility=0
    for(let a=-2;a<=2;a++)for(let b=-2;b<=2;b++){
      const i=Math.round(x)+a,j=Math.round(y)+b,k=j*w+i
      if(i<0||j<0||i>=w||j>=h||!readHit(mesh,ray,k,hit))continue
      if(!hit.region||Math.sign(hit.band)!==Math.sign(r.roll))continue
      const gap=Math.abs(depth-ray.depth[k])
      const distance=Math.hypot(hit.x-r.x,hit.y-r.y,hit.z-r.z)
      const border=smooth((2.5-gap)/1.5)*smooth((2.8-distance)/1.6)
      if(!border)continue
      const weight=border*Math.exp(-.48*((i-x)**2+(j-y)**2))
      mass+=weight
      visibility=Math.max(visibility,border*smooth((hit.facing-.025)/.21))
      if(samples.get(k)?.which===r.which)valid+=weight
    }
    r.peerVisible=visibility
    r.peerQuality=mass?smooth((valid/mass-.12)/.68):0
  }
}
