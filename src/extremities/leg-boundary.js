import {BufferGeometry,BufferAttribute,Vector3,Box3,Line3,Ray,DoubleSide} from 'three'
import {MeshBVH,CENTER,ExtendedTriangle} from 'three-mesh-bvh'

const v=()=>new Vector3()
// Work in a right-handed copy of the tibial frame. All distances are metres.
export function project(space,src,out,off=0){
  const {ankle,out:l,up:h,front:f}=space
  for(let i=0;i<src.length;i+=3){
    const x=src[i]-ankle.x,y=src[i+1]-ankle.y,z=src[i+2]-ankle.z
    out[off++]=l.x*x+l.y*y+l.z*z
    out[off++]=h.x*x+h.y*y+h.z*z
    out[off++]=f.x*x+f.y*y+f.z*z
  }
}

// One refittable tree for the already solved muscles, bones and envelope.
// The indirect triangle order preserves the identity of each solid.
export function boundary(bindings,faces,skin,basis){
  const fixed=bindings.filter(b=>b.part.kind==='bone'||b.part.layer).map(b=>b.shell?.output??b.part)
  const cuts=fixed.map(({id,indices,positions})=>({id,indices,positions}))
  const skinMap=new Map()
  const skinFaces=faces.map(i=>{
    if(!skinMap.has(i))skinMap.set(i,skinMap.size)
    return skinMap.get(i)
  })
  const ids=[...skinMap.keys()]
  const outer={id:'skin',positions:new Float32Array(ids.length*3),indices:skinFaces}
  cuts.push(outer)
  const p=new Float32Array(cuts.reduce((x,t)=>x+t.positions.length,0))
  const indices=new Uint32Array(cuts.reduce((x,t)=>x+t.indices.length,0)),owner=new Int32Array(indices.length/3)
  let j=0,off=0
  for(const [i,t] of cuts.entries()){
    const idx=t.indices
    for(let k=0;k<idx.length;k++)indices[j+k]=off/3+idx[k]
    owner.fill(i,j/3,(j+idx.length)/3)
    t.offset=off;off+=t.positions.length;j+=idx.length
    t.near=v();t.normal=v();t.d=Infinity;t.cluster=[]
  }
  let restBreadth,spread
  const belly=cuts.find(c=>c.id==='soleus')
  const reflected=v().crossVectors(basis.up,basis.front).dot(basis.out)<0
  function update(skin,space){
    const q=outer.positions
    for(let i=0;i<ids.length;i++){
      const k=ids[i]*3
      q[3*i]=skin[k];q[3*i+1]=skin[k+1];q[3*i+2]=skin[k+2]
    }
    for(const t of cuts)project(space,t.positions,p,t.offset)
    if(tree)tree.refit()
    if(belly){
      let lo=Infinity,hi=-Infinity
      for(let k=belly.offset;k<belly.offset+belly.positions.length;k+=3){
        if(p[k+1]>.48*basis.length&&p[k+1]<.74*basis.length){
          lo=Math.min(lo,p[k]);hi=Math.max(hi,p[k])
        }
      }
      if(hi>lo)restBreadth??=hi-lo
      spread=Math.max(0,Math.min(.15*basis.length,hi-lo-(restBreadth??0)))
    }
  }
  let tree
  update(skin,basis)
  const g=new BufferGeometry()
  g.setIndex(new BufferAttribute(indices,1))
  g.setAttribute('position',new BufferAttribute(p,3))
  tree=new MeshBVH(g,{indirect:true,strategy:CENTER,maxLeafTris:5})
  const hit=v(),dif=v(),box=new Box3(),segment=new Line3(),u=v(),w=v()
  const used=[],ray=new Ray(v(),v().set(.97,.133,.092).normalize())
  const inside=(c,at)=>{
    ray.origin.copy(at)
    let hits=0
    for(const h of tree.raycast(ray,DoubleSide))if(cuts[owner[h.faceIndex]]===c)hits++
    return hits%2
  }
  let point,maxD
  const trim={
    intersectsBounds:b=>box.intersectsBox(b),
    // A leaf can mix solids. Its distance bounds the next hit on each
    // one separately. Visit faces in tree order to keep shared-edge ties.
    intersectsRange(offset,count,_inside,_depth,_node,leaf){
      // Leave slack in squared metres for the float32 bounds.
      const bound=leaf.clampPoint(point,hit).distanceToSquared(point)-1e-8
      if(bound>maxD)return false
      for(let j=offset;j<offset+count;j++){
        const i=tree.resolveTriangleIndex(j),c=cuts[owner[i]]
        if(bound>c.d)continue
        const t=get(i)
        t.closestPointToPoint(point,hit)
        const d=point.distanceToSquared(hit)
        if(!(d<maxD&&d<c.d))continue
        if(!(c.d<Infinity))used.push(c)
        c.d=d;c.near.copy(hit);t.getNormal(c.normal)
      }
      return false
    }
  }
  // Signed distance, once per nearby object. At a concave seam the
  // nearest triangle's normal alone can be ambiguous; check parity only
  // on a closed solid, not the cropped femur or the open skin patch.
  function clear(at,reach,act){
    point=at;maxD=reach*reach
    box.min.copy(at).addScalar(-reach);box.max.copy(at).addScalar(reach)
    tree.shapecast(trim)
    for(const c of used){
      const gap=Math.sqrt(c.d)
      dif.subVectors(at,c.near)
      if((c===outer)!==reflected)c.normal.negate()
      let sign=Math.sign(c.normal.dot(dif))||1
      if(sign<0&&c!==outer&&c.id!=='femur'&&!inside(c,at))sign=1
      if(gap>1e-8)dif.multiplyScalar(sign/gap)
      else dif.copy(c.normal)
      act(gap*sign,dif)
      c.d=Infinity
    }
    used.length=0
  }
  const tri=new ExtendedTriangle()
  function get(i){
    const k=i*3
    tri.a.fromArray(p,indices[k]*3)
    tri.b.fromArray(p,indices[k+1]*3)
    tri.c.fromArray(p,indices[k+2]*3)
    return tri
  }
  let head,tail,planeA,planeB,unbound
  const midpoint=v()
  const casts={
    intersectsBounds:b=>box.intersectsBox(b),
    intersectsTriangle(t,i){
      const {a,b,c}=t,{min,max}=box
      if(Math.max(a.x,b.x,c.x)<min.x||Math.min(a.x,b.x,c.x)>max.x||
        Math.max(a.y,b.y,c.y)<min.y||Math.min(a.y,b.y,c.y)>max.y||
        Math.max(a.z,b.z,c.z)<min.z||Math.min(a.z,b.z,c.z)>max.z)return
      if(Math.max(a.dot(head),b.dot(head),c.dot(head))<planeA||
        !unbound&&Math.min(a.dot(tail),b.dot(tail),c.dot(tail))>planeB)return
      const item=cuts[owner[i]]
      if(!item.cluster.length){used.push(item);item.d=Infinity}
      item.cluster.push(i)
      t.closestPointToPoint(midpoint,hit)
      const d=hit.distanceToSquared(midpoint)
      if(d<item.d){item.d=d;item.anchor=i}
    }
  }
  function plane(t,axis){
    const distance=t.closestPointToSegment(segment,u,w)
    if(distance<1e-10)t.getNormal(axis)
    else axis.subVectors(u,w).multiplyScalar(1/distance)
    return distance
  }
  function depth(t,n){return Math.min(t.a.dot(n),t.b.dot(n),t.c.dot(n))}
  // One support plane can often separate the whole patch, not only a
  // single triangle. Check all three corners of every candidate; at a
  // ridge keep individual planes rather than trusting the patch normal.
  function constrain(a,b,reach,apply){
    segment.start=a.at;segment.end=b.at
    head=a.axis;tail=b.axis;unbound=!!a.web
    planeA=head.dot(a.at)-.00015;planeB=tail.dot(b.at)+.00015
    midpoint.addVectors(a.at,b.at).multiplyScalar(.5)
    box.min.copy(a.lo3).min(b.lo3).addScalar(-.00016)
    box.max.copy(a.hi3).max(b.hi3).addScalar(.00016)
    tree.shapecast(casts)
    for(const c of used){
      const axis=c.normal
      const closest=plane(get(c.anchor),axis)
      const high=Math.max(a.at.dot(axis),b.at.dot(axis))
      let roof=Infinity
      const limit=high+closest*.85
      for(const i of c.cluster){
        const t=get(i)
        const h=depth(t,axis)
        if(h>=limit){
          roof=Math.min(roof,h)
          continue
        }
        const len=plane(t,dif)
        if(len<=reach)apply(dif,depth(t,dif),Math.max(a.at.dot(dif),b.at.dot(dif)))
      }
      if(roof<high+reach)apply(axis,roof,high)
      c.cluster.length=0;c.d=Infinity
    }
    used.length=0
  }
  const straight=new Ray(v(),v().set(0,0,1))
  function profile(at){
    const limits=Object.create(null)
    straight.origin.copy(at).z=-basis.length
    for(const h of tree.raycast(straight,DoubleSide)){
      const id=cuts[owner[h.faceIndex]].id
      const list=limits[id]??=[]
      list.push(h.point.z)
    }
    for(const q of Object.values(limits))q.sort((a,b)=>a-b)
    return limits
  }
  return {update,clear,constrain,profile,get spread(){return spread??0}}
}
