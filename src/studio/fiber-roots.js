// One-based IDs in exports. Zero is reserved for unoccupied texels.
export const fiberGroups=['beard','mustache','brows','vellus','lashes']

// The render mesh can split a welded vertex at a chart boundary. Always
// resolve all three corners of the host triangle before interpolating UV.
const cache=new WeakMap()
export function faceRootLookup(body){
  const {baseIndex,indices}=body
  const uv=body.tileUV??body.uv,scale=body.tileUV?2:1
  const saved=cache.get(body)
  if(saved&&saved.uv===uv&&saved.indices===indices&&saved.baseIndex===baseIndex)return saved.lookup
  const adjacency=[]
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2]
    if((uv[2*a]+uv[2*b]+uv[2*c])*scale>3)continue
    for(const j of [a,b,c])(adjacency[baseIndex[j]]??=[]).push(i)
  }
  function lookup({j,k,l,u,v}){
    if(!Number.isFinite(u+v)||Math.min(u,v,1-u-v)<-1e-5||j===k||j===l)return null
    const edge=k===l&&v===0
    let nearest=Infinity,fallback=null
    for(const i of adjacency[j/3]??[]){
      const ids=[indices[i],indices[i+1],indices[i+2]]
      const find=offset=>ids.find(q=>baseIndex[q]*3===offset)
      const a=find(j),b=find(k),c=edge?ids.find(q=>q!==a&&q!==b):find(l)
      if(b===undefined||c===undefined)continue
      const interp=d=>uv[2*a+d]*(1-u-v)+uv[2*b+d]*u+uv[2*c+d]*v
      const x=scale*interp(0),y=interp(1)
      if(x>=0&&x<=1&&y>=0&&y<=1)return {u:x,v:y,indices:[a,b,c]}
    }
    // Lash guides may span more than one edge. Choose the shortest pair
    // of chart coordinates, without crossing a distant island.
    if(edge)for(const i of adjacency[j/3]??[])for(const n of adjacency[k/3]??[]){
      const id=(i,offset)=>[indices[i],indices[i+1],indices[i+2]].find(q=>baseIndex[q]*3===offset)
      const a=id(i,j),b=id(n,k),dx=(uv[2*b]-uv[2*a])*scale,dy=uv[2*b+1]-uv[2*a+1]
      const distance=dx*dx+dy*dy
      const x=uv[2*a]*scale+dx*u,y=uv[2*a+1]+dy*u
      if(distance<nearest&&distance<.01&&x>=0&&x<=1&&y>=0&&y<=1){
        nearest=distance
        fallback={u:x,v:y,indices:[a,b,b]}
      }
    }
    return fallback
  }
  cache.set(body,{baseIndex,indices,uv,lookup})
  return lookup
}

// Texel centres, with row zero at the top of the PNG. Painting one channel
// twice is idempotent, including the soft shoulder.
export function paintRoot(mask,size,u,v,radius){
  const cx=u*size-.5,cy=(1-v)*size-.5
  for(let y=Math.max(0,Math.ceil(cy-radius));y<=Math.min(size-1,cy+radius);y++){
    for(let x=Math.max(0,Math.ceil(cx-radius));x<=Math.min(size-1,cx+radius);x++){
      const i=y*size+x
      const influence=1-Math.sqrt((x-cx)**2+(y-cy)**2)/radius
      mask[i]=Math.max(mask[i],Math.round(255*influence))
    }
  }
}
