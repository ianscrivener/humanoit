// The generated overlay is a semantic hint. It does not define face shape.
// Use one robust global transform and reserve landmarks to check drift.
const fit=[33,133,362,263,6,4,61,291,234,454,172,397,150,379,148,377,152,93,323,98,327]
const test=[145,374,159,386,1,2,13,14,17,132,361,136,365,149,378,176,400,175]
export const clamp=x=>Math.min(1,Math.max(0,x))
export const smooth=x=>{x=clamp(x);return x*x*(3-2*x)}
export const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
export function span(points){
  const mid=(i,j)=>points[i].map((v,k)=>(v+points[j][k])*.5)
  return distance(mid(33,133),mid(263,362))
}
export function quantile(values,q){
  if(!values.length)throw Error('Not enough image samples.')
  values.sort((a,b)=>a-b)
  return values[Math.floor((values.length-1)*q)]
}
export function checkPixels({data,width,height,points}){
  if(!Array.isArray(points)||points.length<468||
    !points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))
    throw Error('Need one face with visible landmarks per image.')
  if(![width,height].every(v=>Number.isInteger(v)&&v>=128&&v<=8192)||
    width*height>16e6||data?.length!==4*width*height)throw Error('Invalid image size.')
  // Canvas exposes fully transparent texels as black. Treating an alpha
  // cutout as a portrait can introduce convincing short dark line segments.
  for(let j=3;j<data.length;j+=4)if(data[j]!==255)throw Error('Supply an opaque reference and annotation.')
}
export function checkFace(image){
  checkPixels(image)
  const {points,width,height}=image
  const ipd=span(points)
  if(ipd<70||points[263][0]-points[33][0]<ipd||
    Math.abs(points[1][0]-(points[33][0]+points[263][0])*.5)>.4*ipd||
    ![33,263,2,61,291,152].every(i=>points[i][0]>0&&points[i][0]<width&&points[i][1]>0&&points[i][1]<height))
    throw Error('Use a clear, complete, upright front face.')
  return ipd
}
function transform(source,overlay,weights){
  let mass=0,x=0,y=0,u=0,v=0
  for(const i of fit){
    const w=weights[i]??1
    mass+=w;x+=source[i][0]*w;y+=source[i][1]*w;u+=overlay[i][0]*w;v+=overlay[i][1]*w
  }
  x/=mass;y/=mass;u/=mass;v/=mass
  let xx=0,yy=0,xy=0,xu=0,xv=0,yu=0,yv=0
  for(const i of fit){
    const w=weights[i]??1,dx=source[i][0]-x,dy=source[i][1]-y
    const du=overlay[i][0]-u,dv=overlay[i][1]-v
    xx+=w*dx*dx;yy+=w*dy*dy;xy+=w*dx*dy
    xu+=w*dx*du;yu+=w*dy*du;xv+=w*dx*dv;yv+=w*dy*dv
  }
  const det=xx*yy-xy*xy
  if(det<1)throw Error('Degenerate landmark distribution.')
  const a=(xu*yy-yu*xy)/det,b=(yu*xx-xu*xy)/det,c=(xv*yy-yv*xy)/det,d=(yv*xx-xv*xy)/det
  const tx=u-a*x-b*y,ty=v-c*x-d*y
  return {matrix:[a,b,tx,c,d,ty],project:(i,j)=>[a*i+b*j+tx,c*i+d*j+ty]}
}
export function align(source,overlay){
  const ipd=checkFace(source),scale=checkFace(overlay)/ipd
  const weights={}
  let tr,errors
  for(let k=0;k<4;k++){
    tr=transform(source.points,overlay.points,weights)
    errors=i=>distance(tr.project(...source.points[i]),overlay.points[i])/scale
    for(const i of fit)weights[i]=1/(1+(errors(i)/(.018*ipd))**2)
  }
  const [a,b,,c,d]=tr.matrix,sx=Math.hypot(a,c),sy=Math.hypot(b,d)
  const heldOut=test.map(errors)
  const medianPx=quantile(heldOut,.5),p90Px=quantile(heldOut,.9)
  if(!(a*d-b*c>0)||Math.abs(sx/sy-1)>.08||Math.abs(a*b+c*d)>.08*sx*sy||
    p90Px>.065*ipd||medianPx>.035*ipd)throw Error('Generated overlay landmark alignment failed.')
  return {...tr,ipd,medianPx,p90Px,heldOut:test.length}
}

export function bilinear(data,width,x,y){
  const u=Math.floor(x),v=Math.floor(y),a=x-u,b=y-v,i=v*width+u
  return (1-b)*((1-a)*data[i]+a*data[i+1])+b*((1-a)*data[i+width]+a*data[i+width+1])
}
export function luminance({data,width,height}){
  const gray=new Float32Array(width*height)
  for(let i=0;i<gray.length;i++){
    const j=4*i
    gray[i]=.2126*data[j]+.7152*data[j+1]+.0722*data[j+2]
  }
  return gray
}
export function overlayChannels({data,width,height}){
  const opacity=new Float32Array(width*height),gray=new Float32Array(width*height)
  let ink=0,neutral=0
  for(let i=0;i<gray.length;i++){
    const j=4*i,r=data[j],g=data[j+1],b=data[j+2]
    const red=r-Math.max(g,b),saturation=Math.abs(g-b)
    const alpha=clamp((red-.5*saturation-8)/247)
    gray[i]=Math.min(255,(g+b)*.5/Math.max(.15,1-alpha))
    opacity[i]=alpha
    if(alpha>.08)ink++
    if(Math.abs(red)+saturation<18)neutral++
  }
  if(neutral<.75*gray.length||ink<32||ink>.35*gray.length)
    throw Error('Use red hair coverage on a grayscale face, with unmarked skin left neutral.')
  return {gray,opacity}
}
export function checkFrame(source,overlay,reg,sourceGray,channels){
  // Dense held-out luminance correlation in the *lower* face. Hair tags
  // are ignored so overdrawn strands cannot improve this score.
  const {width:w,height:h}=overlay,{ipd,project}=reg
  const [cx,cy]=source.points[2]
  let n=0,x=0,y=0,xx=0,yy=0,xy=0
  const step=Math.max(1,Math.floor(ipd/90))
  for(let j=Math.max(0,Math.round(cy-ipd*.27));j<Math.min(source.height,source.points[152][1]);j+=step)
    for(let i=Math.max(0,Math.round(cx-ipd*.85));i<Math.min(source.width,cx+ipd*.85);i+=step){
      const [u,v]=project(i+.5,j+.5)
      if(u<.5||v<.5||u>=w-1||v>=h-1||bilinear(channels.opacity,w,u-.5,v-.5)>.045)continue
      const f=sourceGray[j*source.width+i],g=bilinear(channels.gray,w,u-.5,v-.5)
      n++;x+=f;y+=g;xx+=f*f;yy+=g*g;xy+=f*g
    }
  const corr=(xy*n-x*y)/Math.sqrt((xx*n-x*x)*(yy*n-y*y))
  if(n<600||!(corr>.78))throw Error('The lower face in this overlay differs from the source.')
  return {samples:n,correlation:corr}
}
