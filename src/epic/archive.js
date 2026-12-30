import {triangulate,applyLayout} from '../character/surface.js'
import {fittedMesh} from '../character/fitted-mesh.js'
import {direct,readComponent} from '../character/direct.js'
import {nailBeds} from './digits.js'
import {readRuntime} from './package-reader.js'
import {applySkin4,topology} from '../math/mesh.js'

async function decompress(buf) {
  if(globalThis.DecompressionStream){
    const stream=new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).arrayBuffer()
  }
  const {gunzipSync}=await import('fflate')
  return gunzipSync(buf).buffer
}
export async function readEpic({bytes,onProgress=()=>{},root,signal}={}) {
  if(direct)return configure(await readComponent('body',signal),onProgress)
  return configure(await readArchive(bytes,onProgress,root,signal),onProgress)
}
async function readArchive(bytes,onProgress,root,signal){
  const compressed=bytes||await readRuntime('epic/form-v1.bin',{root,signal,onProgress:p=>onProgress(.72*p)})
  onProgress(.74)
  const buffer=await decompress(compressed),view=new DataView(buffer)
  if(view.getUint32(0)!==0x46524d41) throw new Error('Invalid body archive')
  onProgress(.87)
  const length=view.getUint32(4,true),start=8+((length+3)&~3)
  const data=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,8,length)))
  if(data.version!==1)throw new Error('Unsupported archive revision')
  const types={f4:Float32Array,u4:Uint32Array,i2:Int16Array,u2:Uint16Array,u1:Uint8Array}
  for(const [key,[type,offset,count]] of Object.entries(data.arrays)){
    data[key]=new types[type](buffer,start+offset,count)
  }
  return data
}
function configure(data,onProgress){
  const {quads,base,baseIndex,regionNames,vertexCount}=data
  if(data.surfaceFlow===2){
    Object.assign(data,data.fittedMesh??fittedMesh(data))
  }else{
    const indices=triangulate(quads,data.diagonal)
    data.indices=indices
    data.triangles=Uint32Array.from(indices,i=>baseIndex[i])
    if(data.layoutBytes)applyLayout(data,data.layoutBytes)
  }
  delete data.layoutBytes
  data.nailBeds=nailBeds
  data.anchor=Float32Array.from(base,x=>x*.01)
  data.regions=Object.fromEntries(regionNames.map((name,i)=>[name,Float32Array.from(data.masks.subarray(i*vertexCount,(i+1)*vertexCount),w=>w/255)]))
  data.topology=topology(vertexCount,data.triangles)
  Object.assign(data,applySkin4(data))
  onProgress(.95)
  return data
}
