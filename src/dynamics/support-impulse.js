import {clamp,smooth} from '../math/mesh.js'

// Causal stance estimate. Require alternating single support separated
// by flight. A jump, a pause or double support cannot train this clock.
// Integrate a half-sine over the actual frame interval. In translation
// a small fraction of the flight impulse is taken earlier on landing.
// Freeze the skew for the entire contact: sin(x)*cos(x) integrates to
// zero over [0,pi]. No extra impulse or phase shift of the input keys.
function supportPulse(last,dt,share,g,required){
  const side=share[0]?1:share[1]?2:0
  if(share[0]&&share[1])return
  const prev=last?.pace
  if(!side){
    const air=(prev?.air??0)+dt,duration=prev?.stance??prev?.duration
    // Only trust the stance template when the INCOMING flight arc
    // itself demanded substantial support in the air.
    const mismatch=(prev?.air?prev.mismatch:0)+dt*Math.abs(required)
    return {side,air,duration,mismatch,prior:prev?.side||prev?.prior,
      alternating:!!prev?.alternating&&air<.9*duration,
      complete:prev?.side?prev.fromAir:prev?.complete}
  }
  const fromAir=prev?.side===side?prev.fromAir:!!prev?.air
  let stanceTime=0,impulse=0,skew=0,stance=dt
  if(prev?.side===side){
    stanceTime=prev.stanceTime;impulse=prev.impulse;skew=prev.skew;stance+=prev.stance
  }else if(prev?.complete&&prev.prior&&side!==prev.prior&&prev.air>0&&prev.air<=.35&&
    prev.mismatch>.25*g*prev.air&&prev.duration>=Math.max(4*dt,.1)&&prev.duration<.56&&prev.air<.9*prev.duration){
    stanceTime=prev.duration
    impulse=clamp(g*stanceTime+last.deficit,.67*g*stanceTime,2*g*stanceTime)
    const speed=Math.hypot(last.speed[0],last.speed[2])
    skew=.15*clamp(1-g*stanceTime/impulse,0,.5)*smooth(0,2,speed)
  }
  let load
  if(stanceTime){
    const begin=(stance-dt)/stanceTime,end=stance/stanceTime
    if(begin<1-1e-7){
      const a=Math.cos(Math.PI*begin),b=Math.cos(Math.PI*Math.min(1,end))
      const integral=(a-b)*(1+.5*skew*(a+b))
      load=.5*impulse*integral/dt
    }
  }
  return {side,fromAir,stance,stanceTime,impulse,load,skew,alternating:load!=null}
}

// Preserve the raw momentum rate for the ledger. The contact estimate
// cannot go negative, strike on an airborne frame or follow an arbitrary
// key discontinuity. Retain the unresolved vertical impulse per kg for
// short transitions. A long gap, lost stance or seek is NOT a landing.
export function normalSupport(body,contact,g,prior){
  const {dt,mass,force,speed}=body
  const last=dt?prior:null
  const requested=force[1]/mass
  const bearing=Math.max(...contact)
  if(!last)return {normal:Math.max(0,requested)*mass*bearing,speed,deficit:0,
    slew:Math.max(0,requested),discarded:0}
  const pace=g?supportPulse(last,dt,contact,g,requested):undefined
  let slew=0
  if(bearing>0){
    // Limit the change on a keyed spike, not the reported requirement.
    // A resolved acceleration in continuous contact passes unchanged.
    const approach=22*g*dt
    const recent=last.slew
    const aim=clamp(requested+last.deficit/.080,recent-approach,recent+approach)
    slew=g?pace?.load??clamp(aim,0,3.5*g):Math.max(0,requested)
  }
  // Gate exactly once, and debit the impulse ACTUALLY supplied. Do not
  // compound partial confidence by ramping from last tick's gated load.
  const load=slew*bearing
  const pending=last.deficit+dt*(requested-load)
  const deficit=pace?.air>.35?0:clamp(pending,-.15*g,.28*g)
  const discarded=last.discarded+mass*(pending-deficit)
  return {normal:mass*load,pace,deficit,discarded,speed,slew}
}
