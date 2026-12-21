// Area coverage instead of a fixed MSAA grid. A clipped tapered segment is
// the convex hull of its projected end disks. Integrate the resulting shape
// over pixel squares, including disks much smaller than a single texel.
const sides=32
const cos=Float64Array.from({length:sides},(_,i)=>Math.cos(i*2*Math.PI/sides))
const sin=Float64Array.from({length:sides},(_,i)=>Math.sin(i*2*Math.PI/sides))

function clip(src,count,out,a,b,c){
  let n=0,x=src[count-2],y=src[count-1],d=a*x+b*y+c
  for(let i=0;i<count;i+=2){
    const u=src[i],v=src[i+1],e=a*u+b*v+c
    if(d*e<0){
      const t=d/(d-e)
      out[n++]=x+t*(u-x);out[n++]=y+t*(v-y)
    }
    if(e>=0){out[n++]=u;out[n++]=v}
    x=u;y=v;d=e
  }
  return n
}

function area(poly,n){
  let sum=0,x=poly[n-2],y=poly[n-1]
  for(let i=0;i<n;i+=2){
    sum+=x*poly[i+1]-y*poly[i]
    x=poly[i];y=poly[i+1]
  }
  return Math.abs(sum)*.5
}

// Keep a small pool of convex footprints for the current facet only. Cut
// each new footprint against prior ones so coincident hairs, overlapping
// segments and round joints only contribute their newly occluded area.
function union(deferred){
  const heads=new Map(),pool=[],scratch=[]
  let current,used,budget
  function uncovered(src,n,prior,depth){
    if(n<6)return 0
    if(!prior)return area(src,n)
    if(--budget<0)return 0
    const [a,b,c]=scratch[depth]??=Array.from({length:3},()=>new Float64Array(160))
    const {poly,end,prev}=prior
    let x=poly[end-2],y=poly[end-1],sum=0
    for(let i=0;i<end;i+=2){
      const u=poly[i],v=poly[i+1],A=y-v,B=u-x,C=x*v-y*u
      x=u;y=v
      if(Math.abs(A)+Math.abs(B)<1e-10)continue
      const m=clip(src,n,c,-A,-B,-C)
      if(m>=6)sum+=uncovered(c,m,prev,depth+1)
      const out=src===a?b:a
      n=clip(src,n,out,A,B,C)
      if(n<6)break
      src=out
    }
    return sum
  }
  return (face,pixel,src,n,total)=>{
    if(current!==face){current=face;used=0;heads.clear()}
    const prev=heads.get(pixel)
    // Bound the worst case for a fully tangled tuft. The first masks
    // already cover most of the pixel. Attributes still use every hit.
    if(prev?.coverage>=.999999||prev?.count>=24){
      prev.added=total*(1-prev.coverage)
      prev.coverage+=prev.added
      return prev
    }
    budget=256
    const added=prev?Math.min(total,uncovered(src,n,prev,0)):total
    if(added>1e-12){
      const node=pool[used]??={poly:new Float64Array(96)}
      used++
      for(let i=0;i<n;i++)node.poly[i]=src[i]
      node.end=n;node.prev=prev;node.count=(prev?.count??0)+1
      node.coverage=Math.min(1,(prev?.coverage??0)+added)
      // Deferred batches can outlive this facet's polygon pool. Retain
      // just one independent opacity accumulator per occupied pixel.
      if(deferred)node.layer=prev?.layer??{opacity:0}
      node.added=added;node.opacity=prev?.opacity??0;node.hair=prev?.hair
      heads.set(pixel,node)
      return node
    }
    prev.added=0
    return prev
  }
}

export function fiberRaster(size,deferred=false){
  const addArea=union(deferred)
  // Fixed scratch storage, reused for each half-plane clip.
  const [p,q,a,b,c,d]=Array.from({length:6},()=>new Float64Array((sides+16)*2))
  return function raster(face,x,y,r,X,Y,R,visit){
    const {x0,y0,xx,xy,yy,edges}=face
    const dx=X-x,dy=Y-y,dr=R-r
    let n=0
    for(let k=0;k<sides;k++){
      const u=cos[k],v=sin[k],tip=u*dx+v*dy+dr>=0
      const h=tip?R:r,s=(tip?X:x)+u*h,t=(tip?Y:y)+v*h
      p[n++]=x0+s*xx+t*xy
      p[n++]=y0+t*yy
    }
    for(let i=0;i<9;i+=3){
      const even=i!==3
      n=clip(even?p:q,n,even?q:p,edges[i],edges[i+1],edges[i+2])
      if(n<6)return
    }
    let low=size,high=0
    for(let i=1;i<n;i+=2){low=Math.min(low,q[i]);high=Math.max(high,q[i])}
    for(let j=Math.max(0,Math.floor(low));j<Math.min(high,size);j++){
      let m=clip(q,n,a,0,1,-j)
      m=clip(a,m,b,0,-1,j+1)
      let left=size,right=0
      for(let i=0;i<m;i+=2){left=Math.min(left,b[i]);right=Math.max(right,b[i])}
      for(let i=Math.max(0,Math.floor(left));i<Math.min(right,size);i++){
        let k=clip(b,m,c,1,0,-i)
        k=clip(c,k,d,-1,0,i+1)
        if(k<6)continue
        let area=0,u=0,v=0,s=d[k-2]-i,t=d[k-1]-j
        for(let z=0;z<k;z+=2){
          const h=d[z]-i,w=d[z+1]-j,f=s*w-t*h
          d[z]=h;d[z+1]=w
          area+=f;u+=(s+h)*f;v+=(t+w)*f
          s=h;t=w
        }
        if(Math.abs(area)<1e-10)continue
        const localY=(j+v/(3*area)-y0)/yy
        // Store in pixel-local coordinates, oriented counterclockwise.
        if(area<0)for(let l=0;l<k/2;l+=2){
          const r=k-2-l,s=d[l],t=d[l+1]
          d[l]=d[r];d[l+1]=d[r+1];d[r]=s;d[r+1]=t
        }
        const mask=addArea(face,j*size+i,d,k,Math.abs(area)*.5)
        visit(i,j,mask,(i+u/(3*area)-x0-xy*localY)/xx,localY,Math.abs(area)*.5)
      }
    }
  }
}
