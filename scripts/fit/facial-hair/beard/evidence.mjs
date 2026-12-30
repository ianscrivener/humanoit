import {bilinear,clamp,quantile,smooth} from './alignment.mjs'

const jaw=[234,93,132,58,172,136,150,149,176,148,152,377,400,378,379,365,397,288,361,323,454]
const lip=[61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
const nose=[49,98,97,2,326,327,279,6]

function signedDistance(points,x,y){
  let inside=false,min=Infinity
  for(let i=0,j=points.length-1;i<points.length;j=i++){
    const [a,b]=points[i],[c,d]=points[j],u=c-a,v=d-b
    if((b>y)!==(d>y)&&x<a+u*(y-b)/v)inside=!inside
    const t=clamp(((x-a)*u+(y-b)*v)/(u*u+v*v||1))
    min=Math.min(min,(x-a-t*u)**2+(y-b-t*v)**2)
  }
  return (inside?1:-1)*Math.sqrt(min)
}

export function skinRegion(points,ipd){
  const lips=lip.map(i=>points[i]),nostrils=nose.map(i=>points[i])
  const center=points[152][0],mouth=points[0][0],half=(points[291][0]-points[61][0])/2
  const outline=jaw.map(i=>{
    const [x,y]=points[i],below=smooth((y-points[17][1])/ipd*1.5)
    return [x,y+ipd*.29*below*smooth(1-Math.abs(x-center)/ipd)]
  })
  return (x,y)=>{
    const edge=signedDistance(outline,x,y)/ipd
    if(edge<=0)return
    const corner=clamp(Math.abs(x-mouth)/half)**4
    const lipDistance=-signedDistance(lips,x,y)/ipd-(.02+.035*corner)
    const clear=Math.min(lipDistance,-signedDistance(nostrils,x,y)/ipd-.045)
    const contact=smooth(clear/.035)
    const visibility=smooth(edge/.083)*(1-.84*smooth((y-points[152][1])/ipd/.26))
    return {contact,visibility,lip:lipDistance<=0,edge}
  }
}

// Bounded relative contrast keeps the same feature visible on the unlit
// jaw. The toe limits amplification of compression noise near black.
export const contrast=gray=>Float32Array.from(gray,v=>180*Math.log1p(v/38))

// A stubble fragment can be either dark or light. A one-sided silhouette,
// a smooth dip in brightness or a single isolated pixel cannot support it.
// Sample narrow parallel ridges using distances relative to the eye span.
export function hairProbe(gray,width,ipd){
  const scale=Math.max(.72,ipd/210)
  const axes=Array.from({length:8},(_,i)=>{
    const angle=i*Math.PI/8,x=Math.cos(angle)*scale,y=Math.sin(angle)*scale
    return [x*1.25,y*1.25,-y*1.75,x*1.75]
  })
  function section(x,y,u,v){
    const m=bilinear(gray,width,x,y)
    const l=bilinear(gray,width,x-u,y-v)-m,r=bilinear(gray,width,x+u,y+v)-m
    return l*r<=0?0:Math.abs(l)<Math.abs(r)?l:r
  }
  return (x,y)=>{
    let best=0
    for(const [dx,dy,u,v] of axes){
      const c=section(x,y,u,v)
      if(Math.abs(c)<2)continue
      const sign=Math.sign(c),a=sign*section(x-dx,y-dy,u,v),b=sign*section(x+dx,y+dy,u,v)
      const continuity=clamp((a+b)/Math.max(6,Math.abs(c)))
      let strength=(2*Math.abs(c)+Math.max(0,a)+Math.max(0,b))*.25*continuity
      if(strength<best)continue
      // Suppress a long straight fold that continues in both directions.
      if(sign*section(x-7*dx,y-7*dy,u,v)>strength*.5&&
        sign*section(x+7*dx,y+7*dy,u,v)>strength*.5)strength*=.25
      best=Math.max(best,strength)
    }
    return best
  }
}

export function blur(data,width,radius){
  const height=data.length/width,n=Math.max(1,Math.round(radius)),total=2*n+1
  let src=data,dst=new Float32Array(data.length)
  for(const stride of [1,width,1,width]){
    const w=stride===1?width:height,h=stride===1?height:width
    for(let j=0;j<h;j++){
      const start=stride===1?j*w:j
      let sum=0
      for(let k=0;k<Math.min(w,n);k++)sum+=src[start+k*stride]
      for(let i=0;i<w;i++){
        if(i+n<w)sum+=src[start+(i+n)*stride]
        if(i>n)sum-=src[start+(i-n-1)*stride]
        dst[start+i*stride]=sum/total
      }
    }
    src=dst;dst=new Float32Array(data.length)
  }
  return src
}

export function evidence(source,reg,gray,opacity,overlay){
  const {width:w,height:h,points}=source,{ipd,project}=reg
  const padding=Math.ceil(.1*ipd)+4
  const x0=Math.max(padding,Math.floor(points[234][0]-padding)),y0=Math.max(padding,Math.floor(points[2][1]-.58*ipd))
  const width=Math.min(w-padding,Math.ceil(points[454][0]+padding))-x0
  const height=Math.min(h-padding,Math.ceil(points[152][1]+.42*ipd))-y0
  if(width<=0||height<=0)throw Error('Invalid lower face framing.')
  const size=width*height,field=()=>new Float32Array(size)
  const probe=hairProbe(contrast(gray),w,ipd),domain=skinRegion(points,ipd)
  const hair=field(),ink=field(),contact=field(),visibility=field(),lip=new Uint8Array(size)
  const controls=[],scores=[]
  let mass=0,protectedMass=0
  for(let j=0;j<height;j++)for(let i=0;i<width;i++){
    const x=x0+i,y=y0+j,k=j*width+i
    const sample=domain(x+.5,y+.5)
    if(!sample)continue
    const [u,v]=project(x+.5,y+.5)
    if(u<.5||v<.5||u>=overlay.width-1||v>=overlay.height-1)continue
    const alpha=bilinear(opacity,overlay.width,u-.5,v-.5)
    mass+=alpha;protectedMass+=alpha*(1-sample.contact)
    visibility[k]=sample.visibility;contact[k]=sample.contact;lip[k]=+sample.lip
    if(!sample.contact)continue
    const score=probe(x,y)
    hair[k]=score
    ink[k]=alpha*sample.contact
    if(sample.edge>.05&&y<points[2][1]&&alpha<.01)controls.push(score)
    if(sample.edge>.05&&alpha>.05)scores.push(score)
  }
  if(mass<ipd*ipd*.0008||scores.length<40||protectedMass>mass*.5)
    throw Error('No usable beard marks after excluding the lips and nose.')
  const noise=Math.max(3,quantile(controls,.90)),response=quantile(scores,.90)
  if(!(response>1.12*noise))throw Error('Generated marks lack supporting hair texture in the original.')
  for(let i=0;i<hair.length;i++)hair[i]=smooth((hair[i]-.65*noise)/(Math.max(response,2*noise)-.65*noise))*contact[i]
  return {x0,y0,width,height,hair,ink,contact,visibility,lip,
    stats:{controlP90:noise,markedP90:response,protectedFraction:protectedMass/mass}}
}
