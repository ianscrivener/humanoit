import {Vector3} from 'three'
import {fidelitySettings} from '../portrait/fidelity-settings.js'

// Rebuild extinction from the authored posed curves. This follows the
// ambient term in portrait/fiber-shadow.js without requiring a rendered
// frame, camera fade, debug material or a directional light. Use a sparse
// field so the same integration works at any portrait-local origin.
const scale=400 // 2.5 mm per cell
const row=65536,plane=row*row
const key=(x,y,z)=>x+row*y+plane*z

function lattice(){
  const depth=new Map()
  function deposit(x,y,z,amount){
    if(!(amount>0))return
    const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z)
    const u=x-i,v=y-j,w=z-k
    for(let a=0;a<8;a++){
      const index=key(i+(a&1),j+((a>>1)&1),k+(a>>2))
      const weight=(a&1?u:1-u)*(a&2?v:1-v)*(a&4?w:1-w)
      if(weight)depth.set(index,Math.min(1,(depth.get(index)??0)+amount*weight))
    }
  }
  function sample(x,y,z){
    const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z)
    const u=x-i,v=y-j,w=z-k
    let value=0
    for(let a=0;a<8;a++){
      const index=key(i+(a&1),j+((a>>1)&1),k+(a>>2))
      const amount=depth.get(index)
      if(amount)value+=amount*(a&1?u:1-u)*(a&2?v:1-v)*(a&4?w:1-w)
    }
    return value
  }
  return {deposit,sample,depth}
}

function addCurves(field,mesh,data,strength){
  const {points,widths,roots,segments,colors}=data
  const rgba=mesh.geometry.attributes.color
  const opacity=mesh.material?.opacity??1
  if(!strength||!opacity||data.shaved)return
  for(let i=0;i<roots.length;i++){
    let x,y,z,width
    for(let s=0;s<=segments;s++){
      const index=i*(segments+1)+s,p=3*index
      const X=points[p]*scale,Y=(points[p+1]-1.424)*scale,Z=points[p+2]*scale
      const alpha=rgba?.itemSize===4?rgba.getW(2*index):1
      const diameter=widths[index]*scale*opacity*alpha
      if(s){
        const dx=X-x,dy=Y-y,dz=Z-z
        const length=Math.sqrt(dx*dx+dy*dy+dz*dz)
        const steps=Math.max(1,Math.min(48,Math.ceil(length)))
        const r=rgba?.getX(2*index)??colors?.[3*i]??0
        const g=rgba?.getY(2*index)??colors?.[3*i+1]??0
        const b=rgba?.getZ(2*index)??colors?.[3*i+2]??0
        const area=.5*(width+diameter)*length/steps
        const extinction=area*strength*Math.max(.28,1-.22*r-.43*g-.07*b)
        for(let n=0;n<steps;n++){
          const t=(n+.5)/steps
          field.deposit(x+dx*t,y+dy*t,z+dz*t,extinction)
        }
      }
      x=X;y=Y;z=Z;width=diameter
    }
  }
}

// Return a multiplier for indirect light at each UV-split vertex. Sampling
// in 3D prevents bleed between unrelated islands and preserves UV seams.
export function groomVisibility(figure,geometry,look,all=false){
  if(look?.faceFidelity!==true||look.fiberOutput==='none'||!figure.portrait)return
  const settings=fidelitySettings(look),field=lattice()
  figure.portrait.face.traverse(mesh=>{
    const data=mesh.userData.faceFibers
    if(!data||!mesh.visible||data.layer==='lashes')return
    if(!all&&settings.fiberBakeGroup!=='all'&&data.layer!==settings.fiberBakeGroup)return
    const prefix={brows:'brow',vellus:'fuzz'}[data.layer]??data.layer
    addCurves(field,mesh,data,settings[prefix+'RootShadow']*.01)
  })
  if(!field.depth.size)return
  const {position,normal,uv}=geometry.attributes
  const values=new Float32Array(position.count).fill(1)
  const toLocal=figure.portrait.group.matrix.clone().invert()
  const p=new Vector3(),n=new Vector3()
  for(let i=0;i<position.count;i++){
    if(uv.getX(i)>.5)continue
    p.fromBufferAttribute(position,i).applyMatrix4(toLocal)
    n.fromBufferAttribute(normal,i).transformDirection(toLocal)
    const x=p.x*scale,y=(p.y-1.424)*scale,z=p.z*scale
    const sky=field.sample(x,y,z)+1.4*field.sample(x+n.x,y+n.y,z+n.z)+
      1.8*field.sample(x+2.5*n.x,y+2.5*n.y,z+2.5*n.z)
    values[i]=.22+.78*Math.exp(-.73*sky)
  }
  return values
}
