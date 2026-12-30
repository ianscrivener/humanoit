// An open hanging panel must see the outside of the whole undergarment.
// Closest-triangle projection alone can put it *inside* layered hems or
// between pleats. Form a one-sided contact surface in the support frame.
// The constraint is unilateral: the sheet is free to separate anywhere.
import {Matrix4,Vector3} from 'three'
const {min,max,floor,sqrt}=Math

export function supportField(direction){
  const outward=new Vector3(...direction).normalize()
  const across=new Vector3().crossVectors(outward,new Vector3(0,1,0)).normalize()
  const up=new Vector3().crossVectors(across,outward)
  const basis=new Matrix4().makeBasis(across,up,outward)
  const pose=new Matrix4(),inverse=new Matrix4()
  const pitch=.008,width=176,height=200
  const map=new Float32Array(width*height)
  // In a drape test the character is often still for several hundred
  // steps. Cache the skin separately so a moving skirt only needs to
  // redraw the outer layer. The pose solver may reuse all its buffers.
  const skin=new Float32Array(map.length),snapshots=[]
  const previous=new Matrix4()
  function changed(slot,p,margin){
    let snapshot=snapshots[slot]
    if(snapshot?.p.length!==p.length){
      snapshots[slot]={p:p.slice(),margin}
      return true
    }
    if(margin===snapshot.margin){
      const q=snapshot.p
      let i=0
      while(i<p.length&&p[i]===q[i])i++
      if(i===p.length)return false
    }
    snapshot.p.set(p)
    snapshot.margin=margin
    return true
  }
  const ox=width/2,oy=height-42,fall=new Float64Array(6)
  const e=inverse.elements
  const X=(x,y,z)=>(x*e[0]+y*e[4]+z*e[8]+e[12])/pitch+ox
  const Y=(x,y,z)=>(x*e[1]+y*e[5]+z*e[9]+e[13])/pitch+oy
  const Z=(x,y,z)=>x*e[2]+y*e[6]+z*e[10]+e[14]
  function add(p,margin){
    for(let k=0;k<p.length;k+=3){
      const x=p[k],y=p[k+1],z=p[k+2]
      const u=X(x,y,z),v=Y(x,y,z),d=Z(x,y,z)+margin
      if(d<-.06||u<0||u>=width||v<0||v>=height)continue
      const i=floor(u),j=floor(v),a0=max(0,i-2),a1=min(i+3,width-1)
      for(let a=a0;a<=a1;a++)fall[a-a0]=.0014*(u-a)**2
      for(let b=max(0,j-2);b<=min(j+3,height-1);b++){
        const h=d-.0014*(v-b)**2,o=b*width
        for(let a=a0;a<=a1;a++){
          const m=o+a
          map[m]=max(map[m],h-fall[a-a0])
        }
      }
    }
  }
  function fit(spine,body,layers,thickness){
    pose.makeRotationFromQuaternion(spine.q).multiply(basis).setPosition(spine.p)
    const redraw=changed(0,body.positions,thickness)||!previous.equals(pose)
    let n=1,dirty=redraw
    for(const layer of layers)if(layer.outward){
      if(changed(n++,layer.positions,layer.thickness))dirty=true
    }
    if(!dirty&&snapshots.length===n)return
    snapshots.length=n
    previous.copy(pose)
    inverse.copy(pose).invert()
    if(redraw){
      map.fill(-1)
      add(body.positions,.008+thickness)
      skin.set(map)
    }else map.set(skin)
    for(const layer of layers)if(layer.outward)add(layer.positions,.013+thickness+(layer.thickness||0))
    // Slope limit at an open edge. Let a falling thread slide over the
    // rim instead of catching it on the underside of the facing.
    const fall=1.15*pitch
    for(let k=width+1;k<map.length;k++)map[k]=max(map[k],map[k-width]-fall,map[k-1]-fall)
    for(let k=map.length-width-2;k>=0;k--)map[k]=max(map[k],map[k+width]-fall,map[k+1]-fall)
  }
  function resolve(p,prev,from,friction){
    for(let i=from;i<p.length;i+=3){
      const x=p[i],y=p[i+1],z=p[i+2]
      const u=X(x,y,z),v=Y(x,y,z)
      if(u<0||u>=width-1||v<0||v>=height-1)continue
      const a=floor(u),b=floor(v),k=a+b*width,r=u-a,t=v-b
      const lo=map[k]*(1-r)+map[k+1]*r,hi=map[k+width]*(1-r)+map[k+width+1]*r
      const gap=lo+(hi-lo)*t-Z(x,y,z)
      if(gap<=0)continue
      // Interpolate centred normals. A forward difference at a ridge
      // pushes a stationary particle sideways, even on a symmetric peak.
      const l0=a>0?1:0,r0=a+2<width?1:0
      const d0=b>0?width:0,d1=b+2<height?width:0
      const dx0=(map[k-l0]-map[k+1])*(1-r)/(1+l0)+(map[k]-map[k+1+r0])*r/(1+r0)
      const dx1=(map[k+width-l0]-map[k+width+1])*(1-r)/(1+l0)+(map[k+width]-map[k+width+1+r0])*r/(1+r0)
      const du=(dx0+(dx1-dx0)*t)/pitch
      const below=map[k-d0]*(1-r)+map[k-d0+1]*r
      const above=map[k+width+d1]*(1-r)+map[k+width+d1+1]*r
      const dv=((below-hi)*(1-t)/(d0?2:1)+(lo-above)*t/(d1?2:1))/pitch
      const l=1/sqrt(1+du*du+dv*dv)
      const nx=l*(e[0]*du+e[1]*dv+e[2]),ny=l*(e[4]*du+e[5]*dv+e[6]),nz=l*(e[8]*du+e[9]*dv+e[10])
      const dx=x-prev[i],dy=y-prev[i+1],dz=z-prev[i+2],vn=dx*nx+dy*ny+dz*nz
      const d=gap*l
      p[i]+=nx*d;p[i+1]+=ny*d;p[i+2]+=nz*d
      const retain=max(0,1-friction*d/max(.00001,sqrt(max(0,dx*dx+dy*dy+dz*dz-vn*vn))))
      prev[i]=p[i]-(dx-nx*vn)*retain
      prev[i+1]=p[i+1]-(dy-ny*vn)*retain
      prev[i+2]=p[i+2]-(dz-nz*vn)*retain
    }
  }
  return {fit,resolve}
}
