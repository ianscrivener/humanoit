// Detached orthographic camera diagnostic. The only geometric inputs are the
// current review frame and an approved photograph. Neither is rewritten.
import {DoubleSide,Group,Matrix4,Ray,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD} from '../../../src/head/archive.js'
import {follower} from '../../../src/portrait/surface.js'
import {meshOf} from '../../../src/precision/solve/head-parts.js'
import {silhouetteMarks} from '../../../src/wizard/silhouette.js'
import {clamp,gradients,measuredPercentile as percentile,patchOffset,sample} from './alignment.mjs'

// Canonical Creator feature IDs, matching precision/features.js. A side
// photograph observes the apparent profile, not necessarily these vertices.
const eye=3896,wing=11424,corner=6135,base=17148,lip=12071,chin=16958
const profile=new Set([17088,base,12104,lip,chin])
const identity=[0,0,0,1,0,0],limits=[7,9,3,.05,8,8],prior=[3,4,1.7,.025,5,5]
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0)
const median=a=>percentile(a,.5)
const xyz=(p,i)=>new Vector3().fromArray(p,3*i)
const stats=a=>({count:a.length,medianMm:median(a),p75Mm:percentile(a,.75),p90Mm:percentile(a,.9)})
const validSize=({width:w,height:h})=>[w,h].every(n=>Number.isInteger(n)&&n>=48&&n<=2048)

// u points right, v down, w toward the camera. First rotate in the image
// plane, then around the vertical and horizontal axes. Scale is isotropic.
function axes([roll,yaw,tilt]){
  const [x,y,z]=[roll,yaw,tilt].map(v=>v*Math.PI/180)
  const a=Math.cos(x),b=Math.cos(y),c=Math.cos(z),d=Math.sin(x),e=Math.sin(y),f=Math.sin(z)
  return [[b*a,b*d,e],[-c*d+f*e*a,c*a+f*e*d,-f*b]]
}

function space(mesh,camera){
  const {positions,index}=mesh,n=Math.min(HEAD,positions.length/3)
  const {left,right,top,bottom}=camera,W=1000*(right-left),H=1000*(top-bottom)
  const pivot=n>base?xyz(positions,base):xyz(positions,0)
  const axis=(x,y,z)=>new Vector3(x,y,z).applyQuaternion(camera.quaternion)
  const frame=[axis(1,0,0),axis(0,-1,0),axis(0,0,1)]
  const local=p=>frame.map(v=>1000*v.dot(p.clone().sub(pivot)))
  const [u,v,w]=local(camera.position)
  const X=-left*1000-u,Y=top*1000-v
  const points=new Float64Array(n*3),seen=new Set(),edges=[]
  for(let i=0;i<n;i++)points.set(local(xyz(positions,i)),3*i)
  for(let j=0;j<index.length;j+=3){
    if(Math.max(index[j],index[j+1],index[j+2])>=n)continue
    for(let i=0;i<3;i++){
      const a=index[j+i],b=index[j+(i+1)%3],key=Math.min(a,b)*n+Math.max(a,b)
      if(!seen.has(key)){seen.add(key);edges.push(3*a,3*b)}
    }
  }
  function project(q,p){
    const [r,d]=axes(q)
    return [X+q[4]+q[3]*dot(p,r),Y+q[5]+q[3]*dot(p,d)]
  }
  function adjusted(q){
    const [r,d]=axes(q).map(row=>row.reduce((p,k,i)=>p.addScaledVector(frame[i],k),new Vector3()))
    const up=d.negate(),back=new Vector3().crossVectors(r,up)
    const result=camera.clone(false)
    result.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(r,up,back))
    result.position.copy(pivot).addScaledVector(back,w*.001)
      .addScaledVector(r,(u-q[4])*.001/q[3]).addScaledVector(up,(q[5]-v)*.001/q[3])
    for(const key of ['left','right','top','bottom'])result[key]=camera[key]/q[3]
    result.updateProjectionMatrix()
    result.updateMatrixWorld()
    return result
  }
  return {W,H,X,Y,n,local,points,edges:Uint32Array.from(edges),project,adjusted,
    vertex:i=>points.subarray(i*3,i*3+3)}
}

// Exact row/edge intersections. Recompute the envelope after every rotation
// so that new triangles can form the contour. This avoids sliding a fixed
// silhouette or a projected midline vertex over the source photograph.
function envelope({points,edges,X,Y,H}){
  const screen=new Float64Array(points.length),rows=Math.ceil(H)
  return q=>{
    const [r,d]=axes(q),s=q[3],x=X+q[4],y=Y+q[5]
    const l=new Float64Array(rows).fill(Infinity),h=new Float64Array(rows).fill(-Infinity)
    for(let j=0;j<points.length;j+=3){
      const a=points[j],b=points[j+1],c=points[j+2]
      screen[j]=x+s*(a*r[0]+b*r[1]+c*r[2])
      screen[j+1]=y+s*(a*d[0]+b*d[1]+c*d[2])
    }
    for(let i=0;i<edges.length;i+=2){
      const a=edges[i],b=edges[i+1],p=screen[a+1],t=screen[b+1]
      const start=Math.max(0,Math.ceil(Math.min(p,t))),end=Math.min(rows-1,Math.floor(Math.max(p,t)))
      if(start>end||p===t)continue
      const m=(screen[b]-screen[a])/(t-p)
      for(let j=start;j<=end;j++){
        const u=screen[a]+(j-p)*m
        if(u<l[j])l[j]=u
        if(u>h[j])h[j]=u
      }
    }
    return [l,h]
  }
}

function observations(reference,rect,view,s){
  const scale=Math.min(1,1536/Math.max(reference.width,reference.height))
  const width=Math.round(scale*reference.width),height=Math.round(scale*reference.height)
  const data=reference.data??sample(reference,{width,height})
  const size=reference.data?reference:{width,height}
  let scan
  silhouetteMarks({width:size.width,height:size.height,data},true,null,view,v=>{scan=v})
  const [ox,oy,sx,sy]=rect
  const top=(oy+sy*scan.top/size.height)*s.H,span=(scan.end-scan.top)*sy*s.H/size.height
  // Use the relative locations of eye, lower lip and chin on this head.
  // Hold whole chin and upper forehead bands out, including neighbouring rows.
  const level=(id,t)=>s.n===HEAD?s.project(identity,s.vertex(id))[1]:top+t*span
  const upper=level(eye,.44),lower=level(lip,.76),bottom=level(chin,.88)
  // In front view a neck hides the chin silhouette. Reserve the jaw above
  // the taper instead of interpreting neck or shoulders as chin features.
  const split=Math.min(view==='side'?lower+3:lower-16,top+span-20)
  const rows=[]
  for(let y=0;y<s.H;y++){
    const j=Math.floor((y/s.H-oy)*size.height/sy)
    if(j<=scan.top||j>=scan.end-1)continue
    const zone=y>=upper-3&&y<=split?'train':
      y>=split+5&&y<=bottom+8?'chin':
      y>=upper-55&&y<=upper-30?'forehead':null
    if(!zone)continue
    for(const side of view==='side'?[0]:[0,1]){
      const boundary=side?scan.right:scan.left
      const at=i=>(ox+sx*boundary[i]/scan.w)*s.W
      const x=median([at(j-1),at(j),at(j+1)])
      if(!(x>0&&x<s.W))continue
      const slope=(at(j+1)-at(j-1))*size.height/(2*sy*s.H)
      rows.push({x,y,side,zone,weight:1/Math.hypot(1,slope)})
    }
  }
  return rows
}

function solve(A,b){
  for(let i=0;i<b.length;i++){
    let k=i
    for(let j=i+1;j<b.length;j++)if(Math.abs(A[j][i])>Math.abs(A[k][i]))k=j
    ;[A[i],A[k]]=[A[k],A[i]]
    ;[b[i],b[k]]=[b[k],b[i]]
    const d=A[i][i]
    if(Math.abs(d)<1e-12)return b.map(()=>0)
    A[i]=A[i].map(x=>x/d);b[i]/=d
    for(let j=0;j<b.length;j++)if(i!==j){
      const a=A[j][i]
      for(let t=0;t<b.length;t++)A[j][t]-=a*A[i][t]
      b[j]-=a*b[i]
    }
  }
  return b
}

// Damped least squares on a bounded camera. The smooth robust loss limits
// hair, eyelashes and unmodelled detail. No validation sample enters the fit.
function optimize(r,view,signal){
  const free=view==='side'?[0,1,3,4,5]:[0,1,2,3,4,5]
  const step=[.06,.09,.06,.0005,.025,.025]
  let q=identity.slice(),b=r(q),loss=dot(b,b),lambda=.01
  for(let i=0;i<18;i++){
    signal?.throwIfAborted()
    const cols=free.map(j=>{
      const lo=q.slice(),hi=q.slice()
      lo[j]-=step[j];hi[j]+=step[j]
      const a=r(lo),c=r(hi)
      return a.map((v,k)=>(c[k]-v)/(2*step[j]))
    })
    const A=cols.map((a,j)=>cols.map((c,k)=>dot(a,c)*(j===k?1+lambda:1)))
    const inc=solve(A,cols.map(a=>-dot(a,b))),next=q.slice()
    free.forEach((j,k)=>next[j]=identity[j]+clamp(q[j]+inc[k]-identity[j],-limits[j],limits[j]))
    const check=r(next),cost=dot(check,check)
    if(cost>=loss){lambda*=6;if(lambda>40)break;continue}
    q=next;b=check;lambda=Math.max(.00002,lambda*.3)
    if(loss-cost<.000005)break
    loss=cost
  }
  return q
}

// Include the detached globes. The back of the eye socket cannot become
// evidence just because the welded skin mesh has an opening.
function surfaces({mesh,body,frame}){
  const trees=[new MeshBVH(meshOf(mesh.positions,mesh.index),{indirect:true})]
  const head=frame?.head
  if(body?.anchor&&head?.anchor&&head.layout?.eyeLeft&&head.layout?.eyeRight){
    const group=new Group()
    follower(body.anchor,group)(frame.positions,head.anchor)
    for(const key of ['eyeLeft','eyeRight']){
      const p=new Float32Array(head[key].length)
      for(let i=0;i<p.length;i+=3)xyz(head[key],i/3).applyMatrix4(group.matrix).toArray(p,i)
      trees.push(new MeshBVH(meshOf(p,head.layout[key]),{indirect:true}))
    }
  }
  return trees
}

function firstHit(trees,camera,{W,H}){
  const ray=new Ray(new Vector3(),camera.getWorldDirection(new Vector3()))
  return (x,y)=>{
    ray.origin.set(2*x/W-1,1-2*y/H,-1).unproject(camera)
    let at=null
    for(let i=0;i<trees.length;i++){
      const hit=trees[i].raycastFirst(ray,DoubleSide,0,camera.far-camera.near)
      if(hit&&(!at||hit.distance<at.distance))at={point:hit.point,distance:hit.distance,eye:i>0}
    }
    return at
  }
}

function aperture(hit,x,y){
  let end
  for(let j=y-6;j<=y+6;j+=.3){
    let run=0
    for(let i=x-10;i<=x+5;i+=.3){
      run=hit(i,j)?.eye?run+1:0
      if(run>=3&&(!end||i>end[0]))end=[i,j]
    }
  }
  return end
}

// This observable folds behind the wing. A possible groove match is
// diagnostic only. Never replace a manual wing pin with a different point.
function groove(hit,x,y,scale){
  const d=[]
  for(let i=0;i<=80;i++)d.push(hit(x+i*.25*scale,y)?.distance)
  let best=.35,location
  for(let i=5;i<d.length-5;i++){
    const score=(d[i]-(d[i-5]+d[i+5])*.5)*1000
    if(score>best){best=score;location=x+i*.25*scale}
  }
  return location
}

function examine(marks,view,s,trees,camera,q,rows,split){
  const hit=firstHit(trees,camera,s),scale=q[3]
  return marks.map(m=>{
    const [x,y]=s.project(q,s.vertex(m.vertex))
    const p=hit(x,y),point=xyz(m.positions,m.vertex)
    const hidden=p?Math.max(0,1000*point.sub(p.point).dot(camera.getWorldDirection(new Vector3()))):null
    const covered=hidden===null||hidden>.25||p.eye
    const vertexMm=Math.hypot(x-m.tx,y-m.ty)/scale
    const out={vertex:m.vertex,x:x/s.W,y:y/s.H,score:m.score??1,heldOut:m.heldOut,
      targetX:m.tx/s.W,targetY:m.ty/s.H,vertexMm,hiddenMm:hidden,occluded:covered,
      role:covered?'occluded':'point',errorMm:vertexMm}
    if(m.gradient)return out
    if(view==='side'&&profile.has(m.vertex)){
      let gap=Infinity
      for(let j=Math.max(0,Math.floor(m.ty)-10);j<=Math.min(rows[0].length-1,m.ty+10);j++)
        gap=Math.min(gap,Math.hypot(m.tx-rows[0][j],m.ty-j)/scale)
      // A row in the trained span cannot be counted as independent
      // landmark validation just because it also has a manual label.
      if(Number.isFinite(gap))Object.assign(out,{role:'contour',contourMm:gap,errorMm:gap,
        heldOut:m.ty>split+5})
    }else if(view==='side'&&m.vertex===eye&&trees.length>1){
      const edge=aperture(hit,x,y)
      if(edge){
        const gap=Math.hypot(m.tx-edge[0],m.ty-edge[1])/scale
        Object.assign(out,{role:'aperture',apertureMm:gap,errorMm:gap})
      }
    }else if(view==='side'&&m.vertex===wing){
      const rear=groove(hit,x,y,scale)
      if(rear!==undefined)out.grooveHorizontalMm=Math.abs(m.tx-rear)/scale
      // Keep the role fixed between the two evaluations. A large raw error
      // by itself is never permission to remove a manual measurement.
      m.ambiguous??=m.tx>x+3*scale&&out.grooveHorizontalMm<=3&&Math.abs(m.ty-y)<4*scale
      if(m.ambiguous)out.role='ambiguous wing'
    }else if(m.vertex===corner&&covered&&p&&!p.eye&&hidden<=1.5){
      out.role='near rim'
    }
    if(q===identity&&!m.heldOut&&p&&!p.eye&&(!covered||out.role==='near rim'))m.point=s.local(p.point)
    return out
  })
}

function measure(edges,rows,scale){
  const errors={train:[],chin:[],forehead:[]}
  for(const {side,x,y,zone} of rows){
    const distance=Math.abs(edges[side][y]-x)/scale
    errors[zone].push(Math.min(100,distance))
  }
  const all=[...errors.train,...errors.chin,...errors.forehead]
  return {training:stats(errors.train),chin:stats(errors.chin),forehead:stats(errors.forehead),all:stats(all)}
}

function riskMap(size,s,rows,edges,matches,scale,uncertain){
  const {width:w,height:h}=size,risk=new Uint8Array(w*h)
  function disc(x,y,r){
    const radius=r*h/s.H*scale
    for(let j=Math.max(0,Math.floor(y-radius));j<=Math.min(h-1,y+radius);j++){
      const span=Math.sqrt(Math.max(0,radius**2-(j-y)**2))
      const lo=clamp(Math.floor(x-span),0,w),hi=clamp(Math.ceil(x+span),0,w)
      risk.fill(1,j*w+lo,j*w+hi)
    }
  }
  for(const p of matches){
    if(!p.occluded&&p.role==='point'&&p.errorMm<=1.5)continue
    const r=clamp(4+Math.max(p.errorMm,p.vertexMm??0),6,16)
    disc(p.x*w,p.y*h,r)
    if(p.targetX!==undefined)disc(p.targetX*w,p.targetY*h,r)
  }
  for(const p of uncertain)disc(p.x*w,p.y*h,12)
  for(const {x,y,side} of rows){
    const predicted=edges[side][y]
    if(Math.abs(predicted-x)<=1.5*scale)continue
    disc(x*w/s.W,y*h/s.H,4)
    if(Number.isFinite(predicted))disc(predicted*w/s.W,y*h/s.H,5)
  }
  return risk
}

function evidence(matches){
  const usable=matches.filter(m=>!['occluded','ambiguous wing'].includes(m.role))
  const held=usable.filter(m=>m.heldOut)
  return {...stats(usable.map(m=>m.errorMm)),heldOut:stats(held.map(m=>m.errorMm)),
    matches,span:usable.length?Math.max(...usable.map(m=>m.y))-Math.min(...usable.map(m=>m.y)):0}
}

// Without user marks, check independent high-contrast *interior* patches.
// They never influence the camera solve and never certify a contour as skin.
function checkPatches({alignment,mesh,control,reference},s,edges){
  const {info,rect}=alignment
  if(!control||!info.matches.length)return []
  const w=384,h=432,size={width:w,height:h}
  const pixels=(image,box)=>image.data&&image.width===w&&image.height===h&&!box?image.data:sample(image,size,box)
  const a=gradients(pixels(control),w,h)
  const box=rect.some((v,i)=>v!==(i<2?0:1))?rect.map((v,i)=>v*(i%2?h:w)):undefined
  const b=gradients(pixels(reference,box),w,h)
  const result=[]
  for(const {vertex} of info.matches){
    if(!(Number.isInteger(vertex)&&vertex>=0&&vertex<s.n))continue
    const [u,v]=s.project(identity,s.vertex(vertex)),row=Math.round(v)
    if(!(u-edges[0][row]>9&&edges[1][row]-u>9))continue
    const x=u*w/s.W-.5,y=v*h/s.H-.5
    const forward=patchOffset(a,b,w,h,x,y)
    if(!forward||forward.score<.55)continue
    const {dx,dy,score}=forward,back=patchOffset(b,a,w,h,x+dx,y+dy)
    const distance=(i,j)=>Math.hypot(i*s.W/w,j*s.H/h)
    if(!back||back.score<.55||distance(dx,dy)>9||distance(dx+back.dx,dy+back.dy)>2)continue
    result.push({vertex,positions:mesh.positions,heldOut:true,gradient:true,score,tx:u+dx*s.W/w,ty:v+dy*s.H/h})
  }
  return result
}

function manualMarks(manual,mesh,rect,reference,view,s){
  const seen=new Set()
  return (manual??[]).map(({vertex,x,y},i)=>{
    if(seen.has(vertex)||!Number.isInteger(vertex)||vertex<0||vertex>=s.n||
      ![x,y].every(Number.isFinite)||x<0||x>=reference.width||y<0||y>=reference.height)
      throw Error('Invalid camera landmark')
    seen.add(vertex)
    return {vertex,positions:mesh.positions,heldOut:view==='side'?vertex!==corner:i%3===1,
      tx:s.W*(rect[0]+rect[2]*(x+.5)/reference.width),
      ty:s.H*(rect[1]+rect[3]*(y+.5)/reference.height)}
  })
}

export function fitCamera(options){
  const {mesh,camera,reference,alignment,size,manual,signal}=options
  const view=options.view==='left'?'side':options.view
  signal?.throwIfAborted()
  const {info,rect}=alignment
  if(!['front','side'].includes(view)||!camera?.isOrthographicCamera||camera.zoom!==1||camera.view?.enabled||
    !validSize(size)||!Array.isArray(rect)||rect.length!==4||!rect.every(Number.isFinite)||
    rect[2]<=0||rect[3]<=0||!mesh?.positions?.length||!mesh.index?.length)
    throw Error('Expected a measured, orthographic head view')
  const original=camera.clone(false)
  original.updateProjectionMatrix()
  original.updateMatrixWorld()
  const s=space(mesh,original)
  if(!(s.H>=100&&s.H<=1000&&s.W>0&&s.W<=1000))throw Error('Invalid portrait camera bounds')
  const marks=manualMarks(manual,mesh,rect,reference,view,s)
  const fallback=reason=>{
    // A failed optional measurement must not invalidate a separately
    // validated native control. Its existing confidence gate still runs.
    const risk=new Uint8Array(size.width*size.height)
    if(!info.accepted)risk.fill(1)
    return {camera,alignment,risk,report:{accepted:false,reason,riskPixels:info.accepted?0:risk.length}}
  }
  let rows
  try{rows=observations(reference,rect,view,s)}
  catch(error){return fallback(error.message)}
  const training=rows.filter(row=>row.zone==='train')
  if(training.length<35||rows.filter(row=>row.zone==='chin').length<12)
    return fallback('Insufficient independent head contour coverage')
  const project=envelope(s),initial=project(identity)
  const split=training.at(-1).y
  if(!manual)marks.push(...checkPatches(options,s,initial))
  const trees=marks.length?surfaces(options):[]
  const before=measure(initial,rows,1)
  before.landmarks=evidence(examine(marks,view,s,trees,original,identity,initial,split))
  const pins=marks.filter(m=>m.point)
  const loss=q=>{
    const edges=project(q),values=[]
    function add(v,weight){
      const u=clamp(v,-40,40)
      values.push(u*Math.sqrt(2*weight/(1+Math.hypot(1,u/2))))
    }
    for(const {side,x,y,weight} of training)add((edges[side][y]-x)*weight,12/training.length)
    for(const m of pins){
      const [x,y]=s.project(q,m.point)
      add(x-m.tx,1);add(y-m.ty,1)
    }
    for(let i=0;i<q.length;i++)values.push(.55*(q[i]-identity[i])/prior[i])
    return values
  }
  const q=optimize(loss,view,signal),candidate=s.adjusted(q),final=project(q)
  const after=measure(final,rows,q[3])
  after.landmarks=evidence(examine(marks,view,s,trees,candidate,q,final,split))
  const reasons=[]
  if(after.training.medianMm>=before.training.medianMm-.05&&
    after.training.p75Mm>=before.training.p75Mm-.1)reasons.push('No measurable improvement')
  if(after.training.medianMm>3||after.training.p90Mm>7)reasons.push('Weak contour fit')
  if(after.chin.p75Mm>3.5||after.chin.p75Mm>before.chin.p75Mm+.35||
    after.chin.p90Mm>5)reasons.push('Held-out chin failed')
  if(after.forehead.count>=10&&after.forehead.p75Mm>before.forehead.p75Mm+.75)
    reasons.push('Held-out upper contour regressed')
  const priorHeld=before.landmarks.heldOut,held=after.landmarks.heldOut
  if(priorHeld.count>=2&&(held.count<priorHeld.count||held.p75Mm>priorHeld.p75Mm+.5))
    reasons.push('Held-out landmarks regressed')
  if(held.count>=2&&held.p75Mm>5)reasons.push('Weak landmark fit')
  if(signal)signal.throwIfAborted()
  const accepted=!reasons.length
  const result=accepted?after:before
  const matches=result.landmarks.matches
  const missing=info.matches.filter(m=>!matches.some(t=>m.vertex===t.vertex))
  const uncertain=[...(info.uncertain??[]),...missing].map(m=>{
    if(!accepted||!Number.isInteger(m.vertex)||m.vertex<0||m.vertex>=s.n)return m
    const [x,y]=s.project(q,s.vertex(m.vertex))
    return {...m,x:x/s.W,y:y/s.H}
  })
  const risk=riskMap(size,s,rows,accepted?final:initial,matches,accepted?q[3]:1,uncertain)
  const report={accepted,reason:reasons.join('. '),before,after,
    proposal:{rollDeg:q[0],yawDeg:q[1],tiltDeg:q[2],scale:q[3],dxMm:q[4],dyMm:q[5]},
    riskPixels:risk.reduce((a,v)=>a+v,0)}
  if(!accepted)return {camera,alignment,report,risk}

  // Camera validation and pigment-transfer approval are independent. A
  // silhouette-only correction cannot certify correspondence inside the face.
  const lm=after.landmarks
  const aligned=lm.matches.some(m=>m.heldOut&&['point','aperture'].includes(m.role))&&
    lm.count>=(view==='side'?4:5)&&lm.span*s.H/q[3]>=38&&
    lm.heldOut.count>=2&&lm.medianMm<=2.4&&lm.heldOut.p75Mm<=3.5&&lm.p90Mm<=5&&
    after.all.medianMm<=5&&after.all.p90Mm<=10
  const revised={...info,matches,uncertain,accepted:aligned,source:manual?'landmarks and contour':marks.length?'image gradients and contour':'contour only',
    medianMm:lm.medianMm,heldOutP75Mm:lm.heldOut.p75Mm,p90Mm:lm.p90Mm,
    contourMedianMm:after.all.medianMm,contourP90Mm:after.all.p90Mm}
  return {camera:candidate,alignment:{...alignment,info:revised},report,risk}
}
