// Puts a garment read by clothing-source.js on the editor's MetaHuman body as it
// was made. Afterwards it moves by its own bone weights.

const maxVertices=40000 // of a garment, the limit of own-skin.js
const farthestOut=4     // m from the origin: nothing of a character lies further
const sameJointMm=2     // furthest a joint of the garment's body may be from the character's
const sewn=5e-5,sewCell=.005   // m: open edges this close are one seam; the cell of their search
const maxInfluences=12  // of a vertex, the limit of own-skin.js

const fail=message=>{throw Error(message)}

const point=(a,i)=>[a[3*i],a[3*i+1],a[3*i+2]]
// Unreal centimetres, z up and left handed, to metres, y up, front +z, left +x.
const upright=a=>Float64Array.from(a,(_,i)=>a[i-i%3+[0,2,1][i%3]]/100)

// visit(i) for every point within the radius.
function grid(points,cell){
  const key=(x,y,z)=>((x+512)*1024+y+512)*1024+z+512
  const cells=new Map()
  for(let i=0;i<points.length/3;i++){
    const k=key(...point(points,i).map(v=>Math.floor(v/cell)))
    if(!cells.has(k))cells.set(k,[])
    cells.get(k).push(i)
  }
  return (p,radius,visit)=>{
    const lo=p.map(v=>Math.floor((v-radius)/cell)),hi=p.map(v=>Math.floor((v+radius)/cell))
    for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++)
      for(const i of cells.get(key(x,y,z))??[])
        if(Math.hypot(points[3*i]-p[0],points[3*i+1]-p[1],points[3*i+2]-p[2])<=radius)visit(i)
  }
}

function worldJoints(skeleton){
  const turn=([x,y,z,w],[a,b,c])=>{
    const u=2*(y*c-z*b),v=2*(z*a-x*c),t=2*(x*b-y*a)
    return [a+w*u+y*t-z*v,b+w*v+z*u-x*t,c+w*t+x*v-y*u]
  }
  const times=([x,y,z,w],[a,b,c,d])=>[w*a+x*d+y*c-z*b,w*b-x*c+y*d+z*a,w*c+x*b-y*a+z*d,w*d-x*a-y*b-z*c]
  const out=[]
  for(const {parent,rotation,translation} of skeleton){
    const above=out[parent]
    out.push(above?{rotation:times(above.rotation,rotation),
      position:turn(above.rotation,translation).map((v,k)=>v+above.position[k])}
      :{rotation,position:translation})
  }
  return new Map(skeleton.map((joint,i)=>[joint.name,upright(out[i].position)]))
}

// Before any search of space: a huge coordinate would never end one. The garment
// and the skeleton are in centimetres.
function checkSizes(garment,skeleton,model){
  if(garment.meshVertex.length>maxVertices)fail('the garment has '+garment.meshVertex.length+
    ' vertices, more than the '+maxVertices+' which can be worn.')
  const within=(values,limit)=>values.every(v=>Math.abs(v)<=limit)
  if(![garment.positions,...skeleton.map(j=>j.translation)].every(a=>within(a,100*farthestOut)))
    fail('the package has coordinates far outside a character.')
  if(!within(model.restPositions,farthestOut)||!within(model.restJoints,farthestOut))
    fail('this character has coordinates far outside a character.')
}

// The garment in mesh vertices, without those no triangle uses.
function meshCloth(garment){
  const compact=new Map(),first=[]
  garment.meshVertex.forEach((id,s)=>{if(!compact.has(id)){compact.set(id,first.length);first.push(s)}})
  const vertex=Uint32Array.from(garment.meshVertex,id=>compact.get(id))
  const cloth=upright(Float64Array.from({length:3*first.length},(_,i)=>garment.positions[3*first[i/3|0]+i%3]))
  return {first,vertex,cloth,clothTriangles:Uint32Array.from(garment.triangles,s=>vertex[s])}
}

// The result in the vertices of the package. points: of its mesh vertices.
// source: the weights by mesh vertex, on the joints of the skeleton.
function worn(garment,source,skeleton,vertex,points,model,joint){
  const names=[],slot=new Map(),n=source.influences
  const indices=new Uint16Array(vertex.length*n),shares=new Float32Array(vertex.length*n)
  garment.meshVertex.forEach((id,s)=>{
    for(let k=0;k<n;k++){
      const w=source.weights[id*n+k]
      if(!w)continue
      const name=skeleton[source.indices[id*n+k]].name
      if(!slot.has(name))slot.set(name,names.push(name)-1)
      indices[s*n+k]=slot.get(name)
      shares[s*n+k]=w
    }
  })
  return {
    positions:Float32Array.from({length:3*vertex.length},(_,i)=>points[3*vertex[i/3|0]+i%3]),
    skin:{joints:names,bindJoints:names.flatMap(name=>Array.from(point(model.restJoints,joint(name)))),
      influences:n,indices,weights:shares}
  }
}

// The vertices of the edges which only one triangle has. vertexOf: UV seams
// split vertices, so edges are told apart by mesh vertex.
export function openEdges(triangles,vertexOf){
  const edges=new Map()
  for(let i=0;i<triangles.length;i+=3)for(let k=0;k<3;k++){
    const a=triangles[i+k],b=triangles[i+(k+1)%3],m=vertexOf?vertexOf[a]:a,n=vertexOf?vertexOf[b]:b
    if(m===n)continue
    const key=m<n?m+','+n:n+','+m
    edges.set(key,edges.has(key)?null:[a,b])
  }
  return [...new Set([...edges.values()].flatMap(ends=>ends??[]))]
}

// Panels of cloth are sewn where their open edges lie on each other. Returns one
// number for the vertices of such a place, and its own for every other vertex.
export function seams(points,triangles){
  const count=points.length/3,border=new Uint8Array(count),used=new Set(triangles)
  for(const v of openEdges(triangles))border[v]=1
  const root=Int32Array.from({length:count},(_,i)=>i)
  const find=v=>{
    while(root[v]!==v)v=root[v]=root[root[v]]
    return v
  }
  const close=grid(points,sewCell)
  for(const v of used)close(point(points,v),sewn,k=>{if(used.has(k))root[find(k)]=find(v)})
  // A place with a vertex inside a panel is left as it is.
  const inside=new Set()
  for(const v of used)if(!border[v])inside.add(find(v))
  return Int32Array.from({length:count},(_,v)=>inside.has(find(v))?v:find(v))
}

// The weights of the garment by mesh vertex, the vertices of one seam sharing
// their mean, so that the seam stays shut when the body moves.
function sewnSkin(garment,first,group){
  const {skin}=garment,n=skin.influences,places=new Map()
  group.forEach((g,v)=>{
    if(!places.has(g))places.set(g,[])
    places.get(g).push(garment.meshVertex[first[v]])
  })
  const records=[]
  let width=n
  for(const ids of places.values()){
    if(ids.length<2){
      records.push([ids,Array.from({length:n},(_,k)=>[skin.indices[ids[0]*n+k],skin.weights[ids[0]*n+k]])])
      continue
    }
    const sum=new Map()
    for(const id of ids)for(let k=id*n;k<(id+1)*n;k++)
      if(skin.weights[k])sum.set(skin.indices[k],(sum.get(skin.indices[k])??0)+skin.weights[k])
    const kept=[...sum].sort((a,b)=>b[1]-a[1]).slice(0,maxInfluences),total=kept.reduce((s,x)=>s+x[1],0)
    records.push([ids,kept.map(([j,w])=>[j,w/total])])
    width=Math.max(width,kept.length)
  }
  const size=(garment.meshVertex.reduce((a,b)=>Math.max(a,b),0)+1)*width
  const indices=new Uint16Array(size),weights=new Float32Array(size)
  for(const [ids,list] of records)for(const id of ids)list.forEach(([j,w],k)=>{
    indices[id*width+k]=j
    weights[id*width+k]=w
  })
  return {influences:width,indices,weights}
}

// The points of the garment stay where the author put them, with the author's
// weights. The joints tell the size of a body, not its volume: a fuller body with
// the same joints is not refused.
// garment and skeleton: as clothing-source.js reads them. model: the editor's
// body as {jointNames,restPositions,restJoints}.
export function wearAsStored({garment,skeleton},model){
  checkSizes(garment,skeleton,model)
  const joints=new Map(model.jointNames.map((name,i)=>[name,i]))
  const joint=name=>joints.get(name)??fail('this character has no '+name+' joint.')
  const world=worldJoints(skeleton)
  const {first,vertex,cloth,clothTriangles}=meshCloth(garment)
  const source=sewnSkin(garment,first,seams(cloth,clothTriangles))
  const result=worn(garment,source,skeleton,vertex,cloth,model,joint)
  for(const name of result.skin.joints){
    const from=world.get(name),to=point(model.restJoints,joint(name))
    const away=1000*Math.hypot(...from.map((x,a)=>x-to[a]))
    if(!(away<=sameJointMm))fail('it was made for another body: the '+name+' joint is '+
      away.toFixed(1)+' mm from that of this character.')
  }
  return result
}
