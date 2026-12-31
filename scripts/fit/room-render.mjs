import {linearPng} from '../../src/platform/linear-png.js'
import {cutPanels} from '../../src/clothing/stretch-fit.js'
import {normalizeWardrobe} from '../../src/clothing/wardrobe.js'
import {bounds,restore} from './room-packet.mjs'

export function scene(packet,files,ids,compareFits){
  const {body,ref}=restore(packet)
  const items=files.flatMap(file=>normalizeWardrobe(file).items)
    .filter(item=>!ids||ids.includes(item.id))
  if(!items.length||ids?.some(id=>!items.some(item=>item.id===id)))throw Error('Missing garment selection.')
  if(new Set(items.map(item=>item.id)).size!==items.length)throw Error('Use unique item IDs across files.')
  const meshes=[{positions:packet.positions,indices:packet.indices,colors:[0x818992]}]
  const compare=compareFits?.(body,ref)
  const fitted=compare?[meshes[0]]:undefined
  const pieces=items.map(item=>{
    if(!item.geometry)throw Error('Only project mesh items are supported.')
    if(item.geometry.skin)throw Error('Inspect weighted garments in the editor. A fitting packet cannot pose their bind-space mesh.')
    const cut=cutPanels(body,ref,item)
    const positions=Array.from(cut.positions,v=>v*1000)
    const colors=cut.regions.map(name=>parseInt(item.regions[name].material.color.slice(1),16))
    meshes.push({positions,indices:cut.indices,colors})
    const piece={id:item.id,type:item.type,triangles:cut.indices.length/3,bounds:bounds(positions)}
    if(compare){
      const {base,comparison}=compare(item,cut)
      const projected=Array.from(base,v=>v*1000)
      fitted.push({positions:projected,indices:cut.indices,colors})
      piece.fittedBounds=bounds(projected)
      piece.comparison=comparison
    }
    return piece
  })
  return {meshes,pieces,fitted}
}

// Camera at +Z at zero yaw. Rasterize both sides with a depth buffer so a
// piece behind the wearer cannot paint over the front of the mannequin.
export function render(meshes,center,span,yaw,size=1280){
  const angle=yaw*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle),scale=size/span
  const pixels=new Uint8ClampedArray(size*size*3).fill(239)
  const depth=new Float32Array(size*size).fill(-Infinity)
  for(const {positions:p,indices,colors} of meshes){
    const v=new Float64Array(p.length)
    for(let i=0;i<p.length;i+=3){
      const x=p[i]-center[0],z=p[i+2]-center[2]
      v[i]=size/2+(c*x-s*z)*scale
      v[i+1]=size/2-(p[i+1]-center[1])*scale
      v[i+2]=(s*x+c*z)*scale
    }
    for(let i=0;i<indices.length;i+=3){
      const a=3*indices[i],b=3*indices[i+1],d=3*indices[i+2]
      const x=v[a],y=v[a+1],z=v[a+2]
      const ux=v[b]-x,uy=v[b+1]-y,uz=v[b+2]-z
      const vx=v[d]-x,vy=v[d+1]-y,vz=v[d+2]-z
      const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx
      if(Math.abs(nz)<1e-8)continue
      const light=.52+.55*Math.max(0,(-.4*nx-.5*ny+.76*nz)*Math.sign(nz)/Math.hypot(nx,ny,nz))
      const color=colors[indices[i]]??colors[0]
      const left=Math.max(0,Math.ceil(Math.min(x,v[b],v[d])))
      const right=Math.min(size-1,Math.floor(Math.max(x,v[b],v[d])))
      const top=Math.max(0,Math.ceil(Math.min(y,v[b+1],v[d+1])))
      const bottom=Math.min(size-1,Math.floor(Math.max(y,v[b+1],v[d+1])))
      for(let r=top;r<=bottom;r++)for(let t=left;t<=right;t++){
        const u=((t-x)*vy-(r-y)*vx)/nz,w=((r-y)*ux-(t-x)*uy)/nz
        if(u<0||w<0||u+w>1)continue
        const k=r*size+t,h=z+u*uz+w*vz
        if(h<=depth[k])continue
        depth[k]=h
        pixels[k*3]=(color>>16)*light
        pixels[k*3+1]=(color>>8&255)*light
        pixels[k*3+2]=(color&255)*light
      }
    }
  }
  return linearPng(pixels,size,size,3)
}
