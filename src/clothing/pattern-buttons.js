import {weld} from './pattern-weld.js'

// Buttons are drawn on a sewn panel without joining the cloth solve. Each
// one follows the nearest particle and the weave around it.
export const buttonRegion='buttons'
const segments=24,shank=.5
// Radius and height across a turned four-hole button, from the back edge
// over the rim and into the dished center. Fractions of the radius.
const profile=[[.62,.02],[.93,.06],[1,.16],[.985,.3],[.92,.39],[.83,.4],[.74,.33],[.66,.27],[.58,.25],
  [.51,.25],[.44,.25],[.37,.25],[.3,.25],[.23,.25],[.16,.25],[.08,.25],[0,.25]]
const holes=[45,135,225,315].map(a=>[.36*Math.cos(a*Math.PI/180),.36*Math.sin(a*Math.PI/180)])
const rings=profile.length
const template=(()=>{
  const points=[],indices=[]
  for(const [r,h] of profile)for(let j=0;j<segments;j++){
    const a=j/segments*2*Math.PI,x=r*Math.cos(a),y=r*Math.sin(a)
    const d=r<.55?Math.min(...holes.map(p=>Math.hypot(x-p[0],y-p[1]))):1
    points.push(x,y,h-.2*Math.max(0,Math.min(1,(.15-d)/.07)))
  }
  for(let i=1;i<rings;i++)for(let j=0;j<segments;j++){
    const a=(i-1)*segments+j,b=(i-1)*segments+(j+1)%segments
    indices.push(a,b,b+segments,a,b+segments,a+segments)
  }
  return {points:Float32Array.from(points),indices:Uint32Array.from(indices)}
})()
const count=template.points.length/3
export const buttonFaces=template.indices.length/3

export function validateButtons({buttons,panels},contains){
  if(buttons===undefined)return
  if(!Array.isArray(buttons)||buttons.length>64)throw Error('Use up to 64 buttons.')
  if(buttons.length&&panels.some(p=>p.id===buttonRegion))throw Error('Rename the panel called buttons.')
  for(const b of buttons){
    const panel=panels.find(p=>p.id===b?.panel)
    if(!panel||![b.x,b.y].every(x=>Number.isFinite(x)&&Math.abs(x)<=50000)||!contains(panel,b))
      throw Error('Place each button on its panel in draft coordinates.')
    if(b.size!==undefined&&(!Number.isFinite(b.size)||b.size<5||b.size>60))throw Error('Use a button size of 5–60 mm.')
  }
}
export const copyButtons=buttons=>buttons.map(({panel,x,y,size=11})=>({panel,x,y,size}))

// A button needs both directions of the weave to stay flat on the cloth.
// Read them from every triangle around its particle, across any seam.
export function bindButtons(pattern,mesh,vertices){
  if(!pattern.buttons?.length)return
  const {rest2d:uv,indices}=mesh,{map}=weld(mesh)
  mesh.buttons=pattern.buttons.map(b=>{
    const index=vertices.get(b),panel=mesh.panelIds[index],faces=[]
    for(let k=0;k<indices.length;k+=3){
      const [i,j,l]=indices.subarray(k,k+3)
      if(![i,j,l].some(v=>map[v]===map[index])||mesh.panelIds[i]!==panel)continue
      const a=uv[2*j]-uv[2*i],c=uv[2*j+1]-uv[2*i+1],d=uv[2*l]-uv[2*i],e=uv[2*l+1]-uv[2*i+1]
      const area=a*e-c*d
      // The change of position per metre up the panel, weighted by area.
      if(Math.abs(area)>1e-12)faces.push([i,j,l,-d*Math.sign(area),a*Math.sign(area)])
    }
    return {index,radius:(b.size??11)*.0005,faces}
  })
  const start=indices.length
  // Display groups count four faces per physical triangle.
  mesh.groups.push({id:buttonRegion,start,count:template.indices.length/4*mesh.buttons.length})
}

export function buttonMesh(buttons,offset){
  const indices=new Uint32Array(buttons.length*template.indices.length),uv=new Float32Array(2*count*buttons.length)
  for(let b=0;b<buttons.length;b++){
    for(let i=0;i<template.indices.length;i++)indices[b*template.indices.length+i]=template.indices[i]+offset+b*count
    for(let i=0;i<count;i++)for(let j=0;j<2;j++)uv[2*(b*count+i)+j]=template.points[3*i+j]*buttons[b].radius
  }
  return {indices,uv,count:count*buttons.length}
}

export function placeButtons(buttons,p,out,thickness,hidden){
  let k=0
  for(const {index,radius:full,faces} of buttons){
    const radius=hidden?.(index)?0:full
    let nx=0,ny=0,nz=0,ux=0,uy=0,uz=0
    for(const [i,j,l,s,t] of faces){
      const a=[0,1,2].map(c=>p[3*j+c]-p[3*i+c]),b=[0,1,2].map(c=>p[3*l+c]-p[3*i+c])
      nx+=a[1]*b[2]-a[2]*b[1];ny+=a[2]*b[0]-a[0]*b[2];nz+=a[0]*b[1]-a[1]*b[0]
      ux+=s*a[0]+t*b[0];uy+=s*a[1]+t*b[1];uz+=s*a[2]+t*b[2]
    }
    const n=Math.hypot(nx,ny,nz)||1
    nx/=n;ny/=n;nz/=n
    const dot=ux*nx+uy*ny+uz*nz
    ux-=dot*nx;uy-=dot*ny;uz-=dot*nz
    const u=Math.hypot(ux,uy,uz)||1
    ux/=u;uy/=u;uz/=u
    const rx=uy*nz-uz*ny,ry=uz*nx-ux*nz,rz=ux*ny-uy*nx
    const lift=radius&&thickness/2+shank*.001,q=template.points
    for(let i=0;i<q.length;i+=3){
      const x=q[i]*radius,y=q[i+1]*radius,z=q[i+2]*radius+lift
      out[k++]=p[3*index]+x*rx+y*ux+z*nx
      out[k++]=p[3*index+1]+x*ry+y*uy+z*ny
      out[k++]=p[3*index+2]+x*rz+y*uz+z*nz
    }
  }
}
