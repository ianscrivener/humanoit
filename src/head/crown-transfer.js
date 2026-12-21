// Native and rendered dental meshes have different topology. Remove each
// jaw's rigid motion and size first. The portrait and export already apply
// that motion once, after sculpting and checking the bite.
import {Vector3} from 'three'
import {HEAD,JOINTS,TEETH} from './archive.js'
import {jawMatrix} from './dental-frame.js'

export function crownSamples(jaws,uv,before,after){
  const a=new Vector3(),b=new Vector3()
  const samples=jaws.map((frame,arch)=>{
    const from=jawMatrix(frame,before),to=jawMatrix(frame,after)
    if(!(from.determinant()>1e-8&&to.determinant()>1e-8))throw Error('Degenerate teeth alignment. Check the jaw attachment points.')
    from.invert();to.invert()
    const points=[]
    let changed=false
    for(let i=0;i<before.length/3;i++){
      const v=uv[i*2+1]
      if(v<.6||(v>.801?0:1)!==arch)continue
      a.fromArray(before,i*3).applyMatrix4(from)
      b.fromArray(after,i*3).applyMatrix4(to).sub(a)
      if(b.lengthSq()>1e-14)changed=true
      points.push(a.x,a.y,a.z,b.x,b.y,b.z)
    }
    return changed?Float32Array.from(points):null
  })
  return samples.some(Boolean)?samples:undefined
}

export function crownTransfer(db,jaws,before,after){
  function anchored(delta){
    const out=new Float64Array(3*TEETH),a=db.fit
    for(let i=0;i<out.length;i+=3){
      const j=3*HEAD+i,k=3*JOINTS+j
      const x=db.native[j]+delta[k],y=db.native[j+1]+delta[k+1],z=db.native[j+2]+delta[k+2]
      for(let c=0;c<3;c++){
        const r=4*c
        out[i+c]=.01*(a[r]*x+a[r+1]*y+a[r+2]*z+a[r+3])
      }
    }
    return out
  }
  return crownSamples(jaws,db.toothUV,anchored(before),anchored(after))
}

// A compact support narrower than an incisor keeps an edit local. Include
// stationary samples in the weights, and fade into unsupported areas. Use
// the same smooth field for gingiva and enamel. Never move the throat.
const radius=.005
const key=(x,y,z)=>x+1024*(y+1024*z)
export function transferCrowns(positions,arches,samples){
  arches.forEach(({start,wall},arch)=>{
    const points=samples[arch]
    if(!points)return
    const cells=new Map()
    for(let i=0;i<points.length;i+=6){
      const x=Math.floor(points[i]/radius),y=Math.floor(points[i+1]/radius),z=Math.floor(points[i+2]/radius)
      for(let u=x-1;u<=x+1;u++)for(let v=y-1;v<=y+1;v++)for(let w=z-1;w<=z+1;w++){
        const id=key(u,v,w)
        if(!cells.has(id))cells.set(id,[])
        cells.get(id).push(i)
      }
    }
    for(let i=3*start;i<3*wall;i+=3){
      const x=positions[i],y=positions[i+1],z=positions[i+2]
      const rows=cells.get(key(Math.floor(x/radius),Math.floor(y/radius),Math.floor(z/radius)))
      if(!rows)continue
      let dx=0,dy=0,dz=0,total=.015
      for(const j of rows){
        const q=((x-points[j])**2+(y-points[j+1])**2+(z-points[j+2])**2)/(radius*radius)
        if(q>=1)continue
        const w=(1-q)**3/(.025+q)
        dx+=w*points[j+3];dy+=w*points[j+4];dz+=w*points[j+5];total+=w
      }
      positions[i]+=dx/total;positions[i+1]+=dy/total;positions[i+2]+=dz/total
    }
  })
}
