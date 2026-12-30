import {Vector3} from 'three'
import {rasterize} from '../../skin-transfer/projection.mjs'

const sat=x=>Math.min(1,Math.max(0,x))

// The calibrated reference rect is measured in fractions of the render.
// Source pixels are centred on integers. Keep the camera and image transform
// separate so crops, letterboxing and the retained wizard scale all agree.
export function sourcePixel(x,y,rect,width,height){
  return [(x-rect[0])*width/rect[2]-.5,(y-rect[1])*height/rect[3]-.5]
}

// Interpolate a premultiplied map. Unknown black must never erase a hair
// from an adjacent trusted patch. Reliable black explicitly asks for no hair.
export function measure(field,x,y){
  const {width:w,height:h,density,confidence}=field
  if(!(x>=0&&x<=w-1&&y>=0&&y<=h-1))return
  const x0=Math.min(w-2,Math.floor(x)),y0=Math.min(h-2,Math.floor(y))
  const a=x-x0,b=y-y0
  let mass=0,sum=0
  for(let i=0;i<=1;i++)for(let j=0;j<=1;j++){
    const k=x0+i+(y0+j)*w
    const f=(i?a:1-a)*(j?b:1-b)*confidence[k]
    mass+=f;sum+=f*density[k]
  }
  if(mass>0)return {amount:sat(sum/(255*mass)),confidence:sat(mass/255)}
}

export function acceptedRect(view,alignment){
  const rect=alignment?.referenceRect
  if(alignment?.accepted!==true||!view?.camera?.isOrthographicCamera||!Array.isArray(rect)||rect.length!==4||
     !rect.every(Number.isFinite)||!(rect[2]>0&&rect[3]>0))
    throw Error('Use an accepted orthographic camera registration.')
  return rect
}

export function projector(mesh,view,alignment){
  const {positions}=mesh,{width,height,camera}=view,rect=acceptedRect(view,alignment)
  const ray=rasterize(mesh,camera,width,height)
  const eye=camera.getWorldDirection(new Vector3()).negate()
  const p=new Vector3(),e=new Vector3(),f=new Vector3()
  const s=1000*(camera.top-camera.bottom)/(camera.zoom*height)
  return ({j,k,l,u,v},field)=>{
    p.fromArray(positions,j)
    e.fromArray(positions,k).sub(p);f.fromArray(positions,l).sub(p)
    p.addScaledVector(e,u).addScaledVector(f,v)
    const facing=e.cross(f).normalize().dot(eye)
    if(!(facing>.1))return
    const depth=-1000*p.applyMatrix4(camera.matrixWorldInverse).z
    p.applyMatrix4(camera.projectionMatrix)
    const a=(1+p.x)*.5,b=(1-p.y)*.5
    if(!(a>=0&&b>=0&&a<1&&b<1))return
    const pixel=Math.floor(a*width)+width*Math.floor(b*height)
    if(ray.triangle[pixel]<0||ray.facing[ray.triangle[pixel]]<=0)return
    // The nearest raster centre can be half a pixel up or down a slope.
    // A second surface in front (e.g. the lip) occludes the candidate.
    const limit=s*.75/facing+.06
    if(Math.abs(depth-ray.depth[pixel])>limit)return
    const [x,y]=sourcePixel(a,b,rect,field.width,field.height)
    const measured=measure(field,x,y)
    if(!measured)return
    const t=sat((facing-.10)/.40)
    return {x,y,pixel,facing,amount:measured.amount,confidence:measured.confidence*t*t*(3-2*t)}
  }
}
