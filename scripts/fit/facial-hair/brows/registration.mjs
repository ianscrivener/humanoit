// Keep the two brows independent. Register the generated annotation by the
// surrounding anatomy, never by the width, shape or centroid of the annotation.
import {browFrame} from '../../../../src/app/auto-align/brow-trace.js'

const fitIds=[33,133,362,263,1,98,327]
const checkIds=[159,145,386,374,4,13,61,291,152]
const norm=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
export const clamp=v=>Math.max(0,Math.min(1,v))
export function quantile(a,f){
  if(!a.length)return 0
  return [...a].sort((u,v)=>u-v)[Math.floor((a.length-1)*f)]
}

function validFace({points,data,width,height}){
  if(![width,height].every(i=>Number.isInteger(i)&&i>=128)||width*height>16e6||
    !(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||data.length!==4*width*height||
    !Array.isArray(points)||points.length<468||!points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))
    throw Error('Choose one clear, forward-facing source and its annotated copy.')
  const span=norm(points[33],points[263]),left=norm(points[33],points[133]),right=norm(points[263],points[362])
  if(span<120||span>Math.hypot(width,height)||points[33][0]>=points[263][0]||
    Math.min(left,right)<.2*span||Math.min(left,right)<.65*Math.max(left,right))
    throw Error('Use a clear frontal image with both eyes visible at native resolution.')
  return span
}

export function registered(source,guide){
  const span=validFace(source)
  validFace(guide)
  // Landmarker returns corner-origin coordinates. Conversion to integer pixel
  // centers happens in browFrame and when the guide is sampled.
  const {width,height}=source
  const frame=browFrame({photo:{width,height,ratio:width/height},
    points:source.points.map(([x,y])=>({x:(x-width*.5)/height,y:.5-y/height}))})
  const mean=p=>[0,1].map(k=>fitIds.reduce((s,i)=>s+p[i][k],0)/fitIds.length)
  const a=mean(source.points),b=mean(guide.points)
  let c=0,s=0,k=0
  for(const i of fitIds){
    const x=source.points[i][0]-a[0],y=source.points[i][1]-a[1]
    const u=guide.points[i][0]-b[0],v=guide.points[i][1]-b[1]
    k+=x*x+y*y;c+=x*u+y*v;s+=x*v-y*u
  }
  c/=k;s/=k
  const scale=Math.hypot(c,s),tx=b[0]-c*a[0]+s*a[1],ty=b[1]-s*a[0]-c*a[1]
  const project=(x,y)=>[c*x-s*y+tx,s*x+c*y+ty]
  const errors=checkIds.map(i=>norm(project(...source.points[i]),guide.points[i])/scale)
  const medianPx=quantile(errors,.5),peakPx=Math.max(...errors)
  if(!Number.isFinite(peakPx)||medianPx>.025*span||peakPx>.072*span)
    throw Error('The generated reference moved facial features. Do not sample its markings.')
  const eyes=[0,1].map(side=>checkEye(source,guide,frame,project,side))
  return {frame,project,registration:{scale,rotationDegrees:Math.atan2(s,c)*180/Math.PI,
    tx,ty,span,heldOut:checkIds.length,medianPx,peakPx,eyes}}
}

// Reserve the eye pixels as an independent check. A similar head can
// match the sparse facial anchors while eye texture or gaze has drifted.
function checkEye(source,guide,frame,project,side){
  const luma=([r,g,b])=>.28*r+.57*g+.15*b
  let n=0,s=0,g=0,ss=0,gg=0,sg=0
  for(let j=-12;j<=10;j++)for(let i=-6;i<=40;i++){
    const [x,y]=frame.image((side?100-i:i)*frame.span/100,j*frame.span/100)
    const [u,v]=project(x+.5,y+.5)
    const a=sample(source,x,y),b=sample(guide,u-.5,v-.5)
    if(!a||!b)continue
    const l=luma(a),r=luma(b)
    n++;s+=l;g+=r;ss+=l*l;gg+=r*r;sg+=l*r
  }
  const correlation=(sg*n-s*g)/Math.sqrt((ss*n-s*s)*(gg*n-g*g))
  if(n<900||!Number.isFinite(correlation)||correlation<.72)
    throw Error('The eyes differ from the source. Check annotation alignment.')
  return {screen:side?'right':'left',samples:n,correlation}
}

export function sample({data:p,width:w,height:h},x,y){
  if(x<0||y<0||x>=w-1||y>=h-1)return
  const ix=Math.floor(x),iy=Math.floor(y),u=x-ix,v=y-iy,i=(ix+iy*w)*4,j=i+4*w
  if(Math.min(p[i+3],p[i+7],p[j+3],p[j+7])<250)return
  return [0,1,2].map(n=>(1-v)*((1-u)*p[i+n]+u*p[i+4+n])+v*((1-u)*p[j+n]+u*p[j+4+n]))
}

export function interpolate(a,w,h,x,y){
  if(x<0||x>=w-1||y<0||y>=h-1)return 0
  const i=Math.floor(x)+w*Math.floor(y),u=x%1,v=y%1
  return (1-v)*((1-u)*a[i]+u*a[i+1])+v*((1-u)*a[i+w]+u*a[i+w+1])
}
