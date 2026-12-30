import {hairline} from './scalp.js'
import {abs,max,min,pow,lerp,smooth,spot,bell,sin,PI} from './surface.js'

// The upper and lower vermilion meet the surrounding skin on different
// anatomical edge loops. Use their true contours even at the mouth corners.
const lower=[2878,6130,3104,6126,3103,6128,3087,6103,3088,6158,3122,6161,3091,6107,3092,6116,3093,6123,3094,6120,3100,6115,3096,6110,3097,6146,3107,6143,3108]
const upper=[12104,21062,6163,21063,6155,21059,6151,21057,6094,21039,6096,21058,6099,21040,6089,21037,6085,21036,6087,21038,6093,21053,6137,21052,6139,21056,6133,21051,6135]
export const lashTop=[7826,4032,7786,4033,8693,4030,7783,4029,9124,3988,7712,3987,7820,4053,8751,3914,7603,3913,7600,3912]
export const lashBottom=[3953,7657,3952,7659,3954,9115,3936,7634,3935,8758,3933,7632,3929,7626,3899,7584,3900,8745,3895,7579]

function at(a,ids,x,axis){
  let i=0
  while(i<ids.length-2&&a[ids[i+1]*3]*1000<x)i++
  const u=ids[i]*3,v=ids[i+1]*3
  const t=max(0,min(1,(x*.001-a[u])/(a[v]-a[u])))
  return lerp(a[u+axis],a[v+axis],t)*1000-(axis===1?1600:0)
}
export {upper as upperLipLoop,lower as lowerLipLoop}
export function lipBounds(a,x){
  return [at(a,upper,x,1),at(a,lower,x,1)]
}
export function browY(t,m,side){
  const arch=sin(PI*t*.877)
  return 23.6+5.08*arch-1.41*t-1.48*pow(t,5)-m*(1.36+2.02*arch)
    +side*(.46*bell((t-.62)/.4)-.39*bell((t-.13)/.27))
}
export function browWidth(t,m){
  return (2.37+1.06*m)*(.81+.22*sin(PI*t))*(1-.746*smooth(.51,1.08,t))
}

function tintAt(a,i,m,c,arches,clean=false,lashes=true){
  const x=abs(a[i])*1000,y=a[i+1]*1000-1600,z=a[i+2]*1000
  if(y< -110||y>112||x>94||z< -35)return
  let r=1,g=1,b=1
  function dye(t,R,G,B){
    r*=1+t*(R-1);g*=1+t*(G-1);b*=1+t*(B-1)
  }
  if(z>42){
    const cheek=spot(x,y,43,-18,24,20)
    const nose=spot(x,y,3,-31,17,13)
    const socket=spot(x,y,32,7,21,11)
    const under=spot(x,y,32,.4,16,4)
    const jaw=spot(x,y,21,-73,37,25)
    const hue=.5+.5*sin(x*.25+y*.31)*sin(x*.43-y*.56)
    dye(.73*cheek+.42*nose,1.068,.787,.844)
    dye(under,.884,.86,.96)
    dye(socket,.836,.755,.742)
    dye(hue*.042,1.07,.33,.46)
    const pore=sin(i*18.7254)*sin(i*2.2813)
    dye((.053+.047*cheek)*pore,1.28,1.55,1.51)
    const beard=smooth(-17,-57,y)*(1-smooth(57,78,x))*smooth(48,89,z)
    const muzzle=spot(x,y,8,-53,24,6.4)
    if(!clean)dye(min(1,beard*.73+jaw*.29+muzzle*.56)*m,.733,.819,.891)
    const t=(x-11.8)/42.2
    const tc=max(0,min(1,t))
    const dy=(y-browY(tc,m,Math.sign(a[i])))/(browWidth(tc,m)+.63)
    const arch=bell(dy*.88)*smooth(-.06,.12,t)*(1-smooth(.79,1.045,t))
    if(arch>.0001)arches.set(i,arch)
    dye(arch,.217,.178,.172)
    dye(spot(x,y,35,14,16,3.85)*(1-.37*m),.607,.49,.52)
    if(y>1&&y<18&&x>16&&x<50){
      const u=at(a,lashTop,x,1),v=at(a,lashTop,x,2)
      const lash=bell((y-u)/1.07)*bell((z-v)/1.86)*smooth(17,23,x)*(1-smooth(45,48,x))
      if(lashes)dye(lash*(1-.26*m),.059,.042,.056)
      const ly=at(a,lashBottom,x,1),lz=at(a,lashBottom,x,2)
      const line=bell((y-ly)/.71)*bell((z-lz)/1.15)*smooth(22,32,x)*(1-smooth(44,46,x))
      const water=bell((y-ly-.69)/.52)*bell((z-lz+.81)/.92)
      if(lashes)dye(line,.52,.373,.355)
      dye(water,1.091,.812,.83)
      dye(spot(x,y,19.4,5.8,3,1.85),.96,.45,.49)
      dye(spot(x,y,20.3,5.24,2.9,.53),.8,.62,.58)
      dye(spot(x,y,19.7,5.91,1.42,.43),1.19,1.12,1.1)
    }
    if(y< -46&&y> -81&&x<29&&z>96){
      // The continuous colour transition is evaluated per fragment.
      dye(spot(x,y,25.7,-64.9,3.1,1.94),.48,.37,.32)
    }
    if(y> -47&&y< -22&&x<23){
      dye(spot(x,y,17.4,-36,3.46,7),.87,.74,.716)
    }
    dye(spot(x,y,0,-80,13,4),.87,.802,.795)
    dye(spot(x,y,45,40,19,35),.972,.92,.91)
  }
  if(x>67&&z<43){
    const ear=spot(z,y,7,-17,23,33)*smooth(69,85,x)
    dye(ear,1.018,.685,.623)
  }
  c[i]=r;c[i+1]=g;c[i+2]=b
}

export function pigmentation(anchor){
  const first=new Float32Array(anchor.length).fill(1)
  const second=first.slice(),tint=first.slice()
  const active=[]
  const roots=[]
  const archA=new Map(),archB=new Map()
  for(let i=0;i<anchor.length;i+=3)if(anchor[i+1]>1.486){
    tintAt(anchor,i,0,first,archA)
    tintAt(anchor,i,1,second,archB)
    const x=anchor[i]*1000,y=anchor[i+1]*1000-1610,z=anchor[i+2]*1000-10
    if(y> -102&&abs(x)<85){
      const a=Math.atan2(x,z),b=Math.atan2(y,Math.hypot(x,z))
      const bun=smooth(-.071,.053,b-hairline(a,false))
      const crop=smooth(-.08,.074,b-hairline(a,true))*(.24+.76*smooth(0,62,z))
      if(bun>0||crop>0)roots.push([i,bun,crop])
    }
    if(first[i]!==1||second[i]!==1)active.push(i)
  }
  const archIds=Array.from(new Set([...archA.keys(),...archB.keys()]))
  const browColor=[.217,.178,.172]
  // Cache separate endpoints so old projects retain the original shading.
  // Removing the shadow after interpolation would leave part of it behind.
  function bare(frame,lashes){
    const result=(frame?second:first).slice()
    for(const i of active)tintAt(anchor,i,frame,result,frame?archB:archA,true,lashes)
    return result
  }
  let clean,prev,style,prevDensity,prevLash,prevFidelity,unlinedA,unlinedB
  function update(m,hair,density=68,lash=1,fidelity=false){
    if(m===prev&&hair===style&&prevDensity===density&&prevLash===lash&&prevFidelity===fidelity)return false
    prev=m;style=hair;prevDensity=density;prevLash=lash;prevFidelity=fidelity
    const a=lash?first:(unlinedA??=bare(0,false))
    const b=lash?(fidelity?(clean??=bare(1,true)):second):(unlinedB??=bare(1,false))
    for(const i of active)for(let j=i;j<i+3;j++)tint[j]=lerp(a[j],b[j],m)
    for(const [i,bun,crop] of roots){
      const shadow=1-.66*(hair==='bun'?bun:hair==='crop'?crop:0)
      for(let j=i;j<i+3;j++)tint[j]=lerp(a[j],b[j],m)*shadow
    }
    if(density!==68){
      const d=Math.min(1.135,Math.max(0,density/68))
      for(const i of archIds)for(let k=0;k<3;k++){
        const x=(archA.get(i)||0)*(browColor[k]-1)
        const y=(archB.get(i)||0)*(browColor[k]-1)
        tint[i+k]=lerp(a[i+k]*(1+d*x)/(1+x),b[i+k]*(1+d*y)/(1+y),m)
      }
    }
    return true
  }
  update(.5)
  return {tint,update}
}
