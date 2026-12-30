// Each additional vertex samples its whole card cell. The signed bend moves
// the sample towards the fold and leaves a small contribution from both sides.
// Keep the fitting and style inputs indexed by the original guide stations.
export function sampleLashCells({quads,bend,count},array,stride,portable=false){
  for(let i=0,j=0;i<bend.length;i++,j+=4){
    const a=quads[j]*stride,b=quads[j+1]*stride,c=quads[j+2]*stride,d=quads[j+3]*stride
    const ac=.25*(1+bend[i]),bd=.5-ac
    for(let k=0;k<stride;k++){
      const center=ac*(array[a+k]+array[c+k])+bd*(array[b+k]+array[d+k])
      // A skinned glTF vertex has only one joint palette. Shift the sample
      // down the same fold towards the station supplying that palette. This
      // bounds error from blending transforms instead of deformed positions.
      const anchor=array[(bend[i]>0?c:b)+k]
      array[(count+i)*stride+k]=portable?anchor+(center-anchor)/1024:center
    }
  }
}

export function lashSurface({cardQuads:q,cardBend:curve,carduv,cardfaces,lashOrder},ribbons){
  const {strips,stripCounts}=ribbons,count=strips.length,n=count/2-stripCounts.length
  if(cardfaces!==undefined||q?.length!==n*4||curve?.length!==n||count+n>65536||
    !curve.every(x=>Number.isFinite(x)&&Math.abs(x)<1))throw Error('Invalid lash cell sampling')
  const quads=Uint16Array.from(q),bend=Float32Array.from(curve)
  const faces=new Uint16Array(n*12),vertex=new Uint16Array(count+n)
  const uv=new Float32Array(2*(count+n))
  vertex.set(ribbons.cardvertex)
  uv.set(carduv)
  let j=0,cursor=0
  for(const length of stripCounts){
    const fold=carduv[strips[cursor]*2+1]===carduv[strips[cursor+2]*2+1]
    const offset=i=>cursor+2*(fold&&i<2?1-i:i)
    for(let i=1;i<length;i++,j++){
      const p=offset(i-1),r=offset(i),k=j*4,v=count+j
      const a=strips[p],b=strips[r],c=strips[r+1],d=strips[p+1]
      if(q[k]!==a||q[k+1]!==b||q[k+2]!==c||q[k+3]!==d||Math.abs(bend[j])>=1)
        throw Error('Incorrect lash cell winding')
      faces.set([a,b,v,b,c,v,c,d,v,d,a,v],12*j)
      vertex[v]=bend[j]>0?c:b
    }
    cursor+=length*2
  }
  const fans={quads,bend,count}
  if(lashOrder===1)fans.ordered=true
  sampleLashCells(fans,uv,2)
  return {fans,faces,uv,vertex}
}

// Integrate normals over the entire patch. A direct average of incident
// fan triangles would halve the contribution of the creased corners.
export function lashNormals(fans,p,out){
  const {quads:q,bend,count}=fans
  out.fill(0)
  for(let i=0,j=0;i<bend.length;i++,j+=4){
    const a=3*q[j],b=3*q[j+1],c=3*q[j+2],d=3*q[j+3]
    const x=p[c]-p[a],y=p[c+1]-p[a+1],z=p[c+2]-p[a+2]
    const u=p[d]-p[b],v=p[d+1]-p[b+1],w=p[d+2]-p[b+2]
    const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u
    for(let k=0;k<4;k++){
      const h=3*q[j+k],l=3*q[j+(k+1)%4],r=3*q[j+(k+3)%4]
      const t=.5*(1+(k%2?-bend[i]:bend[i]))
      const ax=p[l]-p[h],ay=p[l+1]-p[h+1],az=p[l+2]-p[h+2]
      const bx=p[r]-p[h],by=p[r+1]-p[h+1],bz=p[r+2]-p[h+2]
      out[h]+=t*nx+(1-t)*(ay*bz-az*by)
      out[h+1]+=t*ny+(1-t)*(az*bx-ax*bz)
      out[h+2]+=t*nz+(1-t)*(ax*by-ay*bx)
    }
  }
  for(let i=0;i<count*3;i+=3){
    const length=Math.sqrt(out[i]**2+out[i+1]**2+out[i+2]**2)||1
    out[i]/=length;out[i+1]/=length;out[i+2]/=length
  }
  sampleLashCells(fans,out,3)
}
