// One displacement per head vertex, stored by a scan fit. The offsets are
// absolute millimetres in the welded template frame, the same frame as the
// sparse precision points, so identity sliders, points and expressions keep
// working on top. A head without this field takes none of these paths.
// A fit may also aim the eyes at rest. Expressions turn them from there.
import {Matrix3,Vector3} from 'three'
import {HEAD,JOINTS,LEFT,LIDS,RIGHT} from './archive.js'

export const wrapVersion=2
// Signed 16-bit steps of three micrometres. Rounding is far below scan noise.
// The body owns most of the lower neck and passes on only part of an offset
// there, so meeting a thicker neck takes far more than the skin moves.
// Version 1 stored steps of one micrometre up to 30 mm. It stays readable.
const units={1:.001,2:.003}
const at=3*JOINTS,count=3*HEAD,bytes=2*count,length=bytes/3*4
const invalid=reason=>{throw Error('Invalid scan wrap · '+reason)}
function wrapUnit(version){
  if(typeof version!=='number'||!Object.hasOwn(units,version))invalid('version')
  return units[version]
}
export const wrapLimit=(version=wrapVersion)=>30000*wrapUnit(version)
export const maxWrapMm=wrapLimit()

// Degrees each eye turns outwards and up at rest, as {left:[out,up],right}.
// Real eyes look a few degrees past their own axis, never far.
export const maxAimDegrees=15
const sides=['left','right'],steps=100
function checkAim(aim){
  if(!aim||typeof aim!=='object'||Array.isArray(aim)||Object.keys(aim).length!==2)invalid('eye aim')
  for(const side of sides){
    const row=aim[side]
    if(!Array.isArray(row)||row.length!==2||![row[0],row[1]].every(v=>typeof v==='number'&&Math.abs(v)<=maxAimDegrees))invalid('eye aim')
  }
}

// Refining a stored field must preserve the original step, including on
// untouched vertices. A rounded vector on the limit can land just outside
// its sphere. Accept that same decoded triple on the next save.
export function encodeWrap(offsets,aim,version=wrapVersion){
  if(offsets?.length!==count)invalid('vertex count')
  const unit=wrapUnit(version),limit=wrapLimit(version)
  const data=new Uint8Array(bytes),view=new DataView(data.buffer)
  for(let i=0;i<count;i+=3){
    const x=offsets[i],y=offsets[i+1],z=offsets[i+2]
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))invalid('offset range')
    const r=Math.hypot(x,y,z)
    if(r>limit&&(r>limit+2*unit||![x,y,z].every(v=>Math.fround(Math.round(v/unit)*unit)===v)))invalid('offset range')
    for(let k=0;k<3;k++)view.setInt16(2*(i+k),Math.round(offsets[i+k]/unit),true)
  }
  let binary=''
  for(let i=0;i<bytes;i+=8192)binary+=String.fromCharCode(...data.subarray(i,i+8192))
  const layer={version,offsets:btoa(binary)}
  if(aim===undefined)return layer
  checkAim(aim)
  // Adding zero turns a negative zero into the one JSON keeps.
  return {...layer,aim:Object.fromEntries(sides.map(side=>[side,aim[side].map(v=>Math.round(v*steps)/steps+0)]))}
}

function checkHeader(layer){
  if(!layer||typeof layer!=='object'||Array.isArray(layer))invalid('layer')
  if(Object.keys(layer).some(key=>key!=='version'&&key!=='offsets'&&key!=='aim'))invalid('unknown field')
  const unit=wrapUnit(layer.version)
  if(layer.aim!==undefined)checkAim(layer.aim)
  return unit
}

export function decodeWrap(layer){
  const unit=checkHeader(layer)
  const text=layer.offsets
  // The byte count is a multiple of three, so a valid field has no padding.
  if(typeof text!=='string'||text.length!==length||!/^[A-Za-z0-9+/]*$/.test(text))invalid('length')
  const raw=atob(text),out=new Float32Array(count)
  for(let i=0;i<count;i++){
    const v=raw.charCodeAt(2*i)|raw.charCodeAt(2*i+1)<<8
    out[i]=(v<<16>>16)*unit
  }
  const limit=wrapLimit(layer.version)+2*unit
  for(let i=0;i<count;i+=3)if(!(Math.hypot(out[i],out[i+1],out[i+2])<=limit))invalid('offset range')
  return out
}

export function checkWrap(layer){
  if(layer!==undefined)decodeWrap(layer)
}

// Expressions turn the skin about joints that lie on it. A slider moves those
// with the face, and so must a wrap, or a blink bends the lids about the
// place they had before. A pivot that only turns such joints goes with them.
// The globes, jaw, teeth and tongue have fitted controls of their own.
const onSkin=.1,beside=.15
function riders(db){
  const {bindOrigin:joints,native:skin,jointNames:names,parents}=db
  if(!joints||!skin||!names||!parents)return []
  const children=Array.from({length:JOINTS},()=>[]),riding=new Map()
  for(let j=1;j<JOINTS;j++)children[parents[j]].push(j)
  // Index skin in XY so each joint checks only its neighbouring cells.
  // Keep vertex order when normalizing to make the sum reproducible.
  const radius=3*beside,cells=new Map(),cell=v=>Math.floor(v/radius)
  for(let i=0;i<count;i+=3){
    const key=cell(skin[i])+','+cell(skin[i+1])
    if(!cells.has(key))cells.set(key,[])
    cells.get(key).push(i)
  }
  for(let j=0;j<JOINTS;j++){
    if(!names[j].startsWith('FACIAL_'))continue
    const row=[],p=3*j,x=cell(joints[p]),y=cell(joints[p+1])
    let nearest=Infinity
    for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){
      const entries=cells.get((x+a)+','+(y+b))
      if(!entries)continue
      for(const i of entries){
        const d=(skin[i]-joints[p])**2+(skin[i+1]-joints[p+1])**2+(skin[i+2]-joints[p+2])**2
        if(d<nearest)nearest=d
        if(d<radius*radius)row.push([i,Math.exp(-d/(beside*beside))])
      }
    }
    if(nearest>onSkin*onSkin)continue
    row.sort(([a],[b])=>a-b)
    const total=row.reduce((sum,[,w])=>sum+w,0)
    riding.set(j,row.map(([i,w])=>[at+i,w/total]))
  }
  const rides=j=>riding.has(j)||children[j].length>0&&children[j].every(rides)
  function place(j){
    if(riding.has(j)||!rides(j))return
    children[j].forEach(place)
    riding.set(j,children[j].map(i=>[3*i,1/children[j].length]))
  }
  // Children come before the pivot that averages them.
  for(let j=0;j<JOINTS;j++)place(j)
  return Array.from(riding,([j,row])=>[3*j,row])
}

// The turn that aims an eye, in the template frame. side is 1 on the left.
export function aimTurn([out,up],side,target=new Matrix3()){
  const a=out*side*Math.PI/180,b=up*Math.PI/180
  const [s,c,t,d]=[Math.sin(a),Math.cos(a),Math.sin(b),Math.cos(b)]
  return target.set(c,-s*t,s*d,0,d,t,-s,-c*t,c*d)
}
// Each globe with the joints that turn it. The first is the pivot.
function globes(db){
  const {bindOrigin:joints,native,jointNames:names,parents}=db
  if(!joints||!native||!names||!parents)return []
  return [['L',LEFT,RIGHT,1],['R',RIGHT,LIDS,-1]].map(([letter,from,to,side])=>{
    const pivot=names.indexOf(`FACIAL_${letter}_Eye`),moving=[pivot]
    if(pivot<0)return null
    for(let j=0;j<JOINTS;j++)if(moving.includes(parents[j]))moving.push(j)
    return {side,joints:moving,from,to}
  }).filter(Boolean)
}

export function wrapLayer(db){
  const m=db.fit
  const inverse=new Matrix3().set(m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]).invert()
  // Decode once per field. Donors and comparisons can alternate two faces.
  const cache=new Map()
  let carried,eyes
  // Turn the globes where the sliders put them. Gaze then starts from there.
  function turn(out,aim){
    eyes??=globes(db)
    const fit=inverse.clone().invert(),r=new Matrix3(),v=new Vector3(),c=new Vector3()
    for(const {side,joints,from,to} of eyes){
      const row=aim[side>0?'left':'right']
      if(!row[0]&&!row[1])continue
      aimTurn(row,side,r).multiply(fit).premultiply(inverse)
      const p=3*joints[0]
      c.set(db.bindOrigin[p]+out[p],db.bindOrigin[p+1]+out[p+1],db.bindOrigin[p+2]+out[p+2])
      const move=(rest,i,k)=>{
        v.set(rest[i]+out[k],rest[i+1]+out[k+1],rest[i+2]+out[k+2]).sub(c).applyMatrix3(r).add(c)
        out[k]=v.x-rest[i];out[k+1]=v.y-rest[i+1];out[k+2]=v.z-rest[i+2]
      }
      for(const j of joints.slice(1))move(db.bindOrigin,3*j,3*j)
      for(let i=from;i<to;i++)move(db.native,3*i,at+3*i)
    }
  }
  function field(layer){
    const saved=cache.get(layer.offsets)
    if(saved&&saved.version===layer.version){
      checkHeader(layer)
      return saved.rows
    }
    const offsets=decodeWrap(layer),rows=new Float64Array(at+count),v=new Vector3()
    for(let i=0;i<HEAD;i++){
      // The body owns the seam. Leave its vertices alone, and never amplify
      // an offset inside the transition to compensate for the mask.
      if(db.mask[i]<=0)continue
      v.fromArray(offsets,3*i).multiplyScalar(.1/Math.max(.9,db.mask[i])).applyMatrix3(inverse).toArray(rows,at+3*i)
    }
    carried??=riders(db)
    for(const [j,row] of carried)for(const [i,w] of row)for(let k=0;k<3;k++)rows[j+k]+=w*rows[i+k]
    if(cache.size>=3)cache.delete(cache.keys().next().value)
    cache.set(layer.offsets,{version:layer.version,rows})
    return rows
  }
  return (delta,layer)=>{
    if(layer===undefined)return delta
    if(!layer)invalid('layer')
    const rows=field(layer),out=delta.slice()
    for(let i=0;i<rows.length;i++)out[i]+=rows[i]
    if(layer.aim)turn(out,layer.aim)
    return out
  }
}
