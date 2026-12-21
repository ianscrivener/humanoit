import {Matrix3,Vector3,NumberKeyframeTrack} from 'three'

// A four-joint skin cannot reproduce every weighted combination of three
// differently skinned corners. Correct the remaining drift using ordinary
// glTF position targets. Factor the error over time, one worst independent
// component at a time. Omit small corrections and cap channels per mesh.
const threshold=.060,channelLimit=64
const corrections=new WeakMap()
export const fiberCorrections=mesh=>corrections.get(mesh)

function peak(rows){
  let norm=0,pivot,frame
  for(const {data} of rows)for(let k=0;k<data.length;k+=3){
    const d=data[k]**2+data[k+1]**2+data[k+2]**2
    if(d>norm){norm=d;pivot=data;frame=k}
  }
  return {error:Math.sqrt(norm),pivot,frame}
}

function factor(rows,n){
  const targets=[]
  let worst=peak(rows)
  while(worst.error>threshold&&targets.length<channelLimit){
    const {pivot,frame}=worst
    let axis=0
    for(let k=1;k<3;k++)if(Math.abs(pivot[frame+k])>Math.abs(pivot[frame+axis]))axis=k
    const weights=Float32Array.from({length:pivot.length/3},(_,i)=>pivot[3*i+axis]/pivot[frame+axis])
    const values=new Float32Array(3*n)
    for(const {root,data} of rows){
      const x=data[frame],y=data[frame+1],z=data[frame+2]
      if(x*x+y*y+z*z<.002**2)continue
      values[root*3]=x*.001
      values[root*3+1]=y*.001
      values[root*3+2]=z*.001
      for(let k=0,i=0;k<data.length;k+=3,i++){
        data[k]-=weights[i]*x
        data[k+1]-=weights[i]*y
        data[k+2]-=weights[i]*z
      }
    }
    targets.push({weights,values})
    worst=peak(rows)
  }
  return {targets,remaining:worst.error}
}

export function fiberResidual(mesh,samples,clip,stride){
  const rows=[],linear=new Matrix3(),delta=new Vector3()
  const {count,times,data}=samples
  const {skinIndex,skinWeight}=mesh.geometry.attributes
  const n=skinIndex.count/stride
  function add(root,errors){
    // The displacement was measured after skinning, but glTF applies
    // morphs first. Invert only this strand's blended linear transform.
    const local=new Float32Array(3*count)
    for(let f=0;f<count;f++){
      const a=linear.identity().elements
      for(let k=root*stride*4;k<root*stride*4+4;k++){
        const w=.001*skinWeight.array[k]
        if(!w)continue
        const offset=(skinIndex.array[k]*count+f)*12
        for(let i=0;i<3;i++)for(let j=0;j<3;j++)a[j*3+i]+=data[offset+4*i+j]*w
      }
      if(Math.abs(linear.determinant())<1e-6)continue
      delta.fromArray(errors,3*f).applyMatrix3(linear.invert()).toArray(local,3*f)
    }
    rows.push({root,data:local})
  }
  function finish(){
    if(!rows.length)return
    const {targets,remaining}=factor(rows,n)
    if(!targets.length)return
    const values=mesh.morphTargetInfluences??=[],dict=mesh.morphTargetDictionary??={}
    const start=values.length,width=start+targets.length
    const keys=new Float32Array(count*width)
    for(const [i,target] of targets.entries()){
      dict['FaceRoot_'+(i+1)]=start+i
      values.push(0)
      for(let f=0;f<count;f++)keys[f*width+start+i]=target.weights[f]
    }
    clip.tracks.push(new NumberKeyframeTrack(mesh.uuid+'.morphTargetInfluences',times,keys))
    const info={start,channels:targets.length,roots:rows.length,remainingBindMm:remaining}
    mesh.userData.faceHair.corrections=info
    corrections.set(mesh,{targets,stride})
    // Card geometry has real Three.js morphs. Fill those directly. Strand
    // morphs are streamed by writeFiberMorphs to bound exporter memory.
    const attrs=mesh.geometry.morphAttributes.position
    if(stride===1&&attrs?.length){
      const Attribute=attrs[0].constructor
      for(const target of targets)attrs.push(new Attribute(target.values,3))
    }
    return info
  }
  return {add,finish}
}
