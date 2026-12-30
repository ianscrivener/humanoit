import {BufferGeometry,BufferAttribute,Box3,Vector3,Matrix4,Ray,DoubleSide,Triangle} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {solveAlignment} from '../../conform/alignment.js'
import {HEAD} from '../../head/archive.js'

// All distances after registration are millimetres in the editor's head frame.
export const point=(p,i)=>new Vector3().fromArray(p,3*i).multiplyScalar(1000).sub(origin)
const origin=new Vector3(0,1602,55)
export const anchors=[[825,'Leftmost eye corner'],[938,'Inner corner of that eye'],[4009,'Inner corner of the other eye'],[3896,'Rightmost eye corner'],[17088,'Nose tip'],[17148,'Base of the nose'],[16958,'Front of the chin']]
// Optional marks. They never change the alignment. They stop the nose and
// lips from sliding sideways over an otherwise well matched surface.
export const featureMarks=[[12074,'Leftmost mouth corner'],[6135,'Rightmost mouth corner'],[17468,'Left edge of the nose'],[11424,'Right edge of the nose'],[12104,'Center of the upper lip border'],[12071,'Center of the lower lip border']]
// The solve, regional masks and depth grids use the template eye height.
// Translate the working coordinates once using the *pre-face* body. Never
// recenter a candidate on its own eyes or resize the head to fit the grid.
export function headOffset(rest,template){
  const shift=[0,0,0]
  for(const [i] of anchors.slice(0,4)){
    for(let k=0;k<3;k++)shift[k]+=(rest[3*i+k]-template[3*i+k])/4
  }
  return shift
}
export function inHeadFrame(positions,[x,y,z]){
  if(x===0&&y===0&&z===0)return positions
  const p=positions.slice()
  for(let i=0;i<p.length;i+=3){
    p[i]-=x
    p[i+1]-=y
    p[i+2]-=z
  }
  return p
}
function geometry(p,t){
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(p,3))
  g.setIndex(new BufferAttribute(t.slice(),1))
  return g
}
// Centre the scan and scale its larger XY dimension to 960 units.
// Only vertex positions and triangle indices are needed for fitting.
export function prepare(scan,turn=0){
  const g=geometry(scan.positions,scan.triangles)
  if(turn)g.rotateY(turn*Math.PI/180)
  g.computeBoundingBox()
  const size=g.boundingBox.getSize(new Vector3()),c=g.boundingBox.getCenter(new Vector3())
  const k=960/Math.max(size.x,size.y)
  if(!Number.isFinite(k)||!k)throw Error('Empty surface')
  g.translate(-c.x,-c.y,-c.z).scale(k,k,k)
  return g
}
export async function register(g,p,points){
  const a=[],b=[],ray=new Ray(new Vector3(),new Vector3(0,0,-1))
  const pos=g.attributes.position.array,t=g.index.array,u=new Vector3(),v=new Vector3(),w=new Vector3(),q=new Vector3()
  const top=g.boundingBox.max.z+1
  const optional=featureMarks.filter(([id])=>points[id])
  for(const [id,label] of [...anchors,...optional]){
    if(!points[id]?.every(Number.isFinite))throw Error('Missing mark · '+label)
    const [x,y]=points[id]
    ray.origin.set((x+.5-450)/.9,(450-y-.5)/.9,top)
    let z=-Infinity
    for(let i=0;i<t.length;i+=3){
      const j=3*t[i],k=3*t[i+1],l=3*t[i+2],X=ray.origin.x
      if(X<Math.min(pos[j],pos[k],pos[l])||X>Math.max(pos[j],pos[k],pos[l]))continue
      if(ray.intersectTriangle(u.fromArray(pos,j),v.fromArray(pos,k),w.fromArray(pos,l),false,q))z=Math.max(z,q.z)
    }
    if(!Number.isFinite(z))throw Error('Off the surface · '+label)
    a.push(ray.origin.x,ray.origin.y,z);b.push(...point(p,id).toArray())
  }
  const picked=a.slice()
  a.length=b.length=3*anchors.length
  const fit=solveAlignment(a,b)
  const matrix=new Matrix4().fromArray(fit.matrix).scale(new Vector3().setScalar(fit.scale))
  let sum=0
  for(let i=0;i<a.length;i+=3)sum+=u.fromArray(a,i).applyMatrix4(matrix).distanceToSquared(v.fromArray(b,i))
  const rms=Math.sqrt(sum/anchors.length)
  if(!(rms<9))throw Error('Alignment error exceeds 9 mm. Check the marks and orientation.')
  return {matrix:matrix.toArray(),rms,landmarks:marked(picked,[...anchors,...optional],matrix)}
}

// The marked scan points in the registered head frame. A closest-point fit
// alone lets an eye corner or nostril slide along the correct surface.
function marked(source,ids,matrix){
  const v=new Vector3()
  return ids.map(([i],j)=>({i,target:v.fromArray(source,3*j).applyMatrix4(matrix).toArray()}))
}

// Seven marks span about 5 cm at the front of the face, so an error of a
// millimetre there swings the back of the skull. A complete head also shows
// its own midline. Correct only yaw and sideways shift against both sides of
// the cranium. A rounded skull barely constrains roll, so the eye line keeps
// it. Pitch, height, depth and scale depend on identity and also stay with
// the marks. Ears, neck and the face itself are left out.
export function centerSkull(g,p,registration,{iterations=20,limit=12}={}){
  const base=new Matrix4().fromArray(registration.matrix)
  const surface=g.clone().applyMatrix4(base)
  const nearest=measureSurface(new MeshBVH(surface)),bins=new Set(),skull=[]
  for(let i=0;i<HEAD;i++){
    const u=point(p,i)
    if(u.y<0||u.z>70||u.y<45&&u.z<30&&u.z>-45)continue
    const bin=u.toArray().map(n=>Math.floor(n/5)).join('/')
    if(bins.has(bin))continue
    bins.add(bin);skull.push(u)
  }
  const pivot=new Vector3(0,0,60),turn=new Matrix4(),inverse=new Matrix4(),u=new Vector3(),r=new Vector3()
  let yaw=0,shift=0,used=0
  const move=()=>turn.makeTranslation(pivot.x+shift,pivot.y,pivot.z)
    .multiply(new Matrix4().makeRotationY(yaw))
    .multiply(new Matrix4().makeTranslation(-pivot.x,-pivot.y,-pivot.z))
  for(let k=0;k<iterations;k++){
    inverse.copy(move()).invert()
    let aa=1e-6,ab=0,bb=1e-6,ac=0,bc=0
    used=0
    for(const v of skull){
      // Query in the scan frame, then carry the hit back to the head frame.
      const hit=nearest(u.copy(v).applyMatrix4(inverse))
      const n=hit.normal.transformDirection(turn),q=hit.target.applyMatrix4(turn)
      const gap=r.copy(v).sub(q).dot(n)
      if(hit.distance>25)continue
      used++
      const w=1/(1+(gap/6)**2)
      const spin=n.x*(q.z-pivot.z)-n.z*(q.x-pivot.x-shift)
      aa+=w*spin*spin;ab+=w*spin*n.x;bb+=w*n.x*n.x
      ac+=w*spin*gap;bc+=w*n.x*gap
    }
    if(used<200)return registration
    const det=aa*bb-ab*ab,dy=(ac*bb-bc*ab)/det,ds=(bc*aa-ac*ab)/det
    if(!Number.isFinite(dy+ds))return registration
    yaw+=dy;shift+=ds
    if(Math.hypot(100*dy,ds)<.02)break
  }
  // A large correction means a bad mark, a turned pose or missing skull.
  if(Math.abs(yaw)>limit*Math.PI/180||Math.abs(shift)>limit)return registration
  const correction=move().clone()
  let sum=0
  const landmarks=registration.landmarks.map(({i,target},j)=>{
    const v=new Vector3().fromArray(target).applyMatrix4(correction)
    if(j<anchors.length)sum+=v.distanceToSquared(point(p,i))
    return {i,target:v.toArray()}
  })
  return {...registration,matrix:correction.clone().multiply(base).toArray(),rms:Math.sqrt(sum/anchors.length),landmarks,
    centered:{yawDeg:yaw*180/Math.PI,shiftMm:shift,samples:used}}
}

export function targetSurface(g,registration,full=false){
  g.applyMatrix4(new Matrix4().fromArray(registration.matrix))
  if(full)return new MeshBVH(g)
  // Skip hair at the back, shoulders and unrelated geometry before indexing.
  const box=new Box3(new Vector3(-92,-160,-46),new Vector3(92,96,125))
  const index=g.index.array,p=g.attributes.position.array
  const inside=new Uint8Array(p.length/3),v=new Vector3()
  for(let j=0;j<inside.length;j++)inside[j]=+box.containsPoint(v.fromArray(p,j*3))
  let n=0
  for(let j=0;j<index.length;j+=3){
    if(inside[index[j]]||inside[index[j+1]]||inside[index[j+2]]){
      index[n++]=index[j];index[n++]=index[j+1];index[n++]=index[j+2]
    }
  }
  if(!n)throw Error('No surface inside the face region')
  return new MeshBVH(geometry(p,index.subarray(0,n)))
}

function region(x,y,z){
  if(y< -131||y>54||z<32||x>67||x>60&&y< -65)return
  if(y< -108&&z<72)return 'Throat'
  if(y< -96&&z<87&&x<33)return 'Under chin'
  if(y< -78&&x<29&&z>=87)return 'Chin'
  if(y< -55&&z<100)return 'Jaw'
  if(y< -53&&y>=-78&&x<27)return 'Lips'
  if(y< -39&&y>=-53&&x<19)return 'Philtrum'
  if(y< -29&&y>=-41&&x<20)return 'Nose base'
  if(y<8&&x<15)return 'Nose'
  if(y< -11)return 'Cheeks'
  if(y>=16&&y<=36&&x>=12&&x<=58&&z>80)return 'Brows'
  if(y>=-11&&y<16&&x>=12&&x<=55&&z>86)return 'Eyes'
  if(y>24&&x<45)return 'Forehead'
  if(y>=8&&x<13)return 'Glabella'
}
// An approximately equal-area sample of visible skin. Fixed vertices and
// splits prevent an optimizer from improving by dropping difficult patches.
export function skinSamples(data){
  const p=data.anchor,t=data.triangles,tri=[]
  for(let j=0;j<t.length;j+=3)if(Math.max(t[j],t[j+1],t[j+2])<HEAD)tri.push(t[j],t[j+1],t[j+2])
  const g=geometry(p,new Uint32Array(tri))
  g.computeVertexNormals()
  const bvh=new MeshBVH(g),ray=new Ray(),bins=new Set(),samples=[]
  for(let i=0;i<HEAD;i++){
    const u=point(p,i),x=Math.abs(u.x),y=u.y+2,z=u.z+55,name=region(x,y,z)
    if(!name)continue
    const normal=new Vector3().fromBufferAttribute(g.attributes.normal,i)
    const visible=[0,1.08,-1.08].some(angle=>{
      ray.direction.set(Math.sin(angle),0,Math.cos(angle))
      if(ray.direction.dot(normal)<.12)return false
      ray.origin.fromArray(p,3*i).addScaledVector(ray.direction,.00012)
      return !bvh.raycastFirst(ray,DoubleSide)
    })
    if(!visible)continue
    const size=['Lips','Nose base','Philtrum'].includes(name)?1.6:2.55
    const bin=name+u.toArray().map(n=>Math.floor(n/size)).join('/')
    if(bins.has(bin))continue
    bins.add(bin);samples.push({i,name,normal,hold:samples.length%5===2})
  }
  return samples
}

export function measureSurface(bvh){
  const p=bvh.geometry.attributes.position.array,t=bvh.geometry.index.array
  const hit={point:new Vector3()},a=new Vector3(),b=new Vector3(),c=new Vector3(),n=new Vector3()
  return u=>{
    bvh.closestPointToPoint(u,hit)
    const j=3*hit.faceIndex
    Triangle.getNormal(a.fromArray(p,3*t[j]),b.fromArray(p,3*t[j+1]),c.fromArray(p,3*t[j+2]),n)
    return {distance:hit.distance,normal:n.clone(),target:hit.point.clone()}
  }
}
