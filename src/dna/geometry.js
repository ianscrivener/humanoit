import {controlFrame} from '../character/body-tree.js'
import {Reader,Writer,equalBytes,requireDNA} from './format.js'

// A lower-LOD point has a barycentric anchor and a displacement in the
// tangent / bitangent / normal frame of that exact LOD-0 driver triangle.
export function transfer(archive,lod,p){
  return transferFrames(archive['ids'+lod],archive['w'+lod],archive['delta'+lod],p)
}
export function transferFrames(ids,w,offset,p,out=new Float32Array(ids.length)){
  for(let k=0;k<ids.length;k+=3){
    const a=3*ids[k],b=3*ids[k+1],c=3*ids[k+2]
    let tx=p[b]-p[a],ty=p[b+1]-p[a+1],tz=p[b+2]-p[a+2]
    const vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2]
    let nx=ty*vz-tz*vy,ny=tz*vx-tx*vz,nz=tx*vy-ty*vx
    const length=Math.hypot(tx,ty,tz),area=Math.hypot(nx,ny,nz)
    requireDNA(length>1e-10&&area>1e-12,'A driver triangle collapsed on the neutral mesh.')
    tx/=length;ty/=length;tz/=length
    nx/=area;ny/=area;nz/=area
    const u=w[k],v=w[k+1],s=w[k+2],x=offset[k],y=offset[k+1],z=offset[k+2]
    out[k]=p[a]*u+p[b]*v+p[c]*s+tx*x+(ny*tz-nz*ty)*y+nx*z
    out[k+1]=p[a+1]*u+p[b+1]*v+p[c+1]*s+ty*x+(nz*tx-nx*tz)*y+ny*z
    out[k+2]=p[a+2]*u+p[b+2]*v+p[c+2]*s+tz*x+(nx*ty-ny*tx)*y+nz*z
  }
  return out
}

// Accumulate polygon area normals before selecting headless body indices.
// Paired seam normals then agree in the separate and combined files.
export function polygonNormals(p,faces){
  const out=new Float32Array(p.length)
  for(let k=0;k<faces.length;k+=4){
    const i=faces[k]*3,j=faces[k+1]*3,h=faces[k+2]*3
    const end=faces[k+3]<0?3:4,l=end===3?h:faces[k+3]*3
    const ax=p[h]-p[i],ay=p[h+1]-p[i+1],az=p[h+2]-p[i+2]
    const bx=p[l]-p[j],by=p[l+1]-p[j+1],bz=p[l+2]-p[j+2]
    const x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx
    for(let q=0;q<end;q++){
      const a=faces[k+q]*3
      out[a]+=x;out[a+1]+=y;out[a+2]+=z
    }
  }
  for(let i=0;i<out.length;i+=3){
    const len=Math.hypot(out[i],out[i+1],out[i+2])
    requireDNA(len>1e-11,'A neutral body vertex has no usable area normal.')
    out[i]/=len;out[i+1]/=len;out[i+2]/=len
  }
  return out
}

export function checkSkin(skin,n){
  const {offsets,jointIds,weights}=skin??{}
  requireDNA(offsets?.length===n+1&&offsets[0]===0&&offsets[n]===weights?.length&&
    jointIds?.length===weights.length&&weights.length<=12*n,'Expected the complete welded body skin.')
  for(let v=0;v<n;v++){
    const first=offsets[v],end=offsets[v+1]
    requireDNA(end>first&&end-first<=12,'Invalid influence count.')
    let total=0
    for(let k=first;k<end;k++){
      requireDNA(Number.isInteger(jointIds[k])&&jointIds[k]>=0&&jointIds[k]<342&&weights[k]>=0&&weights[k]<=1.001,'Invalid bone index or weight.')
      total+=weights[k]
    }
    requireDNA(Math.abs(total-1)<.001,'Body weights must sum to one.')
  }
}

export function reduceSkin(archive,lod,skin,parents){
  const ids=archive['ids'+lod],w=archive['w'+lod],rules=archive.jointRules[lod-1]
  const n=ids.length/3,limit=archive.limits[lod]
  const offsets=new Uint32Array(n+1),weights=new Float32Array(n*limit),jointIds=new Uint16Array(n*limit)
  const local=new Float64Array(342),active=[]
  const snap=archive['seam'+lod],match=new Int32Array(n).fill(-1)
  for(let j=0;j<snap.length;j+=2)match[snap[j]]=snap[j+1]
  let cursor=0
  for(let i=0;i<n;i++){
    const locked=match[i]>=0
    for(let a=i*3;a<i*3+(locked?1:3);a++){
      const id=locked?match[i]:ids[a],scale=locked?1:w[a]
      if(scale<=0)continue
      for(let j=skin.offsets[id];j<skin.offsets[id+1];j++){
        const value=scale*skin.weights[j]
        if(!value)continue
        let src=skin.jointIds[j]
        while(src>0&&rules[src].length===0)src=parents[src]
        const targets=rules[src]
        for(const [joint,ratio]of targets){
          if(ratio<=0)continue
          if(!local[joint])active.push(joint)
          local[joint]+=value*ratio
        }
      }
    }
    active.sort((a,b)=>local[b]-local[a]||a-b)
    let sum=0
    for(let j=0;j<active.length&&j<limit;j++){
      const joint=active[j],v=local[joint]
      if(j&&v<.0001)break
      sum+=v
      weights[cursor]=v
      jointIds[cursor++]=joint
    }
    requireDNA(sum>0,'A lower LOD lost its joint influences.')
    for(let j=offsets[i];j<cursor;j++)weights[j]/=sum
    offsets[i+1]=cursor
    for(const joint of active)local[joint]=0
    active.length=0
  }
  return {offsets,weights:weights.subarray(0,cursor),jointIds:jointIds.subarray(0,cursor)}
}

function writeSkin(w,skin,ids,n,limit){
  const {offsets,jointIds,weights}=skin
  w.u16(limit);w.u32(n)
  for(let i=0;i<n;i++){
    const vertex=ids?ids[i]:i,start=offsets[vertex],end=offsets[vertex+1]
    w.u32(end-start)
    for(let j=start;j<end;j++)w.float(weights[j])
    w.u32(end-start)
    for(let j=start;j<end;j++)w.u16(jointIds[j])
  }
}
export function writeGeometry(b,m,archive,variant){
  const w=new Writer(variant==='combined'?8000000:5000000)
  requireDNA(m.restPositions?.length===3*54412,'Expected 54,412 welded neutral positions.')
  const rest=Float32Array.from(m.restPositions,v=>v*100)
  requireDNA(rest.every(v=>Math.abs(v)<=1000),'Invalid neutral surface coordinates.')
  checkSkin(m.skin,54412)
  const parents=b.parents.map((_,i)=>controlFrame(b,i))
  w.u32(4)
  for(let lod=0;lod<4;lod++){
    const ids=variant==='body'?archive['bodyIndex'+lod]:null
    const pos=lod===0?rest:transfer(archive,lod,rest)
    const n=polygonNormals(pos,archive.faces[lod])
    const skin=lod===0?m.skin:reduceSkin(archive,lod,m.skin,parents)
    const size=w.p
    w.u32(0)
    w.xyz(pos,ids)
    w.raw(archive[variant+lod+'UV'])
    w.xyz(n,ids)
    w.raw(archive[variant+lod+'Topology'])
    writeSkin(w,skin,ids,ids?.length??pos.length/3,archive.limits[lod])
    w.u32(0) // No facial blend shapes in either body archetype.
    w.view.setUint32(size,w.p-size-4)
  }
  return w.result()
}

function readSkin(r,n,expected,fixed){
  const limit=r.u16()
  requireDNA(fixed||limit===expected,'Invalid skin maximum for this LOD.')
  r.expect(n,'skin vertex')
  const capacity=fixed?Math.floor((r.bytes.length-r.p-8*n-4)/6):n*limit
  const offsets=new Uint32Array(n+1),jointIds=new Uint16Array(capacity),weights=new Float32Array(capacity)
  let cursor=0
  const seen=new Uint32Array(342)
  for(let i=0;i<n;i++){
    const count=r.u32()
    requireDNA(count>0&&count<=(fixed?342:limit)&&cursor+count<=capacity,'Invalid influence count at vertex '+i+'.')
    let sum=0
    for(let j=0;j<count;j++){
      const value=r.float(1.001)
      requireDNA(value>=(fixed?-1e-6:0),'Negative skin influence.')
      weights[cursor+j]=value
      sum+=value
    }
    // One vertex on the stock combined LOD 1 has total weight .99863946.
    // Only the low LODs have a wider tolerance for discarded influences.
    requireDNA(Math.abs(sum-1)<(limit===12?.001:.002),'Skin influences do not sum to one.')
    r.expect(count,'skin joint')
    for(let j=0;j<count;j++){
      const joint=r.u16()
      requireDNA(joint<342&&seen[joint]!==i+1,'Unknown or duplicate skin joint.')
      seen[joint]=i+1
      jointIds[cursor++]=joint
    }
    offsets[i+1]=cursor
  }
  return {offsets,jointIds:jointIds.subarray(0,cursor),weights:weights.subarray(0,cursor)}
}

export function readGeometry(data,archive,variant,fixed){
  const r=new Reader(data),meshes=[]
  r.expect(4,'LOD mesh')
  for(let lod=0;lod<4;lod++){
    const part=new Reader(r.take(r.u32()))
    const count=variant==='body'?archive['bodyIndex'+lod].length:archive.counts[lod]
    const positions=part.xyz(count,1000)
    const uv=archive[variant+lod+'UV']
    // The original UV and face layout are required for body-to-vertex
    // correspondence. Reject a re-indexed mesh even if its count matches.
    requireDNA(equalBytes(part.take(uv.length),uv)||fixed,'Unexpected UV layout at LOD '+lod+'.')
    const normals=part.xyz(count,1.01)
    const topology=archive[variant+lod+'Topology']
    requireDNA(equalBytes(part.take(topology.length),topology)||fixed,'Unexpected face topology at LOD '+lod+'.')
    const skin=readSkin(part,count,archive.limits[lod],fixed)
    part.expect(0,'blend shape')
    part.done()
    meshes.push({positions,normals,skin})
  }
  r.done()
  return meshes
}
