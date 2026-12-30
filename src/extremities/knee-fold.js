import {Vector3} from 'three'
import {smooth} from '../math/mesh.js'

// A ring is defined by connectivity, not by distance in the bent pose.
// Keep a Jacobi buffer so the result cannot depend on vertex order.
function oneRings(body,nodes){
  const f=body.triangles
  for(let i=0;i<f.length;i++){
    const node=nodes.get(f[i])
    if(node)node.links.push(3*f[i%3===2?i-2:i+1])
  }
  return [...nodes.values()].filter(node=>node.links.length)
}

function fair(p,patch,passes,amount){
  const v=new Vector3()
  for(let step=0;step<passes;step++){
    for(const {i,links,w,next} of patch){
      next.set(0,0,0)
      for(const k of links)next.add(v.fromArray(p,k))
      next.multiplyScalar(1/links.length).lerp(v.fromArray(p,i),1-w*amount)
    }
    for(const {i,next} of patch){
      p[i]=next.x;p[i+1]=next.y;p[i+2]=next.z
    }
  }
}

// Only the heel-sit preview drives the upper legs into this deep fold.
// Fair the denser anterior hip crease in the canonical anchor chart,
// leaving the seat and the supporting surface behind the thigh alone.
export function seatedCrease(body){
  const {anchor}=body,nodes=new Map()
  for(let i=0;i<anchor.length;i+=3){
    const y=anchor[i+1]
    if(y<=.68||y>=.935)continue
    const w=smooth(.68,.765,y)*smooth(.935,.845,y)*smooth(-.01,.042,anchor[i+2])*smooth(.112,.045,Math.abs(anchor[i]))
    if(w)nodes.set(i/3,{i,w,links:[],next:new Vector3()})
  }
  const patch=oneRings(body,nodes)
  return ({positions,kneel})=>{
    const bend=smooth(97,154,kneel.angle)
    if(bend)fair(positions,patch,24,.65*bend)
  }
}

// A deep swing can close the back of the knee even without any support
// load. Locate the two opposing rims in the *current* joint bisector.
// A narrow ordered strip connects them; the ramp goes to zero on the
// sides before reaching the kneecap. Do not iron out a crease that is
// still open, or apply this on top of the heel-sit contact solver.
function closeFold(p,patch,n,length,gain){
  let lower=-Infinity,upper=Infinity
  for(const {i,t,contact} of patch){
    if(contact<.8)continue
    const d=p[i]*n.x+p[i+1]*n.y+p[i+2]*n.z
    if(t<-.065)lower=Math.max(lower,d)
    if(t>.14)upper=Math.min(upper,d)
  }
  if(!Number.isFinite(upper-lower))return
  const amount=gain*smooth(.024,.003,(upper-lower)/length)
  if(!amount)return
  // Bias the interface towards the smaller calf so the thicker upper
  // leg takes more of the indentation. Preserve material order through
  // the turn; open onto the two faces with a rounded positive part.
  const mid=(upper+2*lower)/3
  for(const {i,t,contact} of patch){
    if(!contact)continue
    const d=p[i]*n.x+p[i+1]*n.y+p[i+2]*n.z-mid
    const u=t-.068,side=Math.sign(u)
    const margin=.017*length*Math.abs(u)
    const gap=side*d-margin
    const open=.5*(gap+Math.hypot(gap,.005*length))*smooth(.065,.18,Math.abs(u))
    const shift=amount*contact*(side*(margin+open)-d)
    p[i]+=n.x*shift
    p[i+1]+=n.y*shift
    p[i+2]+=n.z*shift
  }
}

// The back of the knee is ONE continuous patch. Pushing its upper and
// lower triangles apart independently folds the shared rim back through
// itself. Fair just its one-rings, then let the skin slide a short way
// along the two opposing faces. Never smooth across a contact in space.
export function kneeFold(body,rest,leg,index){
  const {calf,thigh,foot}=leg.ids
  const origin=new Vector3(),hip=new Vector3(),shin=new Vector3()
  function bisect(joints){
    origin.fromArray(joints,3*calf)
    hip.fromArray(joints,3*thigh).sub(origin).normalize()
    shin.fromArray(joints,3*foot).sub(origin).normalize()
    return hip.sub(shin)
  }
  const up=bisect(rest.joints).normalize()
  const {length}=leg.basis,sign=index?-1:1
  const v=new Vector3(),nodes=new Map()
  for(let i=0;i<body.anchor.length;i+=3){
    if(sign*body.anchor[i]<=0||body.anchor[i+1]>.67)continue
    v.fromArray(rest.positions,i).sub(origin)
    if(Math.abs(v.x)>.26*length)continue
    const t=v.dot(up)/length
    const w=smooth(-.185,-.02,t)*smooth(.25,.10,t)*smooth(.025,-.07,v.z/length)
    const contact=smooth(-.42,-.205,t)*smooth(.48,.27,t)*smooth(-.05,-.123,v.dot(leg.basis.front)/length)
      *smooth(.124,.057,Math.abs(v.dot(leg.basis.out))/length)
    if(!w&&!contact)continue
    // The posterior crease sits just proximal to the joint pivot.
    const slide=.01*length*w*Math.tanh(19*(t-.042))
    nodes.set(i/3,{i,w,t,contact,slide,links:[],next:new Vector3()})
  }
  const patch=oneRings(body,nodes)
  return (frame,gain)=>{
    const n=bisect(frame.joints)
    // The bisector has length 2 cos(bend/2). Fade in before a right
    // angle and use the current leg, not a fixed world-up separator.
    const span=n.length(),amount=gain*smooth(1.76,1.43,span)
    if(!amount||!patch.length)return
    n.normalize()
    const p=frame.positions
    const delta=frame.footsie?null:new Float32Array(4*patch.length)
    if(delta)for(const [j,{i}] of patch.entries()){
      delta[4*j]=i
      for(let d=0;d<3;d++)delta[4*j+1+d]=p[i+d]
    }
    fair(p,patch,6+Math.round(4*(rest.calfPadding?.[index]??0)),.84*amount)
    for(const {i,next,slide} of patch)next.addScaledVector(n,amount*slide).toArray(p,i)
    if(!frame.kneel&&span<1.43)closeFold(p,patch,n,length,amount*smooth(1.43,1.21,span))
    if(delta)for(const [j,{i}] of patch.entries()){
      for(let d=0;d<3;d++)delta[4*j+1+d]-=p[i+d]
    }
    return delta
  }
}
