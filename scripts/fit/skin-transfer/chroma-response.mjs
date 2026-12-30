// Approximate the native two-channel chroma cone at this *existing*
// chart value. Keep the measured RGB luminance fixed when constructing
// the target. The least-squares penalty discourages any brightness shift.
// Only a fresh native render can verify the actual nonlinear response.
import {mapSize as N,unpackFaceMap} from '../../../src/skin/face-map.js'
import {skinValues} from '../../../src/skin/file.js'
import {accents} from '../../../src/skin/identity.js'
import {ramp} from './pigment.mjs'

const linear=x=>x<=10?x/(255*12.92):((x/255+.055)/1.055)**2.4
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cut=(x,a,b)=>Math.min(b,Math.max(a,x))
const tone=[-.41,-.56,-.64],flush=[.135,-.34,-.28]
const axes=[[1,0,0],[0,1,0],[0,0,1]]

// A sum of bounded control directions is a zonotope. Faces of this
// polytope lie normal to pairs of generators. Include the RGB axes so
// that the distance measures the smallest box in log RGB intersecting
// the reachable colours. This is optimistic: regional controls cannot
// actually take independent values at every pixel, but we allow that
// extra freedom here to identify hard limits of these shader columns.
export function logRgbDistance(columns){
  const lines=columns.concat(axes)
  const planes=[]
  for(let i=0;i<lines.length;i++)for(let j=0;j<i;j++){
    const [x,y,z]=lines[i],[u,v,w]=lines[j]
    const n=[y*w-z*v,z*u-x*w,x*v-y*u],size=n.reduce((s,t)=>s+Math.abs(t),0)
    if(size<1e-8)continue
    const unit=n.map(c=>c/size)
    planes.push({unit,weights:columns.map(c=>dot(c,unit))})
  }
  return (target,limits)=>{
    let gap=0
    for(const {unit,weights} of planes){
      let min=0,max=0
      for(let j=0;j<weights.length;j++){
        const a=limits[j][0]*weights[j],b=limits[j][1]*weights[j]
        min+=Math.min(a,b);max+=Math.max(a,b)
      }
      const value=dot(target,unit)
      gap=Math.max(gap,min-value,value-max)
    }
    return gap
  }
}

export function responseModel(look){
  const skin=skinValues(look)
  const bytes=skin.faceMap?unpackFaceMap(skin.faceMap):null
  const warm=skin.skinMapWarm/100
  const p=[-.77+.39*warm,-.87-.15*warm,-.98-.38*warm],s=[.27,-.32,-.48]
  const controls={depth:skin.skinMapDepth,red:skin.skinMapRed,warm:skin.skinMapWarm,
    saturation:skin.skinSaturation,identity:look.faceFidelity===true}
  const both=logRgbDistance([p,s]),all=logRgbDistance([p,s,tone,flush])
  return {controls,fit(row,red,blue){
    const {x,y,z,native}=row
    const i=Math.floor((x+90)*N/180),j=Math.floor((y+100)*N/180),k=3*(j*N+i)
    if(i<0||j<0||i>=N||j>=N)return
    const oldP=bytes?.[k]??0,oldS=bytes?.[k+1]??128
    const front=ramp(54,94,z)
    const cheek=front*Math.exp(-(((Math.abs(x)-39)/25)**2+((y+16)/18)**2))
    const nose=front*Math.exp(-((x/15)**2+((y+16)/25)**2))
    const region=(1-nose)*((1-cheek)*skin.skinMapOuter+cheek*skin.skinMapCheek)+nose*skin.skinMapNose
    const coverage=front*region*.01*ramp(.5,.47,Math.max(Math.abs(x),Math.abs(y+10))/180)
    const depth=coverage*(bytes?controls.depth:controls.depth||100)*.01/255
    const gain=coverage*(bytes?controls.red:controls.red||75)*.01/255
    const a=-oldP*depth,b=(255-oldP)*depth,c=-oldS*gain,d=(255-oldS)*gain
    const balance=native.map((v,i)=>linear(v)*[.2126,.7152,.0722][i])
    const sum=balance[0]+balance[1]+balance[2]
    if(!(sum>.001))return
    const light=balance.map(q=>q/sum)
    const center=-Math.log(light[0]*Math.exp(red)+light[1]+light[2]*Math.exp(blue))
    const goal=[center+red,center,center+blue]
    const lp=dot(p,light),ls=dot(s,light)
    const A=dot(p,p)+8*lp*lp,B=dot(p,s)+8*lp*ls,C=dot(s,s)+8*ls*ls
    const D=dot(p,goal),E=dot(s,goal),det=A*C-B*B
    const P=(D*C-B*E)/det,S=(A*E-B*D)/det
    const choices=[[P,S],[a,(E-B*a)/C],[b,(E-B*b)/C],[(D-B*c)/A,c],[(D-B*d)/A,d],[0,0]]
    let best
    for(const [x,y] of choices){
      const pigment=cut(x,a,b),redness=cut(y,c,d)
      const response=p.map((z,i)=>z*pigment+s[i]*redness)
      const energy=dot(response,light)
      const error=response.reduce((v,x,i)=>v+(x-goal[i])**2,0)+8*energy**2
      const gap=Math.hypot(response[0]-response[1]-red,response[2]-response[1]-blue)
      if(!best||error<best.error)best={pigment,redness,error,energy,gap,before:Math.hypot(red,blue)}
    }
    const bounds=[[a,b],[c,d]]
    const local=[[0,0],[0,0]]
    if(controls.identity)for(const [key,,u,v,w,h] of accents){
      const weight=Math.max(0,1-((x-u)/w)**2-((y-v)/h)**2)**2*front
      if(!weight)continue
      for(const [k,suffix] of ['Tone','Flush'].entries()){
        const start=skin['skinLocal'+key+suffix]*.01
        local[k][0]+=(-1-start)*weight
        local[k][1]+=(1-start)*weight
      }
    }
    const minBlend=Math.max(...goal.map((v,i)=>{
      const base=linear(native[i])
      return v<0?1-Math.exp(v):base*Math.expm1(v)/Math.max(1e-6,1-base)
    }))
    return {...best,minBlend,chartGap:both(goal,bounds),regionalGap:all(goal,[...bounds,...local])}
  }}
}
