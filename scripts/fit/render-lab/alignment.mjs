import {Vector3} from 'three'
import {anchors,featureMarks} from '../../../src/precision/solve/surface.js'
import {measure,registeredFrames} from '../../../src/wizard/comparison.js'

export const locations=[...anchors,...featureMarks].map(([id])=>id)
export function quantile(values,q=.5){
  if(!values.length)return null
  const v=Array.from(values).sort((a,b)=>a-b)
  return v[Math.floor(q*(v.length-1))]
}
export function measuredPercentile(values,q){
  if(!values.length)return null
  const sorted=Array.from(values).sort((a,b)=>a-b)
  const u=(sorted.length-1)*q,a=Math.floor(u)
  return sorted[a]+(sorted[Math.ceil(u)]-sorted[a])*(u-a)
}
export const luminance=(p,i)=>.2126*p[4*i]+.7152*p[4*i+1]+.0722*p[4*i+2]
export const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))

export function sample(image,{width,height},rect=[0,0,width,height]){
  const g=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true})
  g.imageSmoothingQuality='high'
  g.drawImage(image,...rect)
  return g.getImageData(0,0,width,height).data
}

// Contrast-normalized gradients suppress exposure and skin tint. Do not use
// this displacement to warp a face. A local mismatch reduces confidence.
export function gradients(pixels,w,h){
  const grey=Float32Array.from({length:w*h},(_,i)=>luminance(pixels,i))
  const g=new Float32Array(w*h)
  for(let i=w+1;i<w*(h-1)-1;i++){
    const x=2*(grey[i+1]-grey[i-1])+grey[i-w+1]-grey[i-w-1]+grey[i+w+1]-grey[i+w-1]
    const y=2*(grey[i+w]-grey[i-w])+grey[i+w+1]-grey[i-w+1]+grey[i+w-1]-grey[i-w-1]
    g[i]=Math.min(80,Math.hypot(x,y)/4)
  }
  return g
}

export function patchOffset(a,b,w,h,x,y,r=8,reach=12){
  x=Math.round(x);y=Math.round(y)
  if(x<r+reach||x>=w-r-reach||y<r+reach||y>=h-r-reach)return null
  let best,runner=-1
  const scores=[],n=(r*2+1)**2
  for(let dy=-reach;dy<=reach;dy++)for(let dx=-reach;dx<=reach;dx++){
    let sx=0,sy=0,sxx=0,syy=0,sxy=0
    for(let v=y-r;v<=y+r;v++)for(let u=x-r;u<=x+r;u++){
      const f=a[v*w+u],g=b[(v+dy)*w+u+dx]
      sx+=f;sy+=g;sxx+=f*f;syy+=g*g;sxy+=f*g
    }
    const ca=sxx-sx*sx/n,cb=syy-sy*sy/n
    if(ca<6*n||cb<6*n)continue
    const score=(sxy-sx*sy/n)/Math.sqrt(ca*cb)
    const item={dx,dy,score}
    scores.push(item)
    if(!best||score>best.score)best=item
  }
  if(!best||best.score<.38||Math.max(Math.abs(best.dx),Math.abs(best.dy))===reach)return null
  for(const p of scores)if(Math.hypot(p.dx-best.dx,p.dy-best.dy)>2)runner=Math.max(runner,p.score)
  if(best.score-runner<.035&&best.score<.88)return null
  return best
}

// Translation and one isotropic change in magnification, with tight bounds
// around the editor's crown/chin registration. No pose or facial deformation.
export function alignMatches(matches,w,h,mm){
  const cx=w*.5,cy=h*.5
  const fit=matches.filter((p,i)=>i%3!==1)
  const residual=(p,{scale,dx,dy})=>Math.hypot(
    (p.x+p.dx-cx)*scale+cx+dx-p.x,(p.y+p.dy-cy)*scale+cy+dy-p.y)*mm
  const start={scale:1,dx:0,dy:0}
  if(fit.length<3)return start
  let best=start,low=Infinity
  for(let k=-12;k<=12;k++){
    const scale=1+k*.0025
    const shift=(x,d,c)=>clamp(quantile(fit.map(p=>p[x]-c-(p[x]+p[d]-c)*scale)),-6/mm,6/mm)
    const q={scale,dx:shift('x','dx',cx),dy:shift('y','dy',cy)}
    const cost=fit.reduce((s,p)=>s+Math.min(4,residual(p,q)),0)/fit.length+
      Math.abs(1-scale)*4+.015*mm*Math.hypot(q.dx,q.dy)
    if(cost<low){low=cost;best=q}
  }
  return best
}

export function alignView({reference,control,view,camera,mesh,size,manual}){
  const {width:w,height:h}=size,mm=1000*(camera.top-camera.bottom)/h
  const images=[reference,control],silhouettes=[]
  const marks=images.map(image=>measure(image,true,null,view,s=>silhouettes.push(s)))
  const [target,base]=registeredFrames(images,marks,w,h)
  const origin=[(target[0]-base[0])*w/base[2],(target[1]-base[1])*h/base[3],target[2]*w/base[2],target[3]*h/base[3]]
  const baseline=sample(control,size),first=sample(reference,size,origin)
  const g=gradients(baseline,w,h),ref=gradients(first,w,h),matches=[],uncertain=[]
  if(manual&&(!Array.isArray(manual)||manual.some(p=>!locations.includes(p?.vertex)||
    !(Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<reference.width&&p.y>=0&&p.y<reference.height))||
    new Set(manual.map(p=>p.vertex)).size!==manual.length))throw Error('Invalid or duplicate landmark in '+view)
  for(const vertex of locations){
    if(view==='side'&&[825,938,12074,17468].includes(vertex))continue
    const p=new Vector3().fromArray(mesh.positions,3*vertex).project(camera)
    const x=(p.x+1)*w*.5-.5,y=(1-p.y)*h*.5-.5
    const mark=manual?.find(p=>p.vertex===vertex)
    const offset=manual?mark&&{
      dx:origin[0]+origin[2]*(mark.x+.5)/reference.width-x-.5,
      dy:origin[1]+origin[3]*(mark.y+.5)/reference.height-y-.5,score:1
    }:patchOffset(g,ref,w,h,x,y)
    if(!offset)continue
    if(!manual){
      // A mouth crease or eyelid can match a neighbouring edge. Ambiguous
      // automatic matches do not establish scale or qualify nearby colour.
      // A hand-measured discrepancy always remains in the fit and report.
      const reverse=patchOffset(ref,g,w,h,x+offset.dx,y+offset.dy)
      const cycle=reverse?Math.hypot(reverse.dx+offset.dx,reverse.dy+offset.dy)*mm:null
      const travel=Math.hypot(offset.dx,offset.dy)*mm
      if(travel>9.5||cycle!==null&&cycle>2.5){
        uncertain.push({vertex,x:(x+.5)/w,y:(y+.5)/h,travelMm:travel,cycleMm:cycle})
        continue
      }
    }
    matches.push({vertex,x,y,...offset})
  }
  const correction=alignMatches(matches,w,h,mm)
  const {dx,dy,scale}=correction
  const rect=[(origin[0]-w/2)*scale+w/2+dx,(origin[1]-h/2)*scale+h/2+dy,origin[2]*scale,origin[3]*scale]
  const errors=matches.map((p,i)=>({
    vertex:p.vertex,score:p.score,x:(p.x+.5)/w,y:(p.y+.5)/h,heldOut:i%3===1,
    errorMm:Math.hypot((p.x+p.dx-w/2)*scale+w/2+dx-p.x,(p.y+p.dy-h/2)*scale+h/2+dy-p.y)*mm
  }))
  // Compare both contours on the front, the facial silhouette on the profile.
  // Eye, lip and nose features above check the interior independently.
  const [a,b]=silhouettes,dist=[]
  for(let j=b.top;j<b.end;j++){
    const t=(j-b.top)/(b.end-b.top)
    if(t<.16||t>.96)continue
    const row=Math.floor((j*h*control.width/(b.w*control.height)-rect[1])/rect[3]*a.w*reference.height/reference.width)
    if(row<a.top||row>=a.end||a.left[row]>=a.right[row]||b.left[j]>=b.right[j])continue
    for(const key of view==='side'?['left']:['left','right'])
      dist.push(Math.abs(rect[0]+rect[2]*a[key][row]/a.w-w*b[key][j]/b.w)*mm)
  }
  const feature=errors.map(p=>p.errorMm),held=errors.filter(p=>p.heldOut).map(p=>p.errorMm)
  const span=errors.length?380*(Math.max(...errors.map(p=>p.y))-Math.min(...errors.map(p=>p.y))):0
  const contour=quantile(dist),median=measuredPercentile(feature,.5),validation=measuredPercentile(held,.75)
  const tail=measuredPercentile(feature,.9)
  const accepted=errors.length>=(view==='side'?4:5)&&span>=38&&dist.length>40&&
    median<=2.4&&validation<=3.5&&tail<=5&&contour<=5&&quantile(dist,.9)<=10
  return {
    reference,rect:rect.map((q,i)=>q/(i%2?h:w)),
    info:{marks,correction:{scale,dxMm:dx*mm,dyMm:dy*mm},source:manual?'landmarks':'image gradients',
      matches:errors,uncertain,medianMm:median,heldOutP75Mm:validation,p90Mm:tail,
      contourMedianMm:contour,contourP90Mm:quantile(dist,.9),accepted}
  }
}
export function registeredPhoto({reference,rect},size){
  return sample(reference,size,rect.map((q,i)=>q*(i%2?size.height:size.width)))
}
