import {web} from '../platform/host.js'
import {characterBytes} from './browser.js'
import {readLibraryObject} from '../platform/library-cache.js'
import {decodeComponent,readArray} from './arrays.js'
import {componentRoute,studentFiles} from './components.js'

import {session,workerNetwork} from './session.js'
import {motionNetwork} from './isolated.js'
import {scanLocations,scanSurface} from './scan-locations.js'
import {scanProgram} from './scan-program.js'
const isolated=web||import.meta.env?.MODE==='petite'
export const direct=isolated||import.meta.env?.MODE==='character'
const files=import.meta.env?.HUMANOIT_STUDENT?studentFiles:{body:'body.v8',face:'face.v8',fitting:'fitting.v8',skinning:'skinning.f32',pose:'pose.f32'}

async function get(name,signal){
  if(web)return characterBytes(name,signal)
  const response=await fetch(componentRoute+name,{mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'error',signal})
  if(!response.ok)throw Error('Local character component unavailable · '+name)
  return new Uint8Array(await response.arrayBuffer())
}
export const nativeTiles=import.meta.env?.HUMANOIT_NATIVE_TILES===true
export async function nativeFootMap(){
  const {gunzipSync}=await import('fflate')
  const bytes=isolated&&!web?new Uint8Array(await readLibraryObject(import.meta.env.HUMANOIT_FOOT_MAP,'Footsie 2')):await get('foot.gz')
  const data=gunzipSync(bytes)
  if(data.length!==4*2048**2)throw Error('Invalid transferred foot map')
  return data.buffer
}
export async function nativeMask(id){
  if(!/^[A-Za-z]+$/.test(id))throw Error('Invalid makeup mask name')
  const {gunzipSync}=await import('fflate')
  const bytes=gunzipSync(await get('makeup-'+id+'.gz'))
  const channels=bytes[0],size=2048
  if(![1,2].includes(channels)||bytes.length!==1+size*size*channels)throw Error('Invalid transferred makeup mask')
  return {size,channels,data:bytes.subarray(1)}
}
export async function readComponent(id,signal){
  if(isolated){
    const model=await session(get)
    signal?.throwIfAborted()
    if(!Object.hasOwn(model,id))throw Error('Unknown character component')
    const component=Object.defineProperties({},Object.getOwnPropertyDescriptors(model[id]))
    if(component.patches)component.patches=component.patches.map(p=>{
      const out=Object.defineProperties({},Object.getOwnPropertyDescriptors(p))
      out.origin=p.origin.slice()
      return out
    })
    return component
  }
  const [parameters,support,surface,layout]=await Promise.all([
    get(files[id],signal),get(id+'.hcs',signal),id==='body'?get('surface.bin',signal):null,
    id==='body'?get('layout.bin',signal):null
  ])
  const data=decodeComponent(id,parameters,support)
  if(surface){
    // A closed genus-zero quad surface has V-2 faces.
    const n=data.vertexCount-2
    const rows=(surface.byteLength-n*17)/12
    if(!Number.isSafeInteger(rows)||(rows!==0&&rows<data.vertexCount)||data.quads||data.diagonal||data.baseIndex||data.uv)
      throw Error('Invalid generated body surface')
    data.layoutBytes=layout
    data.quads=readArray(surface,['u4',0,n*4])
    if(rows){
      data.baseIndex=readArray(surface,['u4',n*16,rows])
      data.uv=readArray(surface,['f4',n*16+rows*4,rows*2])
    }else{
      data.baseIndex=Uint32Array.from({length:data.vertexCount},(_,i)=>i)
      data.nativeOnly=true
    }
    data.diagonal=readArray(surface,['u1',n*16+rows*12,n])
  }
  return data
}

// A worker must register its message handler before its first event is
// delivered. Read the small pose tables synchronously there, like workerTables.
export function workerPose(){
  if(isolated){
    const {spec,calibration,bytes}=workerNetwork()
    return motionNetwork('pose',spec,calibration,bytes)
  }
  function read(name){
    const req=new XMLHttpRequest()
    req.open('GET',componentRoute+name,false)
    req.responseType='arraybuffer'
    req.send()
    if(req.status!==200)throw Error('Local pose table unavailable')
    return new Uint8Array(req.response)
  }
  return decodeComponent('pose',read(files.pose),read('pose.hcs'))
}

// Workers need the bind and the chart to place landmarks. Keep the
// other networks in the editor and reuse one survey per worker.
let workerScan
async function scanFromBind(){
  const spec=JSON.parse(new TextDecoder().decode(await get('model.json')))
  const scan=scanProgram(spec.scan)
  if(!scan?.locations)return scan
  const [calibration,layout]=await Promise.all([get('calibration.bin'),get('layout.bin')])
  return scanLocations(scan,scanSurface(spec,calibration,layout))
}
export async function readScanProfile(){
  const scan=typeof window==='undefined'
    ?await (workerScan??=scanFromBind().catch(error=>{workerScan=undefined;throw error}))
    :(await session(get)).scan
  if(!scan?.customKeypoints?.length||!scan.customFaceCurves?.length||!scan.pipelines)
    throw Error('Missing scan calibration in this character profile.')
  return scan
}
