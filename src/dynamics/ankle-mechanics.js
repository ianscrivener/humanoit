// Sagittal plane. SI, +x anterior, +y up, positive ankle angle and
// internal moment in plantar flexion. Ground moments are signed CCW.
// Winter, Biomechanics and Motor Control of Human Movement, table 4.1.
// Segment lengths: lateral malleolus to metatarsal II, knee to malleolus.
import {equilibrium,availability} from './series-fibre.js'
import {clamp,smooth} from '../math/mesh.js'

export function segments(mass,foot,shin){
  const link=(fraction,length,center,radius)=>({
    mass:mass*fraction,center,length,inertia:mass*fraction*(length*radius)**2
  })
  return {foot:link(.0145,foot,.5,.475),shank:link(.0465,shin,.433,.302)}
}

export function legBalance({foot,shank},{ankle,knee,ball,contacts=[],gravity=9.81,time,forward},last){
  const dt=time-last?.time,continuous=dt>0&&dt<=.12
  // In a turning clip differentiate the world trajectory, not the
  // coordinates in the rotating sagittal plane. Contacts are planar.
  const project=p=>forward?[forward(p[0],p[2]),p[1]]:p
  const torque=(pivot,p,x,y)=>(p[0]-pivot[0])*y-(p[1]-pivot[1])*x
  function segment(link,a,b,previous){
    const {mass,center,inertia}=link
    const world=a.map((v,i)=>v+(b[i]-v)*center)
    const p=project(world),start=project(a),end=project(b)
    const angle=Math.atan2(end[1]-start[1],end[0]-start[0])
    const da=continuous?angle-previous.angle:0
    const omega=continuous?Math.atan2(Math.sin(da),Math.cos(da))/dt:0
    const v=world.map((x,i)=>continuous?(x-previous.world[i])/dt:0)
    // Velocities live halfway between samples. No transient on a seek.
    const span=continuous&&previous.dt?(dt+previous.dt)/2:0
    const accel=v.map((x,i)=>span?(x-previous.v[i])/span:0)
    const angular=span?(omega-previous.omega)/span:0
    const x=-mass*project(accel)[0],y=-mass*(accel[1]+gravity)
    return {p,world,v,accel,angle,omega,dt:continuous?dt:0,x,y,spin:-inertia*angular}
  }
  const distal=segment(foot,ankle,ball,last?.distal)
  const proximal=segment(shank,knee,ankle,last?.proximal)
  function balance(pivot,links,forces){
    let x=0,y=0,moment=0
    for(const f of forces.concat(links)){
      x+=f.x;y+=f.y
      moment+=torque(pivot,f.p,f.x,f.y)+(f.spin??0)
    }
    return {x:-x,y:-y,moment}
  }
  const ankleLoad=balance(project(ankle),[distal],contacts.filter(f=>f.segment!=='shank'))
  const kneeLoad=balance(project(knee),[distal,proximal],contacts)
  return {time,distal,proximal,ankleLoad,kneeLoad}
}

// Nominal strength, optimal fibre length, slack length, pennation (SI
// except degrees). Rajagopal et al. 2016, table II. These are not EMG
// measurements or a patient-specific fit. Each head has its own series
// element; the reported Achilles load is the sum of the three branches.
const muscles=[
  ['medial',3116,.051,.399,9.5],
  ['lateral',1575,.059,.376,12],
  ['soleus',6195,.044,.277,21.9],
  ['anterior',1227,.068,.241,11.2]
]

export function ankleUnits(length,areaScale=1,offsets={}){
  const scale=length/.40
  return muscles.map(([name,force,optimal,slack,angle],i)=>{
    const span=1-(offsets?.[name]??0)/(i===2?.72:.54)
    const l0=optimal*scale*span
    const width=l0*Math.sin(angle*Math.PI/180)
    const tendon=slack*scale+(optimal*scale-l0)*Math.cos(angle*Math.PI/180)
    return {name,l0,width,tendon,scale,max:force*areaScale,posterior:i<3,biarticular:i<2}
  })
}

// Length and moment arms are conjugate: r = -dL/dq. Use a monotone ankle
// pulley and a wrapping path across the back of the knee for the two heads.
export function anklePath(unit,q,knee){
  const {posterior,biarticular,l0,width,scale}=unit
  const arm=scale*(posterior?.048+.013*q:-.033+.003*q)
  const ankle=scale*q*(posterior?.048+.0065*q:-.033+.0015*q)
  // Continue the sinusoidal wrap with its tangent exponential beyond
  // 100 degrees. The posterior path must not become a knee extensor.
  const u=.6*knee,edge=Math.PI/3
  const tail=u>edge?Math.exp(-Math.sqrt(3)*(u-edge)):1
  const kneeArm=biarticular?.019*scale*(u>edge?.5*tail:Math.cos(u)):0
  const arc=u>edge?Math.sqrt(3)/2+(1-tail)/(2*Math.sqrt(3)):Math.sin(u)
  const overKnee=biarticular?.019*scale*arc/.6:0
  const projection=Math.sqrt((1.075*l0)**2-width**2)-ankle-overKnee
  return {arm,kneeArm,projection}
}

// A common neural command to the plantar flexors, plus an antagonist.
// Command can be prescribed (forward dynamics), or inferred by matching
// the net ankle moment. Never silently assign residual torque to a tendon.
export function solveAnkle(units,{angle,knee=0,moment=0,time,brace=0,command},last){
  if(!Number.isFinite(angle+knee+moment+brace+(command??0)))throw RangeError('Invalid ankle input')
  const elapsed=time-last?.time,dt=elapsed>0&&elapsed<=.12?elapsed:0
  const base=clamp(brace,0,1)
  const on=dt?1-Math.exp(-dt/.02):1,off=dt?1-Math.exp(-dt/.06):1
  const paths=units.map((u,i)=>{
    const p=anklePath(u,angle,knee)
    // A slack belly can shorten voluntarily. For the inverse, admit
    // heads with isometric capacity even if taking up slack takes more
    // than one tick. Gating on just one tick prevents recruitment at
    // high frame rates. Include any remaining transient pull as well.
    let available=1
    if(command==null&&u.posterior&&p.projection<.65*u.l0){
      available=availability(u,p,1)
      if(dt&&available<.006){
        const f=last.fibres[i]
        const max=f.activation+(1-f.activation)*on
        available=Math.max(available,availability(u,p,max,f,dt))
      }
    }
    p.engaged=smooth(0,.006,available)
    p.reserve=smooth(0,1e-7,available)
    return p
  })
  function attempt(input){
    // Increasing demand cannot reduce recruitment. Start with the
    // effective heads; recruit any remaining pull near saturation.
    const extra=smooth(.58,1,input)
    let torque=0,achilles=0,energy=0,kneeMoment=0
    const fibres=units.map((u,i)=>{
      const prev=last?.fibres[i]
      // Tonic antagonist activity; the posterior group must compensate
      // through the moment balance, not an equal activation floor.
      const strength=paths[i].engaged,cap=strength+(paths[i].reserve-strength)*extra
      const target=u.posterior?cap*Math.max(0,input):base+(1-base)*Math.max(0,-input)
      const a=dt?prev.activation+(target-prev.activation)*(target>prev.activation?on:off):target
      const fibre=equilibrium(u,paths[i],a,prev,dt)
      torque+=fibre.moment;kneeMoment+=fibre.kneeMoment
      if(u.posterior){achilles+=fibre.force;energy+=fibre.energy}
      return fibre
    })
    return {time,angle,knee,input,torque,moment,residual:moment-torque,achilles,kneeMoment,energy,fibres}
  }
  if(command!=null)return attempt(clamp(command,-1,1))
  // Near release even a maximal command can produce negligible force.
  // The inverse cannot identify voluntary shortening there. Blend only
  // the skin / volume cue, never the torque or the next equilibrium.
  function finish(state){
    state.fibres.forEach((f,i)=>{
      if(!units[i].posterior||!f.activation)return
      const cue=smooth(0,.049*.05,f.strain)
      const prev=last?.fibres[i]
      const old=prev?.belly?.confidence??(prev?.activation?1:cue)
      const confidence=dt?old+(cue-old)*off:cue
      if(confidence>.9999)return
      const rest=equilibrium(units[i],paths[i],0,prev,dt)
      const mix=(a,b)=>a+confidence*(b-a)
      f.belly={confidence,activation:f.activation*confidence,
        ratio:mix(rest.ratio,f.ratio),fibre:mix(rest.fibre,f.fibre),slack:mix(rest.slack,f.slack)}
    })
    return state
  }
  const zero=attempt(0)
  if(Math.abs(zero.residual)<.0001)return finish(zero)
  const sign=Math.sign(zero.residual)
  let a=zero,b=attempt(sign),lo=0,hi=1
  // At the speed limit a motor may need more than one interval
  // before it pulls. Let it start unless every agonist is released.
  if(Math.abs(b.torque-zero.torque)<1e-8&&
    (!dt||!b.fibres.some((f,i)=>f.activation>zero.fibres[i].activation)))return finish(zero)
  if(sign*b.residual>=0)return finish(b)
  for(let j=0;j<28;j++){
    const t=clamp(a.residual/(a.residual-b.residual),.16,.84)
    const x=lo+t*(hi-lo)
    const r=attempt(sign*x)
    if(Math.abs(r.residual)<.0001)return finish(r)
    if(sign*r.residual>0){a=r;lo=x}
    else{b=r;hi=x}
  }
  return finish(Math.abs(a.residual)<Math.abs(b.residual)?a:b)
}

// Isolated plantar-flexion against a rotary load. Implicit angular step:
// the new joint angle changes fibre velocity and hence available torque.
// A hard stop can react a moment; it is not extra muscle strength.
export function pedalStep(units,last,{dt,command,load,inertia=.22,damping=3,limit=.45,minimum=0,knee=0}){
  if(!(dt>0&&dt<=.04&&inertia>0&&limit>minimum))throw RangeError('Invalid pedal step')
  const time=last.time+dt
  let lo=minimum,hi=limit
  function sample(q){
    const omega=(q-last.angle)/dt
    const m=solveAnkle(units,{angle:q,knee,command,moment:load,time},last)
    const net=m.torque-load-damping*omega-inertia*(omega-last.omega)/dt
    return {...m,omega,net}
  }
  for(let i=0;i<25;i++){
    const q=(lo+hi)/2
    if(sample(q).net>0)lo=q
    else hi=q
  }
  const angle=lo===minimum?minimum:hi===limit?limit:(lo+hi)/2
  const state=sample(angle)
  state.stop=angle===minimum||angle===limit?-state.net:0
  return state
}
