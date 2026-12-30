import {smooth} from '../math/mesh.js'
// Optional, topology-bound rest corrections. The project records a percentage
// per foot. Only the local Companion package supplies the displacement field.
// Store in ankle-to-ball coordinates so a new limb keeps its scale and yaw.
let field
export let footResidualRevision=0
const signatures=new WeakMap()
export function footTopology(data){
  if(!signatures.has(data)){
    let hash=data.anchor.length
    for(const i of data.triangles)hash=Math.imul(hash^i,16777619)
    signatures.set(data,hash>>>0)
  }
  return signatures.get(data)
}

// A residual uses welded vertex IDs. A compact anatomy binding also
// stores corner offsets, which must be decoded in the chart it was
// authored on. Validate both weld maps once before accepting that chart.
const migrated=new WeakMap()
function chartSignature(body){
  const {surfaceFlow,triangles,indices,anchor,baseIndex,chartSource:chart}=body
  if(!(surfaceFlow===1||surfaceFlow===2)||!chart?.triangles||!baseIndex||
    chart.triangles.length!==triangles.length||chart.indices?.length!==triangles.length||
    indices?.length!==triangles.length)return
  for(let i=0;i<triangles.length;i++){
    if(baseIndex[indices[i]]!==triangles[i]||baseIndex[chart.indices[i]]!==chart.triangles[i])return
  }
  return footTopology({anchor,triangles:chart.triangles})
}

export function footBindingTriangles(data,expected){
  // A corner offset requires the exact authoring order. The same welded
  // points and even the same set of triangles do not identify that order.
  if(footTopology(data)===expected)return data.triangles
  if(!migrated.has(data))migrated.set(data,chartSignature(data))
  const source=migrated.get(data)
  if(source!==undefined&&source===expected)return data.chartSource.triangles
}

export function matchesFootTopology(data,expected){
  // Displacements and cage maps use welded IDs, which survived the
  // order-only rebuild. Never use this equivalence to look up a face.
  return !!footBindingTriangles(data,expected)||expected===289246983&&
    data.anchor.length===3*54412&&data.triangles.length===3*108820&&!!footBindingTriangles(data,1201038947)
}

export function residualFrame(joints,ankle,ball){
  const x=joints[3*ball]-joints[3*ankle],z=joints[3*ball+2]-joints[3*ankle+2]
  const length=Math.hypot(x,z)
  if(!(length>0))return null
  return {length,sin:x/length,cos:z/length}
}

export function installFootResidual(bytes,fit){
  if(bytes==null){field=null;footResidualRevision++;return}
  const invalid=()=>{throw Error('Invalid Footsie surface fit')}
  // Header: magic, vertex topology signature, record count per side.
  // Records are a welded vertex index and three fractions of the foot span.
  if(!(bytes instanceof ArrayBuffer)||bytes.byteLength<16||bytes.byteLength%16)invalid()
  const header=new Uint32Array(bytes,0,4)
  if(header[0]!==0x31524648||!header[2]||!header[3]||header[2]+header[3]>20000||
    16*(1+header[2]+header[3])!==bytes.byteLength)invalid()
  const view=new DataView(bytes)
  let k=16
  function read(count){
    const ids=new Uint32Array(count),delta=new Float32Array(count*3)
    for(let i=0;i<count;i++,k+=16){
      ids[i]=view.getUint32(k,true)
      if(i>0&&ids[i]<=ids[i-1])invalid()
      for(let j=0;j<3;j++){
        const d=view.getFloat32(k+4+j*4,true)
        if(!(Math.abs(d)<=.10))invalid()
        delta[i*3+j]=d
      }
    }
    return {ids,delta}
  }
  field={signature:header[1],left:read(header[2]),right:read(header[3]),fit}
  footResidualRevision++
}

export function fittedFootCage(){
  return field?.fit
}

export function applyFootResidual(data,sign,amount,positions,joints,rest){
  if(!field||!(amount>0)||!matchesFootTopology(data,field.signature))return
  const {ids,delta}=sign>0?field.left:field.right
  const tag=sign>0?'_l':'_r',joint=name=>data.jointNames.indexOf(name+tag)
  const frame=residualFrame(joints,joint('foot'),joint('ball'))
  if(!frame)return
  const {length,sin,cos}=frame
  const gain=Math.min(amount,100)*.01*length
  for(let i=0;i<ids.length;i++){
    const k=3*ids[i]
    if(!(sign*data.anchor[k]>0&&data.anchor[k+1]<.247))return
  }
  // Account for differences in the unedited foot template too. On shorter
  // bodies the big toe can sit well behind its reference location even
  // after ankle-to-ball scaling. Match heel, longest toe and ankle height
  // in the neutral shape. The user's editable sculpt stays additive.
  if(rest){
    const {anchor,jointBase}=data
    const ankle=joint('foot'),ball=joint('ball')
    const base=residualFrame(jointBase,ankle,ball)
    const frame=residualFrame(rest.joints,ankle,ball)
    if(!base||!frame)return
    const {sin:s,cos:c}=frame
    const k=ankle*3,ax=jointBase[k]*.01,az=jointBase[k+2]*.01
    const px=rest.joints[k],pz=rest.joints[k+2]
    const sy=rest.joints[k+1]/(.01*jointBase[k+1])
    let lo=Infinity,hi=-Infinity,min=Infinity,max=-Infinity
    for(const i of ids){
      const u=i*3
      if(anchor[u+1]>.11)continue
      const a=(anchor[u]-ax)*base.sin+(anchor[u+2]-az)*base.cos
      const p=(rest.positions[u]-px)*s+(rest.positions[u+2]-pz)*c
      lo=Math.min(lo,a);hi=Math.max(hi,a)
      min=Math.min(min,p);max=Math.max(max,p)
    }
    const scale=(max-min)/(hi-lo)
    if(!(scale>.4&&scale<2&&sy>.4&&sy<2))return
    const weight=Math.min(amount,100)*.01
    function adapt(k,q,r,d,unit,w){
      const dx=q[k]*unit-ax,dz=q[k+2]*unit-az
      const x=(dx*base.cos-dz*base.sin)*scale
      const z=(dx*base.sin+dz*base.cos-lo)*scale+min
      d[k]+=w*(px+c*x+s*z-r[k])
      d[k+1]+=w*(q[k+1]*unit*sy-r[k+1])
      d[k+2]+=w*(pz+c*z-s*x-r[k+2])
    }
    for(const i of ids)adapt(3*i,anchor,rest.positions,positions,1,weight*smooth(.225,.105,anchor[3*i+1]))
    for(let i=0;i<data.jointNames.length;i++){
      const name=data.jointNames[i]
      if(name.endsWith(tag)&&/^(ball|\w+toe)_/.test(name))adapt(3*i,jointBase,rest.joints,joints,.01,weight)
    }
  }
  for(let i=0;i<ids.length;i++){
    const k=3*ids[i],j=3*i,x=delta[j],z=delta[j+2]
    positions[k]+=gain*(x*cos+z*sin)
    positions[k+1]+=gain*delta[j+1]
    positions[k+2]+=gain*(z*cos-x*sin)
  }
  return true
}
