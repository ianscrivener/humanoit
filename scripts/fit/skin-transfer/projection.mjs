// The review renderer uses a welded mesh. Keep its original triangle numbers
// so a questionable sample can be traced to the same three vertex IDs.
import {Matrix4,Vector3} from 'three'
import {mapSize as N} from '../../../src/skin/face-map.js'
import {unwrap} from '../../../src/app/appearance/transfer.js'

export function rasterize({positions,index},camera,width,height){
  const n=width*height,triangle=new Int32Array(n).fill(-1)
  const u=new Float32Array(n),v=new Float32Array(n),depth=new Float32Array(n).fill(Infinity)
  const facing=new Float32Array(index.length/3)
  camera.updateMatrixWorld()
  const m=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).elements
  const view=camera.matrixWorldInverse.elements
  const screen=new Float64Array(positions.length),invW=new Float64Array(positions.length/3)
  for(let j=0;j<positions.length;j+=3){
    const x=positions[j],y=positions[j+1],z=positions[j+2]
    const w=m[3]*x+m[7]*y+m[11]*z+m[15]
    invW[j/3]=1/w
    screen[j]=width*.5*(1+(m[0]*x+m[4]*y+m[8]*z+m[12])/w)
    screen[j+1]=height*.5*(1-(m[1]*x+m[5]*y+m[9]*z+m[13])/w)
    screen[j+2]=-1000*(view[2]*x+view[6]*y+view[10]*z+view[14])
  }
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  const dir=camera.getWorldDirection(new Vector3()).negate()
  for(let f=0;f<index.length;f+=3){
    const A=3*index[f],B=3*index[f+1],C=3*index[f+2]
    const x0=screen[A],y0=screen[A+1]
    const ux=screen[B]-x0,uy=screen[B+1]-y0,vx=screen[C]-x0,vy=screen[C+1]-y0
    const area=ux*vy-uy*vx
    if(!(Math.abs(area)>1e-9))continue
    const wa=invW[A/3],wb=invW[B/3],wc=invW[C/3]
    if(!(Math.min(wa,wb,wc)>0))continue
    const xMin=Math.max(0,Math.ceil(x0+Math.min(0,ux,vx)-.5))
    const yMin=Math.max(0,Math.ceil(y0+Math.min(0,uy,vy)-.5))
    const xMax=Math.min(width-1,Math.floor(x0+Math.max(0,ux,vx)-.5))
    const yMax=Math.min(height-1,Math.floor(y0+Math.max(0,uy,vy)-.5))
    if(xMin>xMax||yMin>yMax)continue
    a.fromArray(positions,A);b.fromArray(positions,B);c.fromArray(positions,C)
    if(camera.isPerspectiveCamera)dir.copy(camera.position).sub(a).normalize()
    facing[f/3]=b.sub(a).cross(c.sub(a)).normalize().dot(dir)
    // Every surface can hide skin. Reject protected surfaces only after
    // visibility, otherwise the sample might land on the far cheek.
    for(let y=yMin;y<=yMax;y++)for(let x=xMin;x<=xMax;x++){
      const dx=x+.5-x0,dy=y+.5-y0
      const r=(dx*vy-dy*vx)/area,s=(ux*dy-uy*dx)/area
      if(r< -1e-7||s< -1e-7||r+s>1.0000001)continue
      const i=y*width+x,w=(1-r-s)*wa+r*wb+s*wc
      const p=r*wb/w,q=s*wc/w
      const d=(1-p-q)*screen[A+2]+p*screen[B+2]+q*screen[C+2]
      if(d<camera.near*1000||d>camera.far*1000||d>=depth[i])continue
      triangle[i]=f/3;u[i]=p;v[i]=q;depth[i]=d
    }
  }
  return {width,height,triangle,u,v,depth,facing}
}

export function readHit(mesh,ray,i,out={}){
  const face=ray.triangle[i]
  if(!(face>=0))return
  const {index,anchor,lip}=mesh
  const a=3*index[3*face],b=3*index[3*face+1],c=3*index[3*face+2]
  const u=ray.u[i],v=ray.v[i],w=1-u-v
  const value=(p,k)=>w*p[a+k]+u*p[b+k]+v*p[c+k]
  out.x=value(anchor,0)*1000
  out.y=value(anchor,1)*1000-1600
  out.z=value(anchor,2)*1000
  out.region=mesh.regions[face]
  out.rim=value(lip,0);out.band=value(lip,1);out.exterior=value(lip,2)
  out.facing=ray.facing[face]
  return out
}

// Use the same neutral-space depth winner, units, offsets and V orientation
// as Solve Appearance. The side of a temple can share XY with a cheek.
export function atlasDepth({anchor,index}){
  const nil={px:0,py:0,u:0,v:0}
  return unwrap({anchor,triangles:index},()=>nil).depth
}

export function splat({x,y,z},depth,visit){
  const a=(x+90)*N/180-.5,b=(y+100)*N/180-.5
  const ix=Math.floor(a),iy=Math.floor(b)
  if(ix<0||iy<0||ix+1>=N||iy+1>=N||z<=54)return
  for(let j=iy;j<=iy+1;j++)for(let i=ix;i<=ix+1;i++){
    const k=j*N+i
    // Depth is in neutral millimetres. Protect chart overlaps, including
    // far-side material occluded from the frontal template.
    if(!depth[k]||Math.abs(depth[k]-z)>1.65)continue
    const w=(1-Math.abs(a-i))*(1-Math.abs(b-j))
    if(w>0)visit(k,w)
  }
}
