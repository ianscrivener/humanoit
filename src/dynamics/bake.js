import {animateIdentity} from '../motion/frame.js'
import {createDynamics} from './engine.js'
import {captureFrame,packFrames} from './cache.js'

// Node and the editor can both bake a body track with no DOM or renderer.
export async function bakeMotion(body,model,state,clip,{start=0,end=clip.length,fps=30,settings,tools,progress}={}){
  if(!clip.body||!Number.isInteger(fps)||fps<1||fps>120||!(start>=0&&end<=clip.length+.0001&&end>start))throw Error('Select a valid body animation range.')
  const frames=Math.floor((end-start)*fps+.0001)+1
  if(frames<2||frames>5500)throw Error('Choose between 2 and 5,500 samples.')
  const player=animateIdentity(body,model,state,clip,{faceTrack:false,ground:false})
  const dynamics=createDynamics(body,model)
  const blocks=[]
  // Run the same source ticks even for a trimmed range or a different
  // output rate. Fractional samples must not alter the next source tick.
  let tick=0,frame
  const evaluate=t=>{
    if(!settings)return player.pose(t,t===0)
    return dynamics.step(player.forDynamics(t,t===0),settings,tools,t)
  }
  for(let i=0;i<frames;i++){
    const t=start+i/fps
    while(tick<=t*clip.fps+1e-6){
      frame=evaluate(tick++/clip.fps)
      if(!i&&tick%30===0)await progress?.(0,frames)
    }
    if(Math.abs(t*clip.fps-(tick-1))>1e-6){
      const contact=dynamics.snapshot(),cages=player.physics?.snapshot()
      frame=evaluate(t)
      dynamics.restore(contact);player.physics?.restore(cages)
    }
    blocks.push(captureFrame(frame))
    if(i%6===0)await progress?.(i+1,frames)
  }
  return packFrames(model,blocks,fps)
}

// Record the contact history before each source sample. A scrub or reverse
// preview can then recover the same anchors and velocities as forward play.
export async function solveContacts(body,model,state,clip,settings,tools,progress){
  const fps=clip.fps,frames=clip.frames
  const player=animateIdentity(body,model,state,clip,{faceTrack:false,ground:false})
  const dynamics=createDynamics(body,model),before=[],samples=[]
  for(let i=0;i<frames;i++){
    const time=i/fps
    before.push({contact:dynamics.snapshot()??null,cages:player.physics?.snapshot()})
    const source=player.forDynamics(time,i===0)
    const {loads,feet,touch}=dynamics.step(source,settings,tools,time).dynamics
    samples.push({loads,pads:feet.map(f=>f.padLoad),touch:touch.count})
    if(i%15===0)await progress?.(i+1,frames)
  }
  return {fps,before,samples}
}
