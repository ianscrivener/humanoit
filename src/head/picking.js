import {BufferAttribute,BufferGeometry,DoubleSide,Group,Ray,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {follower} from '../portrait/surface.js'
import {normals} from '../math/mesh.js'
import {HEAD,LEFT,RIGHT,LIDS,readHead} from './archive.js'

const parts=[['teeth',HEAD,LEFT],['eyeLeft',LEFT,RIGHT],['eyeRight',RIGHT,LIDS]]

// Four times the squared cosine of the smallest angle, from squared side
// lengths. The smallest angle is opposite the shortest side and is acute.
function thinness(a,b,c){
  const s=Math.min(a,b,c)
  return s>0?(a+b+c-2*s)**2*s/(a*b*c):Infinity
}

// Keep unsplit vertex IDs. Select the diagonal with the larger minimum
// triangle angle in the neutral face, then keep it fixed across expressions.
function indices(triangles,db){
  const xyz=db.native
  function lengthSq(i,j){
    i*=3;j*=3
    return (xyz[i]-xyz[j])**2+(xyz[i+1]-xyz[j+1])**2+(xyz[i+2]-xyz[j+2])**2
  }
  const ids=[]
  function quad(a,b,c,d){
    const ab=lengthSq(a,b),bc=lengthSq(b,c),cd=lengthSq(c,d),da=lengthSq(d,a)
    const ac=lengthSq(a,c),bd=lengthSq(b,d)
    const first=Math.max(thinness(ab,bc,ac),thinness(cd,da,ac))
    const second=Math.max(thinness(ab,da,bd),thinness(bc,cd,bd))
    if(first<=second)ids.push(a,b,c,a,c,d)
    else ids.push(a,b,d,b,c,d)
  }
  // The body archive emits each quad as ABC ACD or ABD BCD.
  for(let i=0;i<triangles.length;i+=6){
    const a=triangles[i],b=triangles[i+1],flip=a!==triangles[i+3]
    const c=triangles[i+(flip?4:2)],d=triangles[i+5]
    if(Math.max(a,b,c,d)<HEAD)quad(a,b,c,d)
  }
  // Detached parts contain both triangle fans and individual triangles.
  for(const [part,offset] of parts){
    const faces=db[part+'Faces']
    for(let i=0;i<faces.length;i+=3){
      const a=faces[i],b=faces[i+1],c=faces[i+2]
      if(a===faces[i+3]&&c===faces[i+4]){
        quad(offset+a,offset+b,offset+c,offset+faces[i+5])
        i+=3
      }else ids.push(offset+a,offset+b,offset+c)
    }
  }
  return new Uint16Array(ids)
}

export async function createPicker(anchor,triangles,db){
  // Standalone callers may only have the neutral positions.
  if(!triangles){
    const {readEpic}=await import('../epic/archive.js')
    triangles=(await readEpic()).triangles
  }
  db??=await readHead()
  const index=indices(triangles,db)
  const group=new Group(),align=follower(anchor,group)
  const p=new Vector3(),local=new Ray()
  const points=new Float32Array(3*LIDS),directions=new Float32Array(3*LIDS)
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(points,3))
  geometry.setIndex(new BufferAttribute(index,1))
  let last,tree
  function update(model){
    if(last===model&&tree)return
    const {positions,head}=model
    if(!head||!positions||positions.length<3*HEAD)throw Error('Choose a character with a fitted head.')
    last=undefined
    for(let i=0;i<3*HEAD;i++)points[i]=100*positions[i]
    align(positions,head.anchor)
    for(const [name,start,end] of parts){
      const raw=head[name]
      if(raw?.length!==3*(end-start))throw Error('Choose a character with a fitted head.')
      for(let i=0;i<raw.length;i+=3)p.fromArray(raw,i).applyMatrix4(group.matrix).multiplyScalar(100).toArray(points,3*start+i)
    }
    for(const n of points)if(!Number.isFinite(n))throw Error('Cannot query a non-finite head.')
    if(!tree)tree=new MeshBVH(geometry)
    else tree.refit()
    normals(points,geometry.index.array,directions)
    last=model
  }
  function query(model,ray,position,includeTemplate=false){
    update(model)
    local.copy(ray)
    if(position)local.origin.sub(position)
    // Match the centimetre precision of the stored surface at shared edges.
    local.origin.multiplyScalar(100)
    for(const v of [local.origin,local.direction])v.set(Math.fround(v.x),Math.fround(v.y),Math.fround(v.z))
    const hit=tree.raycastFirst(local,DoubleSide)
    if(!hit)return null
    // Choose the nearest corner in surface space. A projected screen
    // distance would pull the marker across steeply angled triangles.
    let id,nearest=Infinity
    for(const vertex of [hit.face.a,hit.face.b,hit.face.c]){
      const d=p.fromArray(points,3*vertex).distanceToSquared(hit.point)
      if(d<nearest){nearest=d;id=vertex}
    }
    const face=id<HEAD,normal=new Vector3()
    if(face)normal.fromArray(directions,3*id)
    const point=new Vector3().fromArray(points,3*id).multiplyScalar(.01)
    if(position)point.add(position)
    const result={id,face,point,normal,distance:ray.origin.distanceTo(point)}
    // Tiny grooming brushes need sub-vertex precision. Transfer the actual
    // intersection to neutral skin, leaving the snapped sculpt hit intact.
    if(face&&includeTemplate){
      const {a,b,c}=hit.face,w=hit.barycoord
      result.template=[0,1,2].map(i=>w.x*anchor[3*a+i]+w.y*anchor[3*b+i]+w.z*anchor[3*c+i])
    }
    return result
  }
  return {query,update,get surface(){return tree&&points}}
}
