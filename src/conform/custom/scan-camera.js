import {BufferAttribute,BufferGeometry,DoubleSide,Euler,Matrix3,Matrix4,Quaternion,Ray,Vector3} from 'three'
import {MeshBVH,CENTER} from 'three-mesh-bvh'
import {solveAlignment} from '../alignment.js'
import {schedule,pinAnchors,cameraAnchors} from './config.js'
import {scanPoint,constrainPoint} from './anchors.js'

// Curve records contain a mesh path followed by a separate image path.
// Interpolate the image path once. The match along that path is recomputed
// at every iteration so sliding a vertex along a contour incurs no cost.
function contour(samples,flags){
  const loop=flags&1,steps=flags>>2,n=samples.length/3
  const path=new Float64Array(3*((n-1+loop)*steps+1))
  const index=i=>3*(loop?(i+n)%n:Math.max(0,Math.min(i,n-1)))
  let k=0
  for(let i=0;i<n-1+loop;i++){
    const a=index(i-1),b=index(i),c=index(i+1),d=index(i+2)
    for(let j=0;j<steps;j++){
      const t=j/steps
      for(let h=0;h<2;h++){
        const p=samples[b+h],q=samples[c+h]
        const m=(q-samples[a+h])/2,r=(samples[d+h]-p)/2
        path[k++]=p+t*(m+t*(3*(q-p)-2*m-r+t*(2*(p-q)+m+r)))
      }
      path[k++]=samples[b+2]*(1-t)+samples[c+2]*t
    }
  }
  path.set(loop?samples.subarray(0,3):samples.subarray(-3),k)
  return path
}

function closestNormal(path,x,y){
  let best=Infinity,segment,blend
  for(let i=0;i+3<path.length;i+=3){
    const dx=path[i+3]-path[i],dy=path[i+4]-path[i+1]
    const length2=dx*dx+dy*dy
    if(!length2)continue
    const u=path[i]-x,v=path[i+1]-y
    const t=Math.max(0,Math.min(1,-(u*dx+v*dy)/length2))
    const d=(u+t*dx)**2+(v+t*dy)**2
    if(d>=best)continue
    best=d
    segment=i;blend=t
  }
  if(segment===undefined)return null
  const i=segment,dx=path[i+3]-path[i],dy=path[i+4]-path[i+1]
  const len=Math.hypot(dx,dy),nx=-dy/len,ny=dx/len
  return {nx,ny,error:nx*(path[i]-x)+ny*(path[i+1]-y),
    confidence:(1-blend)*path[i+2]+blend*path[i+5]}
}

function decode({values,curveArcs}){
  const records=[]
  let curve=0
  for(let k=0;k<values.length;){
    const [type,index,x,y,weight]=values.subarray(k,k+5)
    const matrix=values.subarray(k+5,k+21)
    k+=21
    if(type!==3){
      const anchor=type===2?cameraAnchors.get(index):type===0?pinAnchors.get(index):undefined
      records.push({type,index,x,y,weight,matrix,anchor})
      continue
    }
    const vertices=index,sampleCount=x,flags=y
    const indices=values.subarray(k,k+vertices),samples=values.subarray(k+vertices,k+vertices+3*sampleCount)
    k+=Math.ceil((vertices+3*sampleCount)/21)*21
    const anchors=curveArcs?.[curve++]?.map((t,i)=>t?
      [indices[i+Math.sign(t)],indices[i-Math.sign(t)],Math.abs(t),0]:undefined)
    records.push({type,indices,samples,anchors,align:flags&2,path:contour(samples,flags),weight,matrix})
  }
  return records
}

function intersect(records,surface){
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(surface.positions,3))
  geometry.setIndex(new BufferAttribute(surface.triangles,1))
  const bvh=new MeshBVH(geometry,{strategy:CENTER,indirect:true,maxLeafTris:8})
  const ray=new Ray(),inverse=new Matrix4(),hits=[]
  function cast(index,x,y,weight,anchor){
    if(!weight)return
    // Two points in the calibrated clip volume determine a ray for either
    // orthographic or perspective cameras. Avoid the infinite far plane.
    ray.origin.set(x,y,-1).applyMatrix4(inverse)
    ray.direction.set(x,y,0).applyMatrix4(inverse).sub(ray.origin).normalize()
    const hit=bvh.raycastFirst(ray,DoubleSide)
    if(hit)hits.push({index,point:hit.point,weight,anchor})
  }
  for(const row of records){
    const {type,matrix,indices,samples,weight}=row
    if(type!==2&&!row.align)continue
    inverse.fromArray(matrix)
    if(!inverse.determinant())throw Error('Cannot cast rays with a singular camera projection matrix.')
    inverse.invert()
    if(type===2)cast(row.index,row.x,row.y,weight*weight,row.anchor)
    else for(let i=0;i<indices.length&&3*i<samples.length;i++)
      cast(indices[i],samples[3*i],samples[3*i+1],weight*weight*samples[3*i+2],row.anchors?.[i])
  }
  return hits
}

function nonCollinear(p){
  const a=new Vector3().fromArray(p),u=new Vector3(),v=new Vector3()
  for(let i=3;i<p.length;i+=3){
    v.fromArray(p,i).sub(a)
    if(v.lengthSq()>u.lengthSq())u.copy(v)
  }
  for(let i=3;i<p.length;i+=3)
    if(v.fromArray(p,i).sub(a).cross(u).lengthSq()>1e-12*u.lengthSq()**2)return true
  return false
}

function alignedState(b,keypoints,hits,{lockScale=false,fitRotation=true}={}){
  const n=keypoints.length/4+hits.length
  const source=new Float64Array(n*3),target=new Float64Array(n*3),mask=new Float64Array(n)
  let j=0
  for(let i=0;i<keypoints.length;i+=4){
    const id=keypoints[i]
    source.set(scanPoint(b.base,id,pinAnchors.get(id)),3*j)
    target.set(keypoints.subarray(i+1,i+4),3*j)
    mask[j++]=1
  }
  for(const {index,point,weight,anchor} of hits){
    source.set(scanPoint(b.base,index,anchor),3*j)
    point.toArray(target,3*j)
    mask[j++]=weight
  }
  if(n<3||!nonCollinear(source)||!nonCollinear(target))
    throw Error('Place at least 3 non-collinear head points on the scan. Check that the camera rays hit the surface.')
  const {scale,matrix}=solveAlignment(source,target,{mask,scale:!lockScale,rotation:fitRotation})
  if(!(scale>.05&&scale<10))throw Error('Check head scale and landmark placement. Use centimetres.')
  // Skinning rotates about the pelvis in its bind frame. Translate after
  // moving the pivot and before scaling the entire model.
  const rotation=new Quaternion().setFromRotationMatrix(new Matrix4().fromArray(matrix))
  const bind=new Quaternion().fromArray(b.jointRotation,4).normalize()
  const local=bind.clone().invert().multiply(rotation).multiply(bind)
  const angles=new Euler().setFromQuaternion(local,'ZYX')
  const pivot=new Vector3().fromArray(b.jointBase,3)
  const shift=new Vector3().fromArray(matrix,12).divideScalar(scale)
    .add(pivot.clone().applyQuaternion(rotation)).sub(pivot)
  const state=new Float32Array(581)
  state.set([shift.x/100,shift.y/100,shift.z/100,angles.y,angles.z,angles.x],444)
  state[580]=scale
  return state
}

// Visit all visible correspondences in their original units, with the
// local image derivatives needed for Gauss-Newton updates.
function project(records,positions,joints,visit){
  for(const row of records){
    const {type,matrix:m,indices}=row
    const p=type===1?joints:positions
    if(!p)continue
    const count=indices?.length??1
    for(let j=0;j<count;j++){
      const i=indices?indices[j]:row.index,k=3*i
      if(k>=p.length)continue
      const anchor=indices?row.anchors?.[j]:row.anchor
      const [x,y,z]=scanPoint(p,i,anchor)
      const w=x*m[3]+y*m[7]+z*m[11]+m[15]
      if(!(w>0))continue
      const u=(x*m[0]+y*m[4]+z*m[8]+m[12])/w
      const v=(x*m[1]+y*m[5]+z*m[9]+m[13])/w
      const hit=indices?closestNormal(row.path,u,v):null
      if(indices&&!hit?.confidence)continue
      visit(row,i,x,y,z,u,v,w,hit,anchor)
    }
  }
}

export function scanCamera(b,views,evaluate){
  const records=decode(views)
  // Average the body penalty per distinct model point. More projections
  // of one point still contribute independent directional information.
  const bodyPoints=new Set(records.filter(r=>r.type<2).map(r=>r.type+':'+r.index)).size
  const stats=records.length?new Float64Array(18):null
  function align(keypoints,surface,options){
    const hits=views.points||views.curveRays?intersect(records,surface):[]
    const state=alignedState(b,keypoints,hits,options)
    const {positions}=evaluate(state)
    return {state,gui:state.slice(0,580),positionsCm:positions,scale:state[580],
      translationCm:state.slice(444,447).map(x=>x*100),rayHits:hits.length,alignmentPins:keypoints.length/4+hits.length}
  }
  function report(offset,positions,joints){
    if(!stats)return
    let points=0,pixels=0,body=0,ndc=0,curves=0,distance=0
    project(records,positions,joints,(row,i,x,y,z,u,v,w,hit)=>{
      if(hit){curves++;distance+=hit.error**2;return}
      const d=(row.x-u)**2+(row.y-v)**2
      if(row.type===2){points++;pixels+=d}
      else{body++;ndc+=d}
    })
    stats.set([body,Math.sqrt(ndc/(body||1)),points,Math.sqrt(pixels/(points||1))],offset)
    stats.set([curves,Math.sqrt(distance/(curves||1))],12+offset/2)
  }
  function constrain(positions,joints,camera,ratio,add){
    if(!camera||!stats)return 0
    const body=schedule(camera,0,ratio)/(bodyPoints||1),face=schedule(camera,3,ratio)*Math.sqrt(camera[6])
    if(!body&&!face)return 0
    let count=0
    project(records,positions,joints,({type,x:tx,y:ty,matrix:m,weight},i,x,y,z,u,v,w,hit,anchor)=>{
      const factor=(type<2?body:face)*weight**2*(hit?.confidence??1)
      if(!factor)return
      // Differentiate the homogeneous divide along an image axis, or
      // along a contour normal. Convert to the solver's plane equation.
      function plane(nx,ny,error){
        const h=u*nx+v*ny
        const a=(nx*m[0]+ny*m[1]-h*m[3])/w
        const b=(nx*m[4]+ny*m[5]-h*m[7])/w
        const c=(nx*m[8]+ny*m[9]-h*m[11])/w
        const d=a*a+b*b+c*c
        if(!d)return
        const f=error/d
        // The whole-rig pass competes with distances in centimetres.
        // Normalize pixel gradients there so changing image resolution
        // does not change the fitted body. Local face passes use pixels.
        const weight=type>=2&&joints?factor/d:factor
        if(anchor)constrainPoint(positions,i,anchor,x+a*f,y+b*f,z+c*f,weight,add,a,b,c)
        else add(i,x+a*f,y+b*f,z+c*f,weight,a,b,c,type===1)
      }
      if(hit)plane(hit.nx,hit.ny,hit.error)
      else{plane(1,0,tx-u);plane(0,1,ty-v)}
      count++
    })
    return count
  }
  // Solve the three-coordinate update jointly across all views for each
  // vertex. The surface target supplies depth in underdetermined views.
  function correct(positions,goal,camera,ratio,strength=1){
    if(!camera||!stats)return
    const systems=new Map(),s=Math.max(strength,1e-7)
    constrain(positions,null,camera,ratio,(i,x,y,z,weight,a,b,c)=>{
      let row=systems.get(i)
      const k=3*i
      if(!row){
        row=[s,0,0,s,0,s,0,0,0]
        systems.set(i,row)
      }
      const t=weight*(a*(x-goal[k])+b*(y-goal[k+1])+c*(z-goal[k+2]))
      row[0]+=weight*a*a;row[1]+=weight*a*b;row[2]+=weight*a*c
      row[3]+=weight*b*b;row[4]+=weight*b*c;row[5]+=weight*c*c
      row[6]+=a*t;row[7]+=b*t;row[8]+=c*t
    })
    const m=new Matrix3(),delta=new Vector3()
    for(const [i,[a,b,c,d,e,f,x,y,z]] of systems){
      delta.set(x,y,z).applyMatrix3(m.set(a,b,c,b,d,e,c,e,f).invert())
      goal[3*i]+=delta.x;goal[3*i+1]+=delta.y;goal[3*i+2]+=delta.z
    }
  }
  return {align,report,stats,constrain,correct}
}
