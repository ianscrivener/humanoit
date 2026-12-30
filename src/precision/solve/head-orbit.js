// Orthographic millimetre grid in the fixed registration frame. No materials,
// camera fitting, mesh edits or re-registration between candidates.
import {BufferAttribute,BufferGeometry,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD} from '../../head/archive.js'
import {point} from './surface.js'

const size=320
const views=Array.from({length:36},(_,i)=>[i*10,0])
for(const tilt of [40,-40])for(const yaw of [0,120,240])views.push([yaw,tilt])
const round=n=>Math.round(n*1000)/1000
const floorY=-140
const levels=[65,30,0,-30,-60,-90]

function model(data,positions){
  const n=Math.min(HEAD,positions.length/3),p=new Float32Array(3*n),t=[]
  for(let i=0;i<n;i++)point(positions,i).toArray(p,3*i)
  for(let i=0;i<data.triangles.length;i+=3){
    const a=data.triangles[i],b=data.triangles[i+1],c=data.triangles[i+2]
    if(Math.max(a,b,c)<n)t.push(a,b,c)
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(p,3))
  g.setIndex(t)
  return new MeshBVH(g)
}

// Intersect triangle edges with horizontal planes, retaining external spans
// only. The same anatomical heights are used even when a feature moves.
function sections({geometry:g}){
  const p=g.attributes.position.array,t=g.index.array
  const rows=levels.map(y=>({y,minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity}))
  for(let i=0;i<t.length;i+=3){
    for(let j=0;j<3;j++){
      const a=t[i+j]*3,b=t[i+(j+1)%3]*3
      for(const row of rows){
        if((p[a+1]>row.y)===(p[b+1]>row.y))continue
        const k=(row.y-p[a+1])/(p[b+1]-p[a+1])
        const x=p[a]+k*(p[b]-p[a]),z=p[a+2]+k*(p[b+2]-p[a+2])
        row.minX=Math.min(row.minX,x);row.maxX=Math.max(row.maxX,x)
        row.minZ=Math.min(row.minZ,z);row.maxZ=Math.max(row.maxZ,z)
      }
    }
  }
  return rows
}

// Orbit reviews use the fixed 1 mm frame below. Close-up checks pass their
// own size, pixel pitch and centre. ids also records the visible triangle.
const orbit={size,mm:1,center:[0,-5,-45],floorY,drop:10}
export function camera(yaw,tilt,options={}){
  const {size,mm,center:[ox,oy,oz],floorY,drop,ids}={...orbit,...options}
  const a=yaw*Math.PI/180,b=tilt*Math.PI/180
  const s=Math.sin(a),c=Math.cos(a),u=Math.sin(b),v=Math.cos(b),mid=(size-1)/2
  // Looking down projects the nape and the neck cut toward the bottom
  // edge. Leave another 10 mm there, fixed across all compared surfaces.
  const cy=mid-(tilt>0?drop:0)/mm
  return {s,c,u,v,cy,mid,size,mm,ox,oy,oz,floorY,ids,world(x,y,d){
    const h=(cy-y)*mm,w=(x-mid)*mm,r=d*v-h*u
    return new Vector3(w*c+r*s+ox,h*v+d*u+oy,r*c-w*s+oz)
  },project(x,y,z){
    x-=ox;y-=oy;z-=oz
    const r=x*s+z*c
    return [mid+(x*c-z*s)/mm,cy-(y*v-r*u)/mm,r*v+y*u]
  }}
}

// Double-sided depth raster. Clip the neck in world space even on tilted
// views, so an oblique cut cannot masquerade as a chin or a shoulder.
export function render({geometry:g},q,{s,c,u,v,cy,mid,size,mm,ox,oy,oz,floorY,ids},budget){
  const p=g.attributes.position.array,t=g.index.array
  const depth=new Float32Array(size*size).fill(-Infinity)
  const faces=ids?new Int32Array(size*size).fill(-1):null
  let clipped=false
  for(let i=0;i<p.length;i+=3){
    const x=p[i]-ox,y=p[i+1]-oy,z=p[i+2]-oz,r=x*s+z*c
    q[i]=mid+(x*c-z*s)/mm
    q[i+1]=cy-(y*v-r*u)/mm
    q[i+2]=r*v+y*u
  }
  for(let i=0;i<t.length;i+=3){
    const a=t[i]*3,b=t[i+1]*3,d=t[i+2]*3
    if(Math.max(p[a+1],p[b+1],p[d+1])<floorY)continue
    const x=q[a],y=q[a+1],z=q[a+2]
    const ax=q[b]-x,ay=q[b+1]-y,bx=q[d]-x,by=q[d+1]-y
    const det=ax*by-ay*bx
    if(Math.abs(det)<1e-9)continue
    const l=Math.ceil(Math.min(x,q[b],q[d])),r=Math.floor(Math.max(x,q[b],q[d]))
    const top=Math.ceil(Math.min(y,q[b+1],q[d+1])),bottom=Math.floor(Math.max(y,q[b+1],q[d+1]))
    if(l<0||top<0||r>=size||bottom>=size)clipped=true
    const x0=Math.max(0,l),x1=Math.min(size-1,r),y0=Math.max(0,top),y1=Math.min(size-1,bottom)
    if(x0>x1||y0>y1)continue
    if(budget){
      budget.left-=(x1-x0+1)*(y1-y0+1)
      if(budget.left<0)throw Error('Excessive projection overlap')
    }
    for(let j=y0;j<=y1;j++)for(let k=x0;k<=x1;k++){
      const f=((k-x)*by-(j-y)*bx)/det,h=((j-y)*ax-(k-x)*ay)/det
      if(f< -1e-7||h< -1e-7||f+h>1.0000001)continue
      const distance=z+f*(q[b+2]-z)+h*(q[d+2]-z),id=j*size+k
      if(distance>depth[id]&&(cy-j)*mm*v+distance*u+oy>=floorY){
        depth[id]=distance
        if(faces)faces[id]=i/3
      }
    }
  }
  return {depth,clipped,...(faces&&{faces})}
}

function zone({x,y,z}){
  if(y>48)return 'Crown'
  if(z< -95)return 'Back'
  if(Math.abs(x)>62&&y> -84&&y< -5&&z< -34)return x<0?'Ear -X':'Ear +X'
  if(y< -85)return z>5?'Chin':'Nape'
  if(z<0)return 'Sides'
  return y>0?'Forehead':'Face'
}

// Sample visible surface points in both directions. Use the closest triangle
// on the other mesh, independent of the depth residual on the camera ray.
function sample(depth,cam,target,groups){
  const hit={}
  for(let y=2;y<size;y+=5)for(let x=2;x<size;x+=5){
    const d=depth[y*size+x]
    if(!Number.isFinite(d))continue
    const p=cam.world(x,y,d)
    if(!target.closestPointToPoint(p,hit))continue
    const name=zone(p)
    for(const key of [name,'All'])(groups[key]??=[]).push(hit.distance)
  }
}
function stats(groups){
  return Object.fromEntries(Object.entries(groups).map(([key,a])=>{
    a.sort((a,b)=>a-b)
    return [key,{n:a.length,meanMm:round(a.reduce((s,x)=>s+x,0)/a.length),p90Mm:round(a[Math.floor(.9*a.length)])}]
  }))
}

// Distance to the nearest silhouette pixel. A same-row comparison can
// magnify a small shift arbitrarily near a tangent. First find horizontal
// distances, then search only rows that can improve the current minimum.
function outline(depth){
  const ids=[],dx=new Uint16Array(depth.length)
  for(let y=0;y<size;y++){
    let gap=2*size
    for(let x=0;x<size;x++){
      const i=y*size+x
      if(Number.isFinite(depth[i])&&(!x||x===size-1||!Number.isFinite(depth[i-1])||
        !Number.isFinite(depth[i+1])||!Number.isFinite(depth[i-size])||!Number.isFinite(depth[i+size]))){
        ids.push(i)
        gap=0
      }
      dx[i]=gap++
    }
    gap=2*size
    for(let x=size-1;x>=0;x--){
      const i=y*size+x
      gap=Math.min(gap,dx[i])
      dx[i]=gap++
    }
  }
  return {ids,depth,distance(i){
    let best=dx[i]**2
    for(let j=1;j<size&&j*j<best;j++){
      for(const k of [i-size*j,i+size*j])if(k>=0&&k<dx.length)best=Math.min(best,j*j+dx[k]**2)
    }
    return Math.sqrt(best)
  }}
}

// Mean curvature of the depth graph in inverse millimetres. The 3x3
// stencil must stay on one visible patch. Avoid comparing across occlusions.
function curvature(d,i){
  const a=d[i-1],b=d[i+1],c=d[i-size],e=d[i+size],z=d[i]
  const tl=d[i-size-1],tr=d[i-size+1],bl=d[i+size-1],br=d[i+size+1]
  if(!(Math.max(Math.abs(a-z),Math.abs(b-z),Math.abs(c-z),Math.abs(e-z),
    Math.abs(tl-z),Math.abs(tr-z),Math.abs(bl-z),Math.abs(br-z))<5))return NaN
  const x=(b-a)/2,y=(e-c)/2,xx=a+b-2*z,yy=c+e-2*z,xy=(tl+br-tr-bl)/4
  return ((1+y*y)*xx-2*x*y*xy+(1+x*x)*yy)/(2*(1+x*x+y*y)**1.5)
}

function compare(scan,model,yaw,tilt,pixels){
  const a=scan.depth,b=model.depth
  let curvatureSum=0,patches=0
  let union=0,common=0,sum=0,angle=0,normals=0,peak=null,edge=0,matched=0,missing=0,extra=0
  for(let i=0;i<a.length;i++){
    const ref=Number.isFinite(a[i]),fit=Number.isFinite(b[i])
    if(!ref&&!fit)continue
    union++
    if(!fit)missing++
    if(!ref)extra++
    let delta=fit?8:-8
    if(ref&&fit){
      common++
      delta=b[i]-a[i]
      sum+=Math.abs(delta)
      if(i%size&&i%size!==size-1){
        const x=a[i+1]-a[i-1],y=a[i+size]-a[i-size],u=b[i+1]-b[i-1],v=b[i+size]-b[i-size]
        // Central differences describe the visible surface normal. Omit
        // discontinuities and silhouette edges where the stencil crosses air.
        if(Math.max(Math.abs(x),Math.abs(y),Math.abs(u),Math.abs(v))<10){
          angle+=Math.acos(Math.max(-1,Math.min(1,(4+x*u+y*v)/(Math.hypot(2,x,y)*Math.hypot(2,u,v)))))
          normals++
          const change=Math.abs(curvature(a,i)-curvature(b,i))
          if(Number.isFinite(change)){curvatureSum+=change;patches++}
        }
      }
    }
    if(pixels){
      const t=Math.min(1,Math.abs(delta)/8)
      pixels[4*i]=delta>0?50+205*t:50
      pixels[4*i+1]=185-110*t
      pixels[4*i+2]=delta<0?120+135*t:120-50*t
      pixels[4*i+3]=255
    }
  }
  const ref=outline(a),fit=outline(b)
  if(ref.ids.length&&fit.ids.length){
    for(const [source,target,sign] of [[fit,ref,1],[ref,fit,-1]]){
      for(const i of source.ids){
        const distance=target.distance(i)
        const mm=distance*(Number.isFinite(target.depth[i])?-sign:sign)
        if(!peak||distance>Math.abs(peak.mm))peak={x:i%size,y:Math.floor(i/size),mm}
        edge+=distance;matched++
      }
    }
    peak.mm=round(peak.mm)
  }
  return {yaw,tilt,clipped:scan.clipped||model.clipped,iou:union?Math.round(1e6*common/union)/1e6:null,
    common,depthMm:common?round(sum/common):null,normalDeg:normals?round(angle*180/Math.PI/normals):null,
    patches,curvaturePerMm:patches?Math.round(1e6*curvatureSum/patches)/1e6:null,
    normals,edgeMm:matched?round(edge/matched):null,missing,extra,peak}
}

function summarize(rows){
  const valid=rows.filter(r=>!r.clipped&&r.common&&r.edgeMm!=null)
  function mean(key){
    const values=valid.map(r=>r[key]).filter(Number.isFinite)
    return values.length?Math.round(1e6*values.reduce((sum,v)=>sum+v,0)/values.length)/1e6:null
  }
  return {measured:valid.length,iou:mean('iou'),depthMm:mean('depthMm'),edgeMm:mean('edgeMm'),
    normalDeg:mean('normalDeg'),curvaturePerMm:mean('curvaturePerMm'),
    worst:valid.sort((a,b)=>b.edgeMm-a.edgeMm||a.iou-b.iou)[0]??null}
}

export function headOrbit(data,scan,positions,baseline,say=()=>{}){
  const fitted=model(data,positions),original=baseline&&model(data,baseline)
  const meshes=original?[original,fitted]:[fitted]
  const rows=meshes.map(()=>[]),groups=meshes.map(()=>({toScan:{},fromScan:{}}))
  const q=new Float32Array(Math.max(...[scan,...meshes].map(b=>b.geometry.attributes.position.array.length)))
  const budget={left:250_000_000}
  const tiles=[]
  for(const [yaw,tilt] of views){
    if(tiles.length%7===0)say('Checking head views '+(tiles.length+1)+'–'+(tiles.length+7)+' of 42…')
    const cam=camera(yaw,tilt),reference=render(scan,q,cam,budget)
    const pixels=new Uint8ClampedArray(size*size*4)
    meshes.forEach((mesh,i)=>{
      const projected=render(mesh,q,cam,budget)
      if(yaw%90===0||tilt){
        sample(reference.depth,cam,mesh,groups[i].fromScan)
        sample(projected.depth,cam,scan,groups[i].toScan)
      }
      rows[i].push(compare(reference,projected,yaw,tilt,mesh===fitted?pixels:null))
    })
    tiles.push(pixels)
  }
  const ref=sections(scan)
  function result(i){
    const cross=sections(meshes[i]).map((row,j)=>{
      const r=ref[j]
      if(!Number.isFinite(row.minX+r.minX))return {y:row.y,delta:null}
      return {y:row.y,delta:Object.fromEntries(['minX','maxX','minZ','maxZ'].map(k=>[k,round(row[k]-r[k])]))}
    })
    return {...summarize(rows[i]),toScan:stats(groups[i].toScan),fromScan:stats(groups[i].fromScan),sections:cross}
  }
  const after=result(meshes.length-1),before=original?result(0):null
  const angles=rows.at(-1)
  const regressions=[]
  if(before)for(const direction of ['toScan','fromScan'])for(const [region,prior] of Object.entries(before[direction])){
    const next=after[direction][region]
    if(!next||next.p90Mm>prior.p90Mm)regressions.push({direction,region,increaseMm:next?round(next.p90Mm-prior.p90Mm):null})
  }
  return {orbit:{before,after,angles,regressions},tiles}
}
