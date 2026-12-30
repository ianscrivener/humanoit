import {layout} from '../conform/topology.js'
import {nativeTemplates} from './components.js'
import {converted} from './compatibility.js'
import {faceChromaSlot,validateFaceChromaPNG} from '../skin/face-chroma.js'
import {bitmap,paintSlots} from '../studio/overrides.js'
import {paintChart} from './paint-transfer.js'
import {transferPlan} from './texture-transfer.js'

export function paintTransferPlan(body,template,tile,size){
  // Only untagged paint predates the native tiles. Both fitted revisions
  // keep the subdivision UV rows, even when a different edge joins them.
  // Pair source and destination in that shared frame, including normals.
  const {base,headEnd,uv}=body
  const {triangles,indices}=body.chartSource??body
  const start=tile?headEnd:0,end=tile?triangles.length:headEnd
  const source=paintChart(template,triangles,start,end,tile)
  const target={indices:indices.subarray(start,end),uv:Float32Array.from(uv,(x,i)=>i%2?x:2*x-tile)}
  return transferPlan(source,target,size,4,null,{positions:base,triangles:triangles.subarray(start,end)})
}

// Keep original assets and project files intact. Publish new attachment
// references together only when every image has been saved successfully.
export async function migrateTextureMaps(body,state,read,save){
  const pending=paintSlots.filter(k=>state.attachments[k]&&!state.attachments[k].chart)
  if(!pending.length)return
  // Old paint is indexed by its original chart. Current OBJ templates
  // already use the destination tiles and may split quads along UV seams.
  const template=nativeTemplates?await converted('layout-combined'):await layout('combined')
  const updates={}
  for(const tile of [0,1]){
    let plan,previous
    for(const slot of pending){
      if(Number(slot.startsWith('mapBody'))!==tile)continue
      const file=state.attachments[slot]
      const bytes=await read(file.id),chroma=slot===faceChromaSlot
      if(chroma)validateFaceChromaPNG(bytes)
      const image=await bitmap(bytes)
      const {width,height}=image
      const size=Math.max(512,Math.min(4096,Math.max(width,height)))
      const canvas=document.createElement('canvas')
      canvas.width=width;canvas.height=height
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      try{ctx.drawImage(image,0,0)}finally{image.close()}
      const {data}=ctx.getImageData(0,0,width,height)
      if(chroma){
        if(width!==file.width||height!==file.height)throw Error('The face chroma PNG does not match its saved dimensions.')
        for(let i=3;i<data.length;i+=4)if(data[i]!==255)throw Error('Face chroma must be opaque.')
      }
      if(previous!==size){
        plan=paintTransferPlan(body,template,tile,size)
        previous=size
      }
      const collar=slot.startsWith('mapChest')
      const out=plan({data,size:width,height,channels:4,collar,chroma,
        normal:slot.endsWith('Normal'),directX:state.look.textureDirectX})
      canvas.width=canvas.height=size
      ctx.putImageData(new ImageData(new Uint8ClampedArray(out.data.buffer),size,size),0,0)
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
      canvas.width=canvas.height=1
      if(!blob||blob.size>40e6)throw Error('Cannot save converted texture '+slot)
      const name=(file.name||slot).replace(/\.[^.]*$/,'')+'.png'
      updates[slot]=await save(new Uint8Array(await blob.arrayBuffer()),name,{width:size,height:size,chart:'petite-v1',collar})
    }
  }
  Object.assign(state.attachments,updates)
}
