// A field transfers motion in the fitted rest frame. A driver rotates a
// point about its own fitted pivot, then adds its model-space translation.
// The displayed skeleton can use a different set of physical parent links.
import {Euler,Matrix4,Quaternion,Vector3} from 'three'

const rad=Math.PI/180

// Keep all three non-singular angles next to +/-90 degrees of pitch. The
// usual editing tolerance for gimbal lock is too large at face-rig scale.
export function writeRotation(out,k,q){
  const {x,y,z,w}=q
  const xx=1-2*(y*y+z*z),yx=2*(x*y+w*z),zx=2*(x*z-w*y)
  const denom=Math.hypot(xx,yx)
  out[k+1]=Math.atan2(-zx,denom)/rad
  if(denom>1e-10){
    out[k]=Math.atan2(2*(y*z+w*x),1-2*(x*x+y*y))/rad
    out[k+2]=Math.atan2(yx,xx)/rad
  }else{
    out[k]=0
    out[k+2]=Math.atan2(2*(w*z-x*y),1-2*(x*x+z*z))/rad
  }
}

export function checkMotionField(db){
  const {fieldOffsets:o,fieldIds:ids,fieldGains:g,parents,jointChannels}=db
  if(!o&&!ids&&!g)return
  const count=parents.length
  if(!(o instanceof Uint32Array)||!(ids instanceof Uint16Array)||!(g instanceof Float32Array)||
      o.length!==count+1||o[0]||o[count]!==ids.length||ids.length!==g.length||
      o.some((v,i)=>i&&(v<o[i-1]||v-o[i-1]>count)))throw Error('Invalid motion field')
  const scaled=new Set()
  for(const k of jointChannels)if(k%9>=6)scaled.add(Math.floor(k/9))
  for(let i=0;i<count;i++){
    if(scaled.has(parents[i]))throw Error('A scaled driver cannot parent another joint')
    for(let k=o[i];k<o[i+1];k++){
      const id=ids[k]
      if(id>=count||id===i||scaled.has(id)||k>o[i]&&ids[k-1]<=id||!(g[k]>0&&g[k]<=1))
        throw Error('Invalid motion influence')
    }
  }
}

// Express translation as a fraction of neutral bone length. Regularize
// coincident pivots with a one-millimetre support radius (units are cm).
export function motionSpan(bind,i){
  const j=9*i
  return Math.hypot(bind[j],bind[j+1],bind[j+2],.1)
}

export function motionField(db){
  const {fieldOffsets:o,fieldIds:ids,fieldGains:g,parents,bindRot,bindOrigin}=db
  if(!o)return
  const n=parents.length
  const m=new Matrix4(),e=new Euler(0,0,0,'ZYX')
  const bases=Array.from({length:n},(_,i)=>{
    const j=9*i,r=bindRot
    m.set(r[j],r[j+1],r[j+2],0,r[j+3],r[j+4],r[j+5],0,r[j+6],r[j+7],r[j+8],0,0,0,0,1)
    return new Quaternion().setFromRotationMatrix(m).normalize()
  })
  const inverse=bases.map(q=>q.clone().invert())
  const span=bases.map((_,i)=>motionSpan(db.bindLocal,i))
  const increment=bases.map(()=>new Quaternion()),rotation=bases.map(()=>new Quaternion())
  const pivot=bases.map(()=>new Vector3()),position=bases.map(()=>new Vector3())
  const translation=bases.map(()=>new Vector3())
  const t=new Vector3(),q=new Quaternion(),v=new Vector3(),r=new Quaternion()
  const local=new Float64Array(9*n)
  // Evaluate all fields before writing parent-local channels. Input and
  // output may alias, and neighboring drivers need each other's input.
  return function solve(delta,channels,output=local,radians=false){
    if(!channels.some(Boolean))return output.fill(0)
    const unit=radians?1:rad
    for(let i=0;i<n;i++){
      const j=9*i,k=3*i
      pivot[i].fromArray(bindOrigin,k).add(t.fromArray(delta,k))
      translation[i].fromArray(channels,j).multiplyScalar(span[i]).applyQuaternion(bases[i])
      position[i].copy(pivot[i]).add(translation[i])
      q.setFromEuler(e.set(channels[j+3]*unit,channels[j+4]*unit,channels[j+5]*unit))
      rotation[i].multiplyQuaternions(bases[i],q)
      increment[i].multiplyQuaternions(rotation[i],inverse[i])
    }
    for(let i=0;i<n;i++){
      for(let k=o[i];k<o[i+1];k++){
        const id=ids[k],weight=g[k],p=pivot[id]
        q.identity().slerp(increment[id],weight)
        position[i].sub(p).applyQuaternion(q).add(p).addScaledVector(translation[id],weight)
        rotation[i].premultiply(q)
      }
    }
    // Convert to the generated links without baking any pose into the bind.
    for(let i=0;i<n;i++){
      const j=9*i,p=parents[i]
      if(i){
        r.copy(rotation[p]).invert()
        v.subVectors(position[i],position[p]).applyQuaternion(r)
        v.sub(t.subVectors(pivot[i],pivot[p]).applyQuaternion(inverse[p]))
        q.copy(inverse[i]).multiply(bases[p]).multiply(r).multiply(rotation[i])
      }else{
        v.copy(translation[i])
        q.multiplyQuaternions(inverse[i],rotation[i])
      }
      v.toArray(output,j)
      writeRotation(output,j+3,q.normalize())
      for(let k=j+6;k<j+9;k++)output[k]=channels[k]
    }
    return output
  }
}
