import {Vector3} from 'three'
import {projectionQueue} from './fiber-projection-gpu.js'
import {fiberRaster} from './fiber-raster.js'

const {min,max,abs,sqrt,floor,ceil}=Math
const dot=(p,q)=>p.x*q.x+p.y*q.y+p.z*q.z
const clamp=t=>min(1,max(0,t))

// Hash the actual curves in millimetres. Query only cells intersected by
// each extruded skin facet. This works across seams and folded UV charts.
function segmentIndex(hairs){
  const cells=new Map(),segments=[null],hits=[]
  const cell=2
  function visit(x,y,z,X,Y,Z,insert,stamp){
    for(let i=floor(x/cell);i<=floor(X/cell);i++)
      for(let j=floor(y/cell);j<=floor(Y/cell);j++)
        for(let k=floor(z/cell);k<=floor(Z/cell);k++){
          const key=i*65536**2+j*65536+k
          let bin=cells.get(key)
          if(insert){
            if(!bin)cells.set(key,bin=[])
            bin.push(insert)
          }else if(bin)for(const item of bin){
            if(item.stamp===stamp)continue
            item.stamp=stamp
            if(item.x<=X&&item.y<=Y&&item.z<=Z&&item.X>=x&&item.Y>=y&&item.Z>=z)hits.push(item)
          }
        }
  }
  for(const hair of hairs){
    const points=hair.points
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],r=max(a.r,b.r)
      if(!(b.t>a.t&&r>0))continue
      const x=min(a.x,b.x)-r,y=min(a.y,b.y)-r,z=min(a.z,b.z)-r
      const X=max(a.x,b.x)+r,Y=max(a.y,b.y)+r,Z=max(a.z,b.z)+r
      const item={a,b,hair,x,y,z,X,Y,Z,id:segments.length,stamp:0,height:0}
      segments.push(item)
      visit(x,y,z,X,Y,Z,item)
    }
  }
  function query(a,b,c,n,lo,hi,stamp){
    hits.length=0
    visit(min(a.x,b.x,c.x)+min(n.x*lo,n.x*hi),
      min(a.y,b.y,c.y)+min(n.y*lo,n.y*hi),
      min(a.z,b.z,c.z)+min(n.z*lo,n.z*hi),
      max(a.x,b.x,c.x)+max(n.x*lo,n.x*hi),
      max(a.y,b.y,c.y)+max(n.y*lo,n.y*hi),
      max(a.z,b.z,c.z)+max(n.z*lo,n.z*hi),null,stamp)
    // Resolve opaque area front to back so subpixel pigment uses visible
    // area. Per-pixel nearest attributes still use the actual ray depth.
    for(const hit of hits)hit.height=dot(hit.a,n)+dot(hit.b,n)+hit.a.r+hit.b.r
    return hits.sort((a,b)=>b.height-a.height||a.id-b.id)
  }
  return {segments,query}
}

// Only allocate the detailed channels where the groom actually projects.
const block=32,count=block*block
function tile(x,y){
  const floats=()=>new Float32Array(count)
  return {x,y,coverage:floats(),opacity:floats(),depth:floats().fill(1),t:floats(),
    segment:new Uint32Array(count),direction:new Int8Array(3*count),blend:new Float32Array(5*count)}
}

function atlas(size){
  const stride=ceil(size/block),tiles=new Array(stride**2)
  const skin=new Uint8Array(size**2)
  function get(x,y){
    const i=floor(x/block),j=floor(y/block)
    return tiles[j*stride+i]??=tile(i*block,j*block)
  }
  function each(fn,from=0,to=size){
    for(let j=floor(from/block)*stride;j<ceil(to/block)*stride;j++){
      const b=tiles[j]
      if(!b)continue
      const start=max(0,from-b.y)*block,end=min(block,to-b.y)*block
      for(let i=start;i<end;i++)if(b.segment[i])fn(b,i,b.x+i%block,b.y+floor(i/block))
    }
  }
  function pad(pixels){
    if(!pixels)return
    // Propagate the nearest source over bare skin to the chart edge,
    // writing attributes only in empty gutters. Never extend opacity.
    const visited=new Uint8Array(size**2)
    let frontier=[]
    each((b,i,x,y)=>{if(b.coverage[i])visited[y*size+x]=1})
    function copy(src,x,y){
      const id=y*size+x
      if(x<0||y<0||x>=size||y>=size||visited[id])return
      visited[id]=1
      if(!skin[id]){
        const u=src%size,v=floor(src/size),b=get(u,v),i=(v%block)*block+u%block
        const out=get(x,y),j=(y%block)*block+x%block
        out.segment[j]=b.segment[i];out.t[j]=b.t[i];out.depth[j]=b.depth[i]
        for(let k=0;k<3;k++)out.direction[j*3+k]=b.direction[i*3+k]
      }
      frontier.push(src,id)
    }
    function grow(src,x,y){
      copy(src,x-1,y);copy(src,x+1,y);copy(src,x,y-1);copy(src,x,y+1)
    }
    each((b,i,x,y)=>{if(b.coverage[i])grow(y*size+x,x,y)})
    for(let p=1;p<pixels&&frontier.length;p++){
      const prev=frontier
      frontier=[]
      for(let j=0;j<prev.length;j+=2)grow(prev[j],prev[j+1]%size,floor(prev[j+1]/size))
    }
  }
  return {size,skin,get,each,pad}
}

function edge(edges,i,x,y,X,Y,sign){
  edges[i]=(y-Y)*sign
  edges[i+1]=(X-x)*sign
  edges[i+2]=(x*Y-X*y)*sign
}
function markSkin(map,e,left,right,top,bottom){
  const {skin,size}=map
  let overlap=0
  for(let y=max(0,ceil(top-.5));y<min(size,bottom-.5);y++){
    const a=e[1]*(y+.5)+e[2],b=e[4]*(y+.5)+e[5],c=e[7]*(y+.5)+e[8]
    for(let x=max(0,ceil(left-.5));x<min(size,right-.5);x++){
      const i=y*size+x,s=x+.5
      const m=min(e[0]*s+a,e[3]*s+b,e[6]*s+c)
      if(m< -1e-8)continue
      const interior=m>1e-8
      if(interior&&skin[i]===2)overlap++
      skin[i]=interior?2:skin[i]||1
    }
  }
  return overlap
}

// Geometry uses the same packed UV0 as the exported GLB, with tile 1001
// occupying the left half. Input curves are in posed millimetres.
export function receiverBounds(receiver=1001){
  const bounds=receiver===1001?[0,0,.5,1]:receiver===1002?[.5,0,1,1]:receiver
  if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)||
    bounds[2]<=bounds[0]||bounds[3]<=bounds[1])throw Error('Invalid receiver UV bounds.')
  return bounds
}

export function projectFibers(geometry,hairs,options){
  const {size,reach,mode,padding=0,backend='cpu',receiver=1001}=options
  if(!Number.isInteger(size)||size<1||size>4096||!(reach>0&&Number.isFinite(reach))||
      !['cpu','gpu'].includes(backend)||!['interior','both','exterior'].includes(mode))throw Error('Invalid facial hair projection.')
  const uv=geometry.attributes.uv.array,pos=geometry.attributes.position.array,indices=geometry.index.array
  const lo=mode==='exterior'?0:-reach,hi=mode==='interior'?0:reach
  const bounds=receiverBounds(receiver)
  if(!Number.isFinite(size/(bounds[2]-bounds[0])+size/(bounds[3]-bounds[1])))throw Error('Invalid receiver UV bounds.')
  const map=atlas(size),index=segmentIndex(hairs)
  const queue=backend==='gpu'?projectionQueue(lo,hi):null
  try{
    const result=project(map,index,queue,indices,pos,uv,bounds,Array.isArray(receiver),lo,hi)
    queue?.flush()
    const stats=queue?.stats??{backend:'cpu'}
    if(stats.backend==='cpu'&&stats.rays){
      // A late device failure must not leave a mixed-precision atlas.
      const cpu=projectFibers(geometry,hairs,{...options,backend:'cpu'})
      return {...cpu,projection:stats}
    }
    map.pad(padding)
    return {...map,...result,segments:index.segments,projection:stats}
  }finally{queue?.dispose()}
}

function project(map,index,queue,indices,pos,uv,bounds,cropped,lo,hi){
  const {size}=map
  const [left,bottom,right,top]=bounds,sx=size/(right-left),sy=size/(top-bottom)
  const raster=fiberRaster(size,!!queue)
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),p=new Vector3(),q=new Vector3()
  const normal=new Vector3(),tangent=new Vector3(),bitangent=new Vector3()
  const edges=new Float64Array(9)
  let overlaps=0,invalid=0
  for(let f=0;f<indices.length;f+=3){
    const i=indices[f],j=indices[f+1],k=indices[f+2]
    const x0=(uv[2*i]-left)*sx,x1=(uv[2*j]-left)*sx,x2=(uv[2*k]-left)*sx
    const y0=(top-uv[2*i+1])*sy,y1=(top-uv[2*j+1])*sy,y2=(top-uv[2*k+1])*sy
    if(cropped){
      if(min(x0,x1,x2)>=size||max(x0,x1,x2)<=0||min(y0,y1,y2)>=size||max(y0,y1,y2)<=0)continue
    }else if(x0+x1+x2>3*size||x0+x1+x2<0)continue
    const u=x1-x0,v=y1-y0,U=x2-x0,V=y2-y0,D=u*V-v*U
    if(!Number.isFinite(D)||abs(D)<1e-10){invalid++;continue}
    const sign=Math.sign(D)
    edge(edges,0,x0,y0,x1,y1,sign);edge(edges,3,x1,y1,x2,y2,sign);edge(edges,6,x2,y2,x0,y0,sign)
    overlaps+=markSkin(map,edges,min(x0,x1,x2),max(x0,x1,x2),min(y0,y1,y2),max(y0,y1,y2))
    a.fromArray(pos,3*i).multiplyScalar(1000)
    b.fromArray(pos,3*j).multiplyScalar(1000)
    c.fromArray(pos,3*k).multiplyScalar(1000)
    p.subVectors(b,a);q.subVectors(c,a)
    normal.crossVectors(p,q)
    const area=normal.length()
    if(!(area>1e-10)){invalid++;continue}
    normal.divideScalar(area)
    const hits=index.query(a,b,c,normal,lo,hi,f+1)
    if(!hits.length)continue
    // Orthonormal increasing U, increasing V, outward normal. Raster Y
    // increases downwards, so mirrored islands change frame handedness.
    tangent.copy(p).multiplyScalar(V).addScaledVector(q,-v).normalize().multiplyScalar(sign)
    bitangent.crossVectors(normal,tangent).multiplyScalar(-sign)
    const xx=abs(D)/Math.hypot(p.x*V-q.x*v,p.y*V-q.y*v,p.z*V-q.z*v)
    const yy=-abs(D)/(area*xx),xy=-(dot(p,tangent)*(-U)+dot(q,tangent)*u)/D*xx*yy
    const face={x0,y0,xx,xy,yy,edges}
    for(const item of hits){
      p.subVectors(item.a,a);q.subVectors(item.b,a)
      const z=dot(p,normal),Z=dot(q,normal)
      const r=item.a.r,R=item.b.r
      if(min(z-r,Z-R)>=hi||max(z+r,Z+R)<=lo)continue
      const x=dot(p,tangent),y=dot(p,bitangent),X=dot(q,tangent),Y=dot(q,bitangent)
      const dx=X-x,dy=Y-y,dz=Z-z,dr=R-r
      const scale=127/sqrt(dx*dx+dy*dy+dz*dz)
      // Reject outside the triangular prism before constructing a hull.
      let missed=false
      for(let h=0;h<9;h+=3){
        const s=edges[h]*xx,t=edges[h]*xy+edges[h+1]*yy
        const bias=edges[h]*x0+edges[h+1]*y0+edges[h+2]
        const norm=sqrt(s*s+t*t)
        if(max(s*x+t*y+r*norm,s*X+t*Y+R*norm)+bias<0){missed=true;break}
      }
      if(missed)continue
      // Clip the swept radius, not just the centre line. A grazing hair
      // may have both centres outside the interval and still be visible.
      let start=0,end=1
      if(z+r<lo)start=(lo-z-r)/(dz+dr)
      if(z-r>hi)start=(hi-z+r)/(dz-dr)
      if(Z+R<lo)end=(lo-z-r)/(dz+dr)
      if(Z-R>hi)end=(hi-z+r)/(dz-dr)
      if(start>=end)continue
      const A=dx*dx+dy*dy-dr*dr
      // Keep the visible surface of the frontmost fibre. A ray through
      // the clipped pixel centroid intersects a sweep of spheres. The
      // front depth is max(z(t) + sqrt(radius(t)^2 - distance(t)^2)).
      function sample(i,j,mask,u,v,footprint){
        const h=x-u,w=y-v,area=mask.added,coverage=mask.coverage,layer=mask.layer??mask
        if(queue){
          queue.submit(h,w,z,r,dx,dy,dz,dr,start,end,(t,depth)=>{
            if(t===undefined)solve(i,j,h,w,layer,area,coverage,footprint)
            else resolve(i,j,layer,area,coverage,footprint,t,depth)
          })
        }else solve(i,j,h,w,layer,area,coverage,footprint)
      }
      function solve(i,j,h,w,layer,area,coverage,footprint){
        const B=h*dx+w*dy-r*dr,C=r*r-h*h-w*w
        let t
        const disc=A*C+B*B
        if(abs(A)>1e-14&&disc>=0&&A+dz*dz>1e-14){
          const optimum=(-B+dz*sqrt(disc/(A+dz*dz)))/A
          t=min(end,max(start,optimum))
        }else{
          const upper=t=>dz*t+sqrt(max(0,C-(A*t+2*B)*t))
          t=upper(end)>upper(start)?end:start
        }
        const depth=clamp((hi-z-dz*t-sqrt(max(0,C-(A*t+2*B)*t)))/(hi-lo))
        resolve(i,j,layer,area,coverage,footprint,t,depth)
      }
      function resolve(i,j,mask,area,coverage,footprint,t,depth){
        const tile=map.get(i,j),s=j%block*block+i%block
        const alpha=item.a.alpha+(item.b.alpha-item.a.alpha)*t
        // Translucent foreground fuzz leaves part of a deeper shaft
        // visible. Estimate that fraction over the shared footprint,
        // excluding overlap at a joint on the same curve.
        const covered=coverage-area
        const through=covered>0&&mask.hair!==item.hair?max(0,1-mask.opacity/covered):0
        const weight=min(coverage-mask.opacity,(area+(footprint-area)*through)*alpha)
        mask.opacity+=weight;mask.hair=item.hair
        tile.coverage[s]=min(1,tile.coverage[s]+area)
        tile.opacity[s]=min(1,tile.opacity[s]+weight)
        // A pale crossing may own the nearest hit but only a small part
        // of this pixel. Preserve its identity separately from the colour
        // and finish integrated over the complete visible footprint.
        if(weight>0&&item.a.pigment){
          for(let k=0;k<3;k++){
            const color=item.a.pigment[k]+t*(item.b.pigment[k]-item.a.pigment[k])
            tile.blend[5*s+k]+=weight*color
          }
          tile.blend[5*s+4]+=weight
        }
        tile.blend[5*s+3]+=weight*(item.hair.roughness??.48)
        if(!tile.segment[s]||depth<tile.depth[s]-1e-7){
          tile.depth[s]=depth;tile.segment[s]=item.id;tile.t[s]=t
          tile.direction[3*s]=Math.round(dx*scale)
          tile.direction[3*s+1]=Math.round(dy*scale)
          tile.direction[3*s+2]=Math.round(dz*scale)
        }
      }
      const radius=t=>sqrt(max(0,(r+t*dr)**2-max(0,lo-z-dz*t,z+dz*t-hi)**2))
      function section(l,h){
        if(h<=l)return
        raster(face,x+l*dx,y+l*dy,radius(l),x+h*dx,y+h*dy,radius(h),sample)
      }
      if(z>=lo&&z<=hi&&Z>=lo&&Z<=hi)section(0,1)
      else{
        const first=dz?min(end,max(start,((dz>0?lo:hi)-z)/dz)):start
        const last=dz?min(end,max(start,((dz>0?hi:lo)-z)/dz)):end
        // Outside the slab the projected disk shrinks as the square
        // root of distance to the cut. Space samples by angle, with
        // more subdivisions for a long near-grazing intersection.
        const extent=Math.hypot(dx*xx+dy*xy,dy*yy)
        function cap(inner,outer){
          const span=outer-inner
          if(!span)return
          const steps=min(16,max(2,ceil(4*sqrt(extent*abs(span)))))
          let t=inner
          for(let i=1;i<=steps;i++){
            const next=inner+span*Math.sin(i*Math.PI/(2*steps))
            section(min(t,next),max(t,next))
            t=next
          }
        }
        cap(first,start)
        section(first,last)
        cap(last,end)
      }
    }
  }
  return {overlaps,invalid}
}
