import {loadRoutine} from './routines.js'
import {HEAD} from '../head/archive.js'
import {Quaternion} from 'three'

const footWidth=100,footStride=2*footWidth+2

function incompatible(reason){
  throw Object.assign(Error(reason),{status:'incompatible'})
}

// Capture the selected source channels, including custom sequence pairs and
// externally bound rigs. No player functions or editor objects cross threads.
export function captureTake(ctx,clip,{voice=false,body=true,face=true}={}){
  // Preserve the capture's contact keys. Sparse skeleton interpolation
  // between heel lift and toe-off loses the intermediate pad deformation.
  const footsie=body&&clip.footsie
  const fps=footsie?clip.fps:voice?50:Math.min(60,Math.max(30,Math.round(clip.fps)))
  const count=Math.max(2,Math.ceil(clip.length*fps-1e-7)+1)
  const stride=footsie||clip.rightToe?1:Math.max(1,Math.round(fps/(clip.external?20:10)))
  const keys=Math.ceil((count-1)/stride)+1
  if(!Number.isFinite(keys)||keys>30000)throw Error('Choose a shorter take for the local animation cache.')
  const physics=!footsie&&ctx.dynamics.enabled
  if(clip.baked)return {fps,count,stride,length:clip.length,bytes:clip.bytes,physics:false}
  const move=body&&!!clip.body
  const external=move&&clip.external
  const rig=ctx.runtime?.root
  const jointNames=move?rig?.jointNames?.slice():null
  const joints=move?jointNames?.length??ctx.model?.joints?.length/3:0
  if(move&&!joints)incompatible('The character has no joints for this take.')
  const bind=external&&clip.bind(rig,ctx.model.rest)
  const width=joints*(external?9:7)
  const sample=clip.sampler({rig})
  const expressions=face&&(clip.face||clip.seated)
  const rawControls=expressions?rig?.head?.rawControls?.slice():null
  // Speech captured without a character keeps the voice reader's padded frame.
  const channels=rawControls?.length??(!rig&&expressions&&voice?263:0)
  const raw=channels?new Float32Array(count*channels):null
  const motion=move?new Float32Array(width*keys):null
  const feet=footsie?new Float32Array(count*footStride):null
  for(let i=0;i<count;i++){
    const t=Math.min(clip.length,i/fps)
    const key=i%stride===0||i===count-1
    if(!raw&&!key)continue
    const pose=sample(t)
    if(raw){
      if(rawControls&&pose.raw.length<channels)incompatible('The clip is missing facial controls for this character.')
      raw.set(pose.raw.subarray(0,channels),channels*i)
    }
    if(!motion||!key)continue
    if(feet){
      const k=i*footStride
      feet.set(pose.feet.left,k)
      feet.set(pose.feet.right,k+footWidth)
      feet[k+footStride-2]=pose.previousLoad.left
      feet[k+footStride-1]=pose.previousLoad.right
    }
    const start=Math.ceil(i/stride)*width
    if(bind)bind(t,motion.subarray(start,start+width))
    else{
      if(jointNames&&(pose.rotations.length!==joints*4||pose.translations.length!==joints*3))
        incompatible('The clip has a different number of joints from this character.')
      motion.set(pose.rotations,start)
      motion.set(pose.translations,start+joints*4)
    }
  }
  return {...(feet?{feet,support:clip.support,revision:clip.revision}:{}),fps,count,stride,physics,length:clip.length,
    jointNames,rawControls,width,motion,raw,voice,external:!!external,planted:!!clip.planted,rightToe:!!clip.rightToe}
}

function requireMatch(names,target,part){
  if(!names||names.length!==target?.length||names.some((name,i)=>name!==target[i]))
    incompatible('The take uses different '+part+' from this character.')
}

export function takeFace({raw,count},i){
  const channels=raw.length/count
  return raw.subarray(i*channels,(i+1)*channels)
}

export async function takeTrack(take){
  const {length,fps,count,stride,raw,motion,width,external,planted,rightToe,voice}=take
  const rotationWidth=width/7*4
  const idle=voice&&await loadRoutine('quiet')
  const index=t=>Math.max(0,Math.min(count-1,Math.round(t*fps)))
  return {length,fps,footsie:!!take.feet,body:!!motion||voice,face:!!raw,external,rightToe,planted:voice||planted,
    bind(rig){
      if(rig)requireMatch(take.jointNames,rig.jointNames,'joints')
      return (t,d)=>{
        const k=Math.ceil(index(t)/stride)*width
        d.set(motion.subarray(k,k+width))
      }
    },
    sampler(options){
      const rig=options?.rig
      if(rig&&motion)requireMatch(take.jointNames,rig.jointNames,'joints')
      if(rig&&raw&&take.rawControls)requireMatch(take.rawControls,rig.head?.rawControls,'facial controls')
      const stand=idle&&idle.sampler(options)
      return t=>{
        const i=index(t),k=Math.ceil(i/stride)*width
        const pose=stand?{...stand(t)}:{}
        if(take.feet){
          const j=i*footStride
          pose.feet={left:take.feet.subarray(j,j+footWidth),right:take.feet.subarray(j+footWidth,j+2*footWidth)}
          pose.previousLoad={left:take.feet[j+footStride-2],right:take.feet[j+footStride-1]}
          pose.time=t
          pose.support=take.support
        }
        if(raw)pose.raw=takeFace(take,i)
        if(motion&&!external){
          pose.rotations=motion.subarray(k,k+rotationWidth)
          pose.translations=motion.subarray(k+rotationWidth,k+width)
        }
        return pose
      }
    }}
}

// Solve the face between physics keys before playback. Store only the
// facial deltas from the interpolated body, at 0.01 mm precision.
export function bakeFaceKeys(take,fit){
  return (a,b,first)=>{
    const steps=Math.min(take.stride,take.count-1-first)
    const parts=a.positions.slice(0,6)
    const sizes=parts.map((p,i)=>i?p.length:3*HEAD)
    const size=sizes.reduce((n,v)=>n+v,0)
    a.expressions=[]
    for(let i=1;i<steps;i++){
      const f=i/steps
      const mix=parts.map((p,j)=>{
        const out=new Float32Array(sizes[j]),q=b.positions[j]
        for(let k=0;k<out.length;k++)out[k]=p[k]+(q[k]-p[k])*f
        return out
      })
      const rotations=a.rotations.slice()
      for(let k=0;k<rotations.length;k+=4)Quaternion.slerpFlat(rotations,k,a.rotations,k,b.rotations,k,f)
      const pose={positions:mix.map(p=>p.slice()),rotations,raw:takeFace(take,first+i)}
      fit(pose)
      const delta=new Int16Array(size)
      let at=0
      for(let j=0;j<mix.length;j++)for(let k=0;k<sizes[j];k++){
        const d=(pose.positions[j][k]-mix[j][k])*1e5
        delta[at++]=Math.max(-32767,Math.min(32767,Math.round(d)))
      }
      a.expressions.push(delta)
    }
  }
}
export function restoreFaceKey(out,delta,raw){
  let at=0
  for(let j=0;j<6;j++){
    const p=out.positions[j],n=j?p.length:3*HEAD
    for(let i=0;i<n;i++)p[i]+=delta[at++]*.00001
  }
  out.raw.set(raw)
}
