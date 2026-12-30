import {Matrix4,Vector3} from 'three'
import {overlap} from '../math/triangle-overlap.js'

// Index the lower envelope of the upper crowns and gum. Cells only reject
// distant triangles. Contacts are computed on the original 3D surfaces.
function contactIndex(p,indices,crowns,top,highest,gap){
  const side=128,units=1250
  const xCell=t=>Math.max(0,Math.min(side-1,Math.floor(t*units)+64))
  const zCell=t=>Math.max(0,Math.min(side-1,Math.floor((t-.092)*units)+64))
  const grid=new Array(side*side)
  // Lower bounds on the upper surface let an open jaw skip entire
  // regions. Only visit a cell that could improve the current contact.
  const floor=new Float64Array(grid.length).fill(Infinity)
  let lowest=Infinity
  const upperEnd=crowns[14].first
  const bounds=new Float64Array(upperEnd/3*5)
  const seen=new Uint32Array(upperEnd/3)
  for(let face=0;face<upperEnd;face+=3){
    const a=indices[face]*3,b=indices[face+1]*3,c=indices[face+2]*3
    if(a>=top.wall*3)break
    const y=Math.min(p[a+1],p[b+1],p[c+1])
    if(y>=highest+gap)continue
    const ax=p[a],az=p[a+2],bx=p[b],bz=p[b+2],cx=p[c],cz=p[c+2]
    if((bx-ax)*(cz-az)<=(bz-az)*(cx-ax))continue
    const x0=Math.min(ax,bx,cx),x1=Math.max(ax,bx,cx),z0=Math.min(az,bz,cz),z1=Math.max(az,bz,cz)
    lowest=Math.min(lowest,y)
    const id=face/3,o=id*5
    bounds[o]=x0;bounds[o+1]=x1;bounds[o+2]=z0;bounds[o+3]=z1;bounds[o+4]=y
    const left=xCell(x0),right=xCell(x1),last=zCell(z1)
    for(let z=zCell(z0);z<=last;z++)for(let x=left;x<=right;x++){
      const k=z*side+x
      floor[k]=Math.min(floor[k],y)
      const bucket=grid[k]??=[]
      bucket.push(id)
    }
  }
  function intrusion({first,last}){
    let best=-gap
    for(let f=first;f<last;f+=3){
      const i=indices[f]*3,j=indices[f+1]*3,k=indices[f+2]*3
      const y=Math.max(p[i+1],p[j+1],p[k+1])
      if(y-lowest<=best)continue
      const xi=p[i],zi=p[i+2],xj=p[j],zj=p[j+2],xk=p[k],zk=p[k+2]
      if((xj-xi)*(zk-zi)>=(zj-zi)*(xk-xi))continue
      const x0=Math.min(xi,xj,xk),x1=Math.max(xi,xj,xk),z0=Math.min(zi,zj,zk),z1=Math.max(zi,zj,zk)
      const left=xCell(x0),right=xCell(x1),lastRow=zCell(z1)
      for(let z=zCell(z0);z<=lastRow;z++)for(let x=left;x<=right;x++){
        const cell=z*side+x
        if(y-floor[cell]<=best)continue
        const refs=grid[cell]
        for(let n=0;n<refs.length;n++){
          const id=refs[n],o=id*5
          if(y-bounds[o+4]<=best||seen[id]===f)continue
          seen[id]=f
          if(x0>bounds[o+1]||x1<bounds[o]||z0>bounds[o+3]||z1<bounds[o+2])continue
          const a=id*3
          best=overlap(p,indices[a]*3,indices[a+1]*3,indices[a+2]*3,i,j,k,best)
        }
      }
    }
    return best+gap
  }

  return {intrusion,seen,lowest}
}

export function fitContacts(positions,indices,crowns,relative,arches){
  const frame=new Matrix4()
  if(relative)frame.fromArray(relative)
  const [top,bottom]=arches
  const inverse=frame.clone().invert().elements
  const p=positions.slice(0,bottom.gums*3),v=new Vector3()
  let highest=-Infinity
  for(let i=bottom.start*3;i<p.length;i+=3){
    v.fromArray(p,i).applyMatrix4(frame).toArray(p,i)
    highest=Math.max(highest,v.y)
  }
  const gap=.000105
  const {intrusion,seen}=contactIndex(p,indices,crowns,top,highest,gap)
  const row=crowns.slice(14)
  // A protruding canine can force its opposite far below its neighbours.
  // Make room on the lingual side before lowering any single crown. Both
  // gum and teeth follow the same smooth deformation field, evaluated in
  // the lower arch's own frame. Recheck clearance on the actual triangles.
  let relief=row.map(c=>intrusion(c))
  for(let pass=0;pass<3;pass++){
    const zones=[]
    for(let i=3;i<=10;i++){
      const excess=relief[i]-.00245
      if(excess<=0)continue
      const o=row[i].start*3,x=positions[o],z=positions[o+2]
      const nx=x*1.16,nz=Math.max(.004,z-.092)
      const scale=.00105*Math.tanh(excess/.0021)/Math.hypot(nx,nz)
      zones.push({x,z,dx:scale*nx,dz:scale*nz})
    }
    if(!zones.length)break
    for(let i=bottom.start*3;i<bottom.wall*3;i+=3){
      const x=positions[i],z=positions[i+2]
      let dx=0,dz=0,total=0
      for(const zone of zones){
        const weight=Math.exp(-((x-zone.x)**2+(z-zone.z)**2)/.000119)
        dx+=weight*zone.dx
        dz+=weight*zone.dz
        total+=weight
      }
      positions[i]-=dx/Math.max(1,total)
      positions[i+2]-=dz/Math.max(1,total)
      if(i<bottom.gums*3)v.fromArray(positions,i).applyMatrix4(frame).toArray(p,i)
    }
    seen.fill(0)
    relief=row.map(c=>intrusion(c))
  }
  for(let i=0;i<row.length;i++){
    const move=relief[i]
    if(move===0)continue
    const {start,end}=row[i]
    for(let j=start*3;j<end*3;j+=3){
      positions[j]-=inverse[4]*move
      positions[j+1]-=inverse[5]*move
      positions[j+2]-=inverse[6]*move
    }
  }
  return relief
}

// Sliding the lower jaw across or in front of the upper teeth can close
// the rest-pose clearance. Keep the entire moving arch rigid as it slides.
const sliding=new WeakMap()
const slidingGap=.000035
export function slidingContact(shape,relative){
  const {positions,indices,crowns,arches}=shape
  const [top,bottom]=arches
  let state=sliding.get(shape)
  if(!state){
    const p=new Float64Array(positions)
    const index=contactIndex(p,indices,crowns,top,Infinity,slidingGap)
    state={...index,p,range:{first:crowns[14].first,last:indices.length}}
    sliding.set(shape,state)
  }
  const {p,range,seen,intrusion,lowest}=state
  const point=new Vector3()
  let highest=-Infinity
  for(let i=bottom.start*3;i<bottom.wall*3;i+=3){
    point.fromArray(positions,i).applyMatrix4(relative).toArray(p,i)
    highest=Math.max(highest,point.y)
  }
  if(highest-lowest<=-slidingGap)return 0
  seen.fill(0)
  return intrusion(range)
}
