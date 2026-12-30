import {Quaternion} from 'three'
import {clamp,smooth} from '../math/mesh.js'
import {toes} from '../extremities/controls.js'

// Bind regions using +x forward and +z out of the foot. Posed contact
// points are in world coordinates (metres).
// Contact cells have different effective stiffnesses.
// No cell carries tensile load. An absent cell cannot transmit shear.
const pads=[
  ['medialHeel',5.1],['lateralHeel',5.4],
  ['medialArch',.19],['lateralArch',.69],
  ['firstRay',1.55],['centralRays',2.4],['lateralRays',1.25],
  ['hallux',.32],['secondToe',.106],['thirdToe',.092],
  ['fourthToe',.077],['fifthToe',.055]
]

function region(x,z){
  if(x<.16)return +(z>=0)
  if(x<.59)return 2+(z>=0)
  if(x<1.12-.14*z)return z<-.34?4:z<.36?5:6
  return z<-.29?7:8
}

// Transport the transverse axis through toe-off. The ankle-to-ball
// projection can vanish or point backwards. Keep the vertical component
// too: on a rolled foot a vertical load can have no ankle lever at all.
export function footAxis(rest,leg,index){
  const {foot,ball}=leg.ids
  const rot=f=>new Quaternion().fromArray(f.rotations,4*foot).normalize()
  const inverse=rest.rotations&&rot(rest).invert()
  const side=leg.basis.out.clone().multiplyScalar(index?-1:1)
  return frame=>{
    if(inverse&&frame.rotations)return side.clone().applyQuaternion(rot(frame).multiply(inverse)).toArray()
    // Positions alone cannot distinguish a flipped foot from a turn.
    // Follow the posed toes, falling back to the bind axis at vertical.
    const j=frame.joints,x=j[3*ball]-j[3*foot],z=j[3*ball+2]-j[3*foot+2]
    const span=Math.hypot(x,z)
    return span>.001?[z/span,0,-x/span]:side.toArray()
  }
}

// The contact set is bound in material space. At run time integrate the
// bottom of each cell, not the ankle or a single extreme vertex.
export function fitSole({anchor,triangles,jointNames},rest,leg,index){
  const sign=index?-1:1,ankle=3*leg.ids.foot,ball=3*leg.ids.ball
  const p=rest.positions,j=rest.joints
  const dx=j[ball]-j[ankle],dz=j[ball+2]-j[ankle+2]
  const span=Math.max(.035,Math.hypot(dx,dz)),fx=dx/span,fz=dz/span
  const skin=new Float32Array(p.length/3)
  for(let i=0;i<triangles.length;i+=3){
    const a=3*triangles[i],b=3*triangles[i+1],c=3*triangles[i+2]
    if(anchor[a+1]>.044)continue
    const w=Math.abs((p[b]-p[a])*(p[c+2]-p[a+2])-(p[c]-p[a])*(p[b+2]-p[a+2]))
    skin[a/3]+=w;skin[b/3]+=w;skin[c/3]+=w
  }
  const cells=pads.map(()=>[])
  const joint=t=>jointNames.indexOf(t+'_02_'+(index?'r':'l'))
  const centres=toes.map(t=>3*joint(t))
  const digital=centres.every(i=>i>=0)
  function toeCell(k){
    let nearest=0,best=Infinity
    for(const [d,i] of centres.entries()){
      const dist=(p[k]-j[i])**2+(p[k+2]-j[i+2])**2
      if(dist<best){best=dist;nearest=d}
    }
    return nearest+7
  }
  let width=0
  for(const i of leg.map){
    const k=3*i
    if(anchor[k+1]>.038||!skin[i])continue
    const x=p[k]-j[ankle],z=p[k+2]-j[ankle+2]
    const along=(x*fx+z*fz)/span,out=(x*fz-z*fx)*sign
    if(along>.52&&along<1.14)width=Math.max(width,Math.abs(out)*2)
    const id=region(along,out/(.34*span))
    cells[id>=7&&digital?toeCell(k):id].push([k,skin[i]])
  }
  const size=clamp(span*width/.0137,.42,2.3)
  const axis=footAxis(rest,leg,index)
  function sample(frame){
    const p=frame.positions
    let floor=Infinity
    const patches=[]
    for(let id=0;id<cells.length;id++){
      const cell=cells[id]
      if(!cell.length)continue
      let y=Infinity
      for(const [k] of cell)y=Math.min(y,p[k+1])
      floor=Math.min(y,floor)
      let x=0,z=0,sum=0
      for(const [k,w] of cell){
        const a=w*smooth(.009,0,p[k+1]-y)
        x+=a*p[k];z+=a*p[k+2]
        sum+=a
      }
      const k=(id===8&&!digital ? .33 : pads[id][1])*size
      patches.push({id,name:pads[id][0],y,k,x:x/sum,z:z/sum})
    }
    return {patches,floor,axis:axis(frame)}
  }
  return sample
}
