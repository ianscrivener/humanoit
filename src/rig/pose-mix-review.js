import {Matrix3,Vector3} from 'three'
import {HEAD} from '../head/archive.js'
import {performanceSettings} from '../head/performance.js'
import {posedRig} from '../studio/rig-export.js'
import {neutralState} from './schema.js'
import {joinRig} from './combined.js'
import {multiWeightLayout} from './multi.js'
import {bodyMotionBasis,motionMetric} from './body-fit.js'
import {reduceWeights} from './reduce.js'
import {shapeDifference} from './pose-review.js'
import {resetAssembly} from './animation.js'
import {expressionSolver} from './pose-mix-export.js'
import {bindPoseMix} from './pose-mix.js'

// Evaluate skinning on the fitted face vertices, using the same palette
// and weights as the animation GLB. Accessory meshes have separate binds.
export function skinFace(rig,points,count=HEAD){
  rig.root.updateMatrixWorld(true)
  rig.skeleton.update()
  const matrices=rig.skeleton.boneMatrices
  const result=new Float32Array(3*count)
  for(let i=0;i<count;i++){
    const j=3*i,x=points[j],y=points[j+1],z=points[j+2]
    const row=rig.multi?rig.multi.face(i):rig.influences(i)
    let a=0,b=0,c=0
    for(const [bone,w] of row){
      const k=16*bone
      a+=w*(matrices[k]*x+matrices[k+4]*y+matrices[k+8]*z+matrices[k+12])
      b+=w*(matrices[k+1]*x+matrices[k+5]*y+matrices[k+9]*z+matrices[k+13])
      c+=w*(matrices[k+2]*x+matrices[k+6]*y+matrices[k+10]*z+matrices[k+14])
    }
    result[j]=a;result[j+1]=b;result[j+2]=c
  }
  return result
}

export async function reviewPoseMix(ctx){
  const s=ctx.snapshot(),state=neutralState(s),settings=performanceSettings(state)
  const {poseMix,multi}=s.rig.options
  const b=ctx.runtime.root
  let rig,tick=0
  const step=async label=>{
    ctx.dom.busy.textContent=label
    if(performance.now()-tick>65){
      await new Promise(resolve=>setTimeout(resolve,8))
      tick=performance.now()
    }
  }
  try{
    const m=ctx.fitIdentity(false,state)
    rig=joinRig(posedRig(b,m),b,m,settings)
    if(multi)rig.multi=multiWeightLayout(rig,b,m)
    else{
      const basis=await bodyMotionBasis(b,m,state,()=>step('Sampling body poses…'))
      await reduceWeights(rig,b,m,settings,{metric:motionMetric(rig,m,basis),progress:()=>step('Fitting four skin weights…')})
    }
    const solver=expressionSolver(rig,b,m,state)
    const model=await solver.calibrate(poseMix,step)
    rig.root.userData.ultrahuman={poseMix:model}
    const runtime=bindPoseMix(rig.root)
    const pose=b.head.previewPose(settings),neutral=pose(new Float32Array(263))
    const rot=new Matrix3().setFromMatrix4(rig.space.root),v=new Vector3()
    const expected=new Float32Array(HEAD*3),zero=new Float32Array(HEAD*3)
    const rows=[]
    const strengths=[.5,.7,1]
    if(Object.values(poseMix).filter(Boolean).length>1)strengths.push(null)
    for(const weight of strengths){
      const input=Object.fromEntries(Object.entries(poseMix).map(([k,w],i)=>[k,w*(weight??(i%2 ? .35 : 1))]))
      const raw=solver.apply(input)
      const solved=skinFace(rig,m.positions)
      const live=pose(raw)
      for(let i=0;i<expected.length;i+=3){
        v.set(live[i]-neutral[i],live[i+1]-neutral[i+1],live[i+2]-neutral[i+2]).applyMatrix3(rot)
        expected[i]=m.positions[i]+v.x
        expected[i+1]=m.positions[i+1]+v.y
        expected[i+2]=m.positions[i+2]+v.z
      }
      resetAssembly(rig)
      runtime(input)
      const mixed=skinFace(rig,m.positions)
      rows.push({weight,solver:shapeDifference(expected,solved,zero,0),runtime:shapeDifference(expected,mixed,zero,0),
        difference:shapeDifference(solved,mixed,zero,0)})
    }
    return rows
  }finally{
    rig?.skeleton.dispose()
    ctx.draw()
    ctx.repaint()
  }
}
