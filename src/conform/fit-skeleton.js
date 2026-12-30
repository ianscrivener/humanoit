// Kinematics for the scan fitter. All distances are in cm except the rig's
// corrective translations and the three root controls, which use metres.
import {Quaternion,Matrix3,Matrix4,Vector3,Euler} from 'three'
import {createCorrectives} from '../posing/correctives.js'
import {segmentMotion} from '../posing/segment-motion.js'
import {controlFrame} from '../character/body-tree.js'
import {drivers,twists} from '../posing/solver-data.js'
import {updateHelpers} from '../epic/bind.js'

const B=342
export const solverCounts=[drivers.length,Object.keys(twists).length]

export {controls} from './fit-controls.js'

export function rawFor(b,state){
  const raw=new Float32Array(429)
  for(let i=0;i<429;i++){
    let v=state[i]
    for(let j=0;j<15;j++)v+=b.globalBasis[15*i+j]*state[429+j]
    raw[i]=v
  }
  return raw
}

export function jointCenters(b,raw,positions){
  const j=new Float64Array(b.jointBase)
  for(let i=0,k=0;i<j.length;i++)
    for(let a=379;a<429;a++)j[i]+=raw[a]*b.jointBasis[k++]
  updateHelpers(b,positions,j)
  j.fill(0,0,3)
  return j
}

export function skeleton(b,axes){
  const make=fn=>Array.from({length:B},(_,j)=>fn(j))
  const segment=b.segmentDrivers&&segmentMotion(b.segmentDrivers),nativeRotation=new Quaternion()
  const bind=make(j=>new Quaternion().fromArray(b.jointRotation,j*4).normalize())
  const local=make(j=>{
    const q=bind[j].clone()
    if(j)q.premultiply(bind[controlFrame(b,j)].clone().invert())
    return q
  })
  const q=make(()=>new Quaternion()),world=make(()=>new Quaternion()),m=make(()=>new Matrix4())
  const offsets=new Float64Array(B*9),correct=createCorrectives()
  const palette=new Float64Array(B*12),def=new Float32Array(B*6)
  const scales=new Float32Array(B*3),linear=new Float32Array(B*9)
  const rotations=new Float32Array(B*4),joints=new Float32Array(B*3)
  const pos=new Vector3(),r=new Quaternion(),s=new Vector3(),inv=new Matrix4(),u=new Vector3()
  const euler=new Euler(0,0,0,'ZYX'),basis=new Matrix3()
  function fromAngles(state,angles){
    const absolute=angles.length===4*B
    const input=make(j=>absolute?new Quaternion().fromArray(angles,j*4).normalize():
      new Quaternion().setFromEuler(euler.fromArray(angles.subarray(j*3,j*3+3))))
    for(const {j,k,id} of axes){
      r.copy(input[j])
      if(absolute)r.premultiply(input[controlFrame(b,j)].clone().invert())
      r.premultiply(local[j].clone().invert()).normalize()
      euler.setFromQuaternion(r,'ZYX')
      const angle=[euler.x,euler.y,euler.z][k]
      state[id]=Math.abs(angle)<1e-6?0:angle
    }
  }
  function evaluate(state,centers,capture=false){
    offsets.fill(0)
    for(const {j,k,id} of axes)offsets[9*j+3+k]=state[id]
    correct.evaluate(offsets,q,state.subarray(429,444))
    for(let j=0;j<B;j++){
      const parent=b.parents[j],frame=controlFrame(b,j),a=9*j
      u.fromArray(centers,j*3)
      pos.copy(u)
      if(j)pos.sub(s.fromArray(centers,frame*3)).applyQuaternion(r.copy(bind[frame]).conjugate())
      pos.x+=100*offsets[a];pos.y+=100*offsets[a+1];pos.z+=100*offsets[a+2]
      r.multiplyQuaternions(local[j],q[j])
      s.set(1+offsets[a+6],1+offsets[a+7],1+offsets[a+8])
      m[j].compose(pos,r,s)
      // Return the native local angles to the importer, while the scan
      // residuals and world pose use the live segment hierarchy.
      if(capture)nativeRotation.copy(r)
      if(segment)segment(j,m[j],pos,r,s)
      world[j].copy(r)
      if(j){m[j].premultiply(m[parent]);world[j].premultiply(world[parent])}
      if(capture){
        pos.multiplyScalar(state[580])
        if(j===1)pos.add(s.fromArray(state,444).multiplyScalar(100*state[580]).applyQuaternion(world[0].clone().invert()))
        pos.toArray(def,3*j)
        const rot=inv.makeRotationFromQuaternion(nativeRotation).elements,d=Math.hypot(rot[0],rot[1])
        const k=3*(B+j)
        def[k]=(d>1e-10?Math.atan2(rot[6],rot[10]):0)*180/Math.PI
        def[k+1]=Math.atan2(-rot[2],d)*180/Math.PI
        def[k+2]=(d>1e-10?Math.atan2(rot[1],rot[0]):Math.atan2(-rot[4],rot[5]))*180/Math.PI
        world[j].normalize().toArray(rotations,j*4)
        basis.setFromMatrix4(m[j]).toArray(linear,j*9)
        for(let c=0;c<3;c++){
          scales[3*j+c]=1+offsets[a+6+c]
          joints[3*j+c]=state[580]*(m[j].elements[12+c]+(j?100*state[444+c]:0))
        }
      }
      const mat=inv.compose(u,bind[j],s.set(1,1,1)).invert().premultiply(m[j]).elements
      for(let k=0;k<12;k++)palette[12*j+k]=mat[k+(k/3|0)]
    }
    return palette
  }
  function capture(state,centers){
    evaluate(state,centers,true)
    const targets=new Float32Array(1144)
    let n=0
    for(const [j,,,,,,samples] of drivers){
      const shift=q[j].clone().invert()
      for(let i=0;i<samples.length;i+=4,n+=4)r.fromArray(samples,i).premultiply(shift).toArray(targets,n)
    }
    return {posedJointsCm:joints.slice(),posedRotations:rotations.slice(),posedLinear:linear.slice(),
      posedDefinition:def.slice(),posedLocalScales:scales.slice(),posedTargets:targets,
      posedActivations:Float32Array.from(correct.weights)}
  }
  return {evaluate,fromAngles,capture,bind}
}

export function blendSkin(b,palette){
  const blend=new Float64Array(12*b.vertexCount)
  for(let i=0;i<b.vertexCount;i++){
    for(let t=b.offsets[i];t<b.offsets[i+1];t++){
      const j=12*b.jointIds[t],w=b.weights[t]
      for(let k=0;k<12;k++)blend[12*i+k]+=w*palette[j+k]
    }
  }
  return blend
}
export function applySkin(state,p,blend,delta){
  const out=new Float32Array(p.length)
  for(let i=0;i<p.length;i+=3){
    const x=p[i]+(delta?.[i]??0),y=p[i+1]+(delta?.[i+1]??0),z=p[i+2]+(delta?.[i+2]??0)
    for(let k=0;k<3;k++){
      const a=4*i+k
      const v=blend?x*blend[a]+y*blend[a+3]+z*blend[a+6]+blend[a+9]:p[i+k]+(delta?.[i+k]??0)
      out[i+k]=state[580]*(v+100*state[444+k])
    }
  }
  return out
}

// Unpose the retained surface detail by inverting the blended linear part
// at each sample. Inverting each bone separately would lose blended detail.
export function residuals(state,fit,goal,blend,known){
  const out=new Float32Array(fit.length),m=new Matrix3(),d=new Vector3()
  for(let i=0;i<fit.length;i+=3){
    if(known&&!known[i/3])continue
    d.set(goal[i]-fit[i],goal[i+1]-fit[i+1],goal[i+2]-fit[i+2])
    if(blend){
      m.fromArray(blend,4*i)
      if(Math.abs(m.determinant())<1e-8)throw Error('The fitted pose folds the surface. Try a less extreme pose.')
      d.applyMatrix3(m.invert())
    }
    d.multiplyScalar(1/state[580]).toArray(out,i)
  }
  return out
}
