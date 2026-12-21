import {AnimationClip,NumberKeyframeTrack} from 'three'
import {performanceSettings} from '../head/performance.js'
import {fitPoseMix,jointSampler,mixRaw} from './pose-mix-fit.js'
import {facialTransfer} from './transfer.js'
import {mappedPoses} from './morphs.js'
import {resetAssembly,trackTable} from './animation.js'

export function expressionSolver(rig,b,m,state){
  const settings=performanceSettings(state)
  const transfer=facialTransfer(rig,b,m,settings)
  const entries=mappedPoses(b.head)
  const read=jointSampler(rig)
  function apply(values,strength=1){
    const raw=mixRaw(b.head,entries,values,strength)
    rig.expression(raw,transfer)
    return raw
  }
  async function calibrate(reference,progress){
    const names=rig.bones.slice(rig.count).map(bone=>bone.name)
    try{
      return await fitPoseMix(reference,names,values=>{
        apply(values)
        return read()
      },progress)
    }finally{resetAssembly(rig)}
  }
  return {apply,calibrate}
}

export async function exportPoseMix(rig,b,m,state,reference,progress,fiberFit){
  const solver=expressionSolver(rig,b,m,state)
  const model=await solver.calibrate(reference,progress)
  const times=Float32Array.from({length:33},(_,i)=>i/16)
  const table=trackTable(rig,times.length)
  const name='Expression mix'
  try{
    for(const [frame,time] of times.entries()){
      const raw=solver.apply(reference,1-Math.abs(1-time))
      rig.skinSampler?.(raw,time,name)
      fiberFit?.sample(frame,times.length,time)
      table.record(frame)
      if(frame%8===0)await progress?.('Animating the expression mix…')
    }
    return {model,clip:table.complete(name,times)}
  }finally{resetAssembly(rig)}
}

// A standard glTF weight track keeps the expression playable on a reduced
// skeleton even in viewers without a JavaScript control adapter.
export function reducedMixClip(group,model,head,skinSampler){
  const times=Float32Array.from({length:17},(_,i)=>i/8)
  const tracks=[]
  group.traverse(node=>{
    const dict=node.morphTargetDictionary,n=node.morphTargetInfluences?.length
    if(!n||!dict||!model.samples.every(name=>Object.hasOwn(dict,name)))return
    const values=new Float32Array(n*times.length)
    for(let frame=1;frame<16;frame++){
      const sample=model.samples[Math.min(frame,16-frame)-1]
      values[frame*n+dict[sample]]=1
    }
    tracks.push(new NumberKeyframeTrack(node.uuid+'.morphTargetInfluences',times,values))
  })
  if(!tracks.length)throw Error('Missing game expression samples.')
  if(skinSampler){
    const entries=mappedPoses(head)
    for(const t of times)skinSampler(mixRaw(head,entries,model.reference,1-Math.abs(1-t)),t,'Expression mix')
  }
  return new AnimationClip('Expression mix',2,tracks)
}
