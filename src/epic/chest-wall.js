import {smooth} from '../math/mesh.js'

// Fair a patch in material space so the underbust can unfold as the
// projection disappears. Moving only Z leaves a shelf at the lower fold.
// Keep the sternum and armpit fixed, taper into the ribs and collarbone.
const patches=new WeakMap()
function patch(data,center,sign){
  const a=data.anchor,{neighbors,offsets}=data.topology,rows=[]
  for(let i=0;i<a.length;i+=3){
    const x=sign*a[i],y=a[i+1]-a[center+1],z=a[i+2]
    if(x<=0||x>=.21||z<=.040||y<=-.11||y>=.132)continue
    const free=smooth(0,.024,x)*smooth(.21,.175,x)*smooth(.040,.065,z)*
      smooth(-.11,-.077,y)*smooth(.132,.075,y)
    // Cotangent weights account for uneven spacing. Restrict to a
    // convex average on obtuse triangles to avoid local overshoot.
    const links=new Map()
    for(let n=offsets[i/3];n<offsets[i/3+1];n+=2){
      const j=3*neighbors[n],k=3*neighbors[n+1]
      const dx=a[j]-a[i],dy=a[j+1]-a[i+1],dz=a[j+2]-a[i+2]
      const u=a[k]-a[i],v=a[k+1]-a[i+1],w=a[k+2]-a[i+2]
      const area=Math.hypot(dy*w-dz*v,dz*u-dx*w,dx*v-dy*u)
      if(area<1e-10)continue
      const dot=dx*u+dy*v+dz*w
      links.set(j,(links.get(j)??0)+(u*u+v*v+w*w-dot)/area)
      links.set(k,(links.get(k)??0)+(dx*dx+dy*dy+dz*dz-dot)/area)
    }
    const ids=[],weights=[]
    let sum=0,r2=0
    for(const [j,w] of links)if(w>0){
      ids.push(j);weights.push(w)
      sum+=w
      r2+=w*((a[i]-a[j])**2+(a[i+1]-a[j+1])**2+(a[i+2]-a[j+2])**2)
    }
    if(sum)rows.push({i,ids,weights,free,scale:free/sum,bow:8*r2/4})
  }
  return rows
}

export function flattenChest(data,region,base,out,amount,gesture){
  const {center,sign}=region
  let rows=patches.get(region)
  if(!rows)patches.set(region,rows=patch(data,center,sign))
  let wall=gesture?.get(rows)
  if(!wall){
    // Relax toward a shallow dome between the fitted ribs, sternum and
    // upper chest. The curvature term (~8/m) scales with squared edge
    // length, so dense loops get the same support as coarse ones.
    wall=base.slice()
    for(let pass=0;pass<48;pass++){
      for(const {i,ids,weights,free,scale,bow} of rows){
        let x=bow*base[i]*5,y=0,z=bow*.87
        for(let k=0;k<ids.length;k++){
          const j=ids[k],w=weights[k]
          x+=wall[j]*w;y+=wall[j+1]*w;z+=wall[j+2]*w
        }
        const keep=1-free
        wall[i]+=1.5*(keep*base[i]+scale*x-wall[i])
        wall[i+1]+=1.5*(keep*base[i+1]+scale*y-wall[i+1])
        wall[i+2]+=1.5*(keep*base[i+2]+scale*z-wall[i+2])
      }
    }
    gesture?.set(rows,wall)
  }
  // Cap the fitted target at the natural chest. An existing Size or
  // Projection reduction may already be flatter. In that case keep it.
  const relief=base[center+2]-wall[center+2]
  const fit=smooth(0,.015,relief)
  const excess=out[center+2]-base[center+2]+fit*relief
  const blend=amount*smooth(0,.004,excess)
  if(blend)for(const {i} of rows)for(let k=i;k<i+3;k++){
    const target=base[k]+fit*(wall[k]-base[k])
    out[k]+=.01*blend*(target-out[k])
  }
  return blend
}
