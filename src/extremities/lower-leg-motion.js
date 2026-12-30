import {clamp} from '../math/mesh.js'

const unit=x=>clamp(x,0,1)
const setting=(s,name,fallback)=>Number.isFinite(s?.[name])?clamp(s[name],0,200):fallback
const inertiaScale=s=>setting(s,'inertia',65)/65*setting(s,'legs',100)*setting(s,'softness',100)*.0001
const approach=(start,end,dt,rise,fall=rise)=>end+(start-end)*Math.exp(-dt/(end>start?rise:fall))

// One immutable sample per leg and solver. Positions are in metres, angles
// in radians and time in seconds. These gains are visual, not measured EMG,
// blood flow or tendon forces. Never integrate across a seek or a loop cut.
export function calfStep(last,time,{space,drive,load,impact=0},settings,stiffness=1){
  const {pitch,flexion,hip,ankle}=space
  const next={time,pitch,flexion,hip:hip.y,ankle:ankle.y,load,impact,drive:{...drive},
    fall:0,brake:0,propel:0,glide:0,speed:0,fullness:0}
  const dt=time-last?.time
  if(!(dt>0&&dt<=.12))return next

  const support=unit(load)
  const rise=clamp((hip.y-last.hip)/dt,-4,4)
  const shift=clamp((ankle.y-last.ankle)/dt,-5,5)
  const bend=clamp((flexion-last.flexion)/dt,-8,8)
  const roll=clamp((pitch-last.pitch)/dt,-8,8)
  // A loaded lengthening calf can be active while braking. A turning
  // ankle in flight can still pose, but cannot produce a ground impulse.
  const transfer=unit(load-last.load)
  const landing=transfer*unit(last.fall/2.4)
  const strike=unit(impact-last.impact)
  next.fall=Math.max(0,-rise,-shift,last.fall*Math.exp(-dt/.045))*(1-support)
  next.brake=Math.max(landing,last.brake*Math.exp(-dt/.083),
    support*unit(-.38*rise+.12*bend-.085*roll))
  next.propel=support*unit(.52*rise-.075*bend+.12*roll)
  const work=.5*next.brake+.44*next.propel
  // Co-contraction during fast extension can occur without a plant.
  // Only an explicit contact cue supplies a separate external impulse.
  const brace=(1-support)*unit((-bend-3)/5)*(.25+.75*drive.lift)
  const target=next.drive
  // A bent knee puts more of the support response on soleus.
  target.gastro=unit(target.gastro+work*(.8-.55*drive.flex)+.28*brace+.39*impact)
  target.soleus=unit(target.soleus+work*(.87+.36*drive.flex)+.19*brace+.32*impact)
  target.anterior=unit(target.anterior+.17*brace+.18*impact)
  target.lateral=unit(target.lateral+.22*work+.21*impact)
  for(const key of ['gastro','soleus','anterior','lateral']){
    target[key]=approach((last.poseDrive??last.drive)[key],target[key],dt,.031,.105)
  }
  target.achilles=.49*target.gastro+.51*target.soleus

  // Exact damped spring step. A landing displaces tissue towards the
  // ankle, then the motion reverses. Active tissue settles faster.
  const inertia=inertiaScale(settings)
  // Local stiffness changes the return time, not the impulse or activation.
  // Scale both rates by sqrt(k) to preserve the damping ratio.
  const rate=Math.sqrt(stiffness)
  const damping=(7+.1*setting(settings,'damping',70)+10*target.achilles)*rate
  const omega=(36+.16*setting(settings,'elasticity',100))*rate
  const decay=Math.exp(-damping*dt),c=Math.cos(omega*dt),s=Math.sin(omega*dt)
  const x=last.glide,v=last.speed
  const y=(v+damping*x)/omega
  // At low sample rates the contact may have occurred near the end of
  // the step. Never skip straight to the opposite phase on first touch.
  const age=Math.min(.022,dt)
  const impulse=-.34*Math.min(1.6,inertia)*Math.max(landing,strike)*Math.exp(-damping*age)
  const dx=impulse*Math.sin(omega*age)/omega
  if(inertia){
    next.glide=clamp(decay*(x*c+y*s)+dx,-.005,.005)
    next.speed=decay*(v*c-(omega*x+damping*y)*s)+impulse*Math.cos(omega*age)-damping*dx
  }
  target.slide=clamp((target.slide??0)+next.glide/.012,-1,1)

  // A small, slow fullness cue from repeated *movement*, not an inflation
  // on every pulse. Sustained standing must not accumulate this effect.
  const activity=unit((Math.abs(roll)+Math.abs(bend))*.25+Math.abs(rise))*
    unit(1.6*target.achilles+work)*support
  next.fullness=approach(last.fullness,activity,dt,85,155)
  return next
}

// A pair of transverse tissue modes follows the shank in its material
// frame. Solve a damped oscillator exactly for constant acceleration over
// the sample. The bind already includes gravity in quiet standing.
function sway(next,last,space,basis,settings,stiffness){
  const {accel,dt}=next.balance.proximal
  const {drive,gravity}=next
  const gain=Math.min(1.6,inertiaScale(settings))
  const rate=Math.sqrt(stiffness*(1+.65*drive.achilles))
  const damping=(11+.14*setting(settings,'damping',70))*rate
  const omega=(38+.14*setting(settings,'elasticity',100))*rate
  const decay=Math.exp(-damping*dt),c=Math.cos(omega*dt),s=Math.sin(omega*dt)
  // The inverse can saturate the anterior cue in one step.
  // Let its superficial contour settle on the tissue's decay time;
  // leave pose activation, force and bulk mechanics untouched.
  if(dt&&gain)drive.anterior=approach(last.drive.anterior,drive.anterior,dt,gain/damping)
  for(const key of ['out','front']){
    const axis=space[key]
    const a=axis.x*accel[0]+axis.y*accel[1]+axis.z*accel[2]+gravity*(axis.y-basis[key].y)
    const target=clamp(-gain*a/(omega*omega+damping*damping),-.004,.004)
    const x=dt&&gain?(last.drive[key]??0)-target:0
    const v=dt&&gain?last[key]??0:0
    const y=(v+damping*x)/omega
    drive[key]=clamp(target+decay*(x*c+y*s),-.005,.005)
    next[key]=decay*(v*c-(omega*x+damping*y)*s)
  }
}

// Use solved fibre shortening for belly thickness and series strain for
// tension. The visual blend retains voluntary bracing and impact cues
// that cannot be inferred from net ankle torque. Never feed the blended
// surface response back into the activation filter on the next step.
export function loadedCalf(next,load,last,space,basis,settings,stiffness){
  const [inner,outer,deep,front]=load.muscle.fibres
  const poseDrive=next.drive,drive={...poseDrive}
  function effort(f,pose,range){
    const tension=unit(f.strain/.02)
    f=f.belly??f
    // Slack shortens the path, not the active muscle belly.
    const slack=f.slack?f.slack/(f.slack+f.fibre):0
    const contraction=unit((1-f.ratio)/(range+.48*slack))
    return .25*pose+.75*unit(contraction*(.35+.65*tension)+.18*tension)
  }
  drive.medial=effort(inner,poseDrive.gastro,.36)
  drive.lateralHead=effort(outer,poseDrive.gastro,.36)
  drive.gastro=.5*(drive.medial+drive.lateralHead)
  drive.soleus=effort(deep,poseDrive.soleus,.32)
  drive.anterior=.55*poseDrive.anterior+.45*unit(front.activation/.48)
  // Medial support recruits both evertors. Brevis braces at heel
  // strike; longus takes over at toe-off. Force already includes weight
  // and gravity: use the actual patch instead of poseDrive.lateral.
  // Ease each belly separately above 80% to preserve transfer under load.
  const support=load.force/(70*9.81)
  const push=unit(load.arm/(.29*basis.length))
  const edge=clamp(load.medialArm/(.074*basis.length),-1,1)
  function recruit(cue){
    const x=.21*next.impact+support*cue
    return x<=.8?x:1-.04/(x-.6)
  }
  const longus=recruit(.46+.64*push+.43*edge)
  const brevis=recruit(.86-.34*push+.31*edge)
  const dt=load.balance.dt
  drive.longus=dt?approach(last.drive.longus,longus,dt,.036,.081):longus
  drive.brevis=dt?approach(last.drive.brevis,brevis,dt,.025,.064):brevis
  drive.lateral=.61*drive.longus+.39*drive.brevis
  // A shared tension cue cannot locate the three moving junctions.
  // Keep their series extensions in fractions of this leg's length.
  const travel=f=>Math.min(.04,f.extension/basis.length)
  drive.medialTravel=travel(inner)
  drive.lateralTravel=travel(outer)
  drive.soleusTravel=travel(deep)
  const strain=inner.strain+outer.strain+deep.strain
  drive.achilles=unit(strain/.06)
  // The gross response saturates early; preserve contrast in the
  // exposed cord during the transition from stance to push-off.
  drive.taut=1-Math.exp(-Math.max(0,strain)/.075)
  const state={...next,...load,poseDrive,drive}
  sway(state,last,space,basis,settings,stiffness)
  return state
}
