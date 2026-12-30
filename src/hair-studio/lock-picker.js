import {N,stride} from './curves.js'
import {project} from './scissors.js'

// The nearest hair varies across a brush, especially at a silhouette. Keep
// the front layer per two screen pixels for the duration of a stroke. Include
// other sections in the depth test even when they can't be edited.
export function hairLayer({points:p,w,h,perspective,tiles},lazy=false){
  const width=Math.ceil(w/2),front=new Float32Array(width*Math.ceil(h/2)).fill(Infinity)
  const segment=new Uint32Array(front.length)
  const slot=(x,y)=>Math.floor(y/2)*width+Math.floor(x/2)
  // A segment pointing into the screen must not occlude its own entry.
  const depth=(x,y,i)=>{
    const index=slot(x,y)
    return segment[index]===i?Infinity:front[index]
  }
  // Most clicks cover a small patch of the model. Rasterize each patch
  // once, growing the covered area as a continuous paint stroke moves.
  const tile=64,cols=Math.ceil(w/tile),rows=Math.ceil(h/tile)
  const ready=new Uint8Array(cols*rows)
  depth.cover=(x0,y0,x1,y1)=>{
    const a=Math.max(0,Math.floor(x0/tile)),b=Math.min(cols,Math.ceil(x1/tile))
    const c=Math.max(0,Math.floor(y0/tile)),d=Math.min(rows,Math.ceil(y1/tile))
    let left=w,top=h,right=0,bottom=0
    for(let j=c;j<d;j++)for(let i=a;i<b;i++){
      const id=i+j*cols
      if(ready[id])continue
      ready[id]=1
      left=Math.min(left,i*tile);right=Math.max(right,(i+1)*tile)
      top=Math.min(top,j*tile);bottom=Math.max(bottom,(j+1)*tile)
    }
    if(left>=right)return
    right=Math.min(w,right);bottom=Math.min(h,bottom)
    const list=tiles?.segments(left,top,right,bottom)
    for(let item=list?0:1,last=list?list.length:p.length/3;item<last;item++){
      const i=3*(list?list[item]:item)
      if(!(i/3%N))continue
      const ax=p[i-3],ay=p[i-2],bx=p[i],by=p[i+1],z0=p[i-1],z1=p[i+2]
      if(ax<left&&bx<left||ay<top&&by<top||ax>=right&&bx>=right||ay>=bottom&&by>=bottom||perspective&&(z0<=0||z1<=0))continue
      const dx=bx-ax,dy=by-ay
      const n=Math.ceil(Math.min(Math.max(w,h),Math.max(1,Math.abs(dx),Math.abs(dy))))
      for(let k=0;k<=n;k++){
        const t=k/n,x=ax+dx*t,y=ay+dy*t
        if(x<left||y<top||x>=right||y>=bottom)continue
        const index=slot(x,y),z=perspective?z0*z1/((1-t)*z1+t*z0):z0+t*(z1-z0)
        if(z<front[index]){front[index]=z;segment[index]=i}
      }
    }
  }
  if(!lazy)depth.cover(0,0,w,h)
  return depth
}

// Take one snapshot per stroke. Exclude opaque Hybrid cards from the body
// depth pass. In Guides, the displayed paths are the guides themselves.
export function projectLocks(stage,studio,w,h){
  const {root,view,styled,base}=studio,wasVisible=root.visible
  let source=studio
  if(view.guides.visible){
    const ids=Uint16Array.from({length:styled.out.length/stride},(_,i)=>i)
    const fixed={project(){}}
    source={root,base,styled,contact:fixed,scalp:fixed,view:{fibers:{ids,out:styled.out}}}
  }
  root.visible=false
  try{
    const projection=project(stage,source,w,h)
    projection.front=hairLayer(projection,true)
    return projection
  }finally{root.visible=wasVisible}
}

// Work in coordinates along and perpendicular to the stroke. The nearest
// point on the fiber is opposite an end of the stroke or inside the strip.
function closest(x,y,dx,dy,length,z0,z1){
  const size=dx*dx+dy*dy
  if(!size)return z1<z0?1:0
  const dot=x*dx+y*dy
  const t=Math.max(0,Math.min(1,-dot/size))
  if(!length||x+t*dx<=0)return t
  const end=Math.max(0,Math.min(1,(length*dx-dot)/size))
  if(x+end*dx>=length)return end
  return dy?Math.max(0,Math.min(1,-y/dy)):t
}

// Return the closest visible follower of each guide, using original guide
// time even after a trim. The depth tests include unselected hair, so
// restricting an edit to a group cannot expose the far side of the head.
export function pickLocks(projection,end,ui={},start=end){
  const {points:p,perspective,depth,fibers:{ids,times},zones,w,h,tiles}=projection
  const {size:radius=52,zone,guideFilter,singleGuide,strength=80,brushDepth=12}=ui
  if(guideFilter?.size===0||!(radius>0&&strength>0&&brushDepth>=0&&Number.isFinite(brushDepth)))return []
  const reach=brushDepth*.001,front=projection.front??hairLayer(projection,true)
  const left=Math.min(start.x,end.x)-radius,right=Math.max(start.x,end.x)+radius
  const top=Math.min(start.y,end.y)-radius,bottom=Math.max(start.y,end.y)+radius
  front.cover(left,top,right,bottom)
  const dx=end.x-start.x,dy=end.y-start.y,length=Math.hypot(dx,dy)
  const cos=length?dx/length:1,sin=length?dy/length:0
  const found=new Map(),list=tiles?.fibers(left,top,right,bottom)
  for(let item=0,last=list?list.length:ids.length;item<last;item++){
    const fiber=list?list[item]:item,id=ids[fiber]
    if((zone&&zones[id]!==zone)||(guideFilter&&!guideFilter.has(id)))continue
    const offset=fiber*N
    for(let j=1;j<N;j++){
      const k=offset+j,i=k*3,ax=p[i-3],ay=p[i-2],bx=p[i],by=p[i+1]
      if(ax<left&&bx<left||ax>right&&bx>right||ay<top&&by<top||ay>bottom&&by>bottom)continue
      const z0=p[i-1],z1=p[i+2]
      if(perspective&&(z0<=0||z1<=0))continue
      const sx=bx-ax,sy=by-ay,x=ax-start.x,y=ay-start.y
      const u=x*cos+y*sin,v=y*cos-x*sin,du=sx*cos+sy*sin,dv=sy*cos-sx*sin
      const t=closest(u,v,du,dv,length,z0,z1)
      // If the closest point is hidden, walk outward until the segment
      // emerges within the brush. Distances increase in each direction.
      const step=1/Math.min(Math.max(w,h),Math.max(1,Math.abs(sx),Math.abs(sy)))
      let f=t,forward=false
      for(;;){
        const along=u+f*du,across=v+f*dv
        const distance2=Math.max(-along,along-length,0)**2+across*across
        const prev=found.get(id)
        if(distance2<radius*radius&&(!prev||distance2<=prev.distance*prev.distance)){
          const px=ax+f*sx,py=ay+f*sy
          const fraction=perspective?f*z0/((1-f)*z1+f*z0):f
          const z=z0+fraction*(z1-z0)
          if(px>=0&&py>=0&&px<w&&py<h&&z<=front(px,py,i)+reach&&z<=depth(px,py)+.0005){
            const distance=Math.sqrt(distance2)
            const weight=Math.round(1000*(1-distance/radius)**.7*strength/100)/1000
            if(weight>0&&(!prev||distance<prev.distance||z<prev.depth)){
              const a=times?.[k-1]??j-1,b=times?.[k]??j
              found.set(id,{id,station:a+fraction*(b-a),weight,fiber,x:px,y:py,depth:z,distance,
                segment:j-1,fraction,screenFraction:f})
            }
            if(f===t)break
          }else if(!forward&&f>0){f=Math.max(0,f-step);continue}
          else if(forward&&f<1){f=Math.min(1,f+step);continue}
        }else if(f===t)break
        if(forward||t===1)break
        forward=true;f=Math.min(1,t+step)
      }
    }
  }
  const hits=[...found.values()].sort((a,b)=>a.distance-b.distance||a.depth-b.depth||a.id-b.id)
  if(singleGuide&&hits.length>1)hits.length=1
  return hits
}

// Every stroke contributes at most one weight per guide. Repeated pointer
// events at the same location cannot darken or strengthen a stroke.
export function lockSweep(projection,start,ui){
  const hits=new Map()
  let last
  if(!projection.front)projection={...projection,front:hairLayer(projection,true)}
  return end=>{
    if(last&&last.x===end.x&&last.y===end.y)return hits
    const from=last??start
    last=end
    for(const hit of pickLocks(projection,end,ui,from)){
      if(ui.singleGuide&&!hits.size)ui={...ui,guideFilter:new Set([hit.id])}
      if(hit.weight>(hits.get(hit.id)?.weight??0))hits.set(hit.id,hit)
    }
    return hits
  }
}
