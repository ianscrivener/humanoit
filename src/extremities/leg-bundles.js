import {ShapeUtils,Vector2,Vector3} from 'three'
import {smooth,clamp} from '../math/mesh.js'
import {project} from './leg-boundary.js'
import {plateauWeight,turn} from './leg-routing.js'
import {enclosedVolume} from './calf-layers.js'

const vec=()=>new Vector3(),tau=2*Math.PI
const sides=16
const directions=Array.from({length:sides},(_,i)=>({x:Math.cos(i*tau/sides),z:Math.sin(i*tau/sides)}))

// The signed-volume constraint is meaningful only with paired, opposed
// edges. An incomplete import should retain its original point fit.
function closed({indices,positions}){
  const size=positions.length/3,edges=new Set()
  for(let i=0;i<indices.length;i++){
    const a=indices[i],b=indices[i%3===2?i-2:i+1]
    if(a===b||a>=size||b>=size)return false
    if(!edges.delete(b*size+a))edges.add(a*size+b)
  }
  return !edges.size
}

// Slice the registered material once. The coordinate continues forward
// under the ankle so a tendon doesn't double back as the foot points.
// Store barycentric samples, not a second rig or a sorted cloud per pose.
function cutSamples({part,local},size){
  const n=local.length/3,axis=new Float64Array(n)
  let a=Infinity,b=-Infinity
  for(let i=0;i<n;i++){
    const y=local[3*i+1],z=local[3*i+2]
    axis[i]=-y+smooth(.05*size,0,y)*Math.max(0,z-.01*size)
    a=Math.min(a,axis[i]);b=Math.max(b,axis[i])
  }
  if(!(b>a))return []
  const nstep=Math.max(5,Math.ceil((b-a)/(.0048*size)))
  const rows=Array.from({length:nstep},(_,j)=>({u:a+(j+.5)*(b-a)/nstep,samples:[]}))
  const {indices}=part
  for(let i=0;i<indices.length;i+=3){
    for(let l=0;l<3;l++){
      const p=indices[i+l],q=indices[i+(l+1)%3]
      if(axis[p]>=axis[q])continue
      const start=Math.max(0,Math.ceil(nstep*(axis[p]-a)/(b-a)-.5))
      for(let j=start;j<nstep&&rows[j].u<axis[q];j++){
        const row=rows[j],w=(row.u-axis[p])/(axis[q]-axis[p])
        const s=3*p,t=3*q,x=local[s]+w*(local[t]-local[s])
        row.samples.push({s,t,w,x})
      }
    }
  }
  return rows.filter(t=>t.samples.length>1)
}

// Separate the four distal slips in the bind frame, never by sorting
// posed toes. Use the same material samples after a seek and on a turn.
function slips(link,rows,bindings,size){
  if(!link.part.id.endsWith('Digitorum'))return [rows]
  const tips=Array.from({length:4},(_,i)=>bindings.find(t=>t.part.id==='distal'+(i+2)))
  if(!tips.every(Boolean))return []
  const fan=[[],[],[],[]],main=[]
  const ends=tips.map(({local})=>{
    const c=vec()
    let n=0
    for(let k=0;k<local.length;k+=3){
      c.x+=local[k];c.y+=local[k+1];c.z+=local[k+2];n++
    }
    return c.divideScalar(n)
  })
  // The extensor fan starts more proximally than the flexor fan.
  const split=(ends[0].z-ends[0].y)/(link.part.id.startsWith('extensor')?6:3)
  const seed=rows.find(r=>r.u>=split)
  if(!seed)return []
  const pivot=seed.samples.reduce((v,p)=>v+p.x,0)/seed.samples.length
  for(const r of rows){
    if(r.u<split){main.push(r);continue}
    const target=ends.map((c,i)=>{
      const t=clamp((r.u-split)/(c.z-c.y-.01*size-split),0,1)
      return (1-t)*(pivot+(i-1.5)*.0025*size)+t*c.x
    })
    const data=fan.map(()=>[])
    for(const p of r.samples){
      let j=0
      for(let k=1;k<4;k++)if(Math.abs(target[k]-p.x)<Math.abs(target[j]-p.x))j=k
      data[j].push(p)
    }
    for(let i=0;i<4;i++){
      const c=ends[i]
      if(data[i].length>=2&&r.u<(c.z-c.y-.003*size))
        fan[i].push({u:r.u,samples:data[i],digit:2+i})
    }
  }
  if(main.length<6||fan.some(a=>a.length<4))return []
  return [main,...fan]
}

// Reserve the optional junction, endpoint and routing fields here. This
// keeps the same ring layout in the inner loops, even on a branching path.
function station({u,samples,digit},i){
  return {i,u,samples,digit,
    cap:undefined,web:undefined,slip:undefined,plateau:undefined,first:undefined,slits:undefined,
    floor:null,roof:undefined,level:0,
    at:vec(),guide:vec(),target:vec(),axis:vec(),x:vec(),z:vec(),
    shift:vec(),move:vec(),rest:vec(),radius:0,limit:0,
    rays:directions.map(vec),r:new Float64Array(sides),caps:new Float64Array(sides),goal:new Float64Array(sides),free:new Float64Array(sides)}
}

function bridge(indices,start,end){
  for(let i=0;i<sides;i++){
    const k=(i+1)%sides
    indices.push(start+i,start+k,end+k,start+i,end+k,end+i)
  }
}

function skin(rings,indices,uv,first,last){
  const n=rings.length
  for(let j=0;j<n;j++){
    const node=rings[j]
    node.offset=uv.length/2
    for(const {x} of directions)uv.push(.5+.46*x,node.v)
    if(j)bridge(indices,rings[j-1].offset,node.offset)
  }
  for(const t of [0,n-1]){
    if(t?!last:!first)continue
    const q=rings[t],base=q.offset
    q.cap=uv.length/2
    for(let k=0;k<sides;k++){
      const x=base+k,y=base+(k+1)%sides
      indices.push(q.cap,t?x:y,t?y:x)
    }
    uv.push(.5,q.v)
  }
}

// Four outlets in one planar cross-section. Triangulate it only once;
// the entire web is carried by the same affine map as its outer ring.
// Each inner edge is shared with the corresponding digital sleeve.
function branch(paths,indices,uv){
  const root=paths[0].at(-1)
  const ring=directions.map(({x,z})=>new Vector2(x,z))
  const centers=[-.69,-.21,.21,.69]
  const holes=centers.map((x,j)=>directions.map((_,k)=>{
    const a=tau*k/sides+.04
    return new Vector2(x+.17*Math.cos(a),(j===0||j===3?.52:.66)*Math.sin(a))
  }))
  const tris=ShapeUtils.triangulateShape(ring,holes)
  const first=uv.length/2
  root.web=holes.flat()
  root.first=first
  const point=i=>i<sides?root.offset+i:first+i-sides
  for(const face of tris)for(const i of face)indices.push(point(i))
  for(const {x} of root.web)uv.push(.5+.46*x,root.v)
  root.slits=[]
  for(let i=1;i<paths.length;i++){
    const node=paths[i][0]
    bridge(indices,first+(i-1)*sides,node.offset)
    node.slip=new Float64Array(sides)
    if(i>1)root.slits.push({a:paths[i-1][0],b:node,at:.5*(centers[i-2]+centers[i-1])})
  }
}

export function guideBundles(bindings,basis){
  const size=basis.length/.4
  const bundles=[]
  for(const link of bindings){
    const {part}=link
    if(part.kind!=='muscle'||part.layer)continue
    if(!closed(part))return []
    const rows=cutSamples(link,size)
    const baseVolume=enclosedVolume(part.positions,part.indices)
    if(rows.length<4||!(baseVolume>1e-10))return []
    const paths=slips(link,rows,bindings,size).map(p=>p.map(station))
    if(!paths.length)return []
    const nodes=paths.flat(),indices=[],uv=[]
    const lo=nodes[0].u,hi=Math.max(...paths.map(t=>t.at(-1).u))
    for(const n of nodes){
      n.v=.03+.94*(hi-n.u)/(hi-lo)
      n.distal=smooth(.16,.01,-n.u/basis.length)
    }
    for(const [j,path] of paths.entries())skin(path,indices,uv,j===0,j!==0||paths.length===1)
    if(paths.length>1)branch(paths,indices,uv)
    const count=uv.length/2,positions=new Float32Array(count*3),contact=new Float32Array(count)
    const Index=count>65535?Uint32Array:Uint16Array
    // Work in a separate buffer. Picking and the renderer can still read
    // the displayed surface between steps of an interrupted fit.
    const shown={...part,positions,indices:Index.from(indices),uv:Float32Array.from(uv),contact}
    const output={positions:positions.slice(),indices:shown.indices}
    if(vec().crossVectors(basis.up,basis.front).dot(basis.out)<0)output.indices.reverse()
    const entries={id:part.id,pressure:1,space:2.2,output,shown,baseVolume,link,nodes,paths,source:new Float32Array(part.positions.length)}
    for(const path of paths)for(const node of path){node.path=path;node.bundle=entries}
    bundles.push(entries)
  }
  return bundles
}

const p=vec(),q=vec(),d=vec()
function measure(node,source){
  const {samples,guide}=node
  guide.setScalar(0)
  for(const a of samples){
    a.at??=vec()
    guide.add(a.at.fromArray(source,a.s).lerp(q.fromArray(source,a.t),a.w))
  }
  guide.divideScalar(samples.length)
}

// Covariance of the material samples in the transverse plane. A narrow
// collagen strand still needs a finite thickness at a sparse cut.
function shape(node){
  const {samples,guide,x,z}=node
  let a=0,b=0,c=0
  for(const t of samples){
    d.subVectors(t.at,guide)
    const u=d.dot(x),w=d.dot(z)
    a+=u*u;b+=u*w;c+=w*w
  }
  const f=2/samples.length
  a=a*f+.0004**2;b*=f;c=c*f+.0004**2
  const width=Math.sqrt(a*c-b*b)
  node.xx=a;node.xz=b;node.zz=c
  node.radius=Math.sqrt(width)
}

export function smoothPath(path,source,dest,n,fixed=false){
  for(let i=0;i<n;i++){
    for(let j=0;j<path.length;j++){
      const node=path[j]
      const a=path[Math.max(j-1,0)],b=path[Math.min(j+1,path.length-1)]
      node[dest].copy(node[source]).multiplyScalar(.5).addScaledVector(a[source],.25).addScaledVector(b[source],.25)
    }
    for(const node of path)if(!fixed||node.i&&node.i<path.length-1)node[source].copy(node[dest])
  }
}

// A sharp bend can take an outlet behind the common rim.
// Tilt the preview plane towards the fan, by up to about 25 degrees.
function tiltRim({at,axis,bundle}){
  const paths=bundle.paths,floor=.0003
  d.setScalar(0)
  for(let i=1;i<paths.length;i++)d.add(paths[i][0].at).sub(at)
  d.addScaledVector(axis,-d.dot(axis))
  let t=0
  for(let i=1;i<paths.length;i++){
    q.subVectors(paths[i][0].at,at)
    const h=q.dot(axis),s=q.dot(d)
    if(h<floor&&s>0)t=Math.max(t,(floor-h)/s)
  }
  if(t)axis.addScaledVector(d,Math.min(t,.47/d.length())).normalize()
}

function orient(path,length,preview=false){
  const end=path.length-1
  for(let j=end;j>=0;j--){
    const {at,axis,x,z}=path[j]
    const a=path[Math.max(0,j-1)].at,b=path[Math.min(end,j+1)].at
    const height=-path[j].u/length
    const w=smooth(.055,.25,height)*smooth(.95,.77,height)
    axis.subVectors(at,a).normalize().add(q.subVectors(b,at).normalize()).normalize()
    if(!axis.lengthSq())axis.set(0,-1,0)
    axis.lerp(p.set(0,-1,0),w).normalize()
    if(!axis.lengthSq())axis.set(0,-1,0)
    if(preview&&path[j].web)tiltRim(path[j])
    x.set(1,0,0).addScaledVector(axis,-axis.x).normalize()
    if(x.lengthSq()<.5)x.set(0,0,1).cross(axis).normalize()
    // A projected lateral vector flips where the tendon turns back over
    // the knee. Parallel transport the frame from the shaft instead.
    const prev=path[j+1]
    if(prev&&height>.72){
      const den=1+prev.axis.dot(axis)
      if(den>1e-5)x.copy(prev.x).addScaledVector(p.addVectors(prev.axis,axis),-prev.x.dot(axis)/den).normalize()
    }
    z.crossVectors(axis,x)
    for(let i=0;i<sides;i++){
      const {x:r,z:s}=directions[i]
      path[j].rays[i].copy(x).multiplyScalar(r).addScaledVector(z,s)
    }
  }
}

export function samples(bundles,length,rest,world){
  for(const bundle of bundles){
    const {link,nodes,paths}=bundle
    const source=bundle.source
    project(world,link.part.positions,source)
    for(const n of nodes)measure(n,source)
    for(const path of paths){
      for(const n of path)n.at.copy(n.guide)
      smoothPath(path,'at','move',6)
      for(const n of path)n.target.copy(n.at)
      orient(path,length)
      for(const n of path)shape(n)
      if(rest){
        for(const n of path){
          n.length=0
          if(n.i)n.length+=n.at.distanceTo(path[n.i-1].at)/2
          if(n.i<path.length-1)n.length+=n.at.distanceTo(path[n.i+1].at)/2
        }
      }
    }
    if(rest){
      const volume=nodes.reduce((v,n)=>v+Math.PI*n.radius**2*n.length,0)
      bundle.scale=clamp(Math.sqrt(bundle.baseVolume/volume),.75,1.6)
    }
    for(const n of nodes){
      if(rest)n.section={xx:n.xx,zz:n.zz,xz:n.xz,radius:n.radius}
      const k=.62*smooth(.75,1,-n.u/length)
      if(k){
        for(const m of ['xx','xz','zz'])n[m]+=k*(n.section[m]-n[m])
      }
      n.radius=Math.sqrt(Math.sqrt(n.xx*n.zz-n.xz*n.xz))
      const ratio=clamp(n.section.radius/n.radius,.65,2.6)
      n.scale=bundle.scale*(.15+.85*ratio)
      n.radius*=n.scale
    }
  }
}

export function radii(bundles,length){
  for(const {nodes,paths} of bundles){
    for(const path of paths)orient(path,length)
    for(const n of nodes){
      const {xx:a,xz:b,zz:c}=n
      for(let i=0;i<sides;i++){
        const {x,z}=directions[i]
        n.r[i]=n.scale*Math.sqrt((a*c-b*b)/(c*x*x-2*b*x*z+a*z*z))
      }
      if(n.web){
        const a=n.r[0],c=n.r[sides/4]
        for(let k=0;k<sides;k++){
          const {x,z}=directions[k]
          n.rays[k].copy(n.x).multiplyScalar(a*x).addScaledVector(n.z,c*z)
          n.r[k]=n.rays[k].length()
          n.rays[k].normalize()
        }
      }
      n.goal.set(n.r)
      n.caps.fill(1)
      n.limit=Math.max(...n.r)
    }
  }
}
// A skewed foot can push two outlets through one another between rings.
// Bisect their first sections with a plane through the web's separator.
// The four bridges now share the parent support but not each other's space.
function divide(node,width){
  for(const {a,b,at} of node.slits){
    q.addVectors(a.at,b.at).multiplyScalar(.5).sub(node.at)
    const cut=at*width
    const slope=(cut-q.dot(node.x))/Math.max(.0001,q.dot(node.axis))
    d.copy(node.x).addScaledVector(node.axis,slope)
    for(const end of [a,b]){
      const sign=end===a?1:-1
      const gap=sign*(cut-q.subVectors(end.at,node.at).dot(d))-.00006
      for(let i=0;i<sides;i++){
        const s=sign*end.rays[i].dot(d)
        if(s>0)end.slip[i]=Math.min(end.slip[i],Math.max(.00003,gap/s))
      }
    }
  }
}

// At a tight turn two triangles in the *same* strip can fold over a
// diagonal without either ring crossing the other's plane. Look from
// the midpoint of that strip. With both radii scaled by t, a face's
// signed volume about this point is t² (v - c + t c), where c is the
// determinant of its three radius vectors. Stay just inside the zero.
const mid=vec(),u=vec(),v=vec(),w=vec(),z=vec(),normal=vec()
function facing(a,b,c,i,j,k){
  const volume=normal.crossVectors(a,b).dot(c)
  const cubic=normal.crossVectors(i,j).dot(k)
  return cubic<0?clamp(.98-volume/cubic,.66,1):1
}

function unfold(path,positions){
  for(let pass=0;pass<4;pass++){
    let changed=false
    for(let j=1;j<path.length;j++){
      const a=path[j-1],b=path[j]
      if(a.web||b.web||a.axis.dot(b.axis)>.99999)continue
      mid.lerpVectors(a.at,b.at,.5)
      let scale=1
      for(let i=0;i<sides;i++){
        const k=(i+1)%sides
        p.copy(a.rays[i]).multiplyScalar(a.r[i])
        q.copy(a.rays[k]).multiplyScalar(a.r[k])
        d.copy(b.rays[k]).multiplyScalar(b.r[k])
        u.copy(p).add(a.at).sub(mid)
        v.copy(q).add(a.at).sub(mid)
        w.copy(d).add(b.at).sub(mid)
        scale=Math.min(scale,facing(u,v,w,p,q,d))
        q.copy(b.rays[i]).multiplyScalar(b.r[i])
        z.copy(q).add(b.at).sub(mid)
        scale=Math.min(scale,facing(u,w,z,p,d,q))
      }
      if(scale>=1)continue
      for(const n of [a,b])for(let i=0;i<sides;i++){
        n.r[i]*=scale
        p.copy(n.at).addScaledVector(n.rays[i],n.r[i]).toArray(positions,3*(n.offset+i))
      }
      changed=true
    }
    if(!changed)break
  }
}

// Restore the same five section values on every preview, without
// enumerating an object for every station on the path.
function copyProfile(to,from){
  to.xx=from.xx;to.zz=from.zz;to.xz=from.xz
  to.scale=from.scale;to.limit=from.limit
  return to
}

// Carry one material point per section at playback rate instead of
// reposing all the registered triangles. Use the same skin witnesses,
// phalanx anchors and knee turn as the dense guides.
export function bindPreview(bundles,basis,register){
  for(const b of bundles){
    const local=new Float32Array(b.nodes.length*3),bind=local.slice()
    const {id,key,kind}=b.link.part
    b.guide={part:{id,key,kind,positions:local.slice()},local,bind}
    for(const [i,n] of b.nodes.entries()){
      const {x,y,z}=n.at
      n.at.toArray(local,3*i)
      p.copy(basis.ankle).addScaledVector(basis.out,x).addScaledVector(basis.up,y).addScaledVector(basis.front,z).toArray(bind,3*i)
      n.seated=n.at.clone()
      n.profile=copyProfile({},n)
    }
    register(b.guide)
    // A skin witness can shift even the neutral guide. Apply its change
    // from neutral, not its absolute position, to the fitted ring.
    project(basis,b.guide.part.positions,local)
    for(const [i,n] of b.nodes.entries())n.origin=vec().fromArray(local,3*i)
  }
}

export function preview(bundles,world,pose){
  for(const b of bundles){
    const {part,local}=b.guide
    pose(b.guide)
    project(world,part.positions,local)
    b.pressure=b.bias
    for(let i=0;i<b.nodes.length;i++){
      const n=b.nodes[i]
      n.move.fromArray(local,3*i).sub(n.origin)
      if(n.plateau)n.move.multiplyScalar(1-plateauWeight(-n.u/world.length))
    }
    for(const path of b.paths){
      // Smooth the displacement, not the fitted rest path.
      smoothPath(path,'move','shift',5,true)
      for(const n of path)n.at.addVectors(n.seated,n.move)
      if(b.id==='plantaris')turn(path,world.length,true)
    }
    for(const path of b.paths)orient(path,world.length,true)
    for(const n of b.nodes){
      copyProfile(n,n.profile)
      n.goal.set(n.reference)
      n.r.set(n.reference)
      // The digital junction is an ellipse, not a circular ring.
      if(n.web)for(let k=0;k<sides;k++){
        const {x,z}=directions[k]
        n.rays[k].copy(n.x).multiplyScalar(n.r[0]*x).addScaledVector(n.z,n.r[sides/4]*z).normalize()
      }
    }
  }
}

function fill(bundle,amount,preview){
  const {nodes,output:{positions,indices}}=bundle
  for(const n of nodes){
    // Do not inflate the distal tendon to replace volume lost at the knee.
    n.gain=amount-n.distal*Math.max(0,amount-1.38)
    const k=n.gain*(!preview&&n.cap!=null?.68:1)
    if(n.slip)n.slip.set(n.caps)
    if(!preview)for(let i=0;i<sides;i++)n.free[i]=Math.min(n.goal[i]*k,n.caps[i])
  }
  for(const n of nodes){
    const before=n.path[n.i-1]??n,after=n.path[n.i+1]??n
    if(n.cap!=null)n.at.toArray(positions,3*n.cap)
    if(n.web){
      let scale=n.gain
      for(let j=0;j<sides;j++)scale=Math.min(scale,n.caps[j]/n.goal[j])
      const a=n.goal[0]*scale,c=n.goal[sides/4]*scale
      divide(n,a)
      for(let j=0;j<n.web.length;j++){
        const {x,y}=n.web[j]
        p.copy(n.at).addScaledVector(n.x,a*x).addScaledVector(n.z,c*y).toArray(positions,3*(n.first+j))
      }
      for(let j=0;j<sides;j++){
        const r=n.r[j]=n.goal[j]*scale
        p.copy(n.at).addScaledVector(n.rays[j],r).toArray(positions,3*(n.offset+j))
      }
      continue
    }
    for(let i=0;i<sides;i++){
      const next=(i+1)%sides,last=(i+sides-1)%sides
      const value=preview?n.goal[i]*n.gain:.38*n.free[i]+.15*(before.free[i]+after.free[i])+.16*(n.free[next]+n.free[last])
      const r=n.r[i]=Math.min(value,(n.slip??n.caps)[i])
      p.copy(n.at).addScaledVector(n.rays[i],r).toArray(positions,3*(n.offset+i))
    }
  }
  for(const path of bundle.paths)unfold(path,positions)
  return enclosedVolume(positions,indices)
}

// Restore enclosed volume after clipping. The secant search changes only
// free radii: clearance always wins over matching a target in a tight fold.
export function restore(bundles,preview=false){
  // The preview starts from already fitted radii. A short bounded
  // correction can compensate for changes in the length of the path.
  const last=preview?2:6,tolerance=preview?.007:.001
  for(const b of bundles){
    const {baseVolume}=b
    let gain=preview?1:1.10,volume,prior=0,at=0
    const maxGain=preview?b.reserve:b.space
    for(let i=0;i<=last;i++){
      volume=fill(b,gain,preview)
      const difference=baseVolume-volume
      if(!(volume>0)||Math.abs(difference)<tolerance*baseVolume||i===last)break
      const delta=(volume-prior)/(gain-at)
      const target=delta>0?gain+difference/delta:gain*Math.sqrt(baseVolume/volume)
      const u=clamp(i===0?gain*Math.sqrt(baseVolume/volume):target,.74,maxGain)
      if(Math.abs(u-gain)<1e-5)break
      at=gain;prior=volume;gain=u
    }
    b.gain=gain
    b.output.volumeRatio=volume/baseVolume
  }
}

export function publish(bundles,world,preview=false){
  for(const {nodes,output:{positions:pts,volumeRatio},shown,link,guide} of bundles){
    const {contact,positions}=shown
    for(const n of nodes){
      n.reference??=n.r.slice()
      for(let i=0;i<sides;i++)contact[n.offset+i]=Math.abs(n.r[i]-n.reference[i])
      // End caps stay on the centre line. The web contracts with its rim.
      if(n.web)for(const [j,{x,y}] of n.web.entries())
        contact[n.first+j]=Math.hypot(x*contact[n.offset],y*contact[n.offset+sides/4])
    }
    let low=Infinity
    for(let i=0;i<pts.length;i+=3){
      p.copy(world.ankle).addScaledVector(world.out,pts[i]).addScaledVector(world.up,pts[i+1]).addScaledVector(world.front,pts[i+2])
      p.toArray(positions,i)
      low=Math.min(low,p.y)
    }
    shown.volumeRatio=volumeRatio
    shown.ground=1000*low
    const {part}=preview?guide:link
    shown.activation=part.activation
    shown.thickness=preview?undefined:part.thickness
  }
}
