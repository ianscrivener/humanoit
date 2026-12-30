import {Vector3,Quaternion} from 'three'

const finite=Number.isFinite
const vector=a=>Array.isArray(a)&&a.length===3&&a.every(finite)?new Vector3(...a):null

// Surface locations are explicit, topology-relative, and sampled from the
// current posed positions, never inferred from a screen-space alignment.
export function surfaceAnchor(positions,anchor){
  const {indices,weights}=anchor??{}
  if(!Array.isArray(indices)||indices.length!==3||new Set(indices).size!==3||
    !indices.every(i=>Number.isInteger(i)&&i>=0&&3*i+2<positions.length)||
    !Array.isArray(weights)||weights.length!==3||!weights.every(w=>finite(w)&&w>=0&&w<=1)||
    Math.abs(weights.reduce((a,b)=>a+b,0)-1)>1e-6)return null
  const p=new Vector3(),v=new Vector3()
  for(let i=0;i<3;i++){
    v.fromArray(positions,3*indices[i])
    if(![v.x,v.y,v.z].every(finite))return null
    p.addScaledVector(v,weights[i])
  }
  return p
}

// All distances are in metres. Limits belong to the authored hardware,
// not to a universal anatomical assumption. The caller verifies topology.
export function piercingAxis(positions,front,back,{minSpan,maxSpan,frontGap=0,backGap=0}={}){
  if(![minSpan,maxSpan,frontGap,backGap].every(finite)||minSpan<=0||
    maxSpan<minSpan||frontGap<0||backGap<0)return null
  const f=surfaceAnchor(positions,front),b=surfaceAnchor(positions,back)
  if(!f||!b)return null
  const direction=b.clone().sub(f),thickness=direction.length()
  if(thickness<minSpan||thickness>maxSpan)return null
  direction.divideScalar(thickness)
  return {front:f.addScaledVector(direction,-frontGap),
    back:b.addScaledVector(direction,backGap),direction,thickness,
    span:thickness+frontGap+backGap}
}

// A rigid post must fit both endpoints. Do not stretch a pendant or deform
// the ear to conceal a mismatch; the author can choose compatible hardware.
export function fitRigidPiercingPost(axis,sourceFront,sourceBack,{maxEndpointError}={}){
  const f=vector(sourceFront),b=vector(sourceBack)
  if(!axis||!f||!b||!finite(maxEndpointError)||maxEndpointError<0)return null
  const sourceDirection=b.clone().sub(f),span=sourceDirection.length()
  if(span<=0)return null
  const endpointError=Math.abs(span-axis.span)/2
  if(endpointError>maxEndpointError)return null
  const rotation=new Quaternion().setFromUnitVectors(sourceDirection.divideScalar(span),axis.direction)
  const position=axis.front.clone().add(axis.back).multiplyScalar(.5)
    .sub(f.clone().add(b).multiplyScalar(.5).applyQuaternion(rotation))
  return {rotation,position,endpointError}
}

// Minimum distance of two finite segments. Clamp each projection after
// finding the unconstrained closest points; also handles zero-length edges.
function segmentDistance(a,b,c,d){
  const u=b.clone().sub(a),v=d.clone().sub(c),w=a.clone().sub(c)
  const aa=u.dot(u),bb=u.dot(v),cc=v.dot(v),dd=u.dot(w),ee=v.dot(w)
  let s=0,t=0
  const den=aa*cc-bb*bb
  if(aa>0&&cc>0&&den>Number.EPSILON*aa*cc)s=Math.min(1,Math.max(0,(bb*ee-cc*dd)/den))
  if(cc>0)t=Math.min(1,Math.max(0,(bb*s+ee)/cc))
  if(aa>0)s=Math.min(1,Math.max(0,(bb*t-dd)/aa))
  return w.addScaledVector(u,s).addScaledVector(v,-t).length()
}

// Closed jump ring, described by its measured centre circle and wire
// radius, and a closed hook/clasp centreline. The signed disk crossings
// distinguish linked hardware from coincident, detached or intersecting
// pieces. Circle chord error is subtracted from the clearance estimate.
export function measurePiercingLink({center,normal,radius,wireRadius,hook,hookRadius,segments=128,minClearance=0}={}){
  const o=vector(center),n=vector(normal)
  if(!o||!n||n.lengthSq()===0||![radius,wireRadius,hookRadius,minClearance].every(finite)||
    radius<=wireRadius||wireRadius<=0||hookRadius<=0||minClearance<0||
    !Number.isInteger(segments)||segments<16||segments>512||
    !Array.isArray(hook)||hook.length<3||hook.length>2048)return null
  const h=hook.map(vector)
  if(h.some(p=>!p))return null
  n.normalize()
  // A plane contact exactly on a sampled vertex is counted once using
  // half-open sign intervals. A tangency contributes zero net crossing.
  let crossings=0
  for(let i=0;i<h.length;i++){
    const a=h[i].clone().sub(o),b=h[(i+1)%h.length].clone().sub(o)
    const da=a.dot(n),db=b.dot(n)
    if((da>0)===(db>0))continue
    const p=a.lerp(b,da/(da-db))
    if(p.length()<radius)crossings+=db>da?1:-1
  }
  const u=new Vector3(1,0,0)
  if(Math.abs(n.x)>.9)u.set(0,1,0)
  u.projectOnPlane(n).normalize()
  const v=new Vector3().crossVectors(n,u)
  const circle=Array.from({length:segments},(_,i)=>{
    const a=i*2*Math.PI/segments
    return o.clone().addScaledVector(u,radius*Math.cos(a)).addScaledVector(v,radius*Math.sin(a))
  })
  let clearance=Infinity
  for(let i=0;i<h.length;i++)for(let j=0;j<segments;j++)
    clearance=Math.min(clearance,segmentDistance(h[i],h[(i+1)%h.length],circle[j],circle[(j+1)%segments]))
  clearance-=wireRadius+hookRadius+radius*(1-Math.cos(Math.PI/segments))
  return {linked:Math.abs(crossings)===1,clearance,pass:Math.abs(crossings)===1&&clearance>=minClearance}
}

// Resolve arbitrary named slots independently. A wearer may have zero,
// one, or many piercings per region; no assumed symmetry or fixed count.
// Check post-to-post clearance with the actual metal radii. Pendants and
// extended fittings still need their own swept-contact checks.
export function piercingSlots(positions,slots,{minPostClearance=0}={}){
  if(!Array.isArray(slots)||!finite(minPostClearance)||minPostClearance<0)return null
  const ids=new Set(),resolved=[],pairs=[]
  for(const slot of slots){
    if(typeof slot?.id!=='string'||!slot.id||ids.has(slot.id)||
      !finite(slot.postRadius)||slot.postRadius<=0)return null
    ids.add(slot.id)
    const axis=piercingAxis(positions,slot.front,slot.back,slot.limits)
    if(!axis)return null
    resolved.push({id:slot.id,axis,postRadius:slot.postRadius})
  }
  for(let i=0;i<resolved.length;i++)for(let j=i+1;j<resolved.length;j++){
    const a=resolved[i],b=resolved[j]
    const clearance=segmentDistance(a.axis.front,a.axis.back,b.axis.front,b.axis.back)-a.postRadius-b.postRadius
    pairs.push({ids:[a.id,b.id],clearance,pass:clearance>=minPostClearance})
  }
  return {slots:resolved,pairs,pass:pairs.every(p=>p.pass)}
}
