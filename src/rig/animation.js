import {setBodyPose,trackTable,resetAssembly} from './body-tracks.js'
export {setBodyPose,trackTable,resetAssembly}
import {faceSample,performanceSettings} from '../head/performance.js'
import {facialTransfer} from './transfer.js'
import {AnimationClip,NumberKeyframeTrack} from 'three'
import {animateIdentity} from '../motion/frame.js'
import {poses} from './morphs.js'
import {gridWeights} from './pose-grid.js'

export async function animation(rig,b,m,state,source,progress){
  const {clip,start=0,end=clip.length,fps=clip.fps}=source
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>clip.length+1e-6||start>end||fps<1||fps>120)throw Error('Invalid animation range.')
  const frames=Math.max(2,Math.ceil((end-start)*fps-1e-6)+1)
  if(frames>5500)throw Error('Choose a shorter animation segment.')
  const times=Float32Array.from({length:frames},(_,i)=>Math.min(i/fps,Math.max(1/fps,end-start)))
  const table=trackTable(rig,frames)
  const sample=clip.sampler({rig:b})
  const transfer=facialTransfer(rig,b,m,performanceSettings(state))
  const body=clip.body&&animateIdentity(b,m,state,clip,{faceTrack:false,captureLocal:true})
  try{
    for(let f=0;f<frames;f++){
      const t=start+times[f]
      if(body)setBodyPose(rig,b,body.pose(t,!f))
      const raw=faceSample(sample(t)?.raw,m.head.raw)
      rig.expression(raw??m.head.raw,transfer)
      rig.skinSampler?.(raw??m.head.raw,times[f],clip.id)
      rig.fiberFit?.sample(f,frames,times[f])
      table.record(f)
      if(progress&&f%15===0)await progress(f,frames)
    }
    return table.complete(clip.id,times)
  }finally{resetAssembly(rig)}
}
// A separate, deterministic test reel. These weights use the fitted shapes
// on the neutral face. They are never layered onto the same joint motion.
export function shapeReel(group,grid){
  const names=poses.map(p=>p.name)
  if(grid)for(const {name} of grid.targets)if(!names.includes(name))names.push(name)
  const times=[0],values=names.map(()=>0)
  function sweep(i,steps,weights){
    for(let k=1;k<=2*steps;k++){
      const row=weights(1-Math.abs(k/steps-1))
      times.push((2*i+k/steps)*.35)
      for(const name of names)values.push(row[name]??0)
    }
  }
  for(const [i,{name}] of poses.entries()){
    const axis=grid?.inputs.indexOf(name)??-1
    if(axis<0)sweep(i,1,x=>({[name]:x}))
    else sweep(i,2,x=>gridWeights(grid,axis===0?x:0,axis===1?x:0))
  }
  // An equal-strength sweep crosses a curved path in a bilinear patch.
  // Supply intermediate keys for players that interpolate weights linearly.
  if(grid?.inputs.length===2)sweep(poses.length,8,x=>gridWeights(grid,x,x))
  const clock=Float32Array.from(times),data=Float32Array.from(values)
  const tracks=[]
  group.traverse(o=>{
    const width=o.morphTargetInfluences?.length
    if(width===names.length)tracks.push(new NumberKeyframeTrack(o.uuid+'.morphTargetInfluences',clock,data))
    else if(o.userData.faceHair?.corrections?.start===names.length){
      const padded=new Float32Array(clock.length*width)
      for(let i=0;i<clock.length;i++)
        padded.set(data.subarray(i*names.length,(i+1)*names.length),i*width)
      tracks.push(new NumberKeyframeTrack(o.uuid+'.morphTargetInfluences',clock,padded))
    }
  })
  return new AnimationClip('Expression review',clock.at(-1),tracks)
}
