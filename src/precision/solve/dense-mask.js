// Dense fitting edits a scalar field on the welded head. The artist paints
// influence, never the safety limits. Region membership comes from the rest
// template, while distances and all picks use this wearer's neutral pose.
import {DoubleSide,Ray,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {HEAD} from '../../head/archive.js'
import {lipRims} from '../../head/lip-shape.js'
import {lashLine} from '../../head/ocular.js'
import {smooth} from '../../math/mesh.js'
import {camera,render} from './head-orbit.js'
import {eyesInPose,headParts,meshOf,SKIN,trace} from './head-parts.js'
import {point} from './surface.js'
import {headTriangles} from './wrap-mesh.js'
import {vertexNormals} from './wrap-target.js'

const angles={front:[0,0],left:[90,0],right:[-90,0],under:[0,-60]}
const range=(n,lo,hi)=>Number.isFinite(n)&&n>=lo&&n<=hi
const validId=i=>Number.isInteger(i)&&i>=0&&i<HEAD
function checkView(view,size){
  if(typeof view!=='string'||!Object.hasOwn(angles,view)||!Number.isInteger(size)||!range(size,64,2048))
    throw Error('Use front, left, right or under and an integer mask size of 64–2048 pixels.')
}
function checkWeights(weights){
  if(!(Array.isArray(weights)||ArrayBuffer.isView(weights))||weights.length!==HEAD)
    throw Error('Expected one mask weight per head vertex ('+HEAD+').')
  for(const w of weights)if(!range(w,0,1))throw Error('Mask weights must be finite and between 0 and 1.')
}

// Also used before a CLI/worker job starts. Other top-level keys belong to
// the solver. A stroke has exactly one kind of source and one brush profile.
export function validateDenseMask({weights,start='full',featherMm=6,lips=.9,strokes=[]}={}){
  if(!['full','empty'].includes(start)||!range(featherMm,1,30)||!range(lips,0,1))
    throw Error('Use full or empty, featherMm between 1 and 30, and lips between 0 and 1.')
  if(weights!==undefined)checkWeights(weights)
  if(!Array.isArray(strokes)||strokes.length>128)throw Error('Expected up to 128 mask strokes.')
  let total=0,resolution
  for(const stroke of strokes){
    const {vertex,vertices,points,view,size=900,radiusMm=10,strength=1}=stroke??{}
    if([vertex,vertices,points].filter(v=>v!==undefined).length!==1||
      !range(radiusMm,.1,100)||!range(strength,-1,1))
      throw Error('Each stroke needs one of vertex, vertices or points, radiusMm 0.1–100 and strength −1 to 1.')
    const pixel=points!==undefined
    const keys=pixel?['view','size','points']:['vertex','vertices']
    if(Object.keys(stroke).some(k=>k!=='radiusMm'&&k!=='strength'&&!keys.includes(k)))
      throw Error('Unexpected mask stroke property.')
    if(pixel){
      checkView(view,size)
      if(resolution!==undefined&&resolution!==size)throw Error('All pixel strokes must use the same mask size.')
      resolution=size
    }
    const path=pixel?points:vertex!==undefined?[vertex]:vertices
    if(!Array.isArray(path)||path.length<1||path.length>1024||(total+=path.length)>8192)
      throw Error('Expected 1–1024 points per stroke and at most 8192 total.')
    for(const v of path){
      if(pixel){
        if(!Array.isArray(v)||v.length!==2||!range(v[0],0,size-1)||!range(v[1],0,size-1))
          throw Error('Mask pixel lies outside its view.')
      }else if(!validId(v))throw Error('Invalid head vertex in mask stroke.')
    }
  }
}

// Exact copies at a texture split get an edge. Compare template
// positions only, so closed lips in a pose never become a graph shortcut.
function welded(anchor,links){
  const edges=links.slice(),seen=new Map(),pairs=[]
  for(let i=0;i<HEAD;i++){
    const k=3*i,key=anchor[k]+','+anchor[k+1]+','+anchor[k+2],j=seen.get(key)
    if(j===undefined)seen.set(key,i)
    else{
      edges[i]=new Set(edges[i]).add(j)
      edges[j]=new Set(edges[j]).add(i)
      pairs.push([i,j])
    }
  }
  return {edges,pairs}
}

// Multi-source shortest paths over mesh edges. A FIFO work list revisits a
// vertex whenever a shorter route reaches it. Cut the search at the radius,
// never crossing a protected edge or jumping between folds in screen space.
function distances(edges,p,sources,radius,blocked){
  const d=new Float64Array(HEAD).fill(radius),pending=new Uint8Array(HEAD),queue=[]
  for(const i of sources)if(!blocked?.[i]&&!pending[i]){
    d[i]=0;pending[i]=1;queue.push(i)
  }
  for(const i of queue){
    pending[i]=0
    const a=3*i
    for(const j of edges[i]){
      if(blocked?.[j]||d[j]<=d[i])continue
      const b=3*j,next=d[i]+1000*Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])
      if(next>=d[j])continue
      d[j]=next
      if(!pending[j]){pending[j]=1;queue.push(j)}
    }
  }
  return d
}

const excluded=new Set(['Left ear','Right ear','Neck','Crown','Back'])
// A smooth minimum rounds the intersection of two anatomical boundaries.
const rounded=(a,b,r)=>Math.min(a,b)-Math.max(0,r-Math.abs(a-b))**2/(4*r)
// Trace both vermilion borders edge by edge through the mouth corners.
// Flood only the skin between the contact loop and that outer border. The
// upper bow and lower shelf keep their own topology on both sides.
function vermilion(anchor,rig,{seam,links,kind},mouth){
  const across=path=>[...path.slice(1).reverse().map(i=>rig.mirrorVertex(i)),...path]
  const path=[...across(lipRims.upper),...across(lipRims.lower).reverse()]
  if(path.some(i=>!mouth.has(i)))return new Set()
  const rim=new Set(),band=new Set()
  for(let j=0;j<path.length;j++)for(const i of trace(links,anchor,path.at(j-1),path[j]))rim.add(i)
  for(const i of seam)if(!rim.has(i))band.add(i)
  for(const i of band)for(const j of links[i])if(kind[j]===SKIN&&!rim.has(j)&&mouth.has(j))band.add(j)
  for(const i of rim)band.add(i)
  return band
}

// A nostril may be visible from below. Only follow a nasal wall exposed to
// a front or oblique camera. The lip rolls also need views from above and
// below. A visible vertex can be part of a second, occluded triangle.
const noseViews=[0,-1,1].map(x=>new Vector3(x,0,1).normalize())
const lipViews=[0,-30,30,-60,60].flatMap(tilt=>[0,30,-30,60,-60,90,-90].map(yaw=>{
  const {s,c,u,v}=camera(yaw,tilt)
  return new Vector3(s*v,u,c*v)
}))
function exposedSkin(p,t,directions,threshold){
  const g=meshOf(p,t),bvh=new MeshBVH(g,{indirect:true})
  if(threshold)g.computeVertexNormals()
  const ray=new Ray(),n=new Vector3()
  return i=>{
    if(threshold)n.fromBufferAttribute(g.attributes.normal,i)
    return directions.some(v=>{
      if(threshold&&v.dot(n)<threshold)return false
      // The two rolls can be a fraction of a millimetre apart. Offset the
      // ray towards the camera by one micron to avoid hitting its own face.
      ray.origin.fromArray(p,3*i).addScaledVector(v,.000001)
      ray.direction.copy(v)
      return !bvh.raycastFirst(ray,DoubleSide)
    })
  }
}
function protection(data,rig,positions,pins){
  const {anchor}=data,parts=headParts(data,rig),{kind,seam,outer,hidden,regions,links,globes}=parts
  const {edges,pairs}=welded(anchor,links),locked=new Uint8Array(HEAD),mouth=new Set(),nose=new Set()
  const margin=new Float32Array(HEAD)
  for(let i=0;i<HEAD;i++){
    const v=point(anchor,i),x=Math.abs(v.x),u=x-32,y=v.y+2
    const rim=Math.abs(u)<=18&&v.z>35&&y>=lashLine.lower(u)-3&&y<=lashLine.upper(u)+3
    // Distance to hairline, temple and jaw-to-neck fold in rest mm. Follow
    // the entire chin underside to the region the rig assigns to the neck.
    const brow=60-v.y-.002*x*x,temple=v.z+22-.0035*Math.max(0,v.y+10)**2
    margin[i]=rounded(rounded(brow,temple,32),v.y+128-.011*x*x,30)
    if(kind[i]!==SKIN||seam.has(i)||rim||margin[i]<=0||rig.canDetail&&!rig.canDetail(i)||
      globes.some(g=>v.distanceTo(g.center)<g.radius+1.5))locked[i]=1
  }
  for(let f=0;f<regions.length;f++){
    const zone=regions[f]
    for(let k=0;k<3;k++){
      const i=outer[3*f+k]
      if(zone==='Lips'||zone==='Lip seam')mouth.add(i)
      else if(hidden[f]||excluded.has(zone))locked[i]=1
      if(zone==='Nose base'||zone==='Nose')nose.add(i)
    }
  }
  const visibleNose=exposedSkin(anchor,outer,noseViews,.15)
  const visibleLip=exposedSkin(positions,headTriangles(data.triangles,HEAD),lipViews)
  for(const i of nose)if(!visibleNose(i))locked[i]=1
  for(const i of mouth)if(!locked[i]&&!visibleLip(i))locked[i]=1
  const lips=vermilion(anchor,rig,parts,mouth)
  for(const i of pins){
    if(!validId(i))throw Error('Invalid pinned head vertex.')
    locked[i]=1
  }
  for(const [i,j] of pairs)locked[j]|=locked[i]
  for(const [i,j] of pairs)locked[i]=locked[j]
  return {edges,pairs,locked,lips,margin}
}

export function denseMask(options){
  validateDenseMask(options)
  const {data,rig,positions,weights,pins=[],start='full',strokes=[],featherMm=6,lips=.9}=options
  if(!positions||positions.length<3*HEAD||!positions.subarray(0,3*HEAD).every(Number.isFinite))
    throw Error('Invalid neutral head positions.')
  const {edges,pairs,locked,lips:lipBand,margin}=protection(data,rig,positions,pins)
  const brush=weights?Float32Array.from(weights):new Float32Array(HEAD).fill(+(start==='full'))
  const views=new Map()
  for(const stroke of strokes){
    const {points,view,radiusMm=10,strength=1}=stroke
    if(!strength)continue
    let seeds=stroke.vertices??[stroke.vertex],blocked=locked,visibility
    if(points){
      if(!views.has(view)){
        const hit=project({...options,view,size:stroke.size},false),occluders=[]
        for(let i=0;i<HEAD;i++)if(hit.hidden[i])occluders.push(i)
        // Stop at the silhouette gradually, including a nearer fold that
        // hides part of this cheek. A narrow brush keeps its own radius.
        hit.visibility=distances(edges,positions,occluders,featherMm)
        hit.blocked=locked.map((lock,i)=>lock||hit.hidden[i])
        views.set(view,hit)
      }
      const hit=views.get(view)
      seeds=samplePath(points,hit.width,hit.vertex)
      blocked=hit.blocked;visibility=hit.visibility
    }
    const field=distances(edges,positions,seeds,radiusMm,blocked)
    for(let i=0;i<HEAD;i++){
      const fade=visibility?smooth(0,Math.min(radiusMm,featherMm),visibility[i]):1
      const opacity=Math.abs(strength)*smooth(radiusMm,0,field[i])*fade
      brush[i]+=opacity*(+(strength>0)-brush[i])
    }
  }
  const boundary=[]
  for(let i=0;i<HEAD;i++)if(locked[i])boundary.push(i)
  const falloff=distances(edges,positions,boundary,featherMm)
  const lipDistance=distances(edges,positions,lipBand,featherMm),sealMm=Math.min(2,featherMm)
  for(let i=0;i<HEAD;i++){
    // Fade over a shorter distance on the exposed rolls. Blend both width
    // and strength outwards from their traced border into adjacent skin.
    const mix=smooth(0,featherMm,lipDistance[i]),lipScale=lips+(1-lips)*mix
    const radius=sealMm+(featherMm-sealMm)*mix
    // The outer perimeter is sampled more coarsely than the lips.
    const edge=smooth(0,Math.max(12,featherMm),margin[i])
    brush[i]*=Math.min(edge,smooth(0,radius,falloff[i]))*lipScale
  }
  // A zero on either copy, including a user's supplied weight, wins.
  for(const [i,j] of pairs)brush[j]=Math.min(brush[j],brush[i])
  for(const [i,j] of pairs)brush[i]=brush[j]
  return brush
}

// Use the same eyes as the fitted neutral head. The eye blocks a stroke but
// has no editable head ID. A skin-only mesh also works for standalone picks.
function surface({data,rig,head={preset:'neutral'},positions}){
  const count=Math.min(HEAD,positions.length/3)
  let t,eyes=[]
  if(rig){
    const rest=rig.apply({positions:data.anchor},{...head,expression:{},rawExpression:{}}).head
    eyes=eyesInPose(rest,positions)
    const {outer,oral}=headParts(data,rig),{layout}=rest
    t=new Uint32Array(outer.length+oral.length+layout.eyeLeft.length+layout.eyeRight.length)
    t.set(outer);t.set(oral,outer.length)
    let j=outer.length+oral.length
    for(const i of layout.eyeLeft)t[j++]=count+i
    for(const i of layout.eyeRight)t[j++]=count+eyes[0].length/3+i
  }else t=headTriangles(data.triangles,count)
  const p=new Float32Array(3*count+eyes.reduce((s,v)=>s+v.length,0))
  let j=0
  for(let i=0;i<count;i++,j+=3)point(positions,i).toArray(p,j)
  for(const eye of eyes)for(let i=0;i<eye.length/3;i++,j+=3)point(eye,i).toArray(p,j)
  if(!p.every(Number.isFinite))throw Error('Invalid head geometry for brush.')
  return meshOf(p,t)
}

// A custom camera may supply its ray in the pose's original metre frame.
export function denseBrushVertex(options){
  const vector=v=>v?.isVector3?v.toArray():v
  const origin=vector(options.origin),direction=vector(options.direction)
  if(origin?.length!==3||direction?.length!==3||!origin.every(Number.isFinite)||!direction.every(Number.isFinite))
    throw Error('Expected a finite brush ray.')
  const ray=new Ray(point(origin,0),new Vector3().fromArray(direction).normalize())
  if(!ray.direction.lengthSq())throw Error('Brush ray has no direction.')
  const geometry=surface(options),bvh=new MeshBVH(geometry,{indirect:true}),hit=bvh.raycastFirst(ray,DoubleSide)
  if(!hit||hit.face.a>=HEAD)return null
  const {a,b,c}=hit.face
  ray.direction.negate()
  let best=Infinity,id=null
  for(const i of [a,b,c]){
    ray.origin.fromBufferAttribute(geometry.attributes.position,i)
    const d=ray.origin.distanceToSquared(hit.point)
    ray.origin.addScaledVector(ray.direction,.001)
    if(d<best&&!bvh.raycastFirst(ray,DoubleSide)){best=d;id=i}
  }
  return id
}

function samplePath(points,size,vertex){
  const seeds=new Set()
  let [x,y]=points[0]
  for(const [u,v] of points){
    const dx=u-x,dy=v-y,n=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(dy))))
    for(let j=0;j<=n;j++){
      const id=vertex[Math.round(y+dy*j/n)*size+Math.round(x+dx*j/n)]
      if(id!==-1)seeds.add(id)
    }
    x=u;y=v
  }
  return seeds
}

// Exact per-vertex visibility in addition to the pixel depth test. A broad
// profile stroke cannot wrap around the nose and reach the far cheek. This
// also keeps low-resolution brush paths from skipping small triangles.
function occluded(geometry,cam){
  const bvh=new MeshBVH(geometry,{indirect:true}),ray=new Ray()
  ray.direction.set(cam.s*cam.v,cam.u,cam.c*cam.v)
  return Uint8Array.from({length:Math.min(HEAD,geometry.attributes.position.count)},(_,i)=>{
    ray.origin.fromBufferAttribute(geometry.attributes.position,i).addScaledVector(ray.direction,.001)
    return +!!bvh.raycastFirst(ray,DoubleSide)
  })
}

function colors(p,t,{s,c,u,v},mask){
  const n=vertexNormals(p,t),rgb=new Float32Array(p.length)
  for(let j=0;j<p.length;j+=3){
    const x=c*n[j]-s*n[j+2],forward=s*n[j]+c*n[j+2],y=v*n[j+1]-u*forward,z=v*forward+u*n[j+1]
    const light=.33+.55*Math.max(0,-.42*x+.55*y+.72*z)+.12*Math.max(0,z)
    const w=mask?.[j/3]??0
    rgb[j]=light*(240-214*w)
    rgb[j+1]=light*(228-26*w)
    rgb[j+2]=light*(215-51*w)
  }
  return rgb
}

// The shared orbit renderer casts orthographic rays at pixel centres and
// retains only the first triangle. Pick in 3D, not by screen-space distance
// to a projected vertex, which can belong to a different fold or cheek.
function project(options,draw){
  const {view='front',size=900,mask}=options
  checkView(view,size)
  const cam=camera(...angles[view],{size,mm:270/size,center:[0,-10,-35],floorY:-Infinity,ids:true})
  const geometry=surface(options),p=geometry.attributes.position.array,t=geometry.index.array
  const q=new Float64Array(p.length)
  const {depth,faces}=render({geometry},q,cam,{left:1e6+size*size*64})
  const vertex=new Int32Array(size*size).fill(-1),hidden=occluded(geometry,cam)
  const rgba=draw?new Uint8ClampedArray(4*size*size):null,rgb=draw?colors(p,t,cam,mask):null
  const gap=(i,x,y,z)=>hidden[i/3]?Infinity:(q[i]-x)**2+(q[i+1]-y)**2+((q[i+2]-z)/cam.mm)**2
  for(let j=0;j<faces.length;j++){
    const f=faces[j],k=4*j
    if(f<0){
      if(draw){rgba[k]=26;rgba[k+1]=31;rgba[k+2]=42;rgba[k+3]=255}
      continue
    }
    const a=3*t[3*f],b=3*t[3*f+1],c=3*t[3*f+2],x=j%size,y=Math.floor(j/size),z=depth[j]
    if(a<3*HEAD){
      const da=gap(a,x,y,z),db=gap(b,x,y,z),dc=gap(c,x,y,z)
      if(Math.min(da,db,dc)<Infinity)vertex[j]=(da<=db&&da<=dc?a:db<=dc?b:c)/3
    }
    if(!draw)continue
    const ax=q[b]-q[a],ay=q[b+1]-q[a+1],bx=q[c]-q[a],by=q[c+1]-q[a+1]
    const d=ax*by-bx*ay,u=((x-q[a])*by-(y-q[a+1])*bx)/d,v=((y-q[a+1])*ax-(x-q[a])*ay)/d
    for(let h=0;h<3;h++)rgba[k+h]=(1-u-v)*rgb[a+h]+u*rgb[b+h]+v*rgb[c+h]
    rgba[k+3]=255
  }
  return draw?{width:size,height:size,rgba,vertex,mmPerPixel:cam.mm}:{width:size,vertex,hidden}
}

export function denseMaskView(options){
  if(options.mask!==undefined)checkWeights(options.mask)
  return project(options,true)
}
