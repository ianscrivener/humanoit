import {controlFrame} from '../character/body-tree.js'
import {Quaternion, Euler, Vector3, Matrix4} from 'three'
import {balanceShoulders} from '../posing/shoulders.js'
import {count,rows as poseRows,columns,basis} from '../posing/solver-data.js'
import {Reader,Writer,requireDNA,equalBytes} from './format.js'

const radians=Math.PI/180
const boneCount=342
const definitionSize=6*(4+boneCount*4)

// DNA stores parent-relative translation in centimetres and XYZ Euler
// rotation in degrees. Editor rest transforms are world-space XYZW/metres.
// The source rig omits empty LOD mappings. The reference writer
// expands them to four references to a single empty row. Both encode the
// same zero blend-shape and animated-map channels. Write the latter so a
// native read and rewrite reproduces every byte of the assembled file.
const cache=new WeakMap()
export function nativePrefix(prefix){
  if(cache.has(prefix))return cache.get(prefix)
  const r=new Reader(prefix)
  r.take(r.u32()*2)
  const lists=r.u32()
  for(let i=0;i<lists;i++)r.take(r.u32()*2)
  const boundary=r.p
  const w=new Writer(prefix.length+24)
  w.raw(prefix.subarray(0,boundary))
  for(let i=0;i<2;i++){
    r.expect(0);r.expect(0)
    w.u32(4);w.u32(0);w.u32(0);w.u32(1);w.u32(0)
  }
  w.raw(prefix.subarray(r.p))
  cache.set(prefix,w.result())
  return w.result()
}
export function writeDefinition(body,m,prefix){
  prefix=nativePrefix(prefix)
  const w=new Writer(prefix.length+definitionSize)
  w.raw(prefix)
  const t=new Float32Array(boneCount*3),r=new Float32Array(t.length)
  const p=new Vector3(),parent=new Quaternion(),q=new Quaternion(),matrix=new Matrix4()
  const joints=m.restJoints,rotations=m.restRotations
  requireDNA(joints?.length===t.length&&rotations?.length===4*boneCount,'Missing neutral skeleton.')
  for(let i=0;i<boneCount;i++){
    const j=controlFrame(body,i)
    p.fromArray(joints,3*i)
    q.fromArray(rotations,4*i)
    requireDNA(p.length()<=20&&Math.abs(q.lengthSq()-1)<.01,'Invalid bind transform for joint '+i+'.')
    q.normalize()
    if(j>=0){
      const h=3*j
      parent.fromArray(rotations,4*j).normalize().conjugate()
      p.x-=joints[h];p.y-=joints[h+1];p.z-=joints[h+2]
      p.applyQuaternion(parent)
      q.premultiply(parent).normalize()
    }
    p.multiplyScalar(100).toArray(t,i*3)
    // atan2 with an explicit cosine preserves near-vertical rotations.
    const a=matrix.makeRotationFromQuaternion(q).elements
    const cosY=Math.hypot(a[0],a[1])
    r[i*3]=cosY>1e-10?Math.atan2(a[6],a[10])/radians:0
    r[i*3+1]=Math.atan2(-a[2],cosY)/radians
    r[i*3+2]=(cosY>1e-10?Math.atan2(a[1],a[0]):Math.atan2(-a[4],a[5]))/radians
  }
  w.xyz(t);w.xyz(r)
  return w.result()
}
export function readDefinition(body,data,archive,fixed){
  const prefix=data.subarray(0,data.length-definitionSize)
  const matches=field=>equalBytes(prefix,field)||equalBytes(prefix,nativePrefix(field))
  const variant=archive.checkedVariant??(fixed||matches(archive.combinedDef)?'combined':matches(archive.bodyDef)?'body':null)
  requireDNA(variant,'Expected the matching 342-joint MetaHuman body hierarchy and mesh definitions.')
  const r=new Reader(data.subarray(prefix.length))
  const t=r.xyz(boneCount,1000),e=r.xyz(boneCount,1e4)
  r.done()
  const restJoints=new Float32Array(t.length),restRotations=new Float32Array(boneCount*4)
  const q=new Quaternion(),parent=new Quaternion(),xyz=new Euler(0,0,0,'ZYX'),p=new Vector3()
  const fullPrecision=new Float64Array(boneCount*4),world=new Float64Array(t.length)
  for(let i=0;i<boneCount;i++){
    const j=controlFrame(body,i)
    q.setFromEuler(xyz.set(e[i*3]*radians,e[i*3+1]*radians,e[i*3+2]*radians,'ZYX'))
    p.fromArray(t,i*3).multiplyScalar(.01)
    if(j>=0){
      parent.fromArray(fullPrecision,j*4)
      p.applyQuaternion(parent)
      p.x+=world[j*3];p.y+=world[j*3+1];p.z+=world[j*3+2]
      q.premultiply(parent).normalize()
    }
    requireDNA(p.length()<=20,'Joint hierarchy outside supported body bounds.')
    q.toArray(fullPrecision,i*4)
    p.toArray(world,i*3)
    // Keep quaternion signs close to the editor's neutral representation.
    const h=i*4,b=body.jointRotation
    if(b[h]*q.x+b[h+1]*q.y+b[h+2]*q.z+b[h+3]*q.w<0)q.set(-q.x,-q.y,-q.z,-q.w)
    q.toArray(restRotations,i*4)
    p.toArray(restJoints,i*3)
  }
  return {variant,restJoints,restRotations}
}

// The precomposed pose regression already used by the viewport is in
// metres and radians. Native joint groups store centimetres and degrees.
let map
function buildMap(){
  const rows=poseRows,cols=columns,coefficients=basis
  const slots=new Int32Array(342*9*215).fill(-1)
  for(let k=0;k<count;k++)slots[rows[k]*215+cols[k]]=k*16
  return {slots,coefficients,rows,cols}
}
export function visitGroups(data,callback){
  const r=new Reader(data)
  requireDNA(r.u16()===0,'Unexpected PSD controls.')
  for(let i=0;i<9;i++)r.expect(0,'conditional control')
  requireDNA(r.u16()===3078&&r.u16()===390,'Unrecognized joint matrix.')
  r.expect(72,'joint group')
  function indices(max){
    const n=r.u32()
    requireDNA(n<=max,'Invalid joint matrix size.')
    return Array.from({length:n},()=>r.u16())
  }
  for(let i=0;i<72;i++){
    const lods=indices(4),cols=indices(215),rows=indices(3078)
    requireDNA(lods.length===4&&lods[0]===rows.length&&cols.every(v=>v>=176&&v<=390)&&rows.every(v=>v<3078),'Invalid joint group.')
    r.expect(cols.length*rows.length,'joint matrix element')
    for(const row of rows)for(const col of cols){
      const pos=r.p
      callback(row,col-176,pos,r.float())
    }
    indices(342)
  }
}
export function writeBehavior(source,globals,rig=null){
  requireDNA(globals?.length===15&&globals.every(v=>Math.abs(v)<1000),'Expected 15 valid global body controls.')
  map??=buildMap()
  const data=Uint8Array.from(source)
  const view=new DataView(data.buffer)
  const values=new Float64Array(count),b=map.coefficients
  for(let i=0,k=0;i<count;i++,k+=16){
    values[i]=b[k]
    for(let j=0;j<15;j++)values[i]+=b[k+j+1]*globals[j]
  }
  if(rig)balanceShoulders(rig,map.rows,map.cols,values)
  visitGroups(data,(row,col,offset)=>{
    const k=map.slots[row*215+col]
    const value=k<0?0:values[k/16]
    const dof=row%9
    const native=value*(dof<3?100:dof<6?1/radians:1)
    requireDNA(Math.abs(native)<1e4,'Joint correction outside supported range.')
    view.setFloat32(offset,native)
  })
  return data
}
export function checkBehavior(bytes,source){
  requireDNA(bytes.length===source.length,'Unexpected body behavior table.')
  const template=Uint8Array.from(bytes)
  visitGroups(bytes,(_row,_col,k)=>{
    for(let j=0;j<4;j++)template[k+j]=source[k+j]
  })
  requireDNA(equalBytes(template,source),'Incompatible control or joint layouts.')
}
