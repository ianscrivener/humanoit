// Refits a garment with its own skin, made on one body, to another body with the
// same vertices. Each point of the cloth follows the patch of skin around it,
// with the turn of that patch. Beside skin of another part, such as a wide skirt
// by the hands, it follows the nearest skin of its own part. With none of that
// in reach, or far from all skin, it follows the skin of its own joints. Where
// the author left the cloth over the skin, the skin which steers it is raised
// until the cloth clears it, so that layers move together. Footwear keeps its
// shape. Metres, in the rest space of the model. The result is computed, never
// stored.
import {BufferAttribute,BufferGeometry,Triangle,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {wearerRef} from './garment-wearer.js'

const band=.03,spread=1.4        // a patch reaches spread × the distance to the skin, plus band
const cell=.02                   // of the search for skin around a point
const coarse=.08,fine=.07        // a wider search than fine goes through coarse cells
const kinship=6                  // the most steps in the skeleton between kin joints
const close=.1                   // beyond this distance to the skin the trust fades out
const patch=512,budget=12e6      // the most skin in the row of a point, and about the most in all rows
const feather=.2                 // the share of a thinned patch which fades in, at most
const kept=4,keptRows=16e6       // the bindings held for copies of a garment, and their rows
const reach=.08                  // how far around a sunk point the steering skin is raised
const cap=.003,rounds=5          // the most clearance which is won back, and how often it is tried
const enough=.0001               // a lack below this ends the lift
const furthest=.01               // skin is raised at most this far, about twice the largest lack on real bodies
const touching=.03               // only cloth this close to the skin takes part in it
const below=.003  // footwear reaches this far under the skin of the feet
const same=.0001                 // the step of a wearer record, with its rounding
const footJoint=/^(foot|ball|.*toe.*)_([lr])$/

const smooth=t=>{
  const u=Math.min(1,Math.max(0,t))
  return u*u*(3-2*u)
}
const key=(x,y,z)=>((x+512)*1024+y+512)*1024+z+512
function cellsOf(points,ids,size){
  const cells=new Map()
  for(const i of ids){
    const k=key(Math.floor(points[3*i]/size),Math.floor(points[3*i+1]/size),Math.floor(points[3*i+2]/size))
    const list=cells.get(k)
    if(list)list.push(i)
    else cells.set(k,[i])
  }
  return cells
}

// The smooth normal of each vertex, not yet of unit length, and the side by
// which it points out. A vertex in no triangle has none.
function vertexNormals(triangles,points){
  const normals=new Float64Array(points.length)
  let volume=0
  for(let f=0;f<triangles.length;f+=3){
    const a=3*triangles[f],b=3*triangles[f+1],c=3*triangles[f+2]
    const ux=points[b]-points[a],uy=points[b+1]-points[a+1],uz=points[b+2]-points[a+2]
    const vx=points[c]-points[a],vy=points[c+1]-points[a+1],vz=points[c+2]-points[a+2]
    const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx
    for(const i of [a,b,c]){normals[i]+=x;normals[i+1]+=y;normals[i+2]+=z}
    volume+=points[a]*x+points[a+1]*y+points[a+2]*z
  }
  // The winding is not assumed: the volume tells which way is out.
  return {normals,side:volume<0?-1:1}
}

// Returns find(x,y,z,normal): the closest skin to a point. It writes the smooth
// unit normal there and returns the face and the height of the point above it,
// or nothing when the skin is farther than touching.
function skinSurface(triangles,points){
  const {normals,side}=vertexNormals(triangles,points)
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(points,3))
  geometry.setIndex(new BufferAttribute(triangles,1))
  const tree=new MeshBVH(geometry,{indirect:true,setBoundingBox:false})
  const p=new Vector3(),target={point:new Vector3()},bary=new Vector3(),triangle=new Triangle()
  return (x,y,z,normal)=>{
    const hit=tree.closestPointToPoint(p.set(x,y,z),target,0,touching)
    if(!hit||hit.distance>touching)return
    const f=hit.faceIndex,a=triangles[3*f],b=triangles[3*f+1],c=triangles[3*f+2]
    triangle.a.fromArray(points,3*a);triangle.b.fromArray(points,3*b);triangle.c.fromArray(points,3*c)
    triangle.getBarycoord(hit.point,bary)
    for(let k=0;k<3;k++)normal[k]=bary.x*normals[3*a+k]+bary.y*normals[3*b+k]+bary.z*normals[3*c+k]
    const length=side*(Math.hypot(normal[0],normal[1],normal[2])||1)
    for(let k=0;k<3;k++)normal[k]/=length
    return {face:f,above:normal[0]*(x-hit.point.x)+normal[1]*(y-hit.point.y)+normal[2]*(z-hit.point.z)}
  }
}

// The garments of one character share the surface of its body. The runtime may
// write the next body into the same array, so a surface is known by its values.
const surfaces=new WeakMap()
function surfaceOf(triangles,positions){
  let kept=surfaces.get(triangles)
  if(!kept)surfaces.set(triangles,kept=[])
  const at=kept.findIndex(({points})=>points.length===positions.length&&
    points.every((v,i)=>v===Math.fround(positions[i])))
  let entry
  if(at<0){
    const points=Float32Array.from(positions)
    entry={points,find:skinSurface(triangles,points)}
  }else [entry]=kept.splice(at,1)
  // The author's body and the one worn now.
  kept.unshift(entry)
  kept.length=Math.min(kept.length,2)
  return entry.find
}

function words(text){
  const raw=atob(text),out=new Uint16Array(raw.length/2)
  for(let i=0;i<out.length;i++)out[i]=raw.charCodeAt(2*i)|raw.charCodeAt(2*i+1)<<8
  return out
}

// The share of each foot, [left, right], in the weights of each vertex.
function footShares(names,count,influences){
  const side=names.map(name=>{
    const match=footJoint.exec(name)
    return match?match[2]==='l'?0:1:-1
  })
  const out=[new Float64Array(count),new Float64Array(count)]
  for(let v=0;v<count;v++){
    let all=0
    influences(v,(joint,weight)=>{
      all+=weight
      if(side[joint]>=0)out[side[joint]][v]+=weight
    })
    if(all)for(const share of out)share[v]/=all
  }
  return out
}

// A fixed priority from 0 to 1 for each skin vertex. A large patch is steered by
// its lowest: the same ones for every point of the cloth, spread over the skin.
// Vertices which are near follow each other in Morton order, and turning the
// bits of their places around pulls them apart.
function priorities(X,ids){
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  for(const i of ids)for(let a=0;a<3;a++){
    low[a]=Math.min(low[a],X[3*i+a]);high[a]=Math.max(high[a],X[3*i+a])
  }
  const span=Math.max(...high.map((v,a)=>v-low[a]))||1
  const code=new Float64Array(X.length/3)
  for(const i of ids)for(let a=0;a<3;a++){
    const q=Math.min(1023,Math.floor((X[3*i+a]-low[a])/span*1024))
    for(let b=0;b<10;b++)code[i]+=(q>>b&1)*2**(3*b+a)
  }
  const bits=Math.ceil(Math.log2(ids.length))
  const out=new Float64Array(X.length/3)
  ids.slice().sort((i,j)=>code[i]-code[j]).forEach((i,place)=>{
    for(let b=0;b<bits;b++)out[i]+=(place>>b&1)/2**(b+1)
  })
  return out
}

// Searches the skin of the author around a point. near and distances hold what
// around() has found.
function skinSearch(X,ids){
  const cells=cellsOf(X,ids,cell)
  const near=new Uint32Array(ids.length),distances=new Float64Array(ids.length)
  // For far cloth and large patches only, so built when first asked for.
  let built
  function wide(){
    if(built)return built
    const priority=priorities(X,ids)
    // The order in which the fine cells give their vertices.
    const place=i=>key(Math.floor(X[3*i]/cell),Math.floor(X[3*i+1]/cell),Math.floor(X[3*i+2]/cell))
    const ranked=Uint32Array.from(ids.slice().sort((i,j)=>place(i)-place(j)))
    const rank=new Uint32Array(X.length/3),ranks=new Uint32Array(ids.length),byRank=new Float64Array(ids.length)
    ranked.forEach((i,at)=>rank[i]=at)
    const clusters=Array.from(cellsOf(X,ids,coarse).values(),list=>{
      const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
      for(const i of list)for(let a=0;a<3;a++){
        box[a]=Math.min(box[a],X[3*i+a]);box[a+3]=Math.max(box[a+3],X[3*i+a])
      }
      return {box,ids:Uint32Array.from(list.sort((i,j)=>priority[i]-priority[j]))}
    })
    return built={priority,ranked,rank,ranks,byRank,clusters}
  }
  // The squares of the distances to the closest and the farthest of a box.
  const closest=([a,b,c,d,e,f],x,y,z)=>Math.max(a-x,0,x-d)**2+Math.max(b-y,0,y-e)**2+Math.max(c-z,0,z-f)**2
  const farthest=([a,b,c,d,e,f],x,y,z)=>Math.max(x-a,d-x)**2+Math.max(y-b,e-y)**2+Math.max(z-c,f-z)**2
  const squared=(i,x,y,z)=>(X[3*i]-x)**2+(X[3*i+1]-y)**2+(X[3*i+2]-z)**2
  const distance=(i,x,y,z)=>Math.hypot(X[3*i]-x,X[3*i+1]-y,X[3*i+2]-z)
  let found=0
  const take=(i,x,y,z,r)=>{
    const d=distance(i,x,y,z)
    if(d<=r){near[found]=i;distances[found++]=d}
  }
  function cube(x,y,z,r){
    found=0
    for(let a=Math.floor((x-r)/cell);a<=Math.floor((x+r)/cell);a++)
      for(let b=Math.floor((y-r)/cell);b<=Math.floor((y+r)/cell);b++)
        for(let c=Math.floor((z-r)/cell);c<=Math.floor((z+r)/cell);c++){
          for(const i of cells.get(key(a,b,c))??[])take(i,x,y,z,r)
        }
  }
  // How far the search for the closest skin goes.
  let last=0
  for(let r=.01;r<.4;r*=1.6)last=r
  // The distance to the closest skin vertex, or Infinity beyond the search.
  function nearest(x,y,z){
    let least=Infinity
    for(let r=.01;r<fine&&least===Infinity;r*=1.6){
      cube(x,y,z,r)
      for(let h=0;h<found;h++)if(distances[h]<least)least=distances[h]
    }
    if(least<Infinity)return least
    let best=last
    for(const {box,ids} of wide().clusters){
      if(closest(box,x,y,z)>best*best)continue
      for(const i of ids){
        if(squared(i,x,y,z)>best*best*1.000001)continue
        const d=distance(i,x,y,z)
        if(d<=best)best=least=d
      }
    }
    return least
  }
  // The distance to the closest skin of the own part of a point, up to best, or
  // Infinity. Skin which is kin in part counts as farther away, the more so the
  // less it is kin, so that the distance changes smoothly from point to point.
  function nearestKin(x,y,z,kinOfSkin,best){
    let least=Infinity
    for(const {box,ids} of wide().clusters){
      if(closest(box,x,y,z)>best*best)continue
      for(const i of ids){
        if(squared(i,x,y,z)>best*best*1.000001)continue
        const d=distance(i,x,y,z)
        if(d>best)continue
        const far=d+(1-kinOfSkin(i))*last
        if(far<=best)best=least=far
      }
    }
    return least
  }
  const within=[]
  // Finds the skin within r, in the order of the fine cells, or of a patch of
  // more than limit vertices the part which steers. Returns the share of the
  // patch which that part is: 1 or more for all of it.
  function around(x,y,z,r,limit){
    if(r<fine){
      cube(x,y,z,r)
      return limit/found
    }
    const {priority,ranked,rank,ranks,byRank,clusters}=wide()
    let size=0
    within.length=0
    for(const cluster of clusters){
      const {box,ids}=cluster
      if(closest(box,x,y,z)>r*r)continue
      within.push(cluster)
      if(farthest(box,x,y,z)<=r*r)size+=ids.length
      else for(const i of ids)if(squared(i,x,y,z)<=r*r)size++
    }
    const share=limit/size
    found=0
    if(share<1){
      for(const {ids} of within)for(const i of ids){
        if(priority[i]>=share)break
        take(i,x,y,z,r)
      }
      return share
    }
    let n=0
    for(const {ids} of within)for(const i of ids){
      const d=distance(i,x,y,z)
      if(d<=r){byRank[rank[i]]=d;ranks[n++]=rank[i]}
    }
    for(const at of ranks.subarray(0,n).sort()){near[found]=ranked[at];distances[found++]=byRank[at]}
    return share
  }
  return {nearest,nearestKin,around,near,distances,count:()=>found,priority:()=>wide().priority,end:last}
}

// Marks the joints at most kinship steps from a joint. Skin of such joints
// belongs to the same part of the body as cloth of that joint.
function kinOf(parents,joint){
  const up=new Map()
  for(let a=joint,d=0;a>=0&&d<=kinship;a=parents[a],d++)up.set(a,d)
  return Uint8Array.from(parents,(_,b)=>{
    for(let a=b,d=0;a>=0&&d<=kinship;a=parents[a],d++)if(up.has(a))return d+up.get(a)<=kinship?1:0
    return 0
  })
}

// Returns kin(v,i): how much skin vertex i belongs to the same part as cloth
// point v, 0 up to a quarter of its weights on kin joints and 1 from a half.
// offsets, jointIds, weights: of the body. joints, ids, raw, n: of the cloth.
function kinReader({offsets,jointIds,weights},{joints,ids,raw,n},parents,count){
  // Without a skeleton all skin is kin.
  if(!parents)return ()=>1
  const kins=[]
  // The share of each joint of the skin which is kin to the current point. It is
  // kept while the next point has the same joints and weights.
  const kinShare=new Float64Array(count),known=new Int32Array(count)
  let last=-1,stamp=0,own=0
  const alike=(a,b)=>{
    for(let k=0;k<n;k++)if(ids[a*n+k]!==ids[b*n+k]||raw[a*n+k]!==raw[b*n+k])return false
    return true
  }
  return (v,i)=>{
    if(v!==last){
      if(last<0||!alike(v,last)){
        stamp++
        own=0
        for(let c=v*n;c<v*n+n;c++){
          own+=raw[c]
          if(raw[c])kins[ids[c]]??=kinOf(parents,joints[ids[c]])
        }
      }
      last=v
    }
    let all=0,related=0
    for(let k=offsets[i];k<offsets[i+1];k++){
      const joint=jointIds[k]
      if(known[joint]!==stamp){
        known[joint]=stamp
        let sum=0
        for(let c=v*n;c<v*n+n;c++)if(raw[c]&&kins[ids[c]][joint])sum+=raw[c]
        kinShare[joint]=sum/own
      }
      all+=weights[k];related+=weights[k]*kinShare[joint]
    }
    return smooth(4*related/(all||1)-1)
  }
}

// The skin which steers each used point of the cloth, as rows of vertex ids and
// weights, the radius of its patch, and how far the patch is trusted: 1 where
// skin of its own part is near, 0 beyond the search for it. A marked point is
// beside skin of another part; kinTo(v,i) tells what of vertex i is its own.
// X: the author's body.
export function steering(skin,points,used,X,body,model){
  const count=points.length/3,{offsets,jointIds,weights}=model.skin,t=body.triangles
  const skinUsed=[...new Set(t)]
  const {nearest,nearestKin,around,near,distances,count:found,priority,end:reachEnd}=skinSearch(X,skinUsed)
  const area=new Float64Array(X.length/3)
  for(let f=0;f<t.length;f+=3){
    const a=3*t[f],b=3*t[f+1],c=3*t[f+2]
    const ux=X[b]-X[a],uy=X[b+1]-X[a+1],uz=X[b+2]-X[a+2],vx=X[c]-X[a],vy=X[c+1]-X[a+1],vz=X[c+2]-X[a+2]
    const third=Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)/6
    for(let k=0;k<3;k++)area[t[f+k]]+=third
  }
  const joints=skin.joints.map(name=>body.jointNames.indexOf(name))
  const ids=words(skin.indices),raw=words(skin.weights),n=skin.influences
  const scratch=new Float64Array(body.jointNames.length)
  const wanted=new Uint8Array(count)
  for(const v of used)wanted[v]=1
  const limit=Math.min(patch,Math.floor(budget/used.length))
  const parents=body.parents?.length?body.parents:null
  const cloth={joints,ids,raw,n},jointCount=body.jointNames.length
  const kin=kinReader({offsets,jointIds,weights},cloth,parents,jointCount)
  const trust=new Float64Array(count),marked=new Uint8Array(count)
  const rowStart=new Uint32Array(count+1),radius=new Float64Array(count)
  let rowIds=new Uint32Array(1024),rowWeights=new Float32Array(1024),rows=0
  const row=new Float64Array(skinUsed.length),kinOfRow=new Float64Array(skinUsed.length)
  // Of the patch listed last: where its row ends, its weight and what of that
  // is not kin, and the distance to its closest kin.
  let end=0,sum=0,outside=0,kinAt=Infinity
  // Writes the row of point v from the skin within r of it, and returns the
  // share of the patch which steers. onlyKin: each weighs as much as it is kin.
  function patchOf(v,r,onlyKin){
    const share=around(points[3*v],points[3*v+1],points[3*v+2],r,limit),size=found()
    if(rows+size>rowIds.length){
      const length=Math.max(2*rowIds.length,rows+size)
      const moreIds=new Uint32Array(length),moreWeights=new Float32Array(length)
      moreIds.set(rowIds);moreWeights.set(rowWeights)
      rowIds=moreIds;rowWeights=moreWeights
    }
    const order=share<1?priority():null
    end=rows;sum=0;outside=0;kinAt=Infinity
    for(let h=0;h<size;h++){
      const i=near[h]
      // In a thinned patch the last to stay fade in, so that the patch of the
      // point beside this one differs little. Less so near the limit.
      let fade=1
      if(order){
        if(order[i]>=share)continue
        fade=Math.min(1,(share-order[i])/(share*Math.min(feather,1-share)))
      }
      // Skin which moves with other joints, like an arm beside the trunk,
      // hardly counts.
      let alike=0,all=0
      for(let k=offsets[i];k<offsets[i+1];k++){
        all+=weights[k];alike+=Math.min(weights[k],scratch[jointIds[k]])
      }
      alike/=all||1
      const fall=1-(distances[h]/r)**2,weight=fall*fall*area[i]*(alike*alike+1e-4)*fade
      const s=kin(v,i),counted=onlyKin?weight*s:weight
      outside+=weight*(1-s)
      kinAt=Math.min(kinAt,distances[h]+(1-s)*reachEnd)
      if(counted>0){rowIds[end]=i;row[end-rows]=counted;kinOfRow[end-rows]=s;end++;sum+=counted}
    }
    return share
  }
  for(let v=0;v<count;v++){
    rowStart[v]=rows
    if(!wanted[v])continue
    const x=points[3*v],y=points[3*v+1],z=points[3*v+2]
    const least=nearest(x,y,z)
    // Cloth far from all skin follows its joints only.
    if(least===Infinity)continue
    const r=radius[v]=least*spread+band
    for(let k=v*n;k<v*n+n;k++)scratch[joints[ids[k]]]+=raw[k]/65535
    const share=patchOf(v,r,false)
    // How far the closest skin of the own part is, where it matters.
    let own=least
    if(outside>0){
      own=kinAt
      // The closest kin may be outside the patch, or left out by the thinning.
      if(share<1||own>r)own=Math.min(own,nearestKin(x,y,z,i=>kin(v,i),Math.min(own,reachEnd)))
      if(own>reachEnd)own=Infinity
      if(outside/sum>1e-3||own>least+1e-9){
        marked[v]=1
        if(own===Infinity){end=rows;sum=0}
        // Kin farther away than other skin needs a wider patch.
        else if(own>least+1e-9)patchOf(v,radius[v]=own*spread+band,true)
        else{
          let at=rows
          sum=0
          for(let k=rows;k<end;k++){
            const weight=row[k-rows]*kinOfRow[k-rows]
            if(weight>0){rowIds[at]=rowIds[k];row[at-rows]=weight;at++;sum+=weight}
          }
          end=at
        }
      }else own=least
    }
    for(let k=v*n;k<v*n+n;k++)scratch[joints[ids[k]]]=0
    // An empty row must not be trusted: it has nothing to follow.
    if(!sum)end=rows
    for(let k=rows;k<end;k++)rowWeights[k]=row[k-rows]/sum
    trust[v]=sum?smooth((reachEnd-own)/(reachEnd-close)):0
    rows=end
  }
  rowStart[count]=rows
  // A body drag keeps one skin object, whose arrays another evaluation of the
  // body may rewrite meanwhile. lift() asks later, so kinTo reads a copy.
  const kinTo=marked.includes(1)?kinReader({offsets:offsets.slice(),jointIds:jointIds.slice(),
    weights:weights.slice()},cloth,parents,jointCount):null
  return {rowStart,rowIds:rowIds.slice(0,rows),rowWeights:rowWeights.slice(0,rows),radius,area,skinUsed,trust,marked,kinTo}
}

// What cloth with a trust below 1 falls back to: for each of its joints the
// skin of that joint, or of the nearest ancestor which has some. For the points
// of rest the rows of sources which they mix, by their own weights.
function jointSkin(skin,rest,count,skinUsed,body,model){
  const {offsets,jointIds,weights}=model.skin,n=skin.influences,ids=words(skin.indices),raw=words(skin.weights)
  const skinned=new Uint8Array(body.jointNames.length)
  for(const i of skinUsed)for(let k=offsets[i];k<offsets[i+1];k++)if(weights[k]>0)skinned[jointIds[k]]=1
  const joints=skin.joints.map(name=>body.jointNames.indexOf(name))
  // By joint of the body, -1 for all the skin.
  const places=new Map(),sets=[],sourceOf=[]
  const source=c=>sourceOf[c]??=(()=>{
    let joint=joints[c]
    while(joint>=0&&!skinned[joint])joint=body.parents?.[joint]??-1
    if(!places.has(joint)){
      places.set(joint,sets.length)
      sets.push({ids:[],weights:[]})
    }
    return places.get(joint)
  })()
  const mixIds=new Uint16Array(count*n),mixWeights=new Float32Array(count*n)
  for(const v of rest){
    let own=0
    for(let k=v*n;k<v*n+n;k++)own+=raw[k]
    for(let k=v*n;k<v*n+n;k++)if(raw[k]){mixIds[k]=source(ids[k]);mixWeights[k]=raw[k]/own}
  }
  for(const i of skinUsed){
    let all=0
    for(let k=offsets[i];k<offsets[i+1];k++)all+=weights[k]
    const add=(at,weight)=>{
      if(at===undefined||!(weight>0))return
      sets[at].ids.push(i);sets[at].weights.push(weight)
    }
    add(places.get(-1),1)
    for(let k=offsets[i];k<offsets[i+1];k++)add(places.get(jointIds[k]),weights[k]/all)
  }
  return {width:n,mixIds,mixWeights,sets:sets.map(set=>{
    const total=set.weights.reduce((sum,w)=>sum+w,0)
    return {ids:Uint32Array.from(set.ids),weights:Float64Array.from(set.weights,w=>w/total)}
  })}
}

// The mean displacement of the skin of each source: of the vertices to, taken
// from those of from when it is given.
function meanShifts(sets,to,from){
  return sets.map(({ids,weights})=>{
    const shift=[0,0,0]
    for(let h=0;h<ids.length;h++)for(let a=0;a<3;a++){
      const i=3*ids[h]+a
      shift[a]+=weights[h]*(from?to[i]-from[i]:to[i])
    }
    return shift
  })
}

// The shift of point v by its own weights, into out.
function jointShift({width,mixIds,mixWeights},shifts,v,out){
  out[0]=out[1]=out[2]=0
  for(let k=v*width;k<v*width+width;k++){
    const t=mixWeights[k]
    if(t)for(let a=0;a<3;a++)out[a]+=t*shifts[mixIds[k]][a]
  }
  return out
}

// What steers each point of the cloth, and what the author's body tells about it.
function bind(geometry,points,triangles,body,model){
  const X=wearerRef(geometry),skin=geometry.skin
  const count=points.length/3,used=Uint32Array.from(new Set(triangles))
  const {rowStart,rowIds,rowWeights,radius,area,skinUsed,trust,marked,kinTo}=steering(skin,points,used,X,body,model)
  const steers=new Uint8Array(X.length/3)
  for(const i of rowIds)steers[i]=1
  const steer=Uint32Array.from(skinUsed.filter(i=>steers[i]))
  const rest=used.filter(v=>trust[v]<1)
  const fallback=rest.length?jointSkin(skin,rest,count,skinUsed,body,model):null
  // All the skin which the result depends on.
  if(fallback)for(const {ids} of fallback.sets)for(const i of ids)steers[i]=1
  const watched=fallback?Uint32Array.from(skinUsed.filter(i=>steers[i])):steer

  // Footwear is told by its sole under the feet of the author.
  const {offsets,jointIds,weights}=model.skin,n=skin.influences,ids=words(skin.indices),raw=words(skin.weights)
  const onSkin=footShares(body.jointNames,X.length/3,(v,add)=>{
    for(let k=offsets[v];k<offsets[v+1];k++)add(jointIds[k],weights[k])
  })
  const onCloth=footShares(skin.joints,count,(v,add)=>{
    for(let k=v*n;k<v*n+n;k++)add(ids[k],raw[k])
  })
  const feet=onSkin.map(share=>skinUsed.filter(i=>share[i]>.5))
  let sole=Infinity,low=Infinity
  for(const foot of feet)for(const i of foot)sole=Math.min(sole,X[3*i+1])
  for(const v of used)if(onCloth[0][v]+onCloth[1][v]>.5)low=Math.min(low,points[3*v+1])
  const shoe=feet.every(foot=>foot.length>2)&&sole-low>below
  // How much of each point goes with its foot as one piece, and which foot.
  const blend=new Float32Array(count),foot=new Uint8Array(count)
  if(shoe)for(const v of used){
    blend[v]=smooth((onCloth[0][v]+onCloth[1][v]-.3)/.6)
    foot[v]=onCloth[1][v]>onCloth[0][v]?1:0
  }

  // The points of the cloth which must stay over the skin: its vertices and the
  // middles of its edges, where the author left them outside drawn skin.
  const find=surfaceOf(body.triangles,X),normal=[0,0,0]
  const bits=skin.hidden&&Uint8Array.from(atob(skin.hidden.bits),c=>c.charCodeAt(0))
  const covered=f=>bits&&[0,1,2].every(k=>{
    const i=body.triangles[3*f+k]
    return bits[i>>3]>>(i&7)&1
  })
  const ends=[],want=[]
  const sample=(a,b)=>{
    // Cloth which partly follows its joints is not held over the skin.
    if(blend[a]||blend[b]||trust[a]<1||trust[b]<1)return
    const hit=find((points[3*a]+points[3*b])/2,(points[3*a+1]+points[3*b+1])/2,(points[3*a+2]+points[3*b+2])/2,normal)
    // Cloth which its author sank into the skin stays sunk.
    if(!hit||!(hit.above>0)||covered(hit.face))return
    ends.push(a,b);want.push(Math.min(cap,hit.above))
  }
  for(const v of used)sample(v,v)
  const seen=new Set()
  for(let f=0;f<triangles.length;f+=3)for(let k=0;k<3;k++){
    const i=triangles[f+k],j=triangles[f+(k+1)%3],a=Math.min(i,j),b=Math.max(i,j),edge=a*count+b
    if(!seen.has(edge)){seen.add(edge);sample(a,b)}
  }
  return {X,rowStart,rowIds,rowWeights,radius,area,steer,used,shoe,feet,blend,foot,trust,marked,kinTo,fallback,watched,
    ends:Uint32Array.from(ends),want:Float64Array.from(want)}
}

const equal=(a,b)=>a===b||typeof a==='object'&&typeof b==='object'&&a.length===b.length&&a.every((v,i)=>v===b[i])

// Undo and duplicate hand over an equal copy of a garment, which keeps the
// binding of its original. The skin weights of the body are rewritten in place,
// so those are known by the object alone.
const bindings=new WeakMap(),recent=[]
function bindingOf(geometry,points,triangles,body,model){
  let entry=bindings.get(geometry)
  if(entry?.skin!==model.skin){
    const {wearer,skin}=geometry
    const inputs=[wearer.positions,skin.indices,skin.weights,skin.influences,skin.hidden?.count,skin.hidden?.bits,
      skin.joints,points,triangles,body.triangles,body.jointNames,body.parents]
    const at=recent.findIndex(other=>other.skin===model.skin&&other.inputs.every((v,i)=>equal(v,inputs[i])))
    if(at<0){
      const binding=bind(geometry,points,triangles,body,model)
      inputs[7]=points.slice();inputs[8]=triangles.slice()
      entry={skin:model.skin,inputs,binding}
    }else [entry]=recent.splice(at,1)
    recent.unshift(entry)
    while(recent.length>kept||recent.reduce((sum,{binding})=>sum+binding.rowIds.length,0)>keptRows)recent.pop()
    bindings.set(geometry,entry)
  }
  return entry.binding
}

// The quaternion q=[w,x,y,z] of the rotation closest to the covariance (rows by
// the old points, columns by the new), after Horn, by power iteration.
function turnOf(a,b,c,d,e,f,g,h,k,q){
  const n00=a+e+k,n01=f-h,n02=g-c,n03=b-d,n11=a-e-k,n12=b+d,n13=g+c,n22=-a+e-k,n23=f+h,n33=-a-e+k
  const s=Math.abs(n00)+Math.abs(n01)+Math.abs(n02)+Math.abs(n03)+Math.abs(n11)+
    Math.abs(n22)+Math.abs(n33)+Math.abs(n12)+Math.abs(n13)+Math.abs(n23)
  let w=1,x=0,y=0,z=0
  if(s)for(let i=0;i<60;i++){
    const u=(n00+s)*w+n01*x+n02*y+n03*z,v=n01*w+(n11+s)*x+n12*y+n13*z
    const m=n02*w+n12*x+(n22+s)*y+n23*z,n=n03*w+n13*x+n23*y+(n33+s)*z
    const length=Math.hypot(u,v,m,n)
    w=u/length;x=v/length;y=m/length;z=n/length
  }
  q[0]=w;q[1]=x;q[2]=y;q[3]=z
}

// Carries the given points from the body X to the body Y into out. A point with
// a trust below 1 moves in part, or wholly, by shifts, those of its joints.
function carry({X,rowStart,rowIds,rowWeights,trust,fallback},points,Y,out,vertices,shifts){
  const q=[1,0,0,0],shift=[0,0,0]
  for(const v of vertices){
    const from=rowStart[v],to=rowStart[v+1],own=trust[v]
    if(from===to){
      jointShift(fallback,shifts,v,shift)
      for(let a=0;a<3;a++)out[3*v+a]=points[3*v+a]+shift[a]
      continue
    }
    // Sums about the first vertex of the patch, to keep the precision.
    const o=3*rowIds[from]
    let x=0,y=0,z=0,u=0,m=0,n=0
    let a=0,b=0,c=0,d=0,e=0,f=0,g=0,h=0,k=0
    for(let r=from;r<to;r++){
      const i=3*rowIds[r],t=rowWeights[r]
      const px=X[i]-X[o],py=X[i+1]-X[o+1],pz=X[i+2]-X[o+2]
      const rx=Y[i]-Y[o],ry=Y[i+1]-Y[o+1],rz=Y[i+2]-Y[o+2]
      x+=t*px;y+=t*py;z+=t*pz;u+=t*rx;m+=t*ry;n+=t*rz
      a+=t*px*rx;b+=t*px*ry;c+=t*px*rz
      d+=t*py*rx;e+=t*py*ry;f+=t*py*rz
      g+=t*pz*rx;h+=t*pz*ry;k+=t*pz*rz
    }
    turnOf(a-x*u,b-x*m,c-x*n,d-y*u,e-y*m,f-y*n,g-z*u,h-z*m,k-z*n,q)
    const [w,i,j,l]=q
    // The offset from the middle of the patch turns with the patch.
    const dx=points[3*v]-X[o]-x,dy=points[3*v+1]-X[o+1]-y,dz=points[3*v+2]-X[o+2]-z
    const sx=2*(j*dz-l*dy),sy=2*(l*dx-i*dz),sz=2*(i*dy-j*dx)
    out[3*v]=Y[o]+u+dx+w*sx+j*sz-l*sy
    out[3*v+1]=Y[o+1]+m+dy+w*sy+l*sx-i*sz
    out[3*v+2]=Y[o+2]+n+dz+w*sz+i*sy-j*sx
    if(own<1){
      jointShift(fallback,shifts,v,shift)
      for(let a=0;a<3;a++)out[3*v+a]=own*out[3*v+a]+(1-own)*(points[3*v+a]+shift[a])
    }
  }
}

// Raises the skin which steers the cloth until the cloth is over the skin of the
// body Y as far as its author left it, up to cap.
function lift(binding,points,triangles,find,Y,out,shifts){
  const {X,rowStart,rowIds,radius,area,marked,kinTo,steer,used,ends,want}=binding,count=want.length
  // Only skin in the patch of an end of the sample can call for a raise: an arm
  // which comes against the trunk must not push out its cloth. For a marked
  // point it must also be skin of its own part. The row of a thinned patch
  // holds only a part of it.
  const own=(v,face)=>{
    for(let k=0;k<3;k++){
      const i=triangles[3*face+k]
      if(area[i]>0&&Math.hypot(X[3*i]-points[3*v],X[3*i+1]-points[3*v+1],X[3*i+2]-points[3*v+2])<radius[v]&&
        (!marked[v]||kinTo(v,i)>=.5))return true
    }
    return false
  }
  const lack=new Float64Array(count),at=new Float64Array(3*count),normals=new Float64Array(3*count)
  const Z=Float64Array.from(Y),normal=[0,0,0]
  // Only what moved since the last round is looked at again.
  const moved=new Uint8Array(points.length/3).fill(1),raised=new Uint8Array(Y.length/3)
  for(let round=0;round<rounds;round++){
    let worst=0
    for(let s=0;s<count;s++){
      const a=ends[2*s],b=ends[2*s+1]
      if(moved[a]||moved[b]){
        const x=(out[3*a]+out[3*b])/2,y=(out[3*a+1]+out[3*b+1])/2,z=(out[3*a+2]+out[3*b+2])/2
        const hit=find(x,y,z,normal)
        const short=hit?want[s]-hit.above:0
        lack[s]=short>0&&(own(a,hit.face)||own(b,hit.face))?short:0
        at[3*s]=x;at[3*s+1]=y;at[3*s+2]=z
        if(hit)normals.set(normal,3*s)
      }
      worst=Math.max(worst,lack[s])
    }
    if(worst<=enough)break
    const short=[]
    for(let s=0;s<count;s++)if(lack[s]>1e-5)short.push(s)
    const cells=cellsOf(at,short,reach)
    raised.fill(0)
    for(const v of steer){
      const x=Y[3*v],y=Y[3*v+1],z=Y[3*v+2]
      const cx=Math.floor(x/reach),cy=Math.floor(y/reach),cz=Math.floor(z/reach)
      let most=0,nx=0,ny=0,nz=0
      for(let i=cx-1;i<=cx+1;i++)for(let j=cy-1;j<=cy+1;j++)for(let k=cz-1;k<=cz+1;k++){
        for(const s of cells.get(key(i,j,k))??[]){
          const d=((x-at[3*s])**2+(y-at[3*s+1])**2+(z-at[3*s+2])**2)/reach**2
          if(d>=1)continue
          const f=(1-d)**2*lack[s]
          most=Math.max(most,f)
          nx+=f*f*normals[3*s];ny+=f*f*normals[3*s+1];nz+=f*f*normals[3*s+2]
        }
      }
      const length=Math.hypot(nx,ny,nz)
      if(!length)continue
      // The rounds add up, so the whole raise is held within the limit.
      const dx=Z[3*v]+most*nx/length-x,dy=Z[3*v+1]+most*ny/length-y,dz=Z[3*v+2]+most*nz/length-z
      const held=Math.min(1,furthest/(Math.hypot(dx,dy,dz)||1))
      Z[3*v]=x+held*dx;Z[3*v+1]=y+held*dy;Z[3*v+2]=z+held*dz
      raised[v]=1
    }
    moved.fill(0)
    const again=[]
    for(const v of used)for(let r=rowStart[v];r<rowStart[v+1];r++)if(raised[rowIds[r]]){
      moved[v]=1;again.push(v)
      break
    }
    carry(binding,points,Z,out,again,shifts)
  }
}

// The best similarity which takes the vertices ids of X to those of Y, after
// Horn, as move(points, i, out).
function similarity(ids,X,Y){
  const cx=[0,0,0],cy=[0,0,0]
  for(const i of ids)for(let a=0;a<3;a++){cx[a]+=X[3*i+a]/ids.length;cy[a]+=Y[3*i+a]/ids.length}
  const S=new Float64Array(9)
  let size=0
  for(const i of ids)for(let a=0;a<3;a++){
    const x=X[3*i+a]-cx[a]
    size+=x*x
    for(let b=0;b<3;b++)S[3*a+b]+=x*(Y[3*i+b]-cy[b])
  }
  const q=[1,0,0,0]
  turnOf(...S,q)
  const [w,x,y,z]=q
  const R=[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),
    2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),
    2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]
  let fit=0
  for(let a=0;a<3;a++)for(let b=0;b<3;b++)fit+=R[3*a+b]*S[3*b+a]
  const scale=fit/size
  return (points,i,out)=>{
    for(let a=0;a<3;a++)out[a]=cy[a]+scale*(R[3*a]*(points[3*i]-cx[0])+R[3*a+1]*(points[3*i+1]-cx[1])+
      R[3*a+2]*(points[3*i+2]-cx[2]))
    return out
  }
}

// Each foot of footwear moves as one piece, with its sole where it was under
// the sole of the skin, and passes into the soft cloth up the leg. It takes the
// size of the feet of Y.
function footwear({X,feet,blend,foot},points,Y,out){
  const q=[0,0,0]
  const moves=feet.map(ids=>{
    const move=similarity(ids,X,Y)
    let from=Infinity,to=Infinity
    for(const i of ids){from=Math.min(from,move(X,i,q)[1]);to=Math.min(to,Y[3*i+1])}
    return {move,drop:to-from}
  })
  for(let v=0;v<blend.length;v++){
    const f=blend[v]
    if(!f)continue
    const {move,drop}=moves[foot[v]]
    move(points,v,q)
    q[1]+=drop
    for(let a=0;a<3;a++)out[3*v+a]=f*q[a]+(1-f)*out[3*v+a]
  }
}

// geometry: project geometry with a skin and a wearer record. points and
// triangles: its authored mesh in metres. body: jointNames, triangles. model:
// restPositions and skin. Returns the points for this body: points itself on
// the author's.
export function wearerFit({geometry,points,triangles,body,model}){
  const binding=bindingOf(geometry,points,triangles,body,model)
  const {X,watched,used,shoe,fallback}=binding,Y=model.restPositions
  if(watched.every(v=>[0,1,2].every(a=>Math.abs(Y[3*v+a]-X[3*v+a])<=same)))return points
  const out=Float32Array.from(points),shifts=fallback&&meanShifts(fallback.sets,Y,X)
  carry(binding,points,Y,out,used,shifts)
  lift(binding,points,body.triangles,surfaceOf(body.triangles,Y),Y,out,shifts)
  if(shoe)footwear(binding,points,Y,out)
  return out
}

// Only these steering arrays are needed on the editor thread. The full
// binding also contains a search function that cannot leave the worker.
export function fitForPreview(input){
  const positions=wearerFit(input)
  const {rowStart,rowIds,rowWeights,trust,fallback}=bindings.get(input.geometry).binding
  return {positions,binding:{rowStart,rowIds,rowWeights,trust,fallback}}
}

// While the body is dragged: adds to the points on screen the movement of the
// skin which steers them, or of their joints, as the refit does. delta: the
// displacement of each body vertex. Returns whether any point moved; false
// without a fit of this garment.
export function followWearer(geometry,delta,scale,out,binding=bindings.get(geometry)?.binding){
  if(!binding)return false
  const {rowStart,rowIds,rowWeights,trust,fallback}=binding
  const shifts=fallback&&meanShifts(fallback.sets,delta),shift=[0,0,0]
  let moved=false
  for(let v=0;v<rowStart.length-1;v++){
    let x=0,y=0,z=0
    for(let r=rowStart[v];r<rowStart[v+1];r++){
      const i=3*rowIds[r],t=rowWeights[r]
      x+=t*delta[i];y+=t*delta[i+1];z+=t*delta[i+2]
    }
    const own=trust[v]
    if(own<1&&fallback){
      jointShift(fallback,shifts,v,shift)
      x=own*x+(1-own)*shift[0];y=own*y+(1-own)*shift[1];z=own*z+(1-own)*shift[2]
    }
    if(!x&&!y&&!z)continue
    out[3*v]+=scale*x;out[3*v+1]+=scale*y;out[3*v+2]+=scale*z
    moved=true
  }
  return moved
}
