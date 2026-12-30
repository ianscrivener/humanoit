import {clamp} from '../math/mesh.js'
import {pedalStep,solveAnkle} from './ankle-mechanics.js'
import {calfMechanics} from './calf-mechanics.js'

// Compare on the same fitted shin and the same sampled pose. A trajectory
// provider may return a reused buffer; only retain one owned result.
export function calfStudy({body,rest,side,digits,sample},fine=false){
  const fit=calfMechanics(body,rest,side,fine?{sides:32,rows:30}:{sides:24,rows:22})
  if(!fit)throw Error('This character needs an articulated lower leg.')
  const {leg,units}=fit
  let history,previousFrame,free,freeKey,track,trackLoad
  function angles(t){
    const f=sample(t)
    const {space}=leg.sample(f,f.footLoads)
    return [space.pitch-leg.basis.pitch,space.flexion-leg.basis.flexion]
  }
  const [minimum,knee]=angles(0),[limit]=angles(2)
  function pedal(load){
    if(track&&trackLoad===load)return track
    // A rotary test bench with a specified inertia and resistance. A
    // single joint coordinate drives the existing heel-raise rig, not the
    // other way round. No trunk or balance controller is implied.
    let state={...solveAnkle(units,{time:0,angle:minimum,knee,command:0}),omega:0,stop:0}
    state.net=state.torque-load
    state.stop=-state.net
    trackLoad=load
    track=[state]
    for(let i=1;i<=480;i++){
      const command=.17*(1-Math.cos(i*Math.PI/240))
      state=pedalStep(units,state,{dt:1/120,command,inertia:.9,damping:9,knee,minimum,limit,load})
      if(i%4===0)track.push(state)
    }
    return track
  }
  function at(settings,k,play=false){
    const {mode,force,height,brace,mass,resistance}=settings
    const press=mode==='press',actuator=mode==='drive'?pedal(resistance)[k]:null
    const amp=actuator?clamp((actuator.angle-minimum)/(limit-minimum),0,1):0
    const t=press?0:actuator?2*Math.acos(1-2*amp)/Math.PI:k/30
    const frame=sample(t)
    const probe=press&&force>0?{force,t:height*.01,radius:.027}:undefined
    const args={mass,actuator,digits,brace:press?brace*.01:0}
    const prior=play&&k===previousFrame+1?history:null
    const iterations=prior?(fine?85:58):(fine?320:225)
    if(press){
      const key=[mass,brace].join()
      if(!free||freeKey!==key){
        free=fit.solve(frame,{...args,iterations:fine?275:180})
        freeKey=key
      }
    }
    const result=fit.solve(frame,{...args,probe,iterations,time:k/30},prior)
    previousFrame=k
    history=result
    let peak=0,indent=0
    const a=frame.positions,b=result.positions,axis=result.space.front
    for(const {k:i} of leg.points){
      peak=Math.max(peak,Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]))
      if(press){
        const q=free.positions
        indent=Math.max(indent,(b[i]-q[i])*axis.x+(b[i+1]-q[i+1])*axis.y+(b[i+2]-q[i+2])*axis.z)
      }
    }
    return {...result,peak,indent,before:a,source:frame,probe,section:press?height*.01:.63}
  }
  return {fit,at,pedal}
}
