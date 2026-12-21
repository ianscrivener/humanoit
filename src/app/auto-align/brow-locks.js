// Project a bound root and differentiate the triangle's local surface map.
// A profile can be strongly foreshortened. Reject folds, grazing views and
// the far hemisphere before comparing any directions between photographs.
export function rootProjection(anchor,{root,side},{photo,pixel,mask}){
  if(mask!==1&&mask!==(side>0?2:4))return
  const {j,k,l,u,v}=root
  const [x,y]=pixel(j),[x1,y1]=pixel(k),[x2,y2]=pixel(l)
  const a=1000*(anchor[k]-anchor[j]),b=1000*(anchor[l]-anchor[j])
  const c=1000*(anchor[k+1]-anchor[j+1]),d=1000*(anchor[l+1]-anchor[j+1])
  const det=a*d-b*c
  if(Math.abs(det)<1e-6)return
  const xx=((x1-x)*d-(x2-x)*c)/det,xy=((x2-x)*a-(x1-x)*b)/det
  const yx=((y1-y)*d-(y2-y)*c)/det,yy=((y2-y)*a-(y1-y)*b)/det
  const area=(photo.reverse?1:-1)*(xx*yy-xy*yx)
  const visibility=2*area/(xx*xx+yx*yx+xy*xy+yy*yy)
  if(!(area>2.25&&visibility>.42))return
  const px=x+u*(x1-x)+v*(x2-x),py=y+u*(y1-y)+v*(y2-y)
  const radius=Math.max(2.6,Math.min(8,Math.sqrt(area)*1.04))
  const pad=Math.ceil(radius)+2
  if(px<pad||px>=photo.width-pad||py<pad||py>=photo.height-pad)return
  return {px,py,radius,xx:xx*side,yx:yx*side,xy,yy,visibility,mask}
}

const sat=v=>Math.min(1,Math.max(0,v))
const lum=(data,k)=>.25*data[k]+.6*data[k+1]+.15*data[k+2]
// The tensor is formed AFTER pulling image gradients back to the neutral
// tangent frame. Opposite sides of a strand reinforce one another. A single
// dark boundary has a strong signed gradient and receives less weight.
function texture({data,width,x=0,y=0},p){
  const {radius:r,xx,xy,yx,yy}=p
  const u=p.px-x,v=p.py-y,stride=4*width
  let a=0,b=0,c=0,g=0,h=0,energy=0,weight=0,mean=0
  for(let j=Math.ceil(v-r);j<=v+r;j++)for(let i=Math.ceil(u-r);i<=u+r;i++){
    const w=1-((i-u)**2+(j-v)**2)/(r*r)
    if(w<=0)continue
    const k=4*(j*width+i)
    const du=.5*(lum(data,k+4)-lum(data,k-4)),dv=.5*(lum(data,k+stride)-lum(data,k-stride))
    const dx=du*xx+dv*yx,dy=du*xy+dv*yy
    const tap=w/Math.max(1,Math.hypot(dx,dy))
    a+=tap*dx*dx
    b+=tap*dy*dy
    c+=tap*dx*dy
    g+=w*dx
    h+=w*dy
    mean+=w*lum(data,k)
    energy+=w*Math.hypot(du,dv)
    weight+=w
  }
  const sum=Math.max(.001,a+b)
  const tx=(b-a)/sum,ty=-2*c/sum
  const coherence=Math.hypot(tx,ty)
  const contrast=energy/(mean+28*weight)
  const balance=sat(1-Math.hypot(g,h)/sum)
  const strength=sat((contrast-.014)*18)*sat((balance-.08)*1.8)*p.visibility
  return {tx,ty,strength,coherence,contrast,level:mean/weight}
}

function observe(anchor,c,views){
  let tx=0,ty=0,total=0,confidence=0,mask=0
  const observations=[]
  for(const view of views){
    const p=rootProjection(anchor,c,view)
    if(!p)continue
    const q=texture(view.photo,p)
    if(q.strength*q.coherence<.1)continue
    tx+=q.strength*q.tx
    ty+=q.strength*q.ty
    total+=q.strength
    confidence=1-(1-confidence)*(1-q.strength)
    mask|=view.mask
    observations.push({view,p,q,id:c.root.id})
  }
  if(!mask)return
  const weight=confidence*sat((Math.hypot(tx,ty)/total-.14)*1.35)
  if(weight<.16)return
  let theta=.5*Math.atan2(ty,tx)
  // The photo gives an axis, not a root-to-tip sign. Prefer upward growth
  // near the nose and a descending tangent toward the temple.
  const prior=1.13*Math.exp(-c.t*8)-.3*c.y-.41*sat((c.t-.56)*3)
  if(Math.cos(theta-prior)<0)theta+=Math.PI
  return {c,weight,mask,dx:Math.cos(theta),dy:Math.sin(theta),observations}
}

// Seed from the strongest line first. Group only roots close to its axis
// with the same heading. Parallel neighbouring tufts remain independent.
function cluster(points){
  const bins=new Map()
  for(const p of points.slice().sort((a,b)=>b.weight-a.weight||a.c.root.id-b.c.root.id)){
    const [x,y]=p.c.position,side=p.c.side
    const i=Math.floor(500*x),j=Math.floor(500*y)
    let best=1
    for(let u=i-1;u<=i+1;u++)for(let v=j-1;v<=j+1;v++){
      for(const q of bins.get(u+v*1000)??[]){
        const dot=p.dx*q.dx+p.dy*q.dy
        if(dot<.85||q.c.side!==side)continue
        const a=1000*side*(x-q.c.position[0]),b=1000*(y-q.c.position[1])
        const distance=((a*q.dx+b*q.dy)/1.9)**2+((b*q.dx-a*q.dy)/.47)**2+6*(1-dot)
        if(distance<best){best=distance;p.seed=q}
      }
    }
    if(!p.seed){
      const key=i+j*1000
      if(!bins.has(key))bins.set(key,[])
      bins.get(key).push(p)
    }
  }
}

export function inferLocks(anchor,candidates,views){
  const points=candidates.map(c=>observe(anchor,c,views)).filter(Boolean)
  if(points.length<32)return
  cluster(points)
  const used=[]
  for(const view of views){
    const obs=points.flatMap(p=>p.observations.filter(q=>q.view===view))
    if(!obs.length)continue
    // Relative coverage is estimated within each view and side so a lamp
    // on one temple cannot make the opposite eyebrow artificially dense.
    for(const side of [-1,1]){
      const sideObs=points.filter(p=>p.c.side===side).flatMap(p=>p.observations.filter(q=>q.view===view))
      const levels=sideObs.map(o=>o.q.level).sort((a,b)=>a-b)
      const median=levels[levels.length>>1]
      for(const o of sideObs)o.density=Math.max(-.42,Math.min(.42,1.6*(median-o.q.level)/(median+30)))
    }
    const r=axis=>obs.map(({p})=>p[axis])
    const x=Math.max(0,Math.floor(Math.min(...r('px')))-18),y=Math.max(0,Math.floor(Math.min(...r('py')))-18)
    const width=Math.min(view.photo.width,Math.ceil(Math.max(...r('px')))+19)-x
    const height=Math.min(view.photo.height,Math.ceil(Math.max(...r('py')))+19)-y
    used.push({...view,rect:{x,y,width,height},obs})
  }
  const rows=points.map(p=>{
    const seed=p.seed??p
    const u=.67*p.dx+.33*seed.dx,v=.67*p.dy+.33*seed.dy
    const w=100*p.weight/Math.hypot(u,v)
    const offset=p.observations.reduce((s,o)=>s+o.density*o.q.strength,0)/p.observations.length
    return [p.c.root.id,Math.round(100*(1+offset)),Math.round(u*w),Math.round(v*w),p.mask,seed.c.root.id]
  }).sort((a,b)=>a[0]-b[0])
  return {rows,used,groups:points.filter(p=>!p.seed).length}
}

// Evaluate the proposed locks on real rendered detail, including each
// registered side crop. A correct silhouette can hide the wrong local flow.
export function lockError({obs},image,residuals){
  let error=0,weight=0
  for(const {p,q,id} of obs){
    const draw=texture(image,p),w=q.coherence*q.strength
    const x=draw.tx*draw.strength-q.tx*q.strength,y=draw.ty*draw.strength-q.ty*q.strength
    const coverage=(draw.level-q.level)/(q.level+32)
    if(residuals){
      const r=residuals.get(id)??{delta:0,mass:0}
      r.delta+=w*coverage
      r.mass+=w
      residuals.set(id,r)
    }
    error+=w*(x*x+y*y+6*coverage*coverage)
    weight+=w
  }
  return error/weight
}
