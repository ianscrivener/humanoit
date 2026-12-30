import {migrateFaceParts} from '../head/eye-migration.js'
import {fingerprint} from './source.js'
import {faceSettings} from '../head/catalog.js'

// Store the neutral in rig space. Patch edits and expressions stay in the
// project and can change independently of this immutable attachment.
const parts={joints:870,head:24049,teeth:4246,eyeLeft:770,eyeRight:770}
const size=3*Object.values(parts).reduce((a,b)=>a+b)
const header=Uint8Array.of(72,70,73,84,1,0,0,0) // HFIT v1
const valid=x=>Number.isFinite(x)&&Math.abs(x)<1e4

export function writeScanFace(snapshot,generated=false,eyes=false){
  const bytes=new Uint8Array(header.length+size*4)
  bytes.set(header)
  if(eyes&&!generated)throw Error('Missing dental template')
  bytes[4]=eyes?3:generated?2:1 // v2 includes generated dental supports, v3 also has fitted eyes.
  const out=new Float32Array(bytes.buffer,header.length)
  let offset=0
  for(const [key,count] of Object.entries(parts)){
    const data=snapshot[key]
    if(data?.length!==count*3||!data.every(valid))throw Error('Invalid fitted '+key)
    out.set(data,offset)
    offset+=data.length
  }
  return bytes
}
export async function importScanFace(b,input,metadata={}){
  const bytes=new Uint8Array(input)
  const version=bytes[4]
  if(bytes.length!==header.length+size*4||!header.every((x,i)=>bytes[i]===x||i===4)||
     ![1,2,3].includes(version)||version>=2&&!b.head.migrateDental||version>=3&&!b.head.migrateEye)
    throw Error('Invalid fitted face attachment')
  const data=new Float32Array(bytes.buffer,header.length)
  if(!data.every(valid))throw Error('Invalid fitted coordinates')
  const digest=await fingerprint(bytes)
  if(metadata.id&&metadata.id!==digest)throw Error('Face file digest mismatch.')
  const snapshot={}
  let start=0
  for(const [key,count] of Object.entries(parts)){
    snapshot[key]=data.subarray(start,start+count*3)
    start+=count*3
  }
  const fit=await migrateFaceParts(b.head,snapshot,version)
  const id=b.head.registerNeutral('dna:'+digest,fit)
  return {id,head:faceSettings(id),name:metadata.name}
}
