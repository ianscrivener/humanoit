import {normals} from '../math/mesh.js'
import {browWarp} from './brows.js'
import {fittedBrows} from './brow-fibers.js'
// Bind brows orthographically to the forehead and hair radially to the
// skull. The bindings refer back to the actual skin triangles, so they work
// for expression edits and identity edits without freezing a second rig.
export function projector({anchor:a,triangles},radial,snap=false){
  const w=radial?180:104,h=radial?90:36
  const grid=Array.from({length:w*h},()=>[])
  const f=Math.min(a.length,24049*3)
  const coords=new Float32Array(f)
  function project(src,i,dst,j){
    const x=src[i],y=src[i+1]-1.61,z=src[i+2]-.01
    if(radial){
      dst[j]=w*(.5+Math.atan2(x,z)/(2*Math.PI))
      dst[j+1]=h*(.5+Math.atan2(y,Math.hypot(x,z))/Math.PI)
      dst[j+2]=-Math.hypot(x,y,z)
    }else{
      dst[j]=w*.5+x*750
      dst[j+1]=8+y*750
      dst[j+2]=z
    }
  }
  for(let i=0;i<f;i+=3)project(a,i,coords,i)
  for(let i=0;i<triangles.length;i+=3){
    const x=3*triangles[i],y=3*triangles[i+1],z=3*triangles[i+2]
    if(x>=f||y>=f||z>=f||a[x+1]<1.486)continue
    if(!radial&&(a[x+1]<1.595||a[x+1]>1.667||a[x+2]<.041))continue
    const u=coords[x],v=coords[x+1]
    let ux=coords[y]-u,vx=coords[z]-u
    if(radial){ux-=w*Math.round(ux/w);vx-=w*Math.round(vx/w)}
    const uy=coords[y+1]-v,vy=coords[z+1]-v
    const det=ux*vy-uy*vx
    if(Math.abs(det)<1e-10)continue
    const x0=Math.floor(u+Math.min(0,ux,vx)),x1=Math.floor(u+Math.max(0,ux,vx))
    const y0=Math.max(0,Math.floor(v+Math.min(0,uy,vy))),y1=Math.min(h-1,Math.floor(v+Math.max(0,uy,vy)))
    const tri={x,y,z,u,v,xx:vy/det,xy:-vx/det,yx:-uy/det,yy:ux/det}
    for(let j=y0;j<=y1;j++)for(let k=x0;k<=x1;k++)grid[j*w+(k+w)%w].push(tri)
  }
  const q=[0,0,0]
  function locate(x,y,out,exact){
    const u=(Math.floor(x)+w)%w,v=Math.max(0,Math.min(h-1,Math.floor(y)))
    let best=-Infinity
    for(const t of grid[v*w+u]){
      let dx=x-t.u
      if(radial)dx-=w*Math.round(dx/w)
      const dy=y-t.v
      const b=t.xx*dx+t.xy*dy,c=t.yx*dx+t.yy*dy,d=1-b-c
      // Legacy bindings accept the nearest edge in a clipping-boundary
      // cell. Individual follicles require an actual surface underneath.
      const penalty=Math.min(0,b,c,d)
      if(exact&&penalty< -1e-6)continue
      const depth=d*coords[t.x+2]+b*coords[t.y+2]+c*coords[t.z+2]+penalty
      if(depth<=best)continue
      best=depth
      out.j=t.x;out.k=t.y;out.l=t.z
      const inv=1/(Math.max(0,d)+Math.max(0,b)+Math.max(0,c))
      out.w=Math.max(0,d)*inv;out.u=Math.max(0,b)*inv;out.v=Math.max(0,c)*inv
    }
    if(best!==-Infinity)return out
  }
  function bind(src){
    const ids=new Uint16Array(src.length),weights=new Float32Array(src.length)
    const hit={}
    for(let i=0;i<src.length;i+=3){
      project(src,i,q,0)
      if(locate(q[0],q[1],hit,false)){
        ids[i]=hit.j/3;ids[i+1]=hit.k/3;ids[i+2]=hit.l/3
        weights[i]=hit.w;weights[i+1]=hit.u;weights[i+2]=hit.v
      }else if(radial){
        ids[i]=16642
        weights[i]=1
      }
    }
    return function deform(dst,head){
      if(!head&&!snap){dst.set(src);return}
      const h=head?.anchor??a,s=snap?0:head.scale
      for(let i=0;i<src.length;i+=3){
        const v0=ids[i]*3,v1=ids[i+1]*3,v2=ids[i+2]*3
        const t=weights[i],u=weights[i+1],v=weights[i+2]
        for(let k=0;k<3;k++){
          const x=v0+k,y=v1+k,z=v2+k
          dst[i+k]=s*src[i+k]+t*(h[x]-s*a[x])+u*(h[y]-s*a[y])+v*(h[z]-s*a[z])
        }
      }
    }
  }
  if(!radial)bind.sample=(x,y)=>locate(w*.5+x*750,8+(y-1.61)*750,{},true)
  return bind
}

export function attachments(data,group){
  const bound=new WeakMap()
  const brow=group.getObjectByName('Individual brow hairs')
  const hair=group.getObjectByName('Hair')
  let radial,snap,fitted
  function fit(obj,head,frame,style){
    const geom=obj.geometry,attr=geom.attributes.position
    let cache=bound.get(obj)
    if(!cache&&!head&&!style?.strength)return
    if(!cache||cache.frame!==frame){
      if(style){
        obj.visible=style.density>0
        const warp=browWarp(geom,style,snap??=projector(data,false,true))
        cache={warp,frame}
      }else cache={warp:(radial??=projector(data,true))(attr.array.slice()),frame}
      bound.set(obj,cache)
    }else if(cache.head===head)return
    cache.warp(attr.array,head)
    cache.head=head
    attr.needsUpdate=true
    if(style){
      normals(attr.array,geom.index.array,geom.attributes.normal.array)
      geom.attributes.normal.needsUpdate=true
    }else geom.computeVertexNormals()
    geom.computeBoundingSphere()
  }
  function update(head,style,scalp=head,positions){
    if(style.fidelity){
      brow.visible=false
      fitted??=fittedBrows(data,brow.parent,group.matrix,(snap??=projector(data,false,true)).sample)
      fitted.update(style,head,positions)
    }else{
      if(fitted){
        fitted.dispose()
        fitted=null
        brow.visible=style.density>0
      }
      fit(brow,head,style.key,style)
    }
    hair.traverse(obj=>{if(obj.isMesh)fit(obj,scalp)})
  }
  update.moveBrows=(head,positions)=>fitted?.pose(head,positions)
  return update
}
