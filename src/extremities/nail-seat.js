import {Vector3} from 'three'
import {createPatch} from '../dynamics/refine.js'
import {smooth} from '../math/mesh.js'
import {createNailMask} from './nails.js'
import {bedHeight} from './nail-bed.js'

const profiles=new WeakMap()
const zero=new Vector3(),X=new Vector3(1,0,0),Y=new Vector3(0,1,0),Z=new Vector3(0,0,1)

// Depress the centre more than the sides. The plate stays rigid in its
// measured nail frame. Only its surrounding skin changes shape with pose.
export function seatPlate(geometry,amount,positions,indices,first,count){
  if(!amount)return
  const start=positions[0],root=positions[1]
  let width=0,length=0
  for(let j=first;j<first+count;j++){
    width=Math.max(width,Math.abs(positions[3*j]-start))
    length=Math.max(length,Math.abs(positions[3*j+1]-root))
  }
  if(width<.0001||length<.0001)return
  const size=Math.min(1,width/.007)
  for(let i=0;i<positions.length;i+=3){
    const u=(positions[i]-start)/width
    const v=Math.max(0,(root-positions[i+1])/length)
    const lateral=Math.min(1,u*u)
    positions[i+2]-=.00165*size*amount*(1-.68*lateral)*(1-.16*v)
  }
  const rim=[]
  for(let j=0;j<count;j++){
    const i=3*(first+j),k=3*(first+(j+1)%count)
    const x=positions[i],y=positions[i+1],z=positions[i+2]
    const dx=positions[k]-x,dy=positions[k+1]-y,dz=positions[k+2]-z
    rim.push({x,y,z,dx,dy,dz,inv:1/(dx*dx+dy*dy),j})
  }
  // First triangle fan and all rings up to the bevel. No underside,
  // moving cuticle or neighbouring pad can become a supporting surface.
  const end=3*(2*(first-1)+count)
  const face=bedHeight(indices.slice(0,end),positions,zero,X,Y,Z)
  geometry.userData.seated=true
  profiles.set(geometry,{amount,size,rim,face,key:Symbol()})
}

// Measure signed distance to the actual bevel in the nail's tangent plane.
// The sides form narrow grooves with rounded banks. The distal bank fades
// so the free edge can remain exposed. All lengths are in metres.
function offset(profile,x,y,z,cache){
  const {size,amount,rim,face}=profile
  // A segment distance changes by at most the local pad motion. Inside
  // half the nearest/runner-up distance gap the same segment must win.
  // Always sample its position and the skin again, even for a rigid pose.
  if(cache.key!==profile.key||(x-cache.x)**2+(y-cache.y)**2>=cache.radius2){
    let first=Infinity,second=Infinity
    for(const p of rim){
      const a=x-p.x,b=y-p.y
      const k=Math.max(0,Math.min(1,(a*p.dx+b*p.dy)*p.inv))
      const distance=(a-k*p.dx)**2+(b-k*p.dy)**2
      if(distance>=first){second=Math.min(second,distance);continue}
      second=first;first=distance;cache.edge=p
    }
    cache.key=profile.key;cache.x=x;cache.y=y
    cache.radius2=.25*(Math.sqrt(second)-Math.sqrt(first))**2
  }
  const edge=cache.edge,a=x-edge.x,b=y-edge.y
  const t=Math.max(0,Math.min(1,(a*edge.dx+b*edge.dy)*edge.inv))
  const nearest=(a-t*edge.dx)**2+(b-t*edge.dy)**2
  const unit=.001*size,d=Math.sign(a*edge.dy-b*edge.dx)*Math.sqrt(nearest)/unit
  if(d>4.4)return 0
  const direction=Math.sin((edge.j+t)*2*Math.PI/rim.length)
  const tip=smooth(.12,.73,direction),root=smooth(.15,.95,-direction)
  const border=edge.z+t*edge.dz
  const top=d<0?face(x,y):border
  const pressed=(Number.isFinite(top)?top:border)-(.28+.22*tip)*unit
  const seam=border-(.16+.24*tip)*unit
  const crease=pressed+(seam-pressed)*smooth(-.68,.14,d)
  const rise=Math.max(0,Math.min(1.87*unit,border-z+.96*unit))
  const bank=(1-tip)*(1-.95*root)*rise
  const target=crease+(z+bank-crease)*smooth(-.10,1.65-.43*tip,d)
  const move=Math.max(-2.7*unit,Math.min(unit*(1.95-1.87*tip),target-z))
  const shift=amount*move*smooth(4.4,.20,d)
  const clear=d<-.2&&Number.isFinite(top)?Math.min(shift,top-z-.13*unit*amount):shift
  return clear*smooth(-7*unit,-4.4*unit,z)
}

function concat(a,b){
  const out=new Uint32Array(a.length+b.length)
  out.set(a);out.set(b,a.length)
  return out
}

// Layer local subdivisions on any existing pressure or tip patch. The
// welded prefix and UV split always retain their respective original IDs.
function layer(body,source,mask){
  const input=source?{
    anchor:source.positions,triangles:source.triangles,
    get baseIndex(){return source.uvLayout().weld},
    get indices(){return source.uvLayout().index}
  }:body
  const next=createPatch(input,2)(mask)
  if(!source)return next
  let uv
  function uvLayout(){
    if(!uv){
      const a=source.uvLayout(),b=next.uvLayout()
      uv={...b,base:a.base,parents:concat(a.parents,b.parents)}
    }
    return uv
  }
  return {...next,base:source.base,parents:concat(source.parents,next.parents),uvLayout}
}

function inherit(values,base,parents,start){
  for(let i=start,j=2*(start-base);j<parents.length;i++,j+=2){
    const a=values[parents[j]],b=values[parents[j+1]]
    values[i]=a===b?a:0
  }
}

// Cache the small per-digit work lists. Only the dorsal support and its
// immediate neighbours get extra samples. A shared web is never selected.
function bind(body,source,active){
  const joints=body.jointNames.map(name=>active.findIndex(n=>n.userData.toeJoint===name)+1)
  const base=body.anchor.length/3,start=source?.count??base
  const owner=new Uint8Array(start)
  for(let i=0;i<base;i++)owner[i]=joints[body.jointIds[body.offsets[i]]]
  const selected=new Uint8Array(start),tri=body.triangles
  const mask=body.nailMask??createNailMask(body)
  for(let k=0;k<tri.length;k+=3){
    const a=tri[k],b=tri[k+1],c=tri[k+2]
    if(!mask[a]&&!mask[b]&&!mask[c])continue
    selected[a]=owner[a];selected[b]=owner[b];selected[c]=owner[c]
  }
  if(source)inherit(selected,base,source.parents,base)
  const patch=layer(body,source,selected)
  const {positions:p,normals:n,triangles,parents,count}=patch
  const slots=new Uint8Array(count)
  slots.set(selected)
  inherit(slots,base,parents,start)
  const lists=active.map(()=>[]),fan=new Array(count),affected=[]
  for(let i=0;i<count;i++)if(slots[i]){
    lists[slots[i]-1].push(i)
    fan[i]={i,neighbors:[],normal:new Vector3(),strength:0}
    affected.push(fan[i])
  }
  for(let j=0;j<triangles.length;j+=3){
    const a=triangles[j],b=triangles[j+1],c=triangles[j+2]
    if(fan[a])fan[a].neighbors.push(b,c)
    if(fan[b])fan[b].neighbors.push(c,a)
    if(fan[c])fan[c].neighbors.push(a,b)
  }
  patch.seated={positions:p.subarray(0,3*base),normals:n.subarray(0,3*base)}
  const point=new Vector3(),normal=new Vector3()
  const x=new Vector3(),y=new Vector3(),z=new Vector3(),o=new Vector3()
  const weight=patch.weights
  function fit(plate,list){
    const profile=profiles.get(plate.geometry)
    o.setFromMatrixPosition(plate.matrix)
    x.setFromMatrixColumn(plate.matrix,0)
    y.setFromMatrixColumn(plate.matrix,1)
    z.setFromMatrixColumn(plate.matrix,2)
    for(const i of list){
      const k=3*i
      const facing=normal.fromArray(n,k).dot(z)
      weight[i]=0
      if(facing<=-.1)continue
      point.fromArray(p,k).sub(o)
      const h=point.dot(z)
      if(h<-.007*profile.size)continue
      const d=offset(profile,point.dot(x),point.dot(y),h,fan[i])*smooth(-.1,.55,facing)
      if(!d)continue
      // Do not push an already loaded pad through the floor.
      if(d*z.y<0&&p[k+1]+d*z.y<=0)continue
      p[k]+=d*z.x;p[k+1]+=d*z.y;p[k+2]+=d*z.z
      weight[i]=smooth(0,.00015,Math.abs(d))
    }
  }
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  function update(frame,plates){
    p.set(frame.positions);n.set(frame.normals)
    if(source){
      p.set(source.positions.subarray(3*base),3*base)
      n.set(source.normals.subarray(3*base),3*base)
    }
    for(let j=2*(start-base),k=3*start;j<parents.length;j+=2,k+=3){
      const i=3*parents[j],l=3*parents[j+1]
      for(let u=0;u<3;u++){
        p[k+u]=.5*(p[i+u]+p[l+u])
        n[k+u]=.5*(n[i+u]+n[l+u])
      }
      normal.fromArray(n,k).normalize().toArray(n,k)
    }
    for(let j=0;j<plates.length;j++)fit(plates[j],lists[j])
    // A groove can cross a vertex whose displacement is exactly zero.
    // Recompute its whole incident fan, then soften by a half-ring to
    // avoid a specular pinhole between oppositely displaced neighbours.
    for(const v of affected){
      const {i,neighbors,normal}=v
      a.fromArray(p,3*i)
      normal.set(0,0,0)
      v.strength=weight[i]
      for(let j=0;j<neighbors.length;j+=2){
        const l=neighbors[j],m=neighbors[j+1]
        v.strength=Math.max(v.strength,weight[l],weight[m])
        b.fromArray(p,3*l).sub(a);c.fromArray(p,3*m).sub(a)
        normal.add(b.cross(c))
      }
      normal.normalize()
    }
    for(const {i,neighbors,normal,strength} of affected)if(strength){
      point.set(0,0,0)
      for(const j of neighbors)if(fan[j])point.add(fan[j].normal)
      point.normalize().lerp(normal,.5).normalize()
      a.fromArray(n,3*i).lerp(point,strength).normalize().toArray(n,3*i)
    }
    return patch
  }
  return {source,names:active.map(p=>p.userData.toeJoint),update}
}

export function createNailSeats(body){
  let bound
  function update(frame,group,source){
    const active=group?.userData?.seated&&group.children.filter(plate=>profiles.has(plate.geometry))
    if(!active?.length){bound=null;return source}
    if(!bound||bound.source!==source||active.length!==bound.names.length||
      active.some((plate,i)=>plate.userData.toeJoint!==bound.names[i]))bound=bind(body,source,active)
    return bound.update(frame,active)
  }
  return {update,dispose(){bound=null}}
}
