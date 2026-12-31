// Read only the fabric's physical properties from the selected .zfab file.
import {buttonRegion} from './pattern-buttons.js'
import {unzipSync} from 'fflate'

const decoder=new TextDecoder('utf-8',{fatal:true})
const view=bytes=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
const check=condition=>{if(!condition)throw Error('Invalid or unsupported .zfab fabric.')}
const number=n=>Number.isFinite(n)&&Math.abs(n)<=1e9
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v))
const curves=['listNonlinearSuK','listNonlinearSvK','listNonlinearHK','listNonlinearLeftShearK']
const required=['fSuK','fSvK','fHK','fBuK','fBvK','fDensity','fThickness','fFriction']

export function extractRecord(bytes,suffix){
  // The ZIP has a variable-length preview prefix. Read the directory offset
  // from the end record rather than matching PK inside a preview image.
  check(bytes.byteLength>=22&&bytes.byteLength<=32e6)
  const data=view(bytes)
  let end=bytes.byteLength-22
  const lower=Math.max(0,end-65535)
  while(end>=lower&&(data.getUint32(end,true)!==0x06054b50||end+22+data.getUint16(end+20,true)!==bytes.length))end--
  check(end>=lower&&data.getUint16(end+10,true)<=1024)
  const start=end-data.getUint32(end+12,true)-data.getUint32(end+16,true)
  check(start>=0&&data.getUint32(start,true)===0x04034b50)
  let name
  const records=unzipSync(bytes.subarray(start),{filter(entry){
    if(!entry.name.toLowerCase().endsWith(suffix))return false
    check(!name&&entry.originalSize>0&&entry.originalSize<=(suffix==='.blo'?16e6:2e6))
    name=entry.name
    return true
  }})
  check(name&&Object.hasOwn(records,name))
  return records[name]
}

// Tagged CLO maps have parallel key-length, type and uint32 value-length
// tables followed by tightly packed key/value pairs, with little-endian data.
export function fields(bytes){
  const n=bytes[0],data=view(bytes),result=new Map()
  let at=1+6*n
  check(at<=bytes.length)
  for(let i=0;i<n;i++){
    const keySize=bytes[1+i],type=bytes[1+n+i],length=data.getUint32(1+2*n+4*i,true)
    check(keySize&&at+keySize+length<=bytes.length)
    const name=decoder.decode(bytes.subarray(at,at+keySize))
    at+=keySize
    check(!result.has(name))
    const value=bytes.subarray(at,at+length)
    if(type===6&&length===4)result.set(name,data.getFloat32(at,true))
    else if((type===4||type===5)&&length===4)result.set(name,data.getInt32(at,true))
    else if(type===1&&length===1)result.set(name,Boolean(bytes[at]))
    else result.set(name,value)
    at+=length
  }
  check(at===bytes.length)
  return result
}
export function fieldList(bytes,max=256){
  const data=view(bytes),n=data.getUint32(0,true)
  if(!n){check(bytes.length===4);return []}
  let at=5+4*n
  check(n<=max&&at<bytes.length&&bytes[4]===22)
  const points=[]
  for(let i=0;i<n;i++){
    const end=at+data.getUint32(5+4*i,true)
    check(end<=bytes.length)
    points.push(fields(bytes.subarray(at,end)))
    at=end
  }
  check(at===bytes.length)
  return points
}

// Keep the original numerical mapPhysical values apart from the editable
// preview sliders. Loading a saved project never needs the input file again.
export function normalizeZfab(input){
  const values={}
  check(typeof input?.name==='string'&&input.values&&typeof input.values==='object')
  for(const [key,value] of Object.entries(input.values)){
    if(curves.includes(key)){
      check(Array.isArray(value)&&value.length<=256&&value.every((point,i)=>
        Array.isArray(point)&&point.length===2&&point.every(number)&&point[0]>0&&point[1]>=0&&
        (!i||Math.fround(point[0])>Math.fround(value[i-1][0]))))
      values[key]=value.map(([x,y])=>[x,y])
    }else if(/^(?:f|b|en)[A-Za-z0-9_]{1,63}$/.test(key)){
      check(number(value)||typeof value==='boolean')
      values[key]=value
    }
  }
  check(Object.keys(values).length<=128&&required.every(key=>number(values[key])&&values[key]>=0))
  return {name:input.name.trim().slice(0,96)||'Imported fabric',values}
}
export function physicalRecord(file){
  const raw=fields(file.get('mapPhysical')),values={}
  const name=decoder.decode(file.get('qsFabricNameUTF8')??raw.get('qsPhysicalPropertyNameUTF8'))
  for(const [key,value] of raw){
    if(typeof value==='number'||typeof value==='boolean')values[key]=value
    if(curves.includes(key))values[key]=fieldList(value).map(s=>[s.get('fLengthRatio'),s.get('fStiffnessRatio')])
  }
  return normalizeZfab({name,values})
}
export function readZfab(input){
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input)
  try{
    return physicalRecord(fields(extractRecord(bytes,'.fab')))
  }catch{
    throw Error('Cannot read the physical properties. Choose a supported .zfab fabric.')
  }
}

// Map stiffness logarithmically around each slider's neutral value.
// Convert density from g/mm² to g/m². Fabric thickness and collision
// clearance are independent. Preserve separation, damping and self-collision.
export function physicalPreview({values:v}){
  const stiffness=(k,base,neutral,scale=1000)=>clamp(Math.round(neutral+100*Math.log(k/base)/Math.log(scale)),0,100)
  return {
    weight:clamp(Math.round(v.fDensity*1e6),10,1200),
    weft:stiffness(v.fSuK,100000,75),warp:stiffness(v.fSvK,100000,85),
    shear:stiffness(v.fHK,10000,35),bend:stiffness((v.fBuK+v.fBvK)/2,2000,25,1e5),
    friction:clamp(Math.round(v.fFriction*100),0,100)
  }
}
export function applyZfab(item,key,bytes){
  if(!item.pattern||!Object.hasOwn(item.regions,key))throw Error('Select a pattern or panel to load a fabric.')
  const source=readZfab(bytes)
  const preview=physicalPreview(source)
  for(const [id,region] of Object.entries(item.regions)){
    if(key==='whole'?id===buttonRegion&&item.pattern.buttons?.length:id!==key)continue
    region.zfab=structuredClone(source)
    Object.assign(region.physical,preview)
  }
  return item.regions[key]
}
