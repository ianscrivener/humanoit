import {buttonMesh,placeButtons} from './pattern-buttons.js'
import {layerTree} from './cloth-contact.js'
import {weld} from './pattern-weld.js'

const surfaces=new WeakMap()

// Make independent shading normals on opposite sides of a fold. Union
// triangle corners around each vertex through their non-crease edges only.
// The resulting copies share positions and UVs but never solver state.
function splitFolds(triangles,count,creases,mid){
  const copies=[]
  if(!creases?.length)return {indices:triangles,copies}
  const key=(a,b)=>Math.min(a,b)*count+Math.max(a,b)
  const cuts=new Set()
  for(const [a,b] of creases){
    const h=mid(a,b)
    if(h==null)continue
    cuts.add(key(a,h));cuts.add(key(h,b))
  }
  const parent=Uint32Array.from(triangles,(_,i)=>i)
  function root(i){
    while(parent[i]!==i)i=parent[i]=parent[parent[i]]
    return i
  }
  const edge=new Map()
  for(let k=0;k<triangles.length;k+=3){
    for(let j=0;j<3;j++){
      const i=k+j,h=k+(j+1)%3
      const a=triangles[i],b=triangles[h],id=key(a,b)
      if(cuts.has(id))continue
      const first=a<b?i:h,second=a<b?h:i
      const other=edge.get(id)
      if(other){
        parent[root(first)]=root(other[0])
        parent[root(second)]=root(other[1])
        edge.delete(id)
      }else edge.set(id,[first,second])
    }
  }
  const used=new Uint8Array(count),corner=new Int32Array(triangles.length).fill(-1)
  const indices=new Uint32Array(triangles.length)
  for(let i=0;i<indices.length;i++){
    const a=triangles[i],r=root(i)
    if(corner[r]<0){
      corner[r]=used[a]?count+copies.length:a
      if(used[a])copies.push(a)
      used[a]=1
    }
    indices[i]=corner[r]
  }
  return {indices,copies}
}

// The simulation mesh is intentionally coarser than skin. A long edge can
// connect two nonpenetrating samples through a convex body. Refine the
// display surface once and limit the added sample against the same collider.
// Never feed these extra vertices back into the sewing or damage model.
export function displayMesh(cloth,pattern){
  const {indices,positions}=cloth
  const base=positions.length/3,edges=[],ids=new Map()
  const refined=new Uint32Array(indices.length*4)
  function mid(i,j){
    const key=Math.min(i,j)*base+Math.max(i,j)
    if(ids.has(key))return ids.get(key)
    const id=base+edges.length/2
    edges.push(i,j);ids.set(key,id)
    return id
  }
  for(let k=0;k<indices.length;k+=3){
    const a=indices[k],b=indices[k+1],c=indices[k+2]
    const ab=mid(a,b),bc=mid(b,c),ca=mid(c,a)
    refined.set([a,ab,ca,b,bc,ab,c,ca,bc,ab,bc,ca],4*k)
  }
  const shared=base+edges.length/2
  const folds=splitFolds(refined,shared,pattern.creases,(i,j)=>ids.get(Math.min(i,j)*base+Math.max(i,j)))
  // Buttons are appended after every cloth vertex and stay out of the
  // collision shell and the solver.
  const sewn=shared+folds.copies.length,buttons=pattern.buttons?.length?buttonMesh(pattern.buttons,sewn):null
  const count=sewn+(buttons?.count??0)
  const rendered=new Float32Array(3*count)
  const output=rendered.subarray(0,3*shared)
  function expand(out,n){
    for(let i=0,k=shared*n;i<folds.copies.length;i++){
      const a=folds.copies[i]*n
      for(let j=0;j<n;j++)out[k++]=out[a+j]
    }
  }
  function sample(src,n,out=new Float32Array(n*count)){
    out.set(src)
    for(let i=0,k=base*n;i<edges.length;i+=2){
      const a=edges[i]*n,b=edges[i+1]*n
      for(let j=0;j<n;j++)out[k++]=(src[a+j]+src[b+j])*.5
    }
    if(out!==output)expand(out,n)
    return out
  }
  const uv=sample(pattern.uv,2)
  const drawn=folds.indices.length
  const append=list=>{
    if(!buttons)return list
    const all=new Uint32Array(drawn+buttons.indices.length)
    all.set(list);all.set(buttons.indices,drawn)
    return all
  }
  if(buttons)uv.set(buttons.uv,2*sewn)
  const attrs={position:rendered,normal:new Float32Array(rendered.length)}
  if(pattern.topstitch)attrs.edgeDistance=sample(pattern.topstitch,1)
  // Keep the waist binding parallel to the cut even with a scalloped hem.
  if(pattern.pleats){
    const depth=Float32Array.from({length:base},(_,i)=>Math.abs(pattern.rest2d[2*i+1]))
    attrs.edgeDistance=sample(depth,1)
  }
  for(const key of ['strain','damage','contact'])attrs[key]=new Float32Array(count)

  const shell={positions:output,indices:refined}
  const layerNormals=new Float32Array(output.length)
  let cached,dirty,torso,side
  function collisionTree(){
    if(!cached)cached=layerTree(shell)
    else if(dirty)cached.refit()
    dirty=false
    return cached
  }
  function sync(tree,layers=[],parts=null){
    dirty=true
    sample(positions,3,output)
    for(const key of ['strain','damage','contact'])sample(cloth[key],1,attrs[key])
    if(tree)clearBody(tree,parts)
    const waistbands=pattern.shirt&&tree?layers.filter(layer=>layer.waistband):[]
    const tucked=waistbands.length?tuckInto(waistbands,output,torso??=torsoFaces(),parts?.trunk??tree):null
    clearInnerLayers(pattern.shirt?layers.filter(l=>!l.waistband):layers,output,cloth.thickness,refined,layerNormals,pattern.shirt?tree:null)
    expand(rendered,3)
    if(buttons)placeButtons(pattern.buttons,output,rendered.subarray(3*sewn),cloth.thickness,tucked)
  }
  function torsoFaces(){
    const faces=[],tops=[]
    for(const {id,start,count} of pattern.groups)if(/^(front|back|placket)/.test(id)){
      let top=indices[start]
      for(let i=start;i<start+count;i++)if(pattern.rest2d[2*indices[i]+1]>pattern.rest2d[2*top+1])top=indices[i]
      tops.push(top)
      for(let i=4*start;i<4*(start+count);i++)faces.push(refined[i])
    }
    return {faces:Uint32Array.from(faces),vertices:Uint32Array.from(new Set(faces)),tops}
  }
  // 1 for the trunk, 2 for a sleeve and 3 for a point sewn to both.
  function sides(){
    const of=Uint8Array.from(pattern.panelIds,id=>/^(sleeve|cuff)/.test(pattern.groups[id].id)?2:1)
    for(const ids of weld(pattern).groups){
      const all=ids.reduce((sum,i)=>sum|of[i],0)
      for(const i of ids)of[i]=all
    }
    return of
  }
  function clearBody(body,parts){
    let tree=body
    const lift=(k,margin,reach=.015)=>{
      if(!tree.closest(output[k],output[k+1],output[k+2],Math.max(reach,margin)))return
      const {dx,dy,dz,nx,ny,nz}=tree
      const gap=dx*nx+dy*ny+dz*nz
      if(gap>=margin)return
      const depth=margin-gap
      output[k]+=depth*nx
      output[k+1]+=depth*ny
      output[k+2]+=depth*nz
    }
    // A shirt settles with extra room between the arm and the ribs. Bring its
    // own particles back over the skin that is drawn there.
    const roomy=pattern.armRoom||pattern.trousers,room=roomy?.002:0,deep=roomy?.03:.015
    const apart=pattern.armRoom&&parts?.trunk&&parts.arms?side??=sides():null
    const clear=(k,margin,on)=>{
      if(!apart)return lift(k,margin,deep)
      for(let pass=on===3?2:1;pass--;){
        if(on&1){tree=parts.trunk;lift(k,margin,deep)}
        if(on&2){tree=parts.arms;lift(k,margin,deep)}
      }
    }
    if(roomy)for(let k=0;k<3*base;k+=3)clear(k,cloth.thickness+room,apart?.[k/3])
    for(let i=0,k=3*base;i<edges.length;i+=2,k+=3){
      const a=edges[i]*3,b=edges[i+1]*3
      for(let j=0;j<3;j++)output[k+j]=(output[a+j]+output[b+j])*.5
      const x=positions[a]-positions[b],y=positions[a+1]-positions[b+1],z=positions[a+2]-positions[b+2]
      clear(k,cloth.thickness+Math.min(.005,(x*x+y*y+z*z)*1.1)+room,apart?apart[edges[i]]|apart[edges[i+1]]:0)
    }
  }
  const grain=pattern.grain?sample(pattern.grain,3):null
  const surface={attrs,uv,grain,indices:append(folds.indices),topology:append(refined),sync,collisionTree}
  surfaces.set(cloth,surface)
  return surface
}

function drawnTree(layer){
  const surface=layer.outward?surfaces.get(layer):null
  if(surface)return surface.collisionTree()
  const tree=layerTree(layer)
  tree.refit()
  return tree
}

// Check against the layer that will be drawn, including the extra curvature
// between its particles. A loose hem has a finite edge. Never project points
// that only cross its plane outside the garment.
// A shirt also clears a fitted piece underneath. Those panels can
// fold back on themselves, so only accept a face turned away from the skin.
function clearInnerLayers(layers,positions,thickness,indices,near,skin){
  for(const layer of layers){
    const surface=layer.outward?surfaces.get(layer):null
    if(!surface&&(!skin||!layer.indices?.length))continue
    const tree=drawnTree(layer)
    // Two faceted surfaces need room for folds between samples.
    const margin=Math.max(.002,layer.thickness+thickness)+.0015
    near.fill(0)
    for(let k=0;k<positions.length;k+=3){
      for(let pass=0;pass<3;pass++){
        if(!tree.closest(positions[k],positions[k+1],positions[k+2],.04))break
        const {nx,ny,nz,dx,dy,dz}=tree
        if(!surface&&(!skin.closest(positions[k],positions[k+1],positions[k+2],.1)||nx*skin.nx+ny*skin.ny+nz*skin.nz<.3))break
        const gap=nx*dx+ny*dy+nz*dz
        const lateral=dx*dx+dy*dy+dz*dz-gap*gap
        if(lateral>margin*margin||gap>margin+.006)break
        near[k]=nx;near[k+1]=ny;near[k+2]=nz
        if(gap>margin-.00001)break
        const depth=margin-gap
        positions[k]+=nx*depth
        positions[k+1]+=ny*depth
        positions[k+2]+=nz*depth
      }
    }
    clearCreases(tree,positions,indices,near)
  }
}

// Fitted bottoms are cut close to the skin, with no room for a shirt hem over
// their pockets, flies and pleats. Tuck it in. Come from outside, square to the
// skin, and flatten the cloth wherever a face of the bottoms is passed.
const reach=.12,blouse=.028,tail=.02
function tuckInto(layers,p,{faces,vertices,tops},skin){
  const trees=layers.map(drawnTree),far=new Float32Array(p.length/3).fill(blouse)
  const enters=(x,y,z,dx,dy,dz)=>trees.some(t=>t.sweep(x+dx,y+dy,z+dz,-1.5*dx,-1.5*dy,-1.5*dz,0)<1)
  // Share the space between skin and waistband evenly. It can be a few
  // millimeters at the front of trousers and almost none on tight shorts.
  const low=new Float32Array(p.length/3)
  let any=false
  for(const i of vertices){
    const k=3*i
    if(!skin.closest(p[k],p[k+1],p[k+2],reach))continue
    const {nx,ny,nz}=skin
    // Between the legs the skin faces sideways. Look from the front and back.
    let gap=0
    for(const t of trees)gap=Math.max(gap,reach*(1-t.sweep(p[k]-skin.dx+nx*reach,p[k+1]-skin.dy+ny*reach,p[k+2]-skin.dz+nz*reach,-nx*reach,-ny*reach,-nz*reach,0)))
    if(gap||enters(p[k],p[k+1],p[k+2],0,0,nz<0?-reach:reach)){
      far[i]=0;any=true
      low[i]=gap?Math.max(.0004,Math.min(.003,.3*gap-.0005)):.001
    }
  }
  if(!any)return null
  // Seated, the hem can reach past the legs of short shorts. Whatever the
  // waistband cuts off from the shoulders is inside them too.
  const hangs=new Uint8Array(far.length)
  for(const i of tops)if(far[i])hangs[i]=1
  for(let changed=true;changed;){
    changed=false
    for(let k=0;k<faces.length;k+=3){
      if(!(hangs[faces[k]]|hangs[faces[k+1]]|hangs[faces[k+2]]))continue
      for(let j=k;j<k+3;j++)if(far[faces[j]]&&!hangs[faces[j]])hangs[faces[j]]=changed=1
    }
  }
  for(const i of vertices)if(far[i]&&!hangs[i]){far[i]=0;low[i]=.001}
  const lengths=new Float32Array(faces.length)
  for(let k=0;k<faces.length;k++){
    const a=3*faces[k],b=3*faces[k-k%3+(k+1)%3]
    lengths[k]=Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])
  }
  // Distance along the cloth from the marked points, and where it came from.
  const spread=(distance,limit,carry)=>{
    for(let changed=true,pass=0;changed&&pass<200;pass++){
      changed=false
      for(let k=0;k<faces.length;k++){
        let a=faces[k],b=faces[k-k%3+(k+1)%3]
        if(distance[a]>distance[b])[a,b]=[b,a]
        const d=distance[a]+lengths[k]
        if(d>=limit||d>=distance[b]-1e-7)continue
        distance[b]=d;changed=true
        carry(a,b)
      }
    }
  }
  const under=Float32Array.from(far,v=>v?0:Infinity),from=Int32Array.from(under,(_,i)=>i)
  // Bring the cloth in gradually above the waistband, so it slips behind the
  // edge instead of crossing it.
  spread(far,blouse,(a,b)=>low[b]=low[a])
  for(const i of vertices)if(far[i]<blouse){
    const k=3*i
    if(!skin.closest(p[k],p[k+1],p[k+2],reach))continue
    const {nx,ny,nz,dx,dy,dz}=skin,t=far[i]/blouse,out=t*t*(3-2*t),lift=low[i]*(1-out)
    p[k]+=nx*lift-dx*(1-out);p[k+1]+=ny*lift-dy*(1-out);p[k+2]+=nz*lift-dz*(1-out)
  }
  // Only a short tail stays under the waistband. Gather the rest behind it.
  spread(under,Infinity,(a,b)=>from[b]=under[b]>tail?from[a]:b)
  for(const i of vertices)if(from[i]!==i)p.copyWithin(3*i,3*from[i],3*from[i]+3)
  // A button half behind the edge would sit in the waistband.
  return i=>far[i]<.006
}

// A triangle can straddle a sharp fold even when all three points clear it.
// Only probe centroids where the nearby inner normals diverge significantly.
function clearCreases(tree,p,indices,near){
  for(let i=0;i<indices.length;i+=3){
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2]
    const x=near[a]+near[b]+near[c]
    const y=near[a+1]+near[b+1]+near[c+1]
    const z=near[a+2]+near[b+2]+near[c+2]
    const length2=x*x+y*y+z*z
    if(length2<.5||length2>8.5)continue
    if(!tree.closest((p[a]+p[b]+p[c])/3,(p[a+1]+p[b+1]+p[c+1])/3,(p[a+2]+p[b+2]+p[c+2])/3,.004))continue
    const {dx,dy,dz,nx,ny,nz}=tree
    const gap=nx*dx+ny*dy+nz*dz
    const along=x*nx+y*ny+z*nz
    if(gap>=.0006||along<=.5)continue
    const amount=Math.min(.0015,(.0006-gap)/along)
    for(const k of [a,b,c]){
      p[k]+=amount*x
      p[k+1]+=amount*y
      p[k+2]+=amount*z
    }
  }
}

