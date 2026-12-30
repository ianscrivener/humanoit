import {controlFrame} from '../character/body-tree.js'
import {Euler,Quaternion,Vector3} from 'three'

const deg=180/Math.PI
const identity=new Quaternion()
const unitZ=new Vector3(0,0,1)
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
const wrap=x=>x-360*Math.round(x/360)
const swing=(a,b)=>new Quaternion().setFromUnitVectors(a.clone().normalize(),b.clone().normalize())
const chains=[]
for(const side of ['l','r']){
  for(const names of [['thigh','calf','foot'],['upperarm','lowerarm','hand']])
    chains.push(names.map(k=>k+'_'+side))
  for(const names of [['upleg','lowleg','foot'],['uparm','lowarm','wrist']])
    chains.push(names.map(k=>side+'_'+k))
}

export const freeMove=id=>['root','pelvis','c_root'].includes(id)
const opposite=side=>side==='l'?'r':'l'
export const pairedJoint=id=>id.replace(/_([lr])$/,(_,side)=>'_'+opposite(side))
  .replace(/^([lr])_/,(_,side)=>opposite(side)+'_')
const reflect=v=>v.clone().setX(-v.x)

// Reflect a change in the actual rotating joint frame. Quaternion rotation
// axes are axial vectors, so reflection across X negates Y and Z.
export function mirrorRotation(ctx,id,values){
  const other=pairedJoint(id),i=ctx.body.jointNames.indexOf(id),j=ctx.body.jointNames.indexOf(other)
  if(other===id||j<0)return
  const base=ctx.s.angles[id]||[0,0,0],m=ctx.model
  const from=new Euler().fromArray([...m.poseEuler.slice(3*i,3*i+3),'ZYX'])
  const to=new Euler().fromArray([...values.map((v,k)=>m.poseEuler[3*i+k]+(v-base[k])/deg),'ZYX'])
  const world=new Quaternion().fromArray(m.rotations,4*i).normalize()
  const motion=world.clone().multiply(new Quaternion().setFromEuler(from).invert())
    .multiply(new Quaternion().setFromEuler(to)).multiply(world.invert())
  motion.y*=-1;motion.z*=-1
  channel(ctx,j).write(ctx.s.angles,motion)
}

export {channel as poseChannel}

// Snapshot the actual posed frame once per gesture. Both engines use
// parent * bind * ZYX. Cancel the incoming parent swing before storing
// each new world rotation as an offset from the preset.
function channel(ctx,i){
  const {body,model:m,s}=ctx,id=body.jointNames[i]
  const world=new Quaternion().fromArray(m.rotations,4*i).normalize()
  const initial=new Euler().fromArray([...m.poseEuler.slice(3*i,3*i+3),'ZYX'])
  const local=new Quaternion().setFromEuler(initial).multiply(world.clone().invert())
  const base=s.angles[id]||[0,0,0]
  const preset=base.map((x,k)=>m.poseEuler[3*i+k]*deg-x)
  function write(angles,motion,parent=identity){
    const q=local.clone().multiply(parent.clone().invert()).multiply(motion).multiply(world)
    const {x,y,z}=new Euler().setFromQuaternion(q,'ZYX')
    // Equivalent Euler branches can be 180 degrees apart near a gimbal.
    const offset=xyz=>xyz.map((v,k)=>wrap(v*deg-preset[k]))
    const a=offset([x,y,z]),b=offset([x+Math.PI,Math.PI-y,z+Math.PI])
    const cost=v=>v.reduce((n,x,k)=>n+wrap(x-base[k])**2,0)
    const result=cost(a)<=cost(b)?a:b
    if(result.some(v=>Math.abs(v)>1e-6))angles[id]=result
    else delete angles[id]
  }
  return {world,write}
}

// A gesture may lift both feet. Preserve the initial height while still
// allowing the floor to support a foot that would otherwise sink.
function groundHeight({body,model,s}){
  const root=body.jointNames[0]
  return model.joints[1]-model.restJoints[1]-(s.translations[root]?.[1]??0)
}

// Roll around the displayed segment, which need not coincide with a
// local Euler axis (and can span hidden helper joints). Capture both
// sides independently so an asymmetric pose keeps its own bend.
export function boneTwist(ctx,start,end,mirror=ctx.poseMirror){
  const {body,model,s}=ctx
  function roll(a,b){
    const i=body.jointNames.indexOf(a),j=body.jointNames.indexOf(b)
    if(i<0||j<0)return
    const axis=new Vector3().fromArray(model.joints,3*j).sub(new Vector3().fromArray(model.joints,3*i))
    if(axis.lengthSq()<1e-12)return
    axis.normalize()
    const joint=channel(ctx,i)
    return (angles,amount)=>joint.write(angles,new Quaternion().setFromAxisAngle(axis,amount/deg))
  }
  const apply=roll(start,end)
  if(!apply)return
  const other=pairedJoint(start)
  const paired=mirror&&other!==start?roll(other,pairedJoint(end)):null
  const initial={...s.angles}
  const ground=s.poseGround,height=groundHeight(ctx)
  const supports=/^(pelvis|root|(thigh|calf|foot)_[lr]|[lr]_(upleg|lowleg|foot))$/.test(start)
  return (state,amount)=>{
    state.angles={...initial}
    if(supports&&ground==null&&!s.keepRootHeight){
      if(amount)state.poseGround=height
      else delete state.poseGround
    }
    if(!amount)return
    apply(state.angles,amount)
    paired?.(state.angles,-amount)
  }
}

// A plane through the selected point cuts the reach sphere in a circle.
// Clamp on that circle so reaching a limit never pushes into camera depth.
function reach(start,delta,normal,min,max){
  const depth=normal?normal.clone().multiplyScalar(start.dot(normal)):new Vector3()
  const v=start.clone().add(delta).sub(depth)
  const radius=d=>Math.sqrt(Math.max(0,d*d-depth.lengthSq()))
  const r=clamp(v.length(),radius(min),radius(max))
  if(v.lengthSq()<1e-14)v.copy(start).sub(depth)
  return v.setLength(r).add(depth)
}

// A joint at the end of one rigid link can move anywhere on a sphere.
// Aim through the pointer instead of normalizing a point on the original
// depth plane. The latter turns an upward drag on a straight leg into zero.
function aim(link,delta,normal,pole,hinge,eye,leg){
  const length=link.length()
  const flat=reach(link,delta,normal,length,length)
  const inward=-delta.dot(link)/length
  const view=eye?eye.clone().normalize():normal??unitZ
  const target=link.clone().add(delta)
  const ray=eye?eye.clone().sub(delta).normalize():view
  const depth=target.dot(ray)
  const near=target.addScaledVector(ray,-depth)
  const radius2=length*length-near.lengthSq()
  const bend=pole.dot(view)
  const startDepth=link.dot(view)
  // Camera elevation can put a hanging knee well behind the hip in
  // view space. It is still a forward bend, even from above.
  const hanging=leg&&link.y<-.7*length&&Math.abs(bend)>.45
  const bent=!hanging&&Math.abs(startDepth)>.22*length
  // In profile, moving straight towards the socket is ambiguous. Lift
  // along the natural arc. A deliberate lateral pull steers it directly.
  if(Math.abs(hinge.dot(view))>.8||!bent&&Math.abs(bend)<.45){
    if(inward<=0||!normal)return flat
    const tangent=delta.clone().projectOnPlane(link).length()
    const weight=clamp(1-2*tangent/inward,0,1)
    if(!weight)return flat
    const forward=pole.clone().projectOnPlane(normal).normalize()
    const arc=Math.acos(clamp(1-inward/length,-1,1))
    const pivot=link.clone().projectOnPlane(normal)
    const axis=pivot.clone().cross(forward).normalize()
    if(!axis.lengthSq())return flat
    const lifted=pivot.clone().applyAxisAngle(axis,arc).sub(pivot)
    return reach(link,delta.clone().lerp(lifted,weight),normal,length,length)
  }
  // Keep the existing bend of a posed limb. Around extension, tiny rest
  // offsets are unreliable, so prefer the anatomical knee/elbow pole.
  const sign=Math.sign(bent?startDepth:bend)
  const hit=radius2>0?near.addScaledVector(ray,sign*Math.sqrt(radius2)):near.setLength(length)
  // Ease off the silhouette. This also lets a slightly hyperextended
  // starting leg cross to its natural side without a first-pixel snap.
  const side=sign*startDepth
  const transition=Math.max(.06*length,-side*.5)
  const mix=side>.05*length?1:clamp(inward/transition,0,1)
  return flat.lerp(hit,mix).setLength(length)
}

function limb(ctx,names,id,normal,view){
  const ids=names.map(k=>ctx.body.jointNames.indexOf(k))
  const [hip,knee,ankle]=ids.map(i=>channel(ctx,i))
  const [a,b,c]=ids.map(i=>new Vector3().fromArray(ctx.model.joints,3*i))
  const upper=b.sub(a),span=c.sub(a),lower=span.clone().sub(upper)
  const u=upper.length(),l=lower.length()
  const sign=ctx.s.engine==='epic'?1:-1
  const leg=/thigh|upleg/.test(names[0])
  const hinge=unitZ.clone().applyQuaternion(knee.world).multiplyScalar(sign)
  const pole=hinge.clone().cross(upper).normalize()
  const maxBend=Math.max(148/deg,upper.angleTo(lower))
  const minReach=Math.sqrt(u*u+l*l+2*u*l*Math.cos(maxBend))
  const middle=id===names[1]
  return (angles,delta,parent=identity)=>{
    let top,bottom
    if(middle){
      // Reference cells keep their calibrated plane. In the main view
      // allow depth to change, including a lift on the vertical arrow.
      const steer=d=>view?.fixed||!normal&&Math.abs(d.y)<1e-9
        ?reach(upper,d,normal,u,u):aim(upper,d,normal,pole,hinge,view?.eye,leg)
      let target=steer(delta)
      const limit=(leg?100:135)/deg
      if(target.angleTo(upper)>limit){
        let low=0,high=1
        for(let i=0;i<16;i++){
          const t=(low+high)/2
          const sample=steer(delta.clone().multiplyScalar(t))
          if(sample.angleTo(upper)>limit)high=t
          else low=t
        }
        target=steer(delta.clone().multiplyScalar(low))
      }
      top=swing(upper,target)
      const axis=hinge.clone().applyQuaternion(top)
      const rest=lower.clone().applyQuaternion(top)
      // Carry the hand/foot with the selected joint. A little trailing
      // motion gives the hinge a bend without pinning the end in space.
      const goal=lower.clone().addScaledVector(upper.clone().sub(target),.2)
      const angle=v=>Math.atan2(v.dot(axis.clone().cross(target)),v.dot(target))
      const initial=angle(rest)
      const bend=clamp(angle(goal),-maxBend,Math.max(0,initial))
      bottom=new Quaternion().setFromAxisAngle(axis,bend-initial).multiply(top)
    }else{
      // Two-link IK. Transport the existing bend plane to the target,
      // falling back to the joint's flexion axis for a straight limb.
      const target=reach(span,delta,normal,minReach,u+l)
      const distance=target.length(),axis=target.clone().normalize()
      const along=(u*u-l*l+distance*distance)/(2*distance)
      const height=Math.sqrt(Math.max(0,u*u-along*along))
      const steer=swing(span,target)
      const bend=upper.clone().projectOnPlane(span)
      // A tiny sideways offset in a straight stance is not a bend pole.
      // Add new flexion along the hinge, retaining the starting offset.
      const natural=pole.clone().projectOnPlane(span).normalize()
      const flex=bend.dot(natural)
      const lateral=bend.clone().addScaledVector(natural,-flex)
      if(bend.length()<u*.18&&height>bend.length()){
        const forward=Math.sqrt(Math.max(0,height*height-lateral.lengthSq()))
        const mix=clamp((height-bend.length())/(u*.08),0,1)
        bend.lerp(lateral.addScaledVector(natural,forward),mix)
      }
      if(bend.lengthSq()<1e-12)bend.copy(natural)
      const next=axis.multiplyScalar(along).addScaledVector(bend.normalize().applyQuaternion(steer),height)
      top=swing(upper,next)
      bottom=swing(lower,target.sub(next))
    }
    hip.write(angles,top,parent)
    knee.write(angles,bottom,top)
    ankle.write(angles,identity,bottom)
  }
}

// Hip sockets share a rigid pelvis. A paired drag shifts it and bends both
// legs against their foot targets. A single drag pivots about the far socket.
function hipDrag(ctx,id,normal,paired){
  const {body,model,s}=ctx
  const index=k=>body.jointNames.indexOf(k)
  const point=i=>new Vector3().fromArray(model.joints,i*3)
  const other=pairedJoint(id),p=body.parents[index(id)],root=body.jointNames[p]
  const parent=body.parents[p]
  const inverse=parent<0?identity:new Quaternion().fromArray(model.rotations,4*parent).normalize().invert()
  const pivot=point(p),fixed=point(index(other)),across=point(index(id)).sub(fixed)
  const pelvis=channel(ctx,p),far=channel(ctx,index(other))
  const legs=[id,other].map(name=>{
    const chain=chains.find(([start])=>start===name)
    const [a,b,c]=chain.map(k=>point(index(k)))
    const length=a.distanceTo(b)+b.distanceTo(c)
    return {solve:limb(ctx,chain,chain[2],null),span:c.sub(a),length}
  })
  const angles={...s.angles},moves={...s.translations}
  const shift=new Vector3(...(moves[root]||[0,0,0]))
  return (state,delta)=>{
    state.angles={...angles};state.translations={...moves}
    let move=delta.clone()
    if(paired){
      // Widening or narrowing the pelvis would edit the character's shape.
      // Keep the movement in the intersection of both reference planes.
      const plane=normal&&new Vector3(0,normal.y,normal.z)
      move.x=0
      if(plane&&plane.lengthSq()>1e-10)move.projectOnPlane(plane)
      // Project onto both legs' reach disks with lateral spacing fixed.
      move.clampLength(0,legs[0].length*.55)
      for(let pass=0;pass<3;pass++)for(const {span,length} of legs){
        const target=span.clone().sub(move).setX(0)
        target.clampLength(0,Math.sqrt(Math.max(0,length**2-span.x**2)))
        move.copy(span).sub(target).setX(0)
      }
      if(move.lengthSq()<1e-14)return
      for(const {solve} of legs)solve(state.angles,move.clone().negate())
    }else{
      const axis=across.clone().add(move)
      if(axis.dot(across)<=0)axis.projectOnPlane(across).addScaledVector(across,.01)
      if(axis.angleTo(across)<1e-7)return
      const rotation=swing(across,axis)
      const angle=rotation.angleTo(identity)
      if(angle>35/deg)rotation.slerp(identity,1-35/deg/angle)
      const offset=v=>v.clone().applyQuaternion(rotation).sub(v)
      move=offset(pivot.clone().sub(fixed))
      pelvis.write(state.angles,rotation)
      far.write(state.angles,identity,rotation)
      legs[0].solve(state.angles,offset(across).negate(),rotation)
    }
    // Both rigs ground the finished pose. With planted feet that already
    // supplies the vertical part of the pivot translation.
    move.y=0
    const local=move.applyQuaternion(inverse).add(shift)
    if(local.lengthSq()>1e-14)state.translations[root]=local.toArray().map(n=>clamp(n,-4,4))
  }
}

// Share a chest or head drag across nearby vertebrae. Stop above the
// pelvis and cap each bend, even when the pointer crosses the chain.
const vertebra=/^(spine_0[1-5]|neck_0[12]|c_spine[0-3]|c_neck)$/
function torso(ctx,index){
  const {jointNames,parents}=ctx.body,links=[]
  const point=i=>new Vector3().fromArray(ctx.model.joints,3*i)
  for(let i=index;links.length<4&&vertebra.test(jointNames[parents[i]]);i=parents[i]){
    const p=parents[i]
    links.unshift({joint:channel(ctx,p),bone:point(i).sub(point(p)),
      limit:(jointNames[p].includes('neck')?23:12)/deg})
  }
  if(!links.length)return
  const span=links.reduce((v,{bone})=>v.add(bone),new Vector3())
  return (angles,delta)=>{
    const goal=span.clone().add(delta)
    let step=swing(span,goal).slerp(identity,1-1/links.length)
    // Small forward-kinematics iterations distribute the remaining swing
    // over the chain without moving a socket or changing a link length.
    const rotations=links.map(()=>new Quaternion())
    for(let pass=0;pass<6;pass++){
      const tip=new Vector3(),world=new Quaternion()
      for(const [i,{bone,limit}] of links.entries()){
        const q=rotations[i].premultiply(step)
        const angle=q.angleTo(identity)
        if(angle>limit)q.slerp(identity,1-limit/angle)
        world.multiply(q)
        tip.add(bone.clone().applyQuaternion(world))
      }
      step=swing(tip,goal).slerp(identity,1-1/links.length)
      if(step.angleTo(identity)<1e-5)break
    }
    const world=new Quaternion()
    links.forEach(({joint},i)=>{
      const parent=world.clone()
      joint.write(angles,world.multiply(rotations[i]),parent)
    })
  }
}

function solveFor(ctx,id,normal,view){
  const chain=chains.find(([,mid,end])=>id===mid||id===end)
  if(chain)return limb(ctx,chain,id,normal,view)
  // Other connected joints steer their parent instead of detaching the
  // joint from the skin. Only a root or pelvis gets a free translation.
  const i=ctx.body.jointNames.indexOf(id),p=controlFrame(ctx.body,i)
  if(p<0||p===i)return
  if(!view?.fixed&&(vertebra.test(id)||id==='head'||id==='c_head')){
    const bend=torso(ctx,i)
    if(bend)return bend
  }
  const parent=channel(ctx,p)
  const link=new Vector3().fromArray(ctx.model.joints,3*i).sub(new Vector3().fromArray(ctx.model.joints,3*p))
  const length=link.length()
  return (angles,delta)=>{
    if(length<=1e-6)return
    const motion=swing(link,reach(link,delta,normal,length,length))
    const limit=(freeMove(ctx.body.jointNames[p])?12:45)/deg
    const angle=motion.angleTo(identity)
    if(angle>limit)motion.slerp(identity,1-limit/angle)
    parent.write(angles,motion)
  }
}

export function poseDrag(ctx,id,normal,view){
  const hip=/^(thigh_[lr]|[lr]_upleg)$/.test(id)
  const paired=view?.mirror??ctx.poseMirror
  if(freeMove(id))return
  const solve=hip?hipDrag(ctx,id,normal,paired):solveFor(ctx,id,normal,view)
  if(!solve)return
  const other=pairedJoint(id)
  const mirror=!hip&&paired&&other!==id&&ctx.body.jointNames.includes(other)&&
    solveFor(ctx,other,normal&&reflect(normal),view?.eye?{...view,eye:reflect(view.eye)}:view)
  const initial={...ctx.s.angles}
  const ground=ctx.s.poseGround
  const lift=/^((calf|foot)_[lr]|[lr]_(lowleg|foot))$/.test(id)&&!ctx.s.keepRootHeight
  const height=groundHeight(ctx)
  return (s,delta)=>{
    if(ground==null)delete s.poseGround
    else s.poseGround=ground
    if(hip){
      solve(s,delta)
      if(delta.lengthSq()>=1e-14)delete s.poseGround
      return
    }
    s.angles={...initial}
    if(delta.lengthSq()<1e-14)return
    solve(s.angles,delta)
    if(mirror)mirror(s.angles,reflect(delta))
    if(lift&&ground==null)s.poseGround=height
  }
}
