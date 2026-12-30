// Unilateral Hill element, lengths in optimal fibre lengths. Projected
// path = fibre projection + series extension - slack. Use the same solve
// across zero path: only the *tendon* has no compressive stiffness. A
// short, unloaded fascicle can fold without losing its thickness or
// instantly shortening to that thickness. Packing is internal to the
// belly, never an extra force on the joint.
//
// Dimensionless tuning, not subject data: a passive length of .6 at
// first release, a compliant fold, then steep short-range resistance.
const packing=.004,core=.15,passiveScale=1/(Math.exp(4)-1)

export function equilibrium(u,path,activation,previous,dt){
  const {l0,max}=u,w=u.width/l0,p=path.projection/l0,s=.049*u.tendon/l0
  const span=Math.sqrt(.36-w*w),gap=Math.max(0,span-p)
  const free=span-.28*span*gap/(gap+.28*span)
  const before=dt?previous.fibre/l0:0,rate=dt?1/(10*dt):0
  // When the path shortens faster than the contractile limit, slack
  // takes the excess. Recoil from beyond optimum may itself be passive.
  const lag=Math.min(1,Math.max(0,before-10*(dt||0)))
  const lower=Math.sqrt(Math.max(core*core,lag*lag-w*w))
  let lo=lower,hi=Math.max(lo,free,p),y=hi
  let r,cos,passive,tension,error,active
  for(let j=0;j<48;j++){
    r=Math.sqrt(w*w+y*y);cos=y/r
    const speed=(r-before)*rate,deficit=(r-1)/.47
    const fv=speed<0?Math.max(0,1+speed)/(1-3*speed):1+.5*speed/(.1+speed)
    const fl=Math.exp(-deficit*deficit)
    active=activation*fl*fv
    passive=r<=1?0:(Math.exp(4*Math.min(1,(r-1)/.6))-1)*passiveScale
    const t=Math.max(0,p-y)/s,k=2*t/s
    const c=y<free?(free-y)/(y-core):0
    tension=t*t
    const pull=(active+passive)*cos,resistance=tension+packing*c*c
    error=pull-resistance
    if(Math.abs(error)<1e-10||j===47||hi-lo<1e-13)break
    const dv=speed<0?(speed<=-1?0:4/(1-3*speed)**2):.05/(.1+speed)**2
    const dp=r<=1||r>=1.6?0:(passive+passiveScale)*4/.6
    const da=activation*fl*dv*rate-2*active*deficit/.47
    const slope=(da+dp)*cos*cos+(active+passive)*w*w/(r*r*r)
    const brace=c?2*packing*c*(1+c)/(y-core):0
    if(error>0)hi=y
    else lo=y
    // Newton on square roots to stay regular at first loading. Bracket
    // across both velocity corners and the passive / series transitions.
    const a=Math.sqrt(pull),b=Math.sqrt(resistance)
    const derivative=(a?slope/(2*a):0)+(b?(k+brace)/(2*b):y>=p?1/s:0)
    const next=y-(a-b)/derivative
    y=j<11&&next>lo&&next<hi?next:(lo+hi)*.5
  }
  const force=max*tension,extension=s*l0*Math.sqrt(tension),fibre=r*l0
  // Transmitted active force excludes internal packing. Keep this
  // independent of series tension so torque error is still observable.
  const elastic=passive*max*cos,c=y<free?(free-y)/(y-core):0
  return {name:u.name,activation,force,active:max*Math.max(0,active*cos-packing*c*c),passive:elastic,
    fibre,ratio:r,velocity:dt?(fibre-previous.fibre)/dt:0,slack:Math.max(0,y-p)*l0,
    strain:extension/u.tendon,extension,energy:force*extension/3,
    moment:path.arm*force,kneeMoment:path.kneeArm*force,arm:path.arm,
    error:max*Math.abs(error)}
}

// Available capacity matters only near release. Avoid a second
// equilibrium on ordinary taut paths.
export function availability(u,p,activation,previous,dt){
  if(u.max<=0||p.projection<=core*u.l0)return 0
  if(p.projection>=.65*u.l0)return 1
  return equilibrium(u,p,activation,previous,dt).force/u.max
}
