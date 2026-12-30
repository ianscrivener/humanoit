import {predict} from '../character/student.js'
import {balanceSkinRow} from '../character/skin-balance.js'
import {direct,readComponent} from '../character/direct.js'
import {readRuntime} from '../epic/package-reader.js'
// Shape-dependent skinning weights for the full 54,412-vertex body. Load the
// extra coefficient table once and share it between independent pose instances.
import {gunzipSync} from 'fflate'

export async function loadPoseSkin({bytes,onProgress=()=>{},signal}={}){
  onProgress(0)
  if(direct){
    const data=await readComponent('skinning',signal)
    onProgress(1)
    return data
  }
  const raw=bytes?new Uint8Array(bytes.buffer??bytes,bytes.byteOffset??0,bytes.byteLength):
    await readRuntime('posing/skin-v1.bin',{signal})
  onProgress(.72)
  const buffer=globalThis.DecompressionStream
    ?await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    :gunzipSync(raw).buffer
  const [id,vertices,bones,entries]=new Uint32Array(buffer,0,4)
  if(id!==0x314e4b53||vertices!==54412||bones!==342||entries!==243038||
     16+4*(vertices+1)+66*entries!==buffer.byteLength)throw Error('Invalid skin model')
  const offsets=new Uint32Array(buffer,16,vertices+1)
  const jointIds=new Uint16Array(buffer,16+offsets.byteLength,entries)
  const coefficients=new Float32Array(buffer,16+offsets.byteLength+jointIds.byteLength,16*entries)
  onProgress(1)
  return {offsets,jointIds,coefficients}
}

export function skinForShape(data){
  const fallback={offsets:data.offsets,jointIds:data.jointIds,weights:data.weights}
  const cache=new Float32Array(15).fill(NaN),neutral=new Float32Array(15)
  let previous=null,offsets,ids,weights,result,prediction,controls
  return function update(globals,active=true){
    const table=data.poseSkin
    if(!table||!active)return fallback
    globals=globals??neutral
    if(globals.length!==15)throw new RangeError('Expected 15 global body coordinates')
    let changed=previous!==table
    for(let k=0;k<15&&!changed;k++)changed=cache[k]!==globals[k]
    if(!changed)return result
    previous=table
    cache.set(globals)
    const {offsets:starts,jointIds,coefficients,predictor}=table
    if(predictor){
      prediction??=new Float64Array(jointIds.length)
      controls??=new Float64Array(16)
      controls[0]=1
      controls.set(globals,1)
      predict(predictor,controls,prediction)
    }
    offsets??=new Uint32Array(starts.length)
    ids??=new Uint16Array(jointIds.length)
    weights??=new Float32Array(jointIds.length)
    let end=0
    for(let i=0;i<starts.length-1;i++){
      const first=end
      // LOD 0 uses at most 12 influences. Keep the strongest in descending
      // order so exporters can cheaply retain and normalize the first four.
      for(let j=starts[i];j<starts[i+1];j++){
        const q=j*16
        let w=predictor?prediction[j]:coefficients[q]
        if(!predictor)for(let k=0;k<15;k++)w+=coefficients[q+1+k]*globals[k]
        if(w<.005)continue
        if(end-first===12&&w<=weights[end-1])continue
        if(end-first<12)end++
        let h=end-1
        while(h>first&&weights[h-1]<w){
          ids[h]=ids[h-1];weights[h]=weights[h-1];h--
        }
        ids[h]=jointIds[j];weights[h]=w
      }
      if(end===first){
        const k=data.offsets[i]
        ids[end]=data.jointIds[k];weights[end++]=1
      }
      let sum=0
      for(let k=first;k<end;k++)sum+=weights[k]
      for(let k=first;k<end;k++)weights[k]/=sum
      if(data.skinBalance)balanceSkinRow(data.originMesh,data.originJoints,i,ids,weights,first,end)
      offsets[i+1]=end
    }
    result={offsets,jointIds:ids.subarray(0,end),weights:weights.subarray(0,end)}
    return result
  }
}
