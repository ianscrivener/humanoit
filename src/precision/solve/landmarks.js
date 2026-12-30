// Optional, directed soft constraints for an already registered scan. A
// silhouette tells us about displacement along its projected normal only.
// Do not turn an unobserved camera depth into a target or a hard pin.
import {Vector3} from 'three'
import {point} from './surface.js'
import {HEAD} from '../../head/archive.js'

const vector=v=>Array.isArray(v)&&v.length===3&&[0,1,2].every(i=>Number.isFinite(v[i]))

export function landmarkTerms(landmarks){
  if(!Array.isArray(landmarks))throw Error('Expected an array of head landmarks')
  const terms=Array.from(landmarks,mark=>{
    const {vertex,targetMm,direction,weight=1,scaleMm=3}=mark??{}
    if(!Number.isInteger(vertex)||vertex<0||vertex>=HEAD||
       !vector(targetMm)||!vector(direction)||!(weight>0&&Number.isFinite(weight))||
       !(scaleMm>0&&Number.isFinite(scaleMm)))throw Error('Invalid head landmark')
    const axis=new Vector3(...direction)
    const length=axis.length()
    if(!(length>0&&Number.isFinite(length)))throw Error('Invalid landmark direction')
    axis.divideScalar(length)
    return {vertex,target:new Vector3(...targetMm),axis,weight,scaleMm}
  })
  return (positions,rows)=>{
    let loss=0
    for(const {vertex,target,axis,weight,scaleMm} of terms){
      const error=point(positions,vertex).sub(target).dot(axis)
      // Match the robust loss used for surface distances. Scale both the
      // Jacobian and right hand side by the square root of the IRLS weight.
      const ratio=(error/scaleMm)**2
      const factor=Math.sqrt(weight/(1+ratio))
      rows.push({i:vertex,n:axis.clone().multiplyScalar(factor),r:-error*factor})
      loss+=weight*scaleMm*scaleMm*Math.log1p(ratio)
    }
    return loss
  }
}
