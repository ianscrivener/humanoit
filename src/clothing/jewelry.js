import {previewSurfaceMesh} from './preview-geometry.js'
import {BufferAttribute,BufferGeometry,Group,Matrix4,Mesh,Quaternion,Vector3} from 'three'
import {isBandStack,mandrelRadius as R} from '../content/accessories.js'
import {fingers} from '../extremities/controls.js'
import {digitSurface} from '../extremities/measure.js'
import {jewelryDesign} from './jewelry-design.js'
import {createMetal,updateMetal} from './metal.js'

const point=(p,i)=>new Vector3().fromArray(p,i*3)
const ankles=new WeakMap()
function ankleEdges({anchor,topology},sign){
  if(!ankles.has(anchor))ankles.set(anchor,{})
  const cache=ankles.get(anchor)
  if(cache[sign])return cache[sign]
  const edges=[]
  for(let i=0;i<anchor.length/3;i++){
    if(anchor[i*3]*sign<=0||anchor[i*3+1]>.30)continue
    for(let k=topology.offsets[i];k<topology.offsets[i+1];k++){
      const j=topology.neighbors[k]
      if(j>i)edges.push(i,j)
    }
  }
  return cache[sign]=edges
}

const tau=2*Math.PI,N=48
const directions=Array.from({length:N},(_,i)=>[Math.sin(i*tau/N),Math.cos(i*tau/N)])
// Cut only the target's skin edges, even if two fingers touch. Wrap the
// section with supporting planes so the metal bridges tendons and creases.
function section(edges,p,origin,axis,right,front,level,anchors,visit){
  const a=new Vector3(),b=new Vector3(),support=new Float64Array(N).fill(-Infinity)
  for(let i=0;i<edges.length;i+=2){
    a.fromArray(p,3*edges[i]).sub(origin)
    b.fromArray(p,3*edges[i+1]).sub(origin)
    const u=a.dot(axis)-level,v=b.dot(axis)-level
    if(u*v>0||Math.abs(u-v)<1e-9)continue
    const t=u/(u-v)
    a.lerp(b,t)
    const x=a.dot(right),z=a.dot(front)
    visit?.(x,z)
    for(let k=0;k<N;k++){
      const d=directions[k],height=x*d[0]+z*d[1]
      if(height<=support[k])continue
      support[k]=height
      if(anchors)anchors[k]=[edges[i],edges[i+1],t]
    }
  }
  return support
}

// Gathering and web contact can move the skin several millimetres
// across a toe without shifting its joint. Transport the centre of the
// original skin cut, sampling the same edge points under every pose.
// Keep the joint rotation, band height and rigid bore unchanged.
function toeTracker(anchors,rest,inverse,axis){
  const weights=new Map()
  for(const [a,b,t] of anchors){
    weights.set(a,(weights.get(a)??0)+(1-t)/N)
    weights.set(b,(weights.get(b)??0)+t/N)
  }
  const samples=[...weights],mean=new Vector3(),v=new Vector3()
  function center(p){
    mean.set(0,0,0)
    for(const [i,w] of samples)mean.addScaledVector(v.fromArray(p,3*i),w)
    return mean
  }
  const local=center(rest).clone().applyMatrix4(inverse)
  const along=axis.clone().transformDirection(inverse)
  return (mesh,p)=>{
    if(!p||p===rest)return
    const delta=center(p).sub(mesh.position).sub(v.copy(local).applyQuaternion(mesh.quaternion))
    mesh.position.add(delta.projectOnPlane(v.copy(along).applyQuaternion(mesh.quaternion)))
  }
}

function contour(support,x,z,pad){
  const radii=new Float64Array(N)
  for(let i=0;i<N;i++){
    let radius=Infinity
    for(let j=-N/4+1;j<N/4;j++){
      const k=(i+j+N)%N,[u,v]=directions[k]
      radius=Math.min(radius,(support[k]-u*x-v*z+pad)/directions[(j+N)%N][1])
    }
    radii[i]=radius
  }
  return radii.map((r,i)=>(6*r+4*(radii[(i+1)%N]+radii[(i+N-1)%N])+radii[(i+2)%N]+radii[(i+N-2)%N])/16)
}

// In the plane of a ring profile, the finger and neighboring rims bound the
// visible sky. Integrate the cosine lobe between those horizons at bind time.
// Dimensions below use the same unrolled coordinates as the contact atlas.
function shadeBands(geometry,points,pattern,fit,radius,axis,front,right,turn){
  const strength=(fit.bandShadow??0)/100
  if(!strength||!isBandStack(pattern))return null
  const unit=radius*fit.scale/100/R
  const height=fit.thickness*.001/unit,gap=fit.clearance*.001/unit
  const {normal}=geometry.attributes
  let shade=geometry.attributes.bandOcclusion
  if(!shade){
    shade=new BufferAttribute(new Uint8Array(points.length),1,true)
    geometry.setAttribute('bandOcclusion',shade)
  }
  const n=new Vector3(),sin=x=>Math.sin(Math.max(-Math.PI/2,Math.min(Math.PI/2,x)))
  for(let i=0;i<points.length;i++){
    const [u,v,h]=points[i],y=v*R
    n.fromBufferAttribute(normal,i)
    const radial=n.dot(right)*Math.sin(u+turn)+n.dot(front)*Math.cos(u+turn)
    const tilt=Math.atan2(n.dot(axis),radial)
    const horizon=Math.PI/2+Math.acos(radius/(radius+unit*(gap+Math.max(0,h)*height)))
    let high=horizon,low=-horizon
    for(const band of pattern.bands){
      const distance=Math.abs(band.y-y)-band.width/2
      if(distance<=1e-5)continue
      const angle=Math.atan2(distance,(1-h)*height)
      if(y<band.y)high=Math.min(high,angle)
      else low=Math.max(low,-angle)
    }
    const visible=Math.max(0,.5*(sin(high-tilt)-sin(low-tilt)))
    shade.setX(i,strength*(1-visible))
  }
  shade.needsUpdate=true
  return {strength,height,gap}
}

function fitJewelry(body,frame,item,side,design,geometry){
  const sign=side==='left'?1:-1,suffix='_'+side[0],{digit}=item
  const hand=fingers.includes(digit),fit=item.regions.whole.fit
  const {chain,edges}=digit?digitSurface(body,hand?'Hands':'Feet',side,digit):
    {chain:['foot','calf'].map(name=>body.jointNames.indexOf(name+suffix)),edges:ankleEdges(body,sign)}
  const [start,end]=chain,joint=digit?start:end
  const origin=point(frame.joints,start),axis=point(frame.joints,end).sub(origin)
  // The lesser toes emerge from the web quite close to their first hinge.
  const along=!digit?.056+.22*fit.height/100:hand?.39+.43*fit.height/100:
    digit==='bigtoe'?.71+.43*fit.height/100:.86+.36*fit.height/100
  origin.addScaledVector(axis,along)
  axis.normalize()
  const q=new Quaternion().fromArray(frame.rotations,joint*4).normalize()
  const front=new Vector3(0,digit?sign:-sign,0).applyQuaternion(q)
  const right=new Vector3().crossVectors(axis,front).normalize()
  front.crossVectors(right,axis)
  if(hand&&fit.inclination){
    // The palm-facing edge sits closer to the palm. Rotate the entire
    // band plane around the transverse axis, not its engraved pattern.
    axis.applyAxisAngle(right,fit.inclination*Math.PI/180)
    front.crossVectors(right,axis).normalize()
  }
  if(digit&&!hand&&fit.inclination){
    // Tilt about the dorsal direction before sampling the bore and edges.
    // Equal settings mirror on opposite feet, including the contact projection.
    axis.applyAxisAngle(front,sign*fit.inclination*Math.PI/180)
    right.crossVectors(axis,front).normalize()
  }
  const anchors=digit&&!hand?[]:null
  const cut=(y,points)=>section(edges,frame.positions,origin,axis,right,front,y,points)
  const center=cut(0,anchors)
  const x=(center[N/4]-center[3*N/4])/2,z=(center[0]-center[N/2])/2
  const radius=(center[0]+center[N/4]+center[N/2]+center[3*N/4])/4
  if(!(radius>.001&&Number.isFinite(radius)))throw Error('No complete skin section for '+item.name+' on the '+side+' side.')
  const scale=fit.scale/100
  const span=radius*design.span*scale
  const pad=fit.clearance*.001
  const mid=contour(center,x,z,pad)
  const ends=[-span,span].map(y=>{
    const outer=cut(y)
    // At the toe web the lower surface may be shared with another toe.
    // Keep the band round there instead of flattening it into the web.
    return contour(outer.map((r,i)=>Math.max(center[i]-radius*.055,Math.min(center[i]+radius*.13,r))),x,z,pad)
  })
  // All circular bands share a tessellation. Centre each on its own skin
  // section, retaining a rigid bore and the joint's rotation. The first
  // harmonic of the radial residual is its least-squares translation.
  const pattern=item.accessory.design
  const offsets=digit&&!hand&&isBandStack(pattern)&&pattern.bands.map(band=>{
    const y=band.y/R*radius*scale
    let sectors=0
    const target=section(edges,frame.positions,origin,axis,right,front,y,null,(u,v)=>{
      const sector=Math.floor(Math.atan2(v-z,u-x)*4/Math.PI)&7
      sectors|=1<<sector
    })
    if(sectors!==255)return null // ignore open web cuts
    const ideal=contour(target,x,z,pad),end=ends[Number(y>0)],s=Math.min(1,Math.abs(y)/span)
    let dx=0,dz=0
    for(let k=0;k<N;k++){
      const delta=(ideal[k]-(mid[k]*(1-s)+end[k]*s))*2/N
      dx+=directions[k][0]*delta
      dz+=directions[k][1]*delta
    }
    // Stay inside the same allowance used to taper the ends.
    const limit=Math.min(1,.13*radius/Math.max(1e-9,Math.hypot(dx,dz)))
    return {dx:dx*limit,dz:dz*limit}
  })
  origin.addScaledVector(right,x).addScaledVector(front,z)
  const pos=geometry.attributes.position
  const turn=(fit.turn??0)*Math.PI/180
  for(let i=0;i<design.points.length;i++){
    const [u,v,h]=design.points[i],angle=u+turn,y=v*radius*scale
    const k=(angle/tau+2)*N,a=Math.floor(k)%N,b=(a+1)%N,t=k-Math.floor(k)
    const end=ends[Number(y>0)],s=Math.min(1,Math.abs(y)/span)
    const r=(mid[a]*(1-t)+mid[b]*t)*(1-s)+(end[a]*(1-t)+end[b]*t)*s+h*fit.thickness*.001
    const shift=offsets&&offsets[Math.floor(i*offsets.length/design.points.length)]
    const dx=r*Math.sin(angle)+(shift?.dx??0),dz=r*Math.cos(angle)+(shift?.dz??0)
    pos.setXYZ(i,origin.x+axis.x*y+right.x*dx+front.x*dz,
      origin.y+axis.y*y+right.y*dx+front.y*dz,origin.z+axis.z*y+right.z*dx+front.z*dz)
  }
  pos.needsUpdate=true
  geometry.computeVertexNormals()
  const bandShadow=shadeBands(geometry,design.points,item.accessory.design,fit,radius,axis,front,right,turn)
  geometry.computeBoundingSphere()
  // Bind once in the neutral joint frame. A bent fingertip can cross the
  // proximal section a second time and must never expand a rigid ring.
  const inverse=new Matrix4().makeRotationFromQuaternion(q).setPosition(point(frame.joints,joint)).invert()
  geometry.applyMatrix4(inverse)
  const mandrel=new Matrix4().makeBasis(right,axis,front).setPosition(origin)
    .multiply(new Matrix4().makeRotationY(turn)).scale(new Vector3(radius,radius*scale,radius))
  const projection=mandrel.premultiply(inverse).invert()
  const track=anchors?toeTracker(anchors,frame.positions,inverse,axis):null
  return {joint,projection,bandShadow,track,contactShade:.78*Math.exp(-pad/(radius*.14))}
}

export function jewelryGeometry(design){
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(new Float32Array(design.points.length*3),3))
  geometry.setIndex(design.faces)
  geometry.addGroup(0,design.faces.length,0)
  return geometry
}

export function createJewelry(body,identity){
  const group=new Group(),pieces=new Map()
  let design,current,pattern,signature
  function remove(side,mesh){
    group.remove(mesh)
    mesh.geometry.dispose()
    mesh.material[0].dispose()
    pieces.delete(side)
  }
  function update(frame,item){
    current=item
    const {roundness}=item.regions.whole.fit
    const source=item.accessory.design
    if(source!==pattern){
      const next=JSON.stringify(source)
      if(next!==signature){
        pieces.forEach((mesh,side)=>remove(side,mesh))
        design=null
        signature=next
      }
      pattern=source
      group.accessoryPattern=source
      group.accessoryKey=signature
    }
    if(design?.roundness!==roundness)design=jewelryDesign(source,roundness)
    const model=identity?.()??frame
    const rest=model.restPositions?{positions:model.restPositions,joints:model.restJoints,rotations:model.restRotations}:model
    const key=JSON.stringify([item.digit,item.regions.whole.fit])
    for(const side of ['left','right']){
      let mesh=pieces.get(side)
      if(item.side!=='both'&&item.side!==side){
        if(mesh)remove(side,mesh)
        continue
      }
      const finish=item.regions.whole.material
      if(!mesh){
        mesh=new Mesh(jewelryGeometry(design),[createMetal(finish)])
        previewSurfaceMesh(mesh)
        mesh.castShadow=mesh.receiveShadow=true
        mesh.userData.side=side
        pieces.set(side,mesh)
        group.add(mesh)
      }
      mesh.name=item.side==='both'?side:item.name
      if(mesh.cut!==key||mesh.rest!==rest.positions){
        Object.assign(mesh,fitJewelry(body,rest,item,side,design,mesh.geometry))
        if(mesh.bandShadow){
          // Atlas identity changes only on a refit, never on a joint rotation.
          const {bandShadow,contactShade}=mesh
          bandShadow.key=signature+JSON.stringify(bandShadow)+contactShade
        }
        mesh.userData.jewelryJoint=body.jointNames[mesh.joint]
        mesh.rest=rest.positions
        mesh.cut=key
      }
      mesh.position.fromArray(frame.joints,mesh.joint*3)
      mesh.quaternion.fromArray(frame.rotations,mesh.joint*4).normalize()
      mesh.track?.(mesh,frame.positions)
      mesh.updateMatrix()
      updateMetal(mesh.material[0],finish,!!mesh.bandShadow)
    }
  }
  function pick({object,face}){
    const side=object?.userData.side
    if(side&&object===pieces.get(side))return {region:'whole',side:side[0],index:face.a}
  }
  function previewSurface(){
    if(current&&identity)update(identity(),current)
  }
  return {group,update,previewSurface,pick,reset(){},dispose(){pieces.forEach((mesh,side)=>remove(side,mesh))}}
}
