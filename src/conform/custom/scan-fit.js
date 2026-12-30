import {supportedSurface} from './partial.js'
import {BufferAttribute,BufferGeometry,Triangle,Vector3} from 'three'
import {MeshBVH,CENTER} from 'three-mesh-bvh'
import {normals} from '../../math/mesh.js'
import {optimizer} from '../fit-step.js'
import {applySkin,residuals,solverCounts} from '../fit-skeleton.js'
import {extendSeam} from '../fit-template.js'
import {estimateEnds} from '../fit-volume.js'
import {faceVertexCount} from './presets.js'
import {prepareSurface} from './runtime.js'
import {alignCustom,schedule,pinAnchors} from './config.js'
import {scanPoint,constrainPoint,pullPoint} from './anchors.js'

function surface(source,weld,flip){
  const {positions,triangles}=prepareSurface(source,weld,flip)
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(positions,3))
  geometry.setIndex(new BufferAttribute(triangles,1))
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),n=new Vector3()
  const vertices=positions.length/3,degree=new Uint32Array(vertices)
  const faceNormals=new Float32Array(triangles.length)
  for(let k=0;k<triangles.length;k+=3){
    const i=triangles[k],j=triangles[k+1],l=triangles[k+2]
    Triangle.getNormal(a.fromArray(positions,3*i),b.fromArray(positions,3*j),c.fromArray(positions,3*l),n)
    if(n.lengthSq()<.5)continue
    n.toArray(faceNormals,k)
    degree[i]++;degree[j]++;degree[l]++
  }
  const valid=degree.reduce((s,v)=>s+(v>=3),0)
  if(!valid)throw Error('No usable interior surface. Check for disconnected triangles, degenerate faces or holes.')
  const bvh=new MeshBVH(geometry,{strategy:CENTER,indirect:true,maxLeafTris:8})
  const hit={point:new Vector3(),normal:n}
  function closest(positions,k){
    if(!bvh.closestPointToPoint(a.fromArray(positions,k),hit))throw Error('The scan has no matching triangles.')
    n.fromArray(faceNormals,3*hit.faceIndex)
    return hit
  }
  return {closest,stats:{vertices,triangles:triangles.length/3,valid,welded:source.positions.length/3-vertices}}
}

function measure(data,first,last,closest,keypoints){
  let sum=0,max=0,count=0,pins=0
  for(let i=first*3;i<last*3;i+=3){
    const {distance}=closest(data,i)
    sum+=distance**2;count++;max=Math.max(distance,max)
  }
  for(let i=0;i<keypoints.length;i+=4){
    const id=keypoints[i],point=scanPoint(data,id,pinAnchors.get(id))
    for(let j=0;j<3;j++)pins+=(point[j]-keypoints[i+j+1])**2
  }
  return [count,10*Math.sqrt(sum/count),10*max,keypoints.length?10*Math.sqrt(4*pins/keypoints.length):0]
}

// Smooth displacement in the rest frame. Strain acts along the original
// edge direction, while bending damps differences of the local Laplacian.
function smoothDetail(b,rest,first,last,offset,out,values){
  const [,strength,,laplacian,strain,regularizer,,bending]=values
  const {neighbors,offsets}=b.topology
  const curvature=bending?new Float32Array(out.length):null
  if(curvature)for(let i=first;i<last;i++){
    const degree=offsets[i+1]-offsets[i]||1
    for(let k=0;k<3;k++){
      let sum=0
      for(let h=offsets[i];h<offsets[i+1];h++)sum+=offset[3*neighbors[h]+k]
      curvature[i*3+k]=offset[i*3+k]-sum/degree
    }
  }
  const total=strength+regularizer+laplacian+strain+4*bending||1
  for(let i=first;i<last;i++){
    const k=3*i
    let x=0,y=0,z=0
    for(let h=offsets[i];h<offsets[i+1];h++){
      const j=3*neighbors[h]
      const dx=offset[j]-offset[k],dy=offset[j+1]-offset[k+1],dz=offset[j+2]-offset[k+2]
      const rx=rest[j]-rest[k],ry=rest[j+1]-rest[k+1],rz=rest[j+2]-rest[k+2]
      const length2=rx*rx+ry*ry+rz*rz
      const stretch=length2?strain*(dx*rx+dy*ry+dz*rz)/length2:0
      x+=dx*laplacian+rx*stretch
      y+=dy*laplacian+ry*stretch
      z+=dz*laplacian+rz*stretch
      if(curvature){
        x+=bending*(curvature[j]-curvature[k])
        y+=bending*(curvature[j+1]-curvature[k+1])
        z+=bending*(curvature[j+2]-curvature[k+2])
      }
    }
    const f=1/((offsets[i+1]-offsets[i]||1)*total)
    out[k]=offset[k]+f*x;out[k+1]=offset[k+1]+f*y;out[k+2]=offset[k+2]+f*z
  }
}

export function scanFitter(b,bytes){
  const n=b.vertexCount
  if(bytes.length!==6*n*4)throw Error('Missing custom mesh region weights.')
  const masks=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
  const {evaluate,step,rig,names}=optimizer(b)
  async function camera(views){
    const {scanCamera}=await import('./scan-camera.js')
    return scanCamera(b,views,evaluate)
  }
  async function align({keypoints,views,surface,headAlignment}){
    const cam=await camera(views)
    return cam.align(keypoints,surface,headAlignment)
  }
  async function run(cfg,progress=()=>{}){
    const t=performance.now(),passes=[],info=new Float32Array(32)
    const {keypoints,start}=cfg
    const meshes=[cfg.target,cfg.second].filter(Boolean).map(s=>surface(s,cfg.weld,cfg.flip))
    const first=cfg.variant==='body'?faceVertexCount:0
    const closest=(p,k)=>meshes[meshes.length===2&&k<3*faceVertexCount?1:0].closest(p,k)
    const last=cfg.variant==='head'?faceVertexCount:n
    const cam=cfg.camera=cfg.views.values.length||cfg.alignHead?await camera(cfg.views):null
    let initial=Float64Array.from(start)
    if(cfg.alignHead){
      const alignment=cam.align(keypoints,cfg.target,cfg.headAlignment)
      initial=alignment.state
      info[9]=alignment.alignmentPins
      info[13]=alignment.rayHits
      const event={stage:'Align',iteration:1,total:1,cost:null}
      if(cfg.preview)event.positionsCm=alignment.positionsCm.slice()
      progress(event)
    }
    if(cfg.angles){
      rig.fromAngles(initial,cfg.angles)
      // An overhead reach can be much taller than the neutral body. Align
      // the known pose before ICP so it starts at the correct body scale.
      if(cfg.alignBody){
        initial.fill(0,444,447)
        initial[580]=1
        const {scale,translationCm}=alignCustom({base:evaluate(initial).positions},cfg.target.positions,
          {variant:cfg.variant,head:cfg.second&&{positionsCm:cfg.second.positions}})
        initial[580]=scale
        for(let k=0;k<3;k++)initial[444+k]=translationCm[k]/(scale*100)
      }
    }
    let frame=evaluate(initial)
    const joints=()=>rig.capture(frame.state,frame.centers).posedJointsCm
    cam?.report(0,frame.positions,joints())
    info[0]=keypoints.length/4
    info.set(solverCounts,11)
    info.set(measure(frame.positions,first,last,closest,keypoints),16)
    const detail=new Float32Array(n*3)
    let seam=cfg.priorSeam??new Float32Array(n*3)
    let faceData=null,faceDeltaCm=cfg.priorFace
    function offsets(retain){
      return detail.map((v,i)=>(faceDeltaCm?.[i]??0)+(retain?v:0)+seam[i])
    }
    for(const {name,values:v,kind,mask,camera:schedule2D} of cfg.stages){
      const total=v[0],pass={stage:name,iterations:total,costHistory:[],correspondences:[]}
      passes.push(pass)
      progress({stage:name,iteration:0,total,cost:null})
      const weight=i=>mask<0?1:masks[n*mask+i]
      if(kind===1){
        const {createFacePass}=await import('./scan-face.js')
        const passFace=await createFacePass(b,cfg,closest,frame)
        passFace.advance(v,(iteration,cost,count,positionsCm)=>{
          pass.costHistory.push(cost);pass.correspondences.push(count)
          const event={stage:name,iteration,total,cost,count,scale:frame.state[580]}
          if(cfg.preview)event.positionsCm=positionsCm.slice()
          progress(event)
        })
        faceData=passFace.faceData
        faceDeltaCm=passFace.faceDeltaCm
        info.set(passFace.metrics,28)
        continue
      }
      if(kind===3){
        if(first||faceDeltaCm){
          const known=new Uint8Array(n)
          if(first)known.fill(1,first)
          else known.fill(1,0,faceVertexCount)
          const source=detail.map((d,i)=>d+(faceDeltaCm?.[i]??0))
          seam=extendSeam(b,known,source,v[0],v[2],v[1])
          info[10]=1
        }
        continue
      }
      if(kind===4){
        const [,strength,pin,,,regularizer,tolerance]=v
        const reference=applySkin(frame.state,frame.rest,frame.blend,offsets(false))
        const goal=reference.slice()
        for(let iter=1;iter<=total;iter++){
          const data=applySkin(frame.state,frame.rest,frame.blend,offsets(true))
          const normal=cfg.partialHead?normals(data,b.triangles):null
          if(cfg.partialHead)goal.set(reference)
          let count=0,cost=0,rejected=0
          for(let i=first;i<last;i++){
            const k=3*i,w=weight(i)
            const hit=closest(data,k),{point,distance}=hit
            if(!w)continue
            if(distance>tolerance){rejected++;continue}
            if(normal&&!supportedSurface(data,k,normal,hit))continue
            count++;cost+=distance**2
            const f=w*strength/(strength+regularizer||1)
            goal[k]=data[k]+f*(point.x-data[k])
            goal[k+1]=data[k+1]+f*(point.y-data[k+1])
            goal[k+2]=data[k+2]+f*(point.z-data[k+2])
          }
          if(pin)for(let i=0;i<keypoints.length;i+=4){
            const id=keypoints[i]
            pullPoint(goal,id,pinAnchors.get(id),keypoints.subarray(i+1,i+4),pin,strength)
          }
          cam?.correct(data,goal,schedule2D,(iter-1)/Math.max(1,total-1),strength)
          const offset=residuals(frame.state,reference,goal,frame.blend)
          smoothDetail(b,frame.rest,first,last,offset,detail,v)
          info.set([1,count,rejected,last-first-count-rejected],5)
          pass.costHistory.push(cost);pass.correspondences.push(count)
          progress({stage:name,iteration:iter,total,cost,count,scale:frame.state[580]})
        }
        continue
      }
      if(kind!==0)throw Error('Unrecognized scan fitting pass.')
      const active=new Uint8Array(581)
      active.set(v.subarray(28));active[580]=+!v[2]
      const ids=[]
      // A stable, evenly distributed subset keeps the linear solve small.
      const stride=Math.max(1,Math.floor((last-first)/8000))
      for(let i=first;i<last;i+=stride)if(weight(i))ids.push(i)
      for(let iter=1;iter<=total;iter++){
        const ratio=(iter-1)/Math.max(1,total-1)
        const [icp,tolerance,compatibility,pin,global,local,proportions,pose]=
          [4,7,10,13,16,19,22,25].map(j=>schedule(v,j,ratio))
        const penalty=new Float64Array(581).fill(local**2,0,379).fill(proportions**2,379,429)
          .fill(global**2,429,444).fill(pose**2,450,580)
        // The single point-to-plane residual carries less information than
        // three Cartesian offsets. Scale the priors in this metric.
        for(let i=0;i<444;i++)penalty[i]*=.1
        const data=frame.positions,normal=icp?normals(data,b.triangles):null
        let count=0
        const {change,cost}=step(frame,{active,penalty,poseChain:v[1],symmetry:!!v[3],damping:.000001},add=>{
          if(icp)for(const i of ids){
            const k=3*i,hit=closest(data,k),{normal:m,point,distance}=hit
            const dot=m.x*normal[k]+m.y*normal[k+1]+m.z*normal[k+2]
            if(distance>tolerance||dot<compatibility)continue
            if(cfg.partialHead&&!supportedSurface(data,k,normal,hit))continue
            count++
            add(i,point.x,point.y,point.z,icp*weight(i)/ids.length,m.x,m.y,m.z)
          }
          if(schedule2D)count+=cam.constrain(data,joints(),schedule2D,ratio,add)
          if(pin)for(let h=0;h<keypoints.length;h+=4)
            constrainPoint(data,keypoints[h],pinAnchors.get(keypoints[h]),keypoints[h+1],keypoints[h+2],keypoints[h+3],pin,add)
        })
        let amount=1
        for(let i=447;i<580;i++)if(Math.abs(change[i])>.65)amount=Math.min(amount,.65/Math.abs(change[i]))
        const next=frame.state.map((x,i)=>x+amount*change[i])
        if(!(next[580]>.05&&next[580]<10)||!next.every(Number.isFinite))
          throw Error('The scan fit diverged. Check the alignment, normals, pose and landmarks.')
        frame=evaluate(Float32Array.from(next))
        pass.costHistory.push(cost);pass.correspondences.push(count)
        info[4]++
        const event={stage:name,iteration:iter,total,cost,count,scale:next[580]}
        if(cfg.preview)event.positionsCm=frame.positions.slice()
        progress(event)
      }
    }
    const {state,raw,rest,blend,centers}=frame
    const positions=faceDeltaCm?applySkin(state,rest,blend,faceDeltaCm):frame.positions
    const reconstructed=applySkin(state,rest,blend,offsets(true))
    const posed=rig.capture(state,centers)
    info.set(measure(positions,first,last,closest,keypoints),20)
    info.set(measure(reconstructed,first,last,closest,keypoints),24)
    cam?.report(4,positions,posed.posedJointsCm)
    cam?.report(8,reconstructed,posed.posedJointsCm)
    return {elapsed:performance.now()-t,info,names,passes,targets:meshes.map(m=>m.stats),
      faceData,faceDeltaCm,camera:cam?.stats,...posed,raw,scale:state[580],gui:Float32Array.from(state.subarray(0,580)),
      fittedPositionsCm:positions,vertexDeltasCm:detail,seamDeltasCm:seam,reconstructedPositionsCm:reconstructed}
  }
  return {run,align,estimate:(p,j,r,s,reference,base)=>estimateEnds(b,reference,p,j,r,s,base)}
}
