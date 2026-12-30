import {OrthographicCamera} from 'three'

const tag='Humanoit.Radiometry.1',names=['front','left']
const channels={photo:4,render:4,bare:4,confidence:1,exclude:1}
const bytes=value=>new TextEncoder().encode(JSON.stringify(value))
const hex=buf=>Array.from(new Uint8Array(buf),n=>n.toString(16).padStart(2,'0')).join('')
async function hash(value){
  const buffer=value instanceof Blob?await value.arrayBuffer():value
  return hex(await crypto.subtle.digest('SHA-256',buffer))
}

// Companion hashes every imported attachment. Preserve all input fields
// except the single texture slot and its enable, strength and detail flags.
export function normalInvariant({s}){
  const look={...s.look},files={...s.attachments}
  for(const k of ['textureOverrides','mapFaceDetail','mapFaceStrength','mapFaceScatter'])delete look[k]
  if(!look.textureDirectX)delete look.textureDirectX
  delete files.mapFaceNormal
  return hash(bytes([s.head,look,s.detail,files]))
}

export async function hashes(ctx,frame,front,side){
  const {s,body}=ctx
  const [geometry,look,a,b]=await Promise.all([
    hash(new Blob([body.triangles,frame.positions,frame.normals,frame.joints])),
    hash(bytes([s.head,s.look,s.detail,s.attachments])),hash(front),hash(side)
  ])
  return {geometry,look,front:a,left:b}
}

// Keep the untouched wizard projection and the study projection independent.
// A replay checks both, including the registered camera in the pixel packet.
export function cameraMatrices(camera){
  camera.updateMatrixWorld()
  return {matrixWorld:camera.matrixWorld.toArray(),projectionMatrix:camera.projectionMatrix.toArray()}
}

function describe({width,height,camera}){
  if(!camera.isOrthographicCamera||camera.zoom!==1||camera.view?.enabled)
    throw Error('Calibrated cameras must store their framing in the orthographic frustum')
  return {width,height,position:camera.position.toArray(),rotation:camera.quaternion.toArray(),
    frustum:[camera.left,camera.right,camera.top,camera.bottom,camera.near,camera.far]}
}
function restore({width,height,position,rotation,frustum}){
  const valid=(array,n)=>Array.isArray(array)&&array.length===n&&array.every(Number.isFinite)
  if(![width,height].every(n=>Number.isInteger(n)&&n>=32&&n<=2048)||
    !valid(position,3)||!valid(rotation,4)||!valid(frustum,6)||
    !(frustum[0]<frustum[1]&&frustum[2]>frustum[3]&&frustum[4]>0&&frustum[4]<frustum[5])||
    Math.abs(Math.hypot(...rotation)-1)>1e-5)throw Error('Invalid lab camera or frame size')
  const camera=new OrthographicCamera(...frustum)
  camera.position.fromArray(position)
  camera.quaternion.fromArray(rotation)
  camera.updateMatrixWorld()
  return {width,height,camera}
}

// A bounded binary file avoids squeezing dozens of megabytes through JSON.
// Check the header, cameras and pixel payload together before exposing it.
export async function savePacket(packet){
  const header=bytes({tag,report:packet.report,cameras:names.map(k=>describe(packet[k]))})
  const length=new Uint8Array(4)
  new DataView(length.buffer).setUint32(0,header.length,true)
  const body=new Blob([length,header,...names.flatMap(k=>Object.keys(channels).map(c=>packet[k][c]))])
  return new Blob([await hash(body),body],{type:'application/octet-stream'})
}
export async function loadPacket(blob){
  if(!(blob instanceof Blob)||blob.size<128||blob.size>128*1024*1024)throw Error('Invalid render lab packet size')
  const body=blob.slice(64)
  if(await blob.slice(0,64).text()!==await hash(body))throw Error('Damaged render lab packet')
  const data=await body.arrayBuffer()
  const length=new DataView(data).getUint32(0,true)
  if(length>1024*1024||length+4>=data.byteLength)throw Error('Invalid lab header length')
  const {tag:version,report,cameras}=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,length)))
  if(version!==tag||!report?.hashes||!Array.isArray(cameras)||cameras.length!==2)throw Error('Unsupported render lab packet')
  let index=4+length
  const result={report}
  for(const [k,name] of names.entries()){
    const view=result[name]=restore(cameras[k])
    for(const [field,count] of Object.entries(channels)){
      const n=view.width*view.height*count,ArrayType=count===4?Uint8ClampedArray:Uint8Array
      if(index+n>data.byteLength)throw Error('Incomplete lab pixels')
      view[field]=new ArrayType(data,index,n)
      index+=n
    }
  }
  if(index!==data.byteLength)throw Error('Unexpected lab data')
  return result
}
