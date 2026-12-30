import {Box3,BufferAttribute,BufferGeometry,Triangle,Vector3} from 'three'
import {MeshBVH,CENTER} from 'three-mesh-bvh'
import {smooth} from '../math/mesh.js'
import {digitalPath} from './leg-corridors.js'
import {coverTransport} from './cover-transport.js'
import {seatCortex} from './foot-anatomy-spacing.js'
import {rigidPart} from './foot-anatomy-rigid.js'
import {legWitness} from './leg-witness.js'

// Register against a single leg. Keep the material triangle and its barycentric
// weights from the rest pose: a bent knee or neighbouring toe can become the
// closest surface in world space without becoming the attachment.
export function legCover(body,rest,map){
  const geometry=new BufferGeometry()
  const inside=new Set(map),faces=[]
  for(let k=0;k<body.triangles.length;k+=3){
    const a=body.triangles[k],b=body.triangles[k+1],c=body.triangles[k+2]
    if(inside.has(a)&&inside.has(b)&&inside.has(c))faces.push(a,b,c)
  }
  geometry.setAttribute('position',new BufferAttribute(rest.positions,3))
  geometry.setIndex(faces)
  const tree=new MeshBVH(geometry,{strategy:CENTER,indirect:true})
  let nearest=legWitness(tree,faces,rest.positions)
  // Pose callbacks outlive the bind; don't retain the rest search tree.
  geometry.addEventListener('dispose',()=>{nearest=null})
  const tri=new Triangle(),hit={point:new Vector3()},v=new Vector3(),w=v.clone(),n=v.clone(),q=v.clone()

  // Independent clamping to an inset surface can put both sides of a
  // small phalanx on the same face. Move its neighbourhood together,
  // before collecting skin witnesses. A Gaussian shift h with radius
  // >=2h has a spatial derivative below .31; this keeps the continuous
  // map injective. The triangulated result still needs a crossing check.
  function seatRay(bind,inset){
    const tip=new Vector3(),normal=new Vector3(),d=new Vector3()
    for(let step=0;step<14;step++){
      let deficit=0
      for(let i=0;i<bind.length;i+=3){
        v.fromArray(bind,i)
        const near=nearest(v,hit,step ? .007 : .016)
        if(!near)continue
        const k=near.faceIndex*3
        tri.setFromAttributeAndIndices(geometry.attributes.position,faces[k],faces[k+1],faces[k+2])
        tri.getNormal(n)
        const gap=n.dot(q.subVectors(hit.point,v))
        if(gap>=inset-deficit)continue
        deficit=inset-gap
        tip.copy(v)
        normal.copy(n)
      }
      if(deficit<.00013)break
      const h=Math.min(.0032,deficit+.00005)
      const r=Math.max(.0055,2.1*h)
      for(let i=0;i<bind.length;i+=3){
        d.fromArray(bind,i)
        const w=Math.exp(-.5*d.distanceToSquared(tip)/(r*r))
        d.addScaledVector(normal,-h*w).toArray(bind,i)
      }
    }
  }

  function seat(bindings){
    // Reuse the neutral articular clearance pass from the foot inspector.
    const bones=bindings.filter(b=>b.bone).map(({bind,part,bone})=>({
      id:part.id,name:part.id,kind:'bone',joint:bone==='calf'?0:1,
      pts:bind.map(v=>1000*v),faces:part.indices
    }))
    const placed=seatCortex(bones)
    for(const {bind,part} of bindings)if(placed.has(part.id)){
      const points=placed.get(part.id)
      for(let k=0;k<bind.length;k++)bind[k]=points[k]*.001
    }
  }
  const digits=[],sheets=[],buffer=new Vector3()
  function couple({part,bind,bone,local}){
    const anchored=typeof bone==='number'
    const soft=!bone
    const ray=anchored||part.id?.startsWith('metatarsal')
    if(ray)seatRay(bind,anchored?.0021:.0038)
    const samples=[]
    const transport=soft&&!part.layer&&part.kind==='muscle'?coverTransport(bind):null
    const digital=transport&&digitalPath(part.id)
    const target=transport?.goal??bind
    if(transport)target.set(bind)
    for(let i=0;i<bind.length;i+=3){
      const y=local[i+1]
      if(soft&&y>.078&&y<.152)continue
      v.fromArray(bind,i)
      const near=nearest(v,hit,anchored?.032:.017)
      if(!near)continue
      const k=near.faceIndex*3
      const a=3*faces[k],b=3*faces[k+1],c=3*faces[k+2]
      tri.a.fromArray(rest.positions,a);tri.b.fromArray(rest.positions,b);tri.c.fromArray(rest.positions,c)
      tri.getNormal(n)
      const gap=n.dot(q.subVectors(hit.point,v))
      if(!tri.getBarycoord(hit.point,w))continue
      // Do not collapse the fitted ray back onto this single face.
      const inset=ray?gap:soft?(y<0?.0041:.0032):.0038
      // A witness on a shared edge has two valid face normals. For a
      // rigid seat use the shortest direction, independent of winding.
      if(!soft&&!anchored&&near.distance>1e-6)n.copy(q).multiplyScalar(Math.sign(gap)/near.distance)
      // A digital muscle has less usable space at the tapered outer
      // toes. Limit the requested depth near the dorsal/plantar turn.
      const relief=digital&&y<0?(.00184-.00115*smooth(.021,.041,local[i]))*smooth(.035,.095,local[i+2]):0
      const depth=inset-relief
      if(gap<depth)v.copy(hit.point).addScaledVector(n,-depth).toArray(target,i)
      samples.push({i,a,b,c,u:w.x,v:w.y,w:w.z,depth:Math.max(depth,gap),
        weight:anchored?1:y<0?smooth(.022,.008,gap):smooth(.015,.001,gap)})
    }
    transport?.apply(bind)
    // Use the foot inspector's polar fit for small bones. The skin supplies
    // pose anchors, never a per-frame scale or shear.
    let rigid
    if(anchored&&samples.length>6){
      const source=bind.slice()
      rigid=rigidPart(source,source,1)
      rigid.calibrate(source)
    }
    const p=part.positions
    if(rigid)digits.push({origin:new Vector3().fromArray(bind),rigid,p,center:new Box3().setFromArray(bind).getCenter(new Vector3())})
    // A curling toe can bring the opposite skin surface very close.
    // Transport the distal tendons with their phalanx, not just the skin.
    if(soft&&digits.length)for(const s of samples){
      if(local[s.i+2]<.084||local[s.i+1]>0)continue
      v.fromArray(bind,s.i)
      const digit=digits.reduce((a,b)=>v.distanceToSquared(a.center)<v.distanceToSquared(b.center)?a:b)
      s.attachment=digit
      s.offset=v.clone().sub(digit.origin)
      s.weightBone=.8*smooth(.022,.01,v.distanceTo(digit.center))
    }
    const planes=transport&&new Float64Array(samples.length*4)
    if(planes)sheets.push({planes,p,part,samples})
    return skin=>{
      const goal=transport?.goal??p
      if(transport)goal.set(p)
      let min=Infinity,j=0
      for(const s of samples){
        tri.a.fromArray(skin,s.a);tri.b.fromArray(skin,s.b);tri.c.fromArray(skin,s.c)
        tri.getNormal(n)
        q.copy(tri.a).multiplyScalar(s.u).addScaledVector(tri.b,s.v).addScaledVector(tri.c,s.w)
        v.fromArray(p,s.i)
        if(soft||rigid){
          w.copy(q).addScaledVector(n,-s.depth)
          v.lerp(w,s.weight)
          const d=s.attachment
          if(d)v.lerp(w.copy(s.offset).applyMatrix3(d.rigid.rotation).add(buffer.fromArray(d.p)),s.weightBone)
          v.toArray(goal,s.i)
        }
        if(planes){
          n.toArray(planes,j)
          planes[j+3]=q.dot(n)
          j+=4
        }else{
          const gap=q.sub(v).dot(n)
          if(gap>=0)min=Math.min(min,gap)
        }
      }
      transport?.apply(p)
      if(rigid)rigid.pose(p,p)
      if(Number.isFinite(min))part.thickness=Math.min(part.thickness,min*1000)
    }
  }
  // On a sheet the witness target isn't the transported position.
  // Sample the heat map after the material filter and compartment fit.
  function measure(){
    for(const {planes,p,part,samples} of sheets){
      let min=Infinity,j=0
      for(const {i} of samples){
        const gap=planes[j+3]-n.fromArray(planes,j).dot(v.fromArray(p,i))
        if(gap>=0)min=Math.min(min,gap)
        j+=4
      }
      if(Number.isFinite(min))part.thickness=Math.min(part.thickness,min*1000)
    }
  }
  return {seat,couple,measure,faces,dispose:()=>geometry.dispose()}
}

// Seat the Achilles insertion on the fitted calcaneus itself. The overlying
// heel pad can move independently in a squat or a pointed foot. Following
// its skin witnesses all the way to the insertion would detach the tendon.
export function heelInsertion(bindings){
  const heel=bindings.find(b=>b.part.id==='calcaneus')
  const tendon=bindings.find(b=>b.part.id==='achilles')
  if(!heel||!tendon)return
  const g=new BufferGeometry()
  const points=new BufferAttribute(heel.bind,3)
  const faces=heel.part.indices
  g.setAttribute('position',points);g.setIndex(new BufferAttribute(faces,1))
  const tree=new MeshBVH(g,{indirect:true})
  const pins=[],tri=new Triangle(),p=new Vector3(),q=new Vector3(),n=new Vector3()
  const hit={point:new Vector3()}
  for(let i=0;i<tendon.bind.length;i+=3){
    p.fromArray(tendon.bind,i)
    if(!tree.closestPointToPoint(p,hit,0,.015))continue
    const k=3*hit.faceIndex
    tri.setFromAttributeAndIndices(points,faces[k],faces[k+1],faces[k+2]).getNormal(n)
    const gap=q.subVectors(p,hit.point).dot(n)
    if(gap<.0002)p.copy(hit.point).addScaledVector(n,.0002)
    pins.push({i,anchor:p.clone(),weight:smooth(.015,.003,hit.distance)})
  }
  g.dispose()
  const positions=tendon.part.positions
  return (foot,relative,offset)=>{
    for(const pin of pins){
      q.copy(pin.anchor)
      if(relative)q.applyQuaternion(relative.rotation).add(relative.shift)
      q.applyQuaternion(foot.q).add(foot.shift)
      if(offset)q.add(offset)
      p.fromArray(positions,pin.i).lerp(q,pin.weight).toArray(positions,pin.i)
    }
  }
}
