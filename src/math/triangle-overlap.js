// In the xz plane the height difference of two triangles is affine.
// Its maximum over their common footprint is at a contained vertex or an
// edge crossing. Sampling just the centre of a cell can miss thin cusps.
function inside(p,i,a,b,c,sign,best){
  const dx=p[b]-p[a],dz=p[b+2]-p[a+2],ex=p[c]-p[a],ez=p[c+2]-p[a+2]
  const x=p[i]-p[a],z=p[i+2]-p[a+2]
  const u=(x*ez-z*ex)*sign,v=(z*dx-x*dz)*sign
  if(u<0||v<0)return best
  const d=(dx*ez-dz*ex)*sign
  if(u+v>d)return best
  const y=p[a+1]+(u*(p[b+1]-p[a+1])+v*(p[c+1]-p[a+1]))/d
  return Math.max(best,(p[i+1]-y)*sign)
}
function crossing(p,a,b,i,j,best){
  const ax=p[a],az=p[a+2],dx=p[b]-ax,dz=p[b+2]-az
  const ix=p[i],iz=p[i+2],ex=p[j]-ix,ez=p[j+2]-iz
  const det=ex*dz-ez*dx
  if(Math.abs(det)<1e-20)return best
  const t=((ax-ix)*dz-(az-iz)*dx)/det
  if(t<0||t>1)return best
  const u=((ax-ix)*ez-(az-iz)*ex)/det
  if(u<0||u>1)return best
  const high=p[a+1]+u*(p[b+1]-p[a+1]),low=p[i+1]+t*(p[j+1]-p[i+1])
  return Math.max(best,low-high)
}
// p holds both triangles; indices are offsets into the xyz buffer.
// Order the upper triangle counter-clockwise in xz, the lower clockwise.
export function overlap(p,a,b,c,i,j,k,best){
  best=inside(p,i,a,b,c,1,best)
  best=inside(p,j,a,b,c,1,best)
  best=inside(p,k,a,b,c,1,best)
  best=inside(p,a,i,j,k,-1,best)
  best=inside(p,b,i,j,k,-1,best)
  best=inside(p,c,i,j,k,-1,best)
  best=crossing(p,a,b,i,j,best)
  best=crossing(p,a,b,j,k,best)
  best=crossing(p,a,b,k,i,best)
  best=crossing(p,b,c,i,j,best)
  best=crossing(p,b,c,j,k,best)
  best=crossing(p,b,c,k,i,best)
  best=crossing(p,c,a,i,j,best)
  best=crossing(p,c,a,j,k,best)
  return crossing(p,c,a,k,i,best)
}
