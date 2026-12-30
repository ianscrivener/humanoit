import {flattenChest} from './chest-wall.js'
import {ageBody} from '../character/age.js'
import {settleBreasts} from './breast-physics.js'
import {clamp,smooth} from '../math/mesh.js'

export const breastControls=[
  ['size','Size',-30,45,'%','Grow around the existing centers. Spacing stays fixed.'],
  ['flatten','Flat chest',0,100,'%','Reduce volume and motion toward the rib cage. An already flatter shape stays unchanged.'],
  ['projection','Projection',-12,20,'mm','Move the front surface forward or back.'],
  ['width','Width',-25,25,'%','Widen or narrow the base around each center.'],
  ['roundness','Roundness',-100,100,'%','Change the transition from a tapered profile to a rounded one.'],
  ['upper','Upper fullness',-100,100,'%','Shape the upper curve toward the collarbone.'],
  ['lower','Lower fullness',-100,100,'%','Adjust fullness above the lower fold.'],
  ['lift','Lift',-15,20,'mm','Move the whole shape up or down.'],
  ['spacing','Spacing',-22,22,'mm','Change the total span. Each side moves by half the setting.'],
  ['gravity','Gravity',-100,100,'%','Shift fullness downward and lower the tip. Negative values give more support.']
].map(([id,label,min,max,unit,tip])=>({id,label,min,max,unit,tip,step:unit==='mm'?.5:1}))

// These Params edits stay independent of the optional Sculpt stack.
export function activeDetail(s){
  const {age,breasts,glutes,muscleDefinition,proportions,proportionVersion,localContours}=s.detail||{}
  const detail=s.custom!==false?s.detail:{...(breasts&&{breasts}),...(glutes&&{glutes}),
    ...(proportions&&{proportions}),...(proportionVersion&&{proportionVersion}),...(localContours&&{localContours}),...(muscleDefinition&&{muscleDefinition})}
  return age?ageBody(detail,age):detail
}

export const physicsControls=[
  {id:'firmness',label:'Firmness',default:50,tip:'Resistance to shape change. Softer tissue stretches further.'},
  {id:'damping',label:'Damping',default:35,tip:'How quickly motion settles after a change of direction.'},
  {id:'support',label:'Support',default:10,tip:'Additional restraint from a supportive layer.'}
]
export function physicsSettings(input){
  return Object.fromEntries(physicsControls.map(c=>[c.id,Number.isFinite(input?.[c.id])?clamp(input[c.id],0,100):c.default]))
}
export const breastSettings=input=>regionSettings(input,breastControls)
export function regionSettings(input,controls){
  const result={}
  for(const side of ['left','right']){
    for(const {id,min,max} of controls){
      const v=input?.[side]?.[id]
      if(Number.isFinite(v)&&v)(result[side]??={})[id]=clamp(v,min,max)
    }
  }
  if(input?.physics&&typeof input.physics==='object'){
    result.physics=physicsSettings(input.physics)
    if(input.physics.enabled===false)result.physics.enabled=false
  }
  else if(input?.physics===false&&Object.keys(result).length)result.physics=false
  return Object.keys(result).length?result:null
}

// Build the two patches once in the neutral mesh's material coordinates.
// The span endpoints are anatomical landmarks, not the front-most vertices.
// Use an oblique tangent across each cup and a longer fade above the apex.
// A smooth edge at the sternum keeps the opposite side completely stationary.
const cache=new WeakMap()
function patches(data){
  if(cache.has(data))return cache.get(data)
  const a=data.anchor
  const result=data.contours[2].vertex.map(v=>{
    const center=v*3,sign=Math.sign(a[center]),points=[]
    for(let i=0;i<a.length;i+=3){
      const x=sign*a[i],y=a[i+1]-a[center+1],z=a[i+2]
      if(x<=0||x>.19||y<-.07||y>.135||z<.052)continue
      const dx=x-sign*a[center],dz=z-a[center+2]
      const u=(.87*dx-.49*dz)/(dx<0?.117:.09)
      const h=y/(y<0?.067:.132)
      const r=Math.hypot(u,h)
      const edge=smooth(0,.043,x)*smooth(.052,.118,z)*smooth(1,.19,r)
      if(!edge)continue
      const upper=smooth(-.006,.059,y)
      const lower=smooth(.002,-.04,y)
      // Fill the shoulders of the vertical arc. A radial ring amplified
      // the off-centre silhouette and formed a ledge above the fold.
      const rim=smooth(0,.56,Math.abs(h))*(h<0?.36:1)
      const foldDistance=Math.hypot(dx,y+.06)
      points.push({i,edge,upper,lower,rim,u:u*1.32,h:h*(h<0?1:1.55),foldDistance})
    }
    return {side:sign>0?'left':'right',center,sign,points}
  })
  cache.set(data,result)
  return result
}

export function shapeBreasts(data,rest,input,bindings){
  const settings=breastSettings(input)
  if(!settings)return rest
  const physics=settings.physics&&settings.physics.enabled!==false
  const p=rest.positions.slice()
  for(const region of patches(data)){
    const {side,center,sign,points}=region
    if(!settings[side])continue
    const {size=0,projection=0,width=0,roundness=0,upper=0,lower=0,lift=0,spacing=0}=settings[side]
    const flat=settings[side].flatten
    const gravity=physics?0:settings[side].gravity||0
    const cx=p[center],cy=p[center+1]
    for(const pt of points){
      const {i,edge,rim}=pt
      const dx=p[i]-cx,dy=p[i+1]-cy
      // Radial dilation vanishes at the span endpoints in X and Y.
      // Only spacing translates the centers sideways. Gravity shears
      // the front down and transfers fullness from upper to lower pole.
      p[i]+=edge*(dx*(.007*size+.01*width)+sign*.0005*spacing)
      p[i+1]+=edge*(dy*.006*size+.001*lift-.00013*gravity*edge)
      // Ease combined reductions before a small shape caves into the ribs.
      // The projection control by itself stays linear throughout its range.
      const depth=.56*size+projection+.125*roundness*rim+
        .21*upper*pt.upper+.16*lower*pt.lower+.10*gravity*(pt.lower-pt.upper)
      p[i+2]+=.001*edge*(depth < -12 ? -12+7*Math.tanh((depth+12)/7) : depth)
    }
    // Only attenuate motion by the blend that was actually applied.
    // settings is a validated copy, leaving the requested slider intact.
    if(flat)settings[side].flatten=flattenChest(data,region,rest.positions,p,flat,bindings)
  }
  const breastCages=physics?settleBreasts(p,patches(data),settings,rest.positions,bindings):null
  return {...rest,positions:p,breastCages}
}
