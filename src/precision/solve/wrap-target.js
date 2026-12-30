// The part of a registered scan a skin template may follow. Hair strands,
// cut edges and closed caps are surfaces too, and a closest-point query
// cannot tell them from skin. Remove them once, before matching.
import {DoubleSide,Ray,Triangle,Vector3} from 'three'

// Integer cells in a shared hash. Deterministic and small enough for a
// multi-million vertex scan, unlike a Map of string keys.
export function grid(p,size,ids){
  const n=ids?ids.length:p.length/3
  let bits=10
  while(1<<bits<n*2)bits++
  const mask=(1<<bits)-1,head=new Int32Array(1<<bits).fill(-1),next=new Int32Array(n)
  const cell=v=>Math.floor(v/size)
  const hash=(x,y,z)=>(Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791))&mask
  for(let k=n-1;k>=0;k--){
    const i=3*(ids?ids[k]:k),h=hash(cell(p[i]),cell(p[i+1]),cell(p[i+2]))
    next[k]=head[h];head[h]=k
  }
  // Visit every point within radius. The radius cannot exceed the cell size.
  return (x,y,z,radius,visit)=>{
    const a=cell(x-radius),b=cell(x+radius),c=cell(y-radius),d=cell(y+radius),e=cell(z-radius),f=cell(z+radius)
    for(let X=a;X<=b;X++)for(let Y=c;Y<=d;Y++)for(let Z=e;Z<=f;Z++){
      for(let k=head[hash(X,Y,Z)];k>=0;k=next[k]){
        const id=ids?ids[k]:k,i=3*id
        if(cell(p[i])!==X||cell(p[i+1])!==Y||cell(p[i+2])!==Z)continue
        const d2=(p[i]-x)**2+(p[i+1]-y)**2+(p[i+2]-z)**2
        if(d2<=radius*radius&&visit(id,d2)===true)return true
      }
    }
    return false
  }
}

// Texture seams duplicate vertices. Join exact copies so a seam is not
// mistaken for a hole and normals stay continuous across it.
function weld(p){
  const n=p.length/3,bits=new Int32Array(p.buffer,p.byteOffset,p.length)
  let size=1024
  while(size<2*n)size*=2
  const table=new Int32Array(size).fill(-1),same=new Uint32Array(n)
  for(let i=0;i<n;i++){
    const j=3*i
    let h=Math.imul(bits[j],73856093)^Math.imul(bits[j+1],19349663)^Math.imul(bits[j+2],83492791)
    h=(h^h>>>15)&size-1
    while(table[h]>=0){
      const k=3*table[h]
      if(p[k]===p[j]&&p[k+1]===p[j+1]&&p[k+2]===p[j+2])break
      h=h+1&size-1
    }
    if(table[h]<0)table[h]=i
    same[i]=table[h]
  }
  return same
}

export function vertexNormals(p,t,same){
  const n=new Float32Array(p.length)
  for(let f=0;f<t.length;f+=3){
    const i=3*t[f],j=3*t[f+1],k=3*t[f+2]
    const x=p[j]-p[i],y=p[j+1]-p[i+1],z=p[j+2]-p[i+2]
    const u=p[k]-p[i],v=p[k+1]-p[i+1],w=p[k+2]-p[i+2]
    const a=y*w-z*v,b=z*u-x*w,c=x*v-y*u
    for(let h=0;h<3;h++){
      const q=3*(same?same[t[f+h]]:t[f+h])
      n[q]+=a;n[q+1]+=b;n[q+2]+=c
    }
  }
  for(let i=0;i<n.length;i+=3){
    const s=same?3*same[i/3]:i,length=Math.hypot(n[s],n[s+1],n[s+2])
    // A copy always follows its original, which is already normalized.
    if(s!==i){n[i]=n[s];n[i+1]=n[s+1];n[i+2]=n[s+2]}
    else if(length){n[i]/=length;n[i+1]/=length;n[i+2]/=length}
  }
  return n
}

// Open edges. Around an interior vertex every neighbour is entered once and
// left once, so hashed neighbour sums cancel without storing any edges.
function openVertices(t,same,count){
  const sum=new Int32Array(count),open=new Uint8Array(count)
  const hash=i=>Math.imul(i+1,0x9e3779b1)^Math.imul(i+7,0x85ebca6b)>>>13
  for(let f=0;f<t.length;f+=3){
    const a=same[t[f]],b=same[t[f+1]],c=same[t[f+2]]
    if(a===b||b===c||a===c)continue
    sum[a]+=hash(b)-hash(c);sum[b]+=hash(c)-hash(a);sum[c]+=hash(a)-hash(b)
  }
  for(let i=0;i<count;i++)open[i]=+(sum[i]!==0)
  return open
}

function spread(p,flags,radius,mark){
  const ids=[]
  for(let i=0;i<flags.length;i++)if(flags[i])ids.push(i)
  if(!ids.length)return
  const near=grid(p,radius,Uint32Array.from(ids))
  let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(const i of ids)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],p[3*i+k]);hi[k]=Math.max(hi[k],p[3*i+k])}
  for(let i=0;i<p.length/3;i++){
    const j=3*i
    if(mark[i]||p[j]<lo[0]-radius||p[j]>hi[0]+radius||p[j+1]<lo[1]-radius||p[j+1]>hi[1]+radius||
      p[j+2]<lo[2]-radius||p[j+2]>hi[2]+radius)continue
    if(near(p[j],p[j+1],p[j+2],radius,()=>true))mark[i]=1
  }
}

export const strandWidth=.8
// Flags per scan vertex: 1 strand, 2 border.
export function classifyScan(bvh){
  const p=bvh.geometry.attributes.position.array,t=bvh.geometry.index.array,count=p.length/3
  const same=weld(p),normal=vertexNormals(p,t,same)
  const used=new Uint8Array(count)
  for(const i of t)used[i]=1
  // Strands are the only surfaces whose opposite wall is under a millimetre
  // away. Smooth skin cannot be one, so only test where normals disagree.
  const size=1.5,cells=new Map(),keys=new Float64Array(count)
  for(let i=0;i<count;i++){
    if(!used[i])continue
    const j=3*i,key=(Math.floor(p[j]/size)+512)+1024*(Math.floor(p[j+1]/size)+512)+1048576*(Math.floor(p[j+2]/size)+512)
    keys[i]=key
    let c=cells.get(key)
    if(!c)cells.set(key,c=[0,0,0,0])
    c[0]+=normal[j];c[1]+=normal[j+1];c[2]+=normal[j+2];c[3]++
  }
  const thin=new Uint8Array(count),ray=new Ray()
  let tested=0
  for(let i=0;i<count;i++){
    if(!used[i])continue
    if(same[i]!==i){thin[i]=thin[same[i]];continue}
    const c=cells.get(keys[i])
    if(Math.hypot(c[0],c[1],c[2])>.93*c[3])continue
    tested++
    const j=3*i
    ray.direction.set(-normal[j],-normal[j+1],-normal[j+2])
    ray.origin.fromArray(p,j).addScaledVector(ray.direction,.01)
    if(bvh.raycastFirst(ray,DoubleSide,0,strandWidth))thin[i]=1
  }
  const strand=thin.slice()
  spread(p,thin,.6,strand)
  // A cut neck is either open or closed with a cap that faces down.
  const cut=openVertices(t,same,count)
  let floor=Infinity
  for(let i=0;i<count;i++)if(used[i])floor=Math.min(floor,p[3*i+1])
  for(let i=0;i<count;i++)if(!used[i])cut[i]=0
  else if(normal[3*i+1]<-.8&&p[3*i+1]<floor+12)cut[i]=1
  const border=cut.slice()
  spread(p,cut,4,border)
  const flags=new Uint8Array(count)
  for(let i=0;i<count;i++)flags[i]=strand[i]|border[i]<<1
  return {p,t,normal,flags,used,tested}
}

// Keep the original BVH so a strand, cut or second sheet in the way can
// veto a match. Removing those triangles first would hide that uncertainty.
export function wrapTarget(bvh){
  const scan=classifyScan(bvh),{p,t,normal,flags}=scan
  const hit={point:new Vector3()},u=new Vector3(),a=new Vector3(),b=new Vector3(),c=new Vector3(),bary=new Vector3()
  const flag=f=>flags[t[3*f]]|flags[t[3*f+1]]|flags[t[3*f+2]]
  // Interpolate normals to avoid importing the stair steps of a quantized scan.
  function closest(x,y,z,limit,out){
    if(!bvh.closestPointToPoint(u.set(x,y,z),hit,0,limit))return false
    const j=3*hit.faceIndex,A=3*t[j],B=3*t[j+1],C=3*t[j+2]
    if(!Triangle.getBarycoord(hit.point,a.fromArray(p,A),b.fromArray(p,B),c.fromArray(p,C),bary))return false
    let X=0,Y=0,Z=0
    for(const [i,w] of [[A,bary.x],[B,bary.y],[C,bary.z]]){X+=w*normal[i];Y+=w*normal[i+1];Z+=w*normal[i+2]}
    const length=Math.hypot(X,Y,Z)||1
    hit.point.toArray(out)
    out[3]=X/length;out[4]=Y/length;out[5]=Z/length
    out[6]=flag(hit.faceIndex)
    return true
  }
  return {scan,closest,flag}
}
