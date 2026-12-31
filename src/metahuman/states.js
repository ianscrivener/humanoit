// Character states. Current versions go to the Creator readers. Body version 5
// and face version 1 are the older layouts written by Unreal 5.6.
import {Reader,readBodyState,readFaceState,stateType,bodyMagic,vertices,bones} from '../state/binary.js'

const check=(ok,label)=>{if(!ok)throw Error('Unsupported or damaged Creator state · '+label)}
const version=a=>new DataView(a.buffer,a.byteOffset,a.byteLength).getUint32(4,true)

// Vertices and joints in this layout are already final, in centimetres.
function readBody5(data){
  const r=new Reader(data)
  check(r.u()===bodyMagic&&r.u()===5,'body header')
  const model=r.string()
  const rows=r.u(),columns=r.u()
  check(rows>0&&rows<=2048&&columns===1,'body controls')
  const gui=r.vec(rows,499)
  const count=r.u()
  check(r.u()===0&&count<=128,'targets')
  const targets=[],names=new Set()
  for(let i=0;i<count;i++){
    const name=r.string(),value=r.f()
    check(/^[\w /()'-]{1,96}$/.test(name)&&!names.has(name),'measurement name')
    names.add(name);targets.push([name,value])
  }
  const v=r.matrix(3,vertices,true),j=r.matrix(3,bones,true)
  const positions=r.matrix(3,vertices),joints=r.matrix(3,bones)
  const translation=r.matrix(3,1),scale=r.f(10),floor=r.flag(),type=r.byte()
  check(scale>=0&&type<=18,'body attributes')
  r.done()
  return {version:5,model,gui,targets,v,j,positions,joints,translation,scale,floor,type}
}

// Version 1 has the layout of version 2. Only the number differs.
function readFace1(data){
  const copy=new Uint8Array(data)
  new DataView(copy.buffer).setUint32(4,2,true)
  return {...readFaceState(copy),version:1}
}

export function readState(kind,data){
  check(stateType(data)===kind,kind+' header')
  const n=version(data)
  if(kind==='body'){
    if(n===5)return readBody5(data)
    check(n===14||n===15,'body state version '+n+' is not supported')
    return readBodyState(data)
  }
  if(n===1)return readFace1(data)
  check(n===2||n===3,'face state version '+n+' is not supported')
  return readFaceState(data)
}
