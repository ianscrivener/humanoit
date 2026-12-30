import {Quaternion,Vector3} from 'three'
import {tissue} from './tissue.js'

const vec=()=>new Vector3()
const N=8,L=N+1
const indices=[]
// Two layers of triangular prisms. Split shared faces using vertex order
// so that the tetrahedra on either side have the same diagonal.
for(let layer=0;layer<2;layer++)for(let j=0;j<N;j++){
  const a=layer*L,b=a+1+j,c=a+1+(j+1)%N
  const i=Math.min(b,c),k=Math.max(b,c)
  indices.push([a,i,k,k+L],[a,i,i+L,k+L],[a,a+L,i+L,k+L])
}

// The caller supplies a local frame and the material patch. Keep the
// particles in body space until the driving joint moves.
export function makeCage({apex,normal,tangent,width,height,depth,points,sign,...material},bindingCache){
  const root=apex.clone().addScaledVector(normal,-depth)
  const rest=[]
  for(let k=0;k<3;k++){
    rest.push(root.clone().addScaledVector(normal,depth*[0,.5,1][k]))
    for(let i=0;i<N;i++){
      const theta=i*2*Math.PI/N,r=[1,.93,.6][k]
      const p=root.clone().addScaledVector(normal,depth*[0,.34,.77][k])
      p.addScaledVector(tangent,width*r*Math.cos(theta))
      p.y+=height*r*Math.sin(theta)
      rest.push(p)
    }
  }
  const bindings=bindingCache?.get(points)??bindPatch(points,rest,root,tangent,normal,width,height,depth)
  bindingCache?.set(points,bindings)
  return {rest,root,normal,sign,bindings,depth,height,...material}
}

function bindPatch(points,rest,root,tangent,normal,width,height,depth){
  // Interpolate material displacements instead of snapping the render mesh
  // to a coarse proxy. The attached border fades to the original skin.
  // Project each cage node once, using this sculpt's dimensions and axes.
  const nodes=rest.slice(L).map(p=>{
    const d=p.clone().sub(root)
    return {u:d.dot(tangent)/width,h:d.y/height,z:d.dot(normal)/depth}
  })
  return points.map(({i,edge,u,h})=>{
    const weights=new Array(nodes.length)
    let sum=0
    for(let j=0;j<nodes.length;j++){
      const node=nodes[j],du=node.u-u,dv=node.h-h,dz=node.z-edge
      const w=Math.exp(-3.5*(du*du+dv*dv+dz*dz))
      weights[j]=w;sum+=w
    }
    for(let j=0;j<weights.length;j++)weights[j]/=sum
    return {i,edge,weights}
  })
}

function solver(c){
  const sim=tissue(c.rest,indices,L)
  const {nodes}=sim
  const delta=nodes.map(vec),goal=nodes.map(p=>p.rest.clone()),before=vec(),direction=vec()
  const normal=vec(),origin=vec(),mid=vec(),lateral=vec(),up=vec()
  function step(dt,q,t,settle){
    const drag=1-Math.exp(-(settle?48:c.damping)*dt)
    normal.copy(c.normal).applyQuaternion(q)
    lateral.set(c.sign,0,0).applyQuaternion(q)
    up.set(0,1,0).applyQuaternion(q)
    origin.copy(c.root).applyQuaternion(q).add(t)
    mid.copy(t)
    for(let i=0;i<nodes.length;i++){
      const p=nodes[i],g=goal[i]
      before.copy(g)
      g.copy(p.rest).applyQuaternion(q).add(t)
      if(p.pinned){p.pos.copy(g);continue}
      p.old.copy(p.pos)
      // Damp relative to the moving torso. Absolute damping drags a body
      // backwards even during constant-velocity translation.
      p.velocity.multiplyScalar(1-drag).addScaledVector(direction.subVectors(g,before),drag/dt)
      p.velocity.y-=dt*c.gravity
      p.pos.addScaledVector(p.velocity,dt)
      // A supportive layer shares load over the skin. The upper tether
      // is tension-only so it slackens under upward acceleration.
      // Gluteal tissue has a broad attachment below the pelvis. Restrain
      // its inferior nodes more strongly than the mobile upper surface.
      const k=c.support*c.support*2700+(c.lowerSupport||0)*Math.max(0,(c.root.y-p.rest.y)/c.height)
      p.pos.lerp(g,k*dt*dt/(1+k*dt*dt))
      const anchor=goal[1+N/4]
      const length=direction.subVectors(p.pos,anchor).length()
      const stretch=length-p.rest.distanceTo(c.rest[1+N/4])*1.045
      if(stretch>0)p.pos.addScaledVector(direction,-stretch/length*Math.min(.5,dt*dt*620))
    }
    sim.step(dt,c.mu)
    for(let i=L;i<nodes.length;i++){
      const p=nodes[i]
      // Unilateral contact with the base, midline and lower attachment.
      const wall=direction.subVectors(p.pos,origin).dot(normal)
      if(wall<.002)p.pos.addScaledVector(normal,.002-wall)
      const gap=direction.subVectors(p.pos,mid).dot(lateral)
      if(gap<.002)p.pos.addScaledVector(lateral,.002-gap)
      const y=direction.subVectors(p.pos,origin).dot(up)
      if(y < -c.height*1.14)p.pos.addScaledVector(up,-c.height*1.14-y)
    }
  }
  function finish(dt){
    sim.preserveVolume()
    for(const p of nodes)if(!p.pinned){
      p.velocity.subVectors(p.pos,p.old).divideScalar(dt)
    }
  }
  function reset(q,t){
    for(let i=0;i<nodes.length;i++){
      const p=nodes[i]
      p.pos.copy(goal[i].copy(p.rest).applyQuaternion(q).add(t))
      p.velocity.setScalar(0)
    }
  }
  function offsets(){
    for(let i=L;i<nodes.length;i++)delta[i].subVectors(nodes[i].pos,goal[i])
    return delta
  }
  return {reset,step,finish,offsets,nodes,goal,stats:sim.stats}
}

// Opposing medial particles share a unilateral separation constraint.
// Limit the contact radii to their authored clearance at rest.
function pair(cages){
  const sims=cages.map(solver),contacts=[],axis=vec()
  for(const a of sims[0].nodes.slice(L))for(const b of sims[1].nodes.slice(L)){
    const distance=a.rest.distanceTo(b.rest)
    if(distance<.095)contacts.push({a,b,r:Math.min(.035,distance*.98)})
  }
  function step(dt,q,t,settle=false){
    for(const s of sims)s.step(dt,q,t,settle)
    for(const {a,b,r} of contacts){
      const length=axis.subVectors(a.pos,b.pos).length()
      if(length>=r||length<1e-8)continue
      const scale=(r-length)/(length*(a.inv+b.inv))
      a.pos.addScaledVector(axis,scale*a.inv)
      b.pos.addScaledVector(axis,-scale*b.inv)
    }
    for(const s of sims)s.finish(dt)
  }
  function reset(q,t){
    for(const s of sims)s.reset(q,t)
    for(let i=0;i<50;i++)step(1/180,q,t,true)
  }
  return {reset,step,sims}
}

function transfer(c,p,delta,q,bind){
  const d=vec(),local=vec()
  let corrected=0
  for(const pt of c.bindings){
    const {weights}=pt
    // Playback gets fresh solver scratch. Subtract each rotated upright
    // offset once, as bindings reach it. Binding itself needs raw offsets.
    while(!bind&&corrected<weights.length){
      const i=L+corrected++
      delta[i].sub(local.copy(c.upright[i]).applyQuaternion(q))
    }
    let x=0,y=0,z=0
    for(let j=0;j<weights.length;j++){
      const v=delta[L+j],w=weights[j]
      x+=v.x*w;y+=v.y*w;z+=v.z*w
    }
    d.set(x,y,z)
    // The cage already lowers the surface. A second shear proportional
    // to vertical travel creates a pointed ledge at the attached border.
    if(bind){
      d.multiplyScalar(1-c.preload)
      d.x=0
    }
    const limit=c.limit??.033
    d.multiplyScalar(pt.edge*limit/Math.sqrt(limit*limit+d.lengthSq()))
    const i=pt.i
    p[i]+=d.x;p[i+1]+=d.y;p[i+2]+=d.z
  }
}

export function settleCages(p,cages){
  const q=new Quaternion(),zero=vec()
  const system=pair(cages)
  system.reset(q,zero)
  cages.forEach((c,i)=>{
    c.upright=system.sims[i].offsets()
    transfer(c,p,c.upright,q,true)
  })
  return cages
}

// Each playback owns its particles. Seeking, loop cuts and teleports start
// at the new pose's equilibrium, never carrying an impulse across the cut.
export function cageMotion(body,rest,cages,joint){
  if(!cages)return null
  const driver=body.jointNames.indexOf(joint)
  const bind=new Quaternion().fromArray(rest.rotations,4*driver).normalize().invert()
  const root=vec().fromArray(rest.joints,3*driver)
  const system=pair(cages),sim=system.sims,lastQ=new Quaternion(),lastT=vec()
  const q=new Quaternion(),t=vec(),rotation=new Quaternion(),translation=vec()
  let last,dir
  function apply(frame,time=0,seek=false){
    q.fromArray(frame.rotations,4*driver).normalize().multiply(bind)
    t.copy(root).applyQuaternion(q).negate().add(translation.fromArray(frame.joints,3*driver))
    const elapsed=time-last,dt=Math.abs(elapsed)
    if(last===undefined||seek||dt>.15||t.distanceTo(lastT)>.45||q.angleTo(lastQ)>.65||dir&&dir*elapsed<0){
      system.reset(q,t)
      dir=0
    }else if(dt>1e-6){
      dir=Math.sign(elapsed)
      const count=Math.max(1,Math.ceil(dt*180-1e-6))
      for(let j=1;j<=count;j++){
        rotation.slerpQuaternions(lastQ,q,j/count)
        translation.lerpVectors(lastT,t,j/count)
        system.step(dt/count,rotation,translation)
      }
    }
    for(let i=0;i<cages.length;i++)transfer(cages[i],frame.positions,sim[i].offsets(),q,false)
    last=time;lastQ.copy(q);lastT.copy(t)
  }
  // A contact track can restore the state immediately before a sample.
  // old is scratch, overwritten at the start of each integration step.
  const vectors=[lastT,...sim.flatMap(s=>[...s.goal,...s.nodes.flatMap(p=>[p.pos,p.velocity])])]
  function snapshot(){
    if(last===undefined)return null
    const data=new Float64Array(6+vectors.length*3)
    data.set([last,dir]);lastQ.toArray(data,2)
    vectors.forEach((v,i)=>v.toArray(data,6+3*i))
    return data
  }
  function restore(data){
    if(!data){last=undefined;return}
    last=data[0];dir=data[1];lastQ.fromArray(data,2)
    vectors.forEach((v,i)=>v.fromArray(data,6+3*i))
  }
  return {apply,snapshot,restore,stats:()=>sim.map(s=>s.stats())}
}

// Cages on different joints have independent transforms and integration
// histories. Both act on the freshly skinned positions before normals.
export function softBodyMotion(body,rest){
  const chest=cageMotion(body,rest,rest.breastCages,'spine_04')
  const hips=cageMotion(body,rest,rest.gluteCages,'pelvis')
  if(!chest||!hips)return chest||hips
  return {
    apply(frame,time,seek){chest.apply(frame,time,seek);hips.apply(frame,time,seek)},
    snapshot:()=>[chest.snapshot(),hips.snapshot()],
    restore(state){chest.restore(state?.[0]);hips.restore(state?.[1])},
    stats:()=>[...chest.stats(),...hips.stats()]
  }
}
