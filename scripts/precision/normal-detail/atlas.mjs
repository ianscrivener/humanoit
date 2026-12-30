import {Vector3} from 'three'
import {smooth} from '../../../src/math/mesh.js'
import {dilate} from '../../../src/studio/bake.js'
import {normalProbe} from './sample.mjs'

const unit=32767,depthUnit=4096
const neutral=(bytes,k)=>{bytes[k]=bytes[k+1]=128;bytes[k+2]=bytes[k+3]=255}
const channel=x=>Math.abs(x)<1/255?128:Math.round(127.5*(1+Math.max(-1,Math.min(1,x))))
const round=x=>Math.round(x*1e5)/1e5
function counter(){
  return {eligible:0,matched:0,rejected:{},weight:0,before:0,after:0,encoded:0,tilt:0}
}
function summary({weight,before,after,encoded,tilt,...counts}){
  return {...counts,coverage:round(counts.matched/(counts.eligible||1)),
    meanWeight:round(weight/(counts.matched||1)),meanBeforeDeg:round(before/(counts.matched||1)),
    meanAfterDeg:round(after/(counts.matched||1)),meanEncodedDeg:round(encoded/(counts.matched||1)),
    meanTiltDeg:round(tilt/(counts.matched||1))}
}

// A rejected hair or a cut can contaminate nearby hits even where the ray
// reaches skin. Feather confidence away from these gaps and reduce the
// chance of a bright rim. Never propagate across the empty space between
// UV islands. Axial steps cost 3, diagonals 4, in both sweep directions.
function feather(size,dist,owner){
  const spread=(i,j,cost)=>{
    if(owner[j])dist[i]=Math.min(dist[i],dist[j]+cost)
  }
  for(const sign of [1,-1])for(let k=0;k<dist.length;k++){
    const i=sign>0?k:dist.length-1-k
    if(!owner[i])continue
    const x=i%size,j=i-sign*size
    const left=sign===1?x>0:x<size-1,right=sign===1?x<size-1:x>0
    if(left)spread(i,i-sign,3)
    if(j<0||j>=dist.length)continue
    spread(i,j,3)
    if(left)spread(i,j-sign,4)
    if(right)spread(i,j+sign,4)
  }
}

// Intersect the Face tile at pixel centers, preserving independent UV
// corners at seams and sharing welded positions/normals across them. UV V
// points up. The first PNG row is at the top. No axis is flipped twice.
function raster({tile,mask,positions,normals,regions,size},includeProtected,visit){
  const {index,weld,uv,face}=tile
  const p=new Vector3(),n=new Vector3(),du=new Vector3(),dv=new Vector3()
  const e=new Vector3(),g=new Vector3(),origin=new Vector3()
  for(let f=0;f<face.length;f++){
    if(!face[f])continue
    const i=index[3*f],j=index[3*f+1],k=index[3*f+2],a=weld[i],b=weld[j],c=weld[k]
    const region=regions?regions[f]:'Skin'
    const active=region&&(mask[a]>0||mask[b]>0||mask[c]>0)
    if(!active&&!includeProtected)continue
    const u=uv[2*i],v=uv[2*i+1],s=uv[2*j],t=uv[2*j+1],h=uv[2*k],l=uv[2*k+1]
    const x1=s-u,y1=t-v,x2=h-u,y2=l-v,det=x1*y2-x2*y1
    if(Math.abs(det)<1e-13)continue
    const x0=Math.max(0,Math.ceil(size*Math.min(u,s,h)-.5)),xN=Math.min(size-1,Math.floor(size*Math.max(u,s,h)-.5))
    const y0=Math.max(0,Math.ceil(size*(1-Math.max(v,t,l))-.5)),yN=Math.min(size-1,Math.floor(size*(1-Math.min(v,t,l))-.5))
    const A=3*a,B=3*b,C=3*c
    if(active){
      origin.fromArray(positions,A)
      e.fromArray(positions,B).sub(origin);g.fromArray(positions,C).sub(origin)
      du.copy(e).multiplyScalar(y2).addScaledVector(g,-y1).multiplyScalar(1/det)
      dv.copy(g).multiplyScalar(x1).addScaledVector(e,-x2).multiplyScalar(1/det)
    }
    for(let y=y0;y<=yN;y++){
      const py=1-(y+.5)/size-v
      for(let x=x0;x<=xN;x++){
        const px=(x+.5)/size-u,beta=(px*y2-py*x2)/det,gamma=(py*x1-px*y1)/det,alpha=1-beta-gamma
        if(Math.min(alpha,beta,gamma)<-1e-8)continue
        const id=y*size+x
        const weight=active?alpha*mask[a]+beta*mask[b]+gamma*mask[c]:0
        if(weight<=.001){if(includeProtected)visit(id,f,0);continue}
        p.copy(origin).addScaledVector(e,beta).addScaledVector(g,gamma)
        n.set(alpha*normals[A]+beta*normals[B]+gamma*normals[C],
          alpha*normals[A+1]+beta*normals[B+1]+gamma*normals[C+1],
          alpha*normals[A+2]+beta*normals[B+2]+gamma*normals[C+2]).normalize()
        visit(id,f,weight,region,p,n,du,dv)
      }
    }
  }
}

// Filter *world-space residuals* on the same visible sheet. Averaging
// tangent RGB would incorrectly mix rotated and mirrored UV triangles.
// The signed depth and angular kernels prevent a pore on one side of a
// crease from dragging the other. Unmatched texels never acquire signal.
function filter(size,confidence,depth,delta,owner){
  const sigma=Math.max(.62,1.55*size/2048),radius=Math.ceil(sigma*1.9)
  const kernel=[]
  for(let y=-radius;y<=radius;y++)for(let x=-radius;x<=radius;x++)
    kernel.push({x,y,step:y*size+x,w:Math.exp(-(x*x+y*y)/(2*sigma*sigma))})
  return (i,out)=>{
    const x=i%size,y=Math.floor(i/size),k=3*i
    const a=delta[k],b=delta[k+1],c=delta[k+2],z=depth[i]
    let sx=0,sy=0,sz=0,total=0,support=0,spread=0
    for(const tap of kernel){
      if(x+tap.x<0||x+tap.x>=size||y+tap.y<0||y+tap.y>=size)continue
      const j=i+tap.step
      if(!owner[j])continue
      total+=tap.w
      if(!confidence[j])continue
      const d=3*j,dx=delta[d]-a,dy=delta[d+1]-b,dz=delta[d+2]-c
      const angular=(dx*dx+dy*dy+dz*dz)/(unit*unit)
      spread+=tap.w*Math.min(angular,.25)
      const error=angular/(.21**2)+((z-depth[j])/(depthUnit*.32))**2
      if(error>9)continue
      const w=tap.w*(confidence[j]/255)/(1+error)
      sx+=w*delta[d];sy+=w*delta[d+1];sz+=w*delta[d+2];support+=w
    }
    out.set(sx,sy,sz).multiplyScalar(1/(unit*support))
    // Strong, rapidly alternating normals mark noisy facets or individual
    // hairs. Retain coherent slopes, including smooth, deep wrinkles.
    return smooth(.12,.64,support/total)*smooth(.093,.023,spread/total)
  }
}

// Encode against the actual smooth normal, with the same Gram-Schmidt
// frame and handedness as mapNormal() in studio/overrides.js.
export function bakeNormals(input){
  const {size=2048,strength=1,reach=2.25,bvh,onStep=()=>{},padding=Math.ceil(size/185)}=input
  if(!Number.isInteger(size)||size<16||size>4096||!Number.isFinite(strength)||strength<0||strength>1||
    !Number.isFinite(reach)||reach<=0||reach>6||!Number.isInteger(padding)||padding<0||padding>64)
    throw Error('Invalid normal bake resolution, strength, reach or padding.')
  const count=size*size,profile={...input,size}
  const pixels=new Uint8Array(4*count),owner=new Uint32Array(count),delta=new Int16Array(3*count)
  const depth=new Int16Array(count),confidence=new Uint8Array(count)
  const halo=new Uint8Array(count).fill(255),width=3*Math.ceil(size*.006)
  const sample={normal:new Vector3()},overall=counter(),zones={}
  if(!input.scan)onStep('Classifying the registered scan…')
  const probe=normalProbe(bvh,reach,input.scan)
  onStep('Tracing visible skin in the Face tile…')
  raster(profile,true,(id,f,weight,region,p,n)=>{
    if(owner[id])return
    owner[id]=f+1;neutral(pixels,4*id)
    if(!weight)return
    const row=zones[region]??=counter()
    row.eligible++;overall.eligible++
    const problem=probe(p,n,sample)
    if(problem){
      halo[id]=problem==='strand'?0:Math.round(width*.52)
      for(const r of [row,overall])r.rejected[problem]=(r.rejected[problem]??0)+1
      return
    }
    row.matched++;overall.matched++
    const q=sample.normal.sub(n)
    delta[3*id]=Math.round(q.x*unit);delta[3*id+1]=Math.round(q.y*unit);delta[3*id+2]=Math.round(q.z*unit)
    depth[id]=Math.round(sample.depth*depthUnit)
    confidence[id]=Math.round(sample.confidence*255)
    const error=Math.acos(Math.min(1,sample.cosine))*180/Math.PI
    row.before+=error;overall.before+=error
  })
  onStep('Denoising relief and resolving tangent frames…')
  feather(size,halo,owner)
  const denoise=filter(size,confidence,depth,delta,owner)
  const tangent=new Vector3(),bitangent=new Vector3(),q=new Vector3(),expected=new Vector3(),mapped=new Vector3()
  raster(profile,false,(id,f,weight,region,p,n,du,dv)=>{
    if(owner[id]!==f+1||!confidence[id])return
    const support=denoise(id,q)
    tangent.copy(du).addScaledVector(n,-du.dot(n)).normalize()
    bitangent.crossVectors(n,tangent)
    if(bitangent.dot(dv)<0)bitangent.negate()
    const w=strength*weight*support*confidence[id]/255*smooth(.45*width,width,halo[id])
    const k=3*id
    expected.set(delta[k],delta[k+1],delta[k+2]).multiplyScalar(1/unit).add(n).normalize()
    mapped.copy(n).addScaledVector(q,w).normalize()
    const x=mapped.dot(tangent),y=mapped.dot(bitangent),z=mapped.dot(n)
    pixels[4*id]=channel(x);pixels[4*id+1]=channel(y);pixels[4*id+2]=channel(z)
    const tilt=Math.acos(Math.min(1,z))*180/Math.PI
    const error=Math.acos(Math.min(1,expected.dot(mapped)))*180/Math.PI
    // Reconstruct exactly what the shader will read at the texel center.
    q.copy(tangent).multiplyScalar(pixels[4*id]-127.5)
      .addScaledVector(bitangent,pixels[4*id+1]-127.5).addScaledVector(n,pixels[4*id+2]-127.5).normalize()
    const encoded=Math.acos(Math.min(1,expected.dot(q)))*180/Math.PI
    for(const row of [zones[region],overall]){
      row.weight+=w;row.tilt+=tilt;row.after+=error;row.encoded+=encoded
    }
  })
  // Claim every face texel before dilation, including neutral protected
  // islands. Padding grows into empty chart space only.
  dilate([pixels],size,size,padding)
  for(let i=0;i<pixels.length;i+=4)if(!pixels[i+3])neutral(pixels,i)
  return {pixels,report:{size,strength,reachMm:reach,padding,...summary(overall),
    regions:Object.fromEntries(Object.entries(zones).map(([name,r])=>[name,summary(r)]))}}
}
