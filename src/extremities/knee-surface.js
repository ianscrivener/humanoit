import {Vector3} from 'three'
import {bindBody} from '../dynamics/body-momentum.js'
import {clamp,smooth} from '../math/mesh.js'

const bell=x=>Math.exp(-x*x)
const nominal=400

// Share the inspector's roll and glide without requiring the atlas pack.
export const patellaTravel=.48
export function kneeArc(angle,length){
  const deep=smooth(1.78,2.61,angle),radius=(.058-.023*deep)*length
  return {deep,radius,rise:radius*(1-Math.cos(angle))*.29,outward:.013*length*deep}
}

// Sagittal relief on a nominal 400 mm shank. Track the *centre* around
// the joint separately from patellar *tilt* relative to the tibia
// (~1/3 of knee flexion, PMID 23778643). The tendon lengthens early,
// then plateaus (PMID 17070815). Illustrative, not a ligament solve.
function patellarGuide(bend,width){
  const q=clamp(bend,0,165*Math.PI/180),pitch=q/3
  const {rise,outward}=kneeArc(q,nominal)
  const c=Math.cos(pitch),s=Math.sin(pitch)
  const crest=24*width*Math.sin(q*patellaTravel-pitch)+rise*c
  return {c,s,crest,outward,length:50+6*smooth(0,Math.PI/6,q)}
}

// Static split along the shin for the symmetric heel-sit preview. This
// is a floor load, not the force between the hamstrings and the calf.
function supported(weight,pose,{knee,ankle}){
  if(!pose)return weight*.25
  const x=knee.x-ankle.x,z=knee.z-ankle.z
  let moment=0
  for(const {fraction,p} of pose.links)moment+=fraction*(x*(p[0]-ankle.x)+z*(p[2]-ankle.z))
  return .5*weight*clamp(moment/Math.max(.001,x*x+z*z),0,1)
}

// Unilateral floor pad on the posed, smoothed offsets. Solve one common
// settlement, in nominal mm. A projected triangle contributes one third
// of its area per corner. No skin pull across an airborne gap.
function settle(nodes,p,scale,weight,stiffness,travel){
  const patch=[]
  let gap=Infinity
  for(const t of nodes){
    const h=scale*p[t.i+1]+t.d.y
    const w=t.fade*t.clear*smooth(0,-.83,t.n.y)*smooth(33,5,h)
    if(!w)continue
    gap=Math.min(gap,h)
    t.depth=h
    t.yield=w
    t.pad=-t.n.y*t.area*1e6/6
    patch.push(t)
  }
  if(gap>=9)return
  // Area times indentation times a nominal foundation modulus. Start
  // from the travel limit; a Newton step can only shed contacts. A
  // negative step backs off relief already protruding through the floor.
  // Area is in mm². Convert nominal indentation to actual mm for
  // stiffness in N/mm³. The light-load ramp scales with pad volume.
  const size=1000/scale
  let sink=travel*smooth(9,4,gap)*smooth(0,40*size**3,weight)
  const target=Math.max(0,weight)/(.046*stiffness*size)
  for(let j=0;j<10;j++){
    let slope=0,force=0
    for(const t of patch){
      const depth=sink*t.yield-t.depth
      if(depth<=0)continue
      slope+=t.pad*t.yield
      force+=depth*t.pad
    }
    if(!slope||force-target<.01)break
    sink-=(force-target)/slope
    if(sink<=-5){sink=-5;break}
  }
  for(const t of patch)t.d.y-=sink*t.yield
}

// Fit the material neighbourhood once. The bulge crosses skin rows as
// the patella travels, but the lower tendon stays attached to the tibia.
export function kneeSurface(body,rest,leg,index){
  const {anchor,triangles}=body
  const {basis}=leg,scale=nominal/basis.length,side=index?-1:1
  const v=new Vector3(),a=new Vector3(),b=new Vector3()
  const nodes=[],lookup=new Int32Array(anchor.length/3).fill(-1)
  let left=Infinity,right=-Infinity
  for(let i=0;i<anchor.length;i+=3){
    if(side*anchor[i]<=0||anchor[i+1]>.67)continue
    v.fromArray(rest.positions,i).sub(basis.knee).multiplyScalar(scale)
    const x=v.dot(basis.out),y=v.dot(basis.up),z=v.dot(basis.front)
    if(Math.abs(x)>120||y< -122||y>175||z< -34)continue
    if(Math.abs(y)<24){left=Math.min(left,x);right=Math.max(right,x)}
    lookup[i/3]=nodes.length
    nodes.push({i,x,y,z,n:new Vector3(),d:new Vector3(),next:new Vector3(),links:[]})
  }
  if(!(right>left))return ()=>{}
  const center=(left+right)*.5,width=clamp((right-left)/100,.67,1.45)
  const travel=10+6*(rest.calfPadding?.[index]??0)
  // Bind triangle corners to their accumulators; vertices outside
  // the patch share one throwaway accumulator.
  const faces=[],corners=[],outside=new Vector3()
  for(let i=0;i<triangles.length;i+=3){
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2]
    if(lookup[a]<0&&lookup[b]<0&&lookup[c]<0)continue
    faces.push(3*a,3*b,3*c)
    for(let j=0;j<3;j++){
      const t=nodes[lookup[triangles[i+j]]]
      corners.push(t?.n??outside)
      if(t)t.links.push(lookup[triangles[i+(j+1)%3]])
    }
  }
  const tri=Uint32Array.from(faces)
  for(const t of nodes){
    const {y,z}=t,x=(t.x-center)/width,l=Math.abs(x)
    const face=smooth(4,35,z)
    t.fade=smooth(.67,.645,anchor[t.i+1])*smooth(-119,-77,y)*smooth(170,108,y)*smooth(-31,-4,z)
    t.front=face*smooth(50,26,l)
    const cheek=smooth(25,47,l)*bell((y-4)/28)*bell((z-2)/35)
    const joint=smooth(24,45,l)*bell((y+21)/14)
    const medial=face*bell((x+36+.12*(y-60))/20)*bell((y-62)/48)
    const lateral=face*bell((x-39-.12*(y-90))/20)*bell((y-100)/62)
    const rim=face*bell(x/17)*bell((y-68)/43)
    // On the inside of a bent knee the femoral condyle holds up the
    // skin. Fat can blur a muscle ridge, not erase the underlying bone.
    t.condyle=bell((x+32)/17)*bell((y-17)/27)*bell((z-19)/22)
    t.rest=2.6*cheek-1.1*joint+medial+.9*lateral+.4*rim
    t.pull=3.7*medial+3.1*lateral+2.5*rim
    t.cord=smooth(-91,-55,y)*smooth(13,-10,y)
    t.share=.54/Math.max(1,t.links.length)
    t.links=t.links.filter(j=>j>=0).map(j=>nodes[j])
    // Redistribute over the mobile flanks of the distal thigh.
    // Drawing from the narrow shin pinches the deep flexors.
    t.free=smooth(-10,50,y)*smooth(8,36,l)*(.56+.44*face)
  }
  // Smooth only offsets on the material mesh, never the skin itself or
  // unrelated vertices that happen to meet when the leg folds.
  function diffuse(){
    for(const {d,links,next,share} of nodes){
      next.set(0,0,0)
      for(const link of links)next.add(link.d)
      next.multiplyScalar(share).addScaledVector(d,.46)
    }
    for(const t of nodes){
      const d=t.d;t.d=t.next;t.next=d
    }
  }
  const dir=new Vector3()
  let capture
  return (frame,gain,loads,stiffness,pressure)=>{
    const p=frame.positions,{space,load}=leg.support(frame,loads)
    const {up,front,out,knee}=space,bend=space.flexion-basis.flexion
    const {s,c,crest,outward,length}=patellarGuide(bend,width)
    dir.copy(up).multiplyScalar(c).addScaledVector(front,-s)
    // A shin on the floor is not supported by the sole. Use the part
    // of the heel-sit load that is not already carried by rear contact.
    const rear=frame.kneel?.remaining
    const base=(rear==null?Math.max(0,load):rear/(70*9.81))*smooth(0,.95,bend)
    let effort=base/(.7+base)
    const calf=frame.calfMotion?.[index]
    if(calf?.muscle&&calf.balance&&!frame.kneel){
      // Both gastrocnemius heads act in flexion. A negative external
      // moment adds to their demand on the patellar tendon. Crossfade
      // smoothly back to support when the toe heading is ill-defined.
      const arm=(43-9*smooth(0,1.3,bend))/scale
      const quad=Math.max(0,(calf.muscle.kneeMoment-calf.balance.kneeLoad.moment)/(arm*2400))
      v.fromArray(frame.joints,3*leg.ids.ball).sub(space.ankle)
      const reach=side*(out.x*v.z-out.z*v.x)
      // The calf drive includes padding. Use the original slider for
      // the load blend; tissue attenuation is applied to relief below.
      const mix=clamp((calf.drive?.response??leg.transmission)/leg.transmission,0,1)
      effort+=(quad/(.7+quad)-effort)*smooth(0,.08,reach/basis.length)*mix
    }
    const folded=smooth(.12,1.8,bend),roll=4.8*smooth(.34,1.7,bend)
    for(const t of nodes)t.n.set(0,0,0)
    outside.set(0,0,0)
    for(let k=0;k<tri.length;k+=3){
      v.fromArray(p,tri[k])
      a.fromArray(p,tri[k+1]).sub(v)
      b.fromArray(p,tri[k+2]).sub(v)
      a.cross(b)
      corners[k].add(a);corners[k+1].add(a);corners[k+2].add(a)
    }
    for(const t of nodes){
      const {n}=t
      const area=t.area=n.length()
      if(area)n.multiplyScalar(1/area)
      let relief=t.rest+effort*t.pull
      if(t.front){
        v.fromArray(p,t.i).sub(knee).multiplyScalar(scale)
        const x=(v.dot(out)-center-outward)/width,h=v.dot(dir)-crest
        const radius=23+5*smooth(-23,14,h)
        const r=(x/radius)**2+(h/34)**2
        const cap=Math.exp(-1.04*r)*(1-.49*r)
        relief+=t.front*cap*(5.1+.64*folded-.44*effort)
        if(t.cord){
          const u=clamp(1+(h+21)/length,0,1)
          relief+=t.front*t.cord*bell((x-3*(1-u))/15)*bell((u-.5)/.55)*(2.7+2*effort)
        }
      }
      t.d.copy(n).multiplyScalar(t.fade*(leg.transmission*relief+roll*t.condyle))
    }
    diffuse()
    diffuse()
    for(const t of nodes){
      // Do not inflate the surface into an already solved hand contact.
      t.clear=1-smooth(0,.2,pressure?.[t.i/3]??0)
      t.d.multiplyScalar(t.fade*t.clear)
    }
    if(Number.isFinite(frame.kneel?.weight)){
      capture??=bindBody(body,rest)??(()=>{})
      const weight=supported(frame.kneel.weight,capture(frame.joints),space)
      settle(nodes,p,scale,weight,stiffness,travel)
    }
    // Project against the floor *before* measuring first-order volume
    // change. Redistribute on the flanks, away from the planted patch.
    let flux=0,capacity=0
    for(const t of nodes){
      t.give=t.fade*t.free*t.clear
      // Do not deepen an existing intersection, or force a floating
      // knee onto the ground. Round the edge of an actual planted patch.
      const height=scale*p[t.i+1]
      if(height<25){
        const h=height+t.d.y
        t.d.y=Math.max(-Math.max(0,height),t.d.y)
        if(frame.kneel&&Math.abs(h)<1.5)t.d.y+=t.clear*t.fade*(1.5-Math.abs(h))**2/6
        t.give*=smooth(0,13,height+t.d.y)
      }
      flux+=t.area*t.d.dot(t.n)
      capacity+=t.give*t.area
    }
    const offset=frame.footsie?null:new Float32Array(4*nodes.length)
    const correction=clamp(flux/Math.max(1e-12,capacity),-3,3)
    for(let j=0;j<nodes.length;j++){
      const {i,n,give,d}=nodes[j]
      d.addScaledVector(n,-correction*give).multiplyScalar(gain/scale)
      const x=p[i],y=p[i+1],z=p[i+2]
      p[i]+=d.x
      p[i+1]+=d.y
      p[i+2]+=d.z
      if(offset){
        offset[4*j]=i
        offset[4*j+1]=x-p[i];offset[4*j+2]=y-p[i+1];offset[4*j+3]=z-p[i+2]
      }
    }
    return offset
  }
}
