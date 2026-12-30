import {registered,clamp,interpolate,sample,quantile} from './registration.mjs'

// Eye-relative analysis grid, independent of source size and tilt. Restore
// coverage on the original, unwarped front photo for actual root sampling.
const span=320,w=544,h=182,x0=112,y0=161
const layer=()=>new Float32Array(w*h)
const smooth=(a,b,x)=>{const v=clamp((x-a)/(b-a));return v*v*(3-2*v)}
const luminance=([r,g,b])=>.28*r+.57*g+.15*b
const red=([r,g,b])=>(r-Math.max(g,b))/(r+24)
function distance(x,y,path){
  let d=Infinity
  for(let i=1;i<path.length;i++){
    const [u,v]=path[i-1],a=path[i][0]-u,b=path[i][1]-v
    const t=clamp(((x-u)*a+(y-v)*b)/Math.max(1e-6,a*a+b*b))
    d=Math.min(d,Math.hypot(x-u-t*a,y-v-t*b))
  }
  return d
}
function blur(values,sigma){
  const r=Math.ceil(3*sigma),line=Array.from({length:2*r+1},(_,i)=>Math.exp(-.5*((i-r)/sigma)**2))
  const scale=1/line.reduce((a,b)=>a+b),tmp=layer(),out=layer()
  for(let i=0;i<line.length;i++)line[i]*=scale
  for(let y=0;y<h;y++)for(let x=r;x<w-r;x++){
    const i=x+w*y
    let v=0
    for(let k=-r;k<=r;k++)v+=line[k+r]*values[i+k]
    tmp[i]=v
  }
  for(let y=r;y<h-r;y++)for(let x=r;x<w-r;x++){
    const i=x+w*y
    let v=0
    for(let k=-r;k<=r;k++)v+=line[k+r]*tmp[i+k*w]
    out[i]=v
  }
  return out
}

// At the center and two neighbors along a putative hair require brighter
// flanks on BOTH sides. A smooth shadow or a single sharp edge should not
// count as a hair. Evaluate several orientations independently of image roll.
const axes=Array.from({length:12},(_,i)=>i*Math.PI/12).flatMap(a=>[1.5,2.8].map(r=>{
  const offset=(x,y)=>Math.round(x)+w*Math.round(y)
  return [offset(r*Math.cos(a),r*Math.sin(a)),offset(2.2*Math.sin(a),-2.2*Math.cos(a))]
}))
function strands(luma,i){
  let best=0
  for(const [axis,tangent] of axes){
    const dip=j=>Math.max(0,Math.min(luma[j-axis],luma[j+axis])-luma[j])
    const center=dip(i)
    if(center<=best)continue
    const left=dip(i-tangent),right=dip(i+tangent)
    best=Math.max(best,Math.min(center,(left+right)*.45+Math.min(left,right)*.35))
  }
  return best
}

function planes(source,guide,frame,project){
  const tone=layer(),valid=layer(),mark=layer(),band=layer(),edges=layer()
  const pitch=frame.span/span,paths=frame.seed.map(row=>row.map(p=>p.map(v=>v/pitch)))
  const reds=[],noise=[]
  let needed=0,seen=0
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=x-x0,v=y-y0,i=x+w*y
    const d=Math.min(...paths.map(path=>distance(u,v,path)))
    const zone=smooth(.16*span,.085*span,d)*smooth(-.055*span,-.105*span,v)
    if(zone>.7)needed++
    const [sx,sy]=frame.image(u*pitch,v*pitch),[gx,gy]=project(sx+.5,sy+.5)
    const s=sample(source,sx,sy),g=sample(guide,gx-.5,gy-.5)
    if(!s||!g)continue
    // Express fiber contrast relative to its surroundings. Bright-side and
    // shadow-side hairs should survive the same detector threshold.
    tone[i]=150*Math.log(24+luminance(s))
    if(zone>.7)seen++
    valid[i]=1;band[i]=zone
    // The provider can leave skin in colour despite the grayscale request.
    // Only red beyond the original source's chroma and local skin noise counts.
    mark[i]=Math.max(0,red(g)-Math.max(0,red(s))*.85)
    if(!zone)reds.push(mark[i])
  }
  if(!needed||seen<.93*needed||reds.length<1000)throw Error('Show both brows and the surrounding skin in the same frame.')
  const redFloor=Math.max(.08,quantile(reds,.98)+.04)
  for(let y=6;y<h-6;y++)for(let x=6;x<w-6;x++){
    const i=x+w*y
    if(!valid[i])continue
    edges[i]=strands(tone,i)
    if(!band[i]&&y<y0-.32*span)noise.push(edges[i])
  }
  if(noise.length<500)throw Error('Insufficient forehead detail to measure the image noise.')
  const noiseFloor=Math.max(3,quantile(noise,.94))
  for(let i=0;i<mark.length;i++){
    mark[i]=band[i]*clamp((mark[i]-redFloor)/Math.max(.2,.76-redFloor))
    edges[i]=band[i]*smooth(noiseFloor,noiseFloor+18,edges[i])
  }
  return {tone,mark,edges,band,redFloor,noiseFloor}
}
function fused({mark,edges,band}){
  const indicated=blur(mark,2.35),observed=blur(edges,2.35)
  const broad=blur(indicated,4.5),nearby=blur(observed,7.5)
  const density=layer(),confidence=layer(),values=[]
  const summaries=[]
  for(const side of [0,1]){
    let redMass=0,support=0,observedMass=0
    for(let i=0;i<mark.length;i++){
      if(!band[i]||Number(i%w>w/2)!==side)continue
      const guide=.65*indicated[i]+.35*broad[i]
      const photo=.64*observed[i]+.36*nearby[i]
      const g=smooth(.003,.055,guide),s=smooth(.002,.035,photo)
      // Red strokes identify the feature. An inferred stroke with no
      // corroborating source texture cannot create a follicle.
      const amount=band[i]*((guide**.62)*(photo**.38))*g*s
      density[i]=amount
      confidence[i]=band[i]*(1-.78*Math.abs(g-s))
      redMass+=indicated[i];support+=s*indicated[i];observedMass+=observed[i]
      if(amount>.002)values.push(amount)
    }
    const overlap=redMass?support/redMass:0
    if(redMass<10||overlap<.22||observedMass<7)
      throw Error('Unreliable eyebrow annotation or insufficient source hairs on screen '+(side?'right':'left')+'.')
    summaries.push({screen:side?'right':'left',redMass,observedMass,overlap})
  }
  // One scale for the pair prevents turning a sparse brow into a dense one.
  const p99=quantile(values,.99)
  if(!Number.isFinite(p99)||p99<.018)throw Error('Insufficient matching hair detail.')
  for(let i=0;i<density.length;i++)density[i]=clamp(density[i]/p99)
  // Skin color estimates should be more conservative than root placement:
  // exclude weak markings and their surroundings even without corroboration.
  const veto=broad.map((value,i)=>clamp(Math.max(4*value,indicated[i],density[i],mark[i])))
  return {density,confidence,summaries,p99,veto}
}

// Structure tensor on the original source only. A fiber and its opposite
// direction describe the same axis, so accumulate twice the tangent angle.
// A paired flank response from a nearby hair must support each gradient.
function direction({tone,edges,noiseFloor},{density,confidence}){
  const x=layer(),y=layer(),mass=layer(),support=blur(edges,1.25)
  for(let i=w+1;i<tone.length-w-1;i++){
    if(!density[i]||!support[i])continue
    const dx=tone[i+1]-tone[i-1],dy=tone[i+w]-tone[i-w],energy=dx*dx+dy*dy
    const k=support[i]*confidence[i]/(energy+4*noiseFloor**2)
    x[i]=k*(dy*dy-dx*dx)
    y[i]=-2*k*dx*dy
    mass[i]=k*energy
  }
  const [a,b,total]=[x,y,mass].map(v=>blur(v,3))
  return (pixels,i,u,v)=>{
    const sample=field=>interpolate(field,w,h,u,v)
    const c=sample(a),s=sample(b),weight=sample(total)
    const coherence=clamp(Math.hypot(c,s)/Math.max(.0001,weight))
    const trust=sample(confidence)*smooth(.001,.023,weight)*smooth(.16,.85,coherence)
    if(trust<1/255||sample(density)<.008)return
    const angle=.5*Math.atan2(s,c),sign=u<w*.5?-1:1
    pixels[4*i]=Math.round(128+127*sign*Math.cos(angle))
    pixels[4*i+1]=Math.round(128+127*sign*Math.sin(angle))
    pixels[4*i+2]=Math.round(255*trust)
  }
}

function restore(frame,width,height,layers,writeDirection){
  const outputs=layers.map(()=>new Uint8Array(width*height))
  const flow=new Uint8Array(width*height*4)
  for(let i=0;i<flow.length;i+=4){flow[i]=128;flow[i+1]=128;flow[i+3]=255}
  const [a,b]=frame.image(0,0),[c,d]=frame.image(1,0)
  const k=span/frame.span
  const corners=[0,w].flatMap(x=>[0,h].map(y=>frame.image((x-x0)/k,(y-y0)/k)))
  const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1])
  const xMin=Math.max(0,Math.floor(Math.min(...xs))),xMax=Math.min(width,Math.ceil(Math.max(...xs)))
  const yMin=Math.max(0,Math.floor(Math.min(...ys))),yMax=Math.min(height,Math.ceil(Math.max(...ys)))
  for(let y=yMin;y<yMax;y++)for(let x=xMin;x<xMax;x++){
    const [u,v]=frame.local([x,y])
    const idx=y*width+x
    for(let i=0;i<layers.length;i++)
      outputs[i][idx]=Math.round(255*clamp(interpolate(layers[i],w,h,u*k+x0,v*k+y0)))
    if(!outputs[0][idx])continue
    writeDirection(flow,idx,u*k+x0,v*k+y0)
    if(!flow[4*idx+2])continue
    const dx=flow[4*idx]-128,dy=flow[4*idx+1]-128,unit=127/Math.hypot(dx,dy)
    flow[4*idx]=Math.round(128+unit*((c-a)*dx-(d-b)*dy))
    flow[4*idx+1]=Math.round(128+unit*((d-b)*dx+(c-a)*dy))
  }
  return [...outputs,flow]
}
export function browDensity(source,guide){
  const {frame,project,registration}=registered(source,guide)
  const {width,height}=source
  const data=planes(source,guide,frame,project)
  const fit=fused(data)
  const [density,confidence,guideLayer,evidence,veto,flow]=restore(frame,width,height,
    [fit.density,fit.confidence,data.mark,data.edges,fit.veto],direction(data,fit))
  const report={width,height,sourceSha256:source.sha256,guideSha256:guide.sha256,registration,
    redFloor:data.redFloor,noiseFloor:data.noiseFloor,sides:fit.summaries,commonP99:fit.p99,
    convention:'Source pixel grid, top left. Gray byte 0 to 255 is relative visible hair density. Both brows share the same 99th percentile. Confidence 0 means unknown, 255 reliable. Exclude veto values above 5 from skin sampling.',
    flow:'Linear RGBA bytes. Red and green equal 128 plus 127 times the observed unit axis in source pixels. Positive right and down. Sign defaults outward. Blue encodes confidence, 0 to 255. Ignore when blue is zero.'}
  return {density,confidence,guideLayer,evidence,veto,flow,report}
}
