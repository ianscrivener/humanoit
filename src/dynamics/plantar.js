import {clamp,smooth} from '../math/mesh.js'
import {padControls} from '../extremities/foot-response.js'

const fraction=(value,fallback=100)=>Number.isFinite(value)?clamp(value*.01,0,2):fallback*.01
export const padStrength=side=>Math.min(1,fraction(side?.padResponse,0))

// Do not invalidate a motion bake when a disabled or purely cosmetic
// control changes. Preserve authored toe locks, including explicit zeros.
export function motionPadInputs(digits,base){
  let result=base
  for(const side of ['left','right']){
    const value=id=>digits?.[side]?.[id]??digits?.[id]
    if(!fraction(value('padResponse'),0))continue
    if(result===base)result={left:{...base?.left},right:{...base?.right}}
    for(const {id,default:initial,max} of padControls){
      const v=value(id)
      result[side][id]=Number.isFinite(v)?clamp(v,0,max):initial
    }
  }
  return result
}

// Source loads are shares of body weight. Memory follows tissue strain,
// never ground pressure. A heel in the air cannot pull down the ankle.
function recover(current,previous,side,dt){
  const rate=current>=previous?34:5+11*fraction(side.padRecovery)
  return current+(previous-current)*Math.exp(-dt*rate)
}
export function heelSink(side,load,gap=0,previousLoad=load){
  const amount=padStrength(side)
  if(!amount||load<=0)return 0
  const strain=recover(Math.log1p(2*clamp(load,0,1)),Math.log1p(2*clamp(previousLoad,0,1)),side,.075)
  return amount*Math.min(.0058,.0055*strain*fraction(side.heelSoftness))*smooth(.0065,.00042,gap)
}

// Chamber order matches the tissue view. Local centroids follow the posed
// skin. Bind-space weights are invariant under turn-out and plantar flexion.
// The five metatarsal heads share a sheet of fat, so interpolate their
// travel across rays instead of creating ridges at ownership boundaries.
const height=[.035,.021,.021,.020,.019,.019,.013,.010,.010,.009,.008]
const travel=[.0055,.0037,.0033,.0033,.0031,.0030,.0022,.0019,.0018,.0017,.0016]
const count=height.length,patch=.003

export function createPlantarField(anchor,groups,freedom,heelWeight){
  const nodes=[],arch=[]
  const rays=groups.slice(0,5).map((group,index)=>{
    let x=0,z=Infinity,end=-Infinity
    for(const k of group){
      x+=Math.abs(anchor[k])
      z=Math.min(z,anchor[k+2])
      end=Math.max(end,anchor[k+2])
    }
    return {index:index+1,x:x/group.length,z:Math.min(z,end-.013)}
  }).filter(a=>Number.isFinite(a.x)).sort((a,b)=>a.x-b.x)
  for(const [zone,group] of groups.entries())for(const k of group){
    const z=anchor[k+2],x=Math.abs(anchor[k])
    let a=0,b=0,t=0,line
    if(zone!==5){
      let i=0
      while(i+1<rays.length&&rays[i+1].x<x)i++
      const ray=rays[i],next=rays[i+1]
      a=ray?.index??1;b=next?.index??a
      if(next&&next.x>ray.x)t=smooth(ray.x,next.x,x)
      if(ray)line=ray.z+t*((next?.z??ray.z)-ray.z)
    }
    // Windlass: the first two rays tether the inside of the arch.
    // Bind through to the instep, without moving the heel or MTPs.
    // Use the adapter's taper to avoid assuming an absolute heel origin.
    const blend=heelWeight?.[k/3]
    const bridge=blend==null?(zone===6?1:0):4*blend*(1-blend)*smooth(.105,.054,anchor[k+1])
    if(bridge)arch.push({k,w:bridge*(.24+.76*smooth(4,1,a+t*(b-a)))})
    const head=t<.5?a:b
    const digit=zone<5?zone+6:head+5
    const witness=zone<5?digit:zone===6?-1:head
    // The toe/ball skin-weight boundary cuts through the web, sometimes
    // across a single triangle. Fade over the base of each digit instead.
    const tip=line==null?0:smooth(line-.009,line+.013,z)
    const rear=heelWeight?.[k/3]??(zone===5?1:0)
    const mobility=zone<5?freedom[k/3]:1
    const h=height[a]+t*(height[b]-height[a])
    const band=h+rear*(height[0]-h)+tip*(height[digit]-h)
    nodes.push({k,a,b,t,rear,mobility,witness,tip,digit,band})
  }
  const array=()=>new Float64Array(count)
  const low=array(),sx=array(),sz=array(),sum=array(),depth=array(),load=array(),release=array()
  const chamber=Array(count)
  // IK already lowers either the rear foot about a planted ball, or
  // the entire ankle chain. Subtract that motion from the surface solve.
  function apply(p,pressure,side,{floor=0,share,previous=share,dt=.075,heel=0,whole=0,softness=1}){
    const response=padStrength(side),spread=fraction(side.padSpread),grip=fraction(side.soleFriction)
    const strain=recover(Math.log1p(2*share),Math.log1p(2*previous),side,dt)
    low.fill(Infinity);sx.fill(0);sz.fill(0);sum.fill(0)
    let bx=0,bz=0,bw=0
    for(const {k,witness:j,rear} of nodes){
      if(j<0)continue
      const y=p[k+1]-floor+whole+heel*rear
      low[j]=Math.min(low[j],y)
      if(y>=height[j])continue
      const w=smooth(height[j],0,y)
      sx[j]+=w*p[k];sz[j]+=w*p[k+2];sum[j]+=w
      if(j>0&&j<6){bx+=w*p[k];bz+=w*p[k+2];bw+=w}
    }
    if(bw){bx/=bw;bz/=bw}
    let purchase=0
    for(let j=0;j<count;j++){
      const ball=j>0&&j<6
      const reach=j===0?.0065:.0045
      const acceptance=smooth(reach,.00042,low[j])
      const compliance=fraction(j===0?side.heelSoftness:ball?side.ballSoftness:side.tipSoftness)
      depth[j]=Math.min(height[j]*.22,j===0?.0058:.006,travel[j]*strain*compliance*softness)*acceptance
      // A toe clearing its support should follow the lowered phalanx,
      // not stay compressed by the other pads. Spread the release over
      // 1.5 times the IK drop to bound the slope of the cubic.
      if(j>=6)release[j]=whole&&Number.isFinite(low[j])?smooth(0,1.5*whole,low[j]-reach):0
      load[j]=Math.min(1,share*2)*acceptance
      // Use the strongest forefoot support within the shared ankle
      // drop. A pad already below the floor also bears weight.
      if(whole&&j)purchase=Math.max(purchase,Math.min(whole,depth[j])-low[j])
      if(sum[j]){sx[j]/=sum[j];sz[j]/=sum[j]}
      if(ball){
        const local=sum[j]?.22:0
        sx[j]=bx+(sx[j]-bx)*local
        sz[j]=bz+(sz[j]-bz)*local
      }
      chamber[j]={gap:low[j],travel:depth[j]*response,pressure:load[j]}
    }
    const stroke=Math.min(purchase,2*patch*share)
    const rebound=stroke?smooth(0,Math.max(.5*patch,whole*response*2/3),stroke)*smooth(.00042,.0065+whole,low[0]):0
    // At partial response leave room for the classic pad and arch pass.
    const clearance=patch+(1-response)*.015
    for(const {k,a,b,t,rear,mobility,band,digit,tip} of nodes){
      const applied=whole+heel*rear
      const y=p[k+1]-floor
      const h=Math.max(0,y+applied)
      if(h>band*1.65&&y>=0)continue
      const head=depth[a]+t*(depth[b]-depth[a])
      const down=head+rear*(depth[0]-head)+tip*(depth[digit]-head)
      // A smooth stop keeps the bottom ring grounded with a small gap
      // between successive rings. Release the correction above the pad.
      const weight=response*smooth(band*1.35,band*.44,h)
      const shift=down-applied
      const limit=shift<0?shift*response*smooth(band*1.65,0,h):Math.min(h*.98*response,shift*weight)
      const finish=Math.max(0,y-limit)
      // Keep the pressure patch and at least half the gap above it.
      let free=tip&&limit<0&&finish>patch?Math.min(-limit*tip*release[digit],.5*(finish-patch)):0
      if(rebound&&rear&&limit<0&&finish>clearance){
        // Return part of the upward IK correction without changing
        // the pressure rim or consuming more than half its clearance.
        const lift=-limit*rear*rebound,room=.5*(finish-clearance)
        // On short rays both tapers can meet. Never undo a toe release.
        free=Math.max(free,lift*room/(lift+room))
      }
      p[k+1]=floor+finish-free
      // Outside the pressure patch the interpolated load has no effect.
      let local=0
      if(finish<patch){
        const bearing=load[a]+t*(load[b]-load[a])
        const amount=bearing+rear*(load[0]-bearing)+tip*(load[digit]-bearing)
        local=response*amount*smooth(patch,.00012,finish)
      }
      pressure[k/3]=Math.max(pressure[k/3],local)
      if(!down||!mobility||!spread)continue
      // Only a yielding chamber contributes a centre. A lifted
      // neighbour can have no samples; it is not at the world origin.
      const ha=(1-rear-tip)*(1-t)*depth[a],hb=(1-rear-tip)*t*depth[b]
      const ht=tip*depth[digit],hr=rear*depth[0]
      const dx=p[k]-(ha*sx[a]+hb*sx[b]+hr*sx[0]+ht*sx[digit])/down
      const dz=p[k+2]-(ha*sz[a]+hb*sz[b]+hr*sz[0]+ht*sz[digit])/down
      // Displaced pulp flows to the free walls. Keep the bearing surface
      // pinned at normal friction and spare the interdigital seams.
      const rim=smooth(0,band*.29,finish)*smooth(band,band*.49,finish)
      const wall=weight*rim*mobility*(1-.48*grip*smooth(band*.47,0,finish))
      const expansion=Math.min(.00365,down*spread*.64)
      const pulp=Math.min(.00055,down*spread*.28)
      // A zero wall has no lateral component to normalise.
      const scale=wall?wall*(expansion*(1-tip)**2+tip**2*pulp)/Math.max(.030-.021*tip,Math.hypot(dx,dz)):0
      p[k]+=dx*scale;p[k+2]+=dz*scale
    }
    // A supported bridge yields under the heel. As the heel rises,
    // the plantar sheet tightens only while the inner toes still bear.
    // Bridge deflection is relative to the posed foot. Unlike pad
    // compression it is not a second way to lower the ankle via IK.
    const fore=Math.min(low[1],low[2])
    if(Number.isFinite(low[0])&&Number.isFinite(fore)){
      // Let strain recover through zero load while still touching.
      // In flight the clearance terms already remove both responses.
      // Measure support at the *lowered* foot. Independent chambers
      // can finish yielding before the adjacent ray has taken over.
      const toe=Math.min(low[6],low[7])
      const roll=smooth(.003,.040,low[0]-fore)*smooth(.008,0,toe-whole)
      const tension=Math.min(.0036,.0034*strain*softness)
      const yieldDepth=.61*Math.min(depth[0],Math.max(depth[1],depth[2]))
      const rise=tension*roll*smooth(.008,0,fore-whole)-yieldDepth
      if(rise)for(const {k,w} of arch){
        p[k+1]+=response*rise*w*smooth(.003,.015,p[k+1]-floor)
      }
    }
    return chamber.slice()
  }
  return apply
}
