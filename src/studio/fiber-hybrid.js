import {Vector3,BufferAttribute,BufferGeometry} from 'three'

// Rank in the posed portrait frame, independent of camera, atlas resolution
// and viewport LOD. Keep a sample of the outer envelope in each neighborhood
// before adding a second, denser pass. The same ordered indices drive the
// GLB, complementary atlas and preview. Guide strokes and lashes stay whole.
export function hybridRibbons(mesh){
  const {layer,roots,segments,points,shaved}=mesh.userData.faceFibers
  if(shaved||!roots.length)return []
  if(layer==='lashes')return roots.map((_,i)=>i)
  const brow=layer==='brows',fine=layer==='vellus',lip=layer==='mustache'
  const normal=mesh.geometry.attributes.normal,stations=segments+1
  const p=new Vector3(),q=p.clone(),base=p.clone(),n=p.clone()
  const bins=new Map(),keep=[]
  let budget=0,inner=Infinity,outer=0
  if(brow)for(let i=0;i<roots.length;i++){
    const distance=Math.abs(points[3*i*stations])
    inner=Math.min(inner,distance)
    outer=Math.max(outer,distance)
  }
  for(let i=0;i<roots.length;i++){
    if(roots[i].guide){keep.push(i);continue}
    const first=i*stations
    base.fromArray(points,3*first).multiplyScalar(1000)
    if(normal)n.fromBufferAttribute(normal,2*first).normalize()
    else n.set(0,0,1)
    let height=0,length=0
    q.copy(base)
    for(let s=1;s<=segments;s++){
      p.fromArray(points,3*(first+s)).multiplyScalar(1000)
      length+=p.distanceTo(q)
      q.copy(p)
      height=Math.max(height,p.sub(base).dot(n))
    }
    // Very short stubble and ordinary fuzz have little parallax. Bias
    // lower-face budgets toward longer styles and preserve the side contour.
    if(length<(fine?1.2:brow?.1:.35))continue
    const lift=Math.min(1,height/(brow?.7:2))
    // A skin projection foreshortens most along the cheek contour and
    // outer brow. Spend more of the triangle budget there, using local
    // surface orientation and the actual fitted brow span.
    const profile=1-Math.abs(n.z)
    const span=brow?(Math.abs(points[3*first])-inner)/Math.max(1e-6,outer-inner):0
    const tail=Math.max(0,(span-.65)/.35)
    const edge=fine?0:profile*profile+tail
    if(brow)budget+=.22+.2*edge
    else if(fine)budget+=.014
    else budget+=(lip?.08:.025)+.085*Math.min(1,length/6)+.17*edge
    const cell=brow?2:3.5
    const id=[base.x,base.y,base.z].map(v=>Math.floor(v/cell)).join(',')
    if(!bins.has(id))bins.set(id,[])
    const score=1.5*lift+Math.log1p(height)+.32*Math.log1p(length)+.65*profile+2.2*edge
    bins.get(id).push({i,score})
  }
  const candidates=[]
  const order=(a,b)=>b.score-a.score||a.i-b.i
  for(const bin of bins.values()){
    bin.sort(order).forEach((entry,rank)=>{
      entry.score/=1+.45*rank
      candidates.push(entry)
    })
  }
  candidates.sort(order)
  for(let i=0;i<Math.min(candidates.length,Math.ceil(budget));i++)keep.push(candidates[i].i)
  return keep.sort((a,b)=>a-b)
}

// Sweep the retained brow paths with four smoothly shaded sides. A single
// ribbon disappears when viewed along its plane. The ring centroid stays on
// the original strand at each station, including the attachment and tip.
export function browVolume(mesh,curves){
  const geometry=new BufferGeometry()
  const {segments,points,widths}=mesh.userData.faceFibers
  const attr=mesh.geometry.attributes
  const stations=segments+1,vertices=4*stations*curves.length
  const indices=new (vertices>65535?Uint32Array:Uint16Array)(24*segments*curves.length)
  const position=new Float32Array(3*vertices),normal=new Float32Array(3*vertices)
  const colors=attr.color.itemSize,color=new Float32Array(colors*vertices),uv=new Float32Array(2*vertices)
  const center=new Vector3(),axis=center.clone(),across=center.clone(),up=center.clone(),v=center.clone()
  let vertex=0,index=0
  for(const curve of curves){
    for(let s=0;s<=segments;s++){
      const i=curve*stations+s
      center.fromArray(points,3*i)
      axis.fromArray(points,3*(s===segments?i:i+1)).sub(v.fromArray(points,3*(s?i-1:i))).normalize()
      if(!axis.lengthSq())axis.set(1,0,0)
      across.crossVectors(v.fromBufferAttribute(attr.normal,2*i),axis)
      if(across.lengthSq()<1e-8)across.crossVectors(v.set(0,1,0),axis)
      if(across.lengthSq()<1e-8)across.crossVectors(v.set(1,0,0),axis)
      across.normalize()
      up.crossVectors(axis,across)
      for(let k=0;k<4;k++,vertex++){
        v.copy(k%2?up:across).multiplyScalar(k<2?1:-1)
        v.toArray(normal,3*vertex)
        v.multiplyScalar(widths[i]*.5).add(center).toArray(position,3*vertex)
        for(let c=0;c<colors;c++)color[colors*vertex+c]=Math.min(1,Math.max(0,attr.color.array[2*i*colors+c]))
        uv[2*vertex]=k/4;uv[2*vertex+1]=attr.uv.getY(2*i)
        if(s===segments)continue
        const next=vertex+(k===3?-3:1)
        indices.set([vertex,next,vertex+4,vertex+4,next,next+4],index)
        index+=6
      }
    }
  }
  geometry.setIndex(new BufferAttribute(indices,1))
  for(const [key,array,size] of [['position',position,3],['normal',normal,3],['color',color,colors],['uv',uv,2]])
    geometry.setAttribute(key,new BufferAttribute(array,size))
  return geometry
}
