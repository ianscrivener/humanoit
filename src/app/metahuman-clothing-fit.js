// Poses the character and runs the fit of a garment in a Worker.
const poseNames=['t','reach','squat']
const steps={fit:'Fitting the garment…',mask:'Hiding covered skin…'}
const failed='not enough memory. Close other projects and try again.'

const runtime={
  createWorker:()=>new Worker(new URL('../metahuman/clothing-fit-worker.js',import.meta.url),
    {type:'module',name:'MetaHuman clothing'}),
  // Loading these modules loads the body's tables, which the page has by then.
  createPoser:async data=>(await import('../posing/index.js')).createPoser(data),
  headVertices:async()=>(await import('../head/archive.js')).HEAD
}

// Copies with their own buffers: a view would clone its whole archive, and the
// poser uses its buffers again. transfer collects what the copies own.
function copy(value,transfer){
  if(ArrayBuffer.isView(value)){
    const out=value.slice()
    transfer.push(out.buffer)
    return out
  }
  if(Array.isArray(value))return value.map(x=>copy(x,transfer))
  if(value&&typeof value==='object')
    return Object.fromEntries(Object.entries(value).map(([k,x])=>[k,copy(x,transfer)]))
  return value
}

// clothing: what readCharacterClothing gives for one item. body and model: the
// editor's character and its drawn frame. template: the layout of the body in
// which the map of the author is drawn. check throws once the project or the
// body is no longer the same. Resolves with {positions,skin,mask,category}.
export async function fitClothingInWorker(clothing,{body,model,settings={},signal=new AbortController().signal,
  onProgress,check,template,deps}={}){
  const tools={...runtime,...deps}
  const verify=()=>{
    signal.throwIfAborted()
    check?.()
  }
  // A macrotask between the long pieces, so that the page draws and takes a click.
  const breathe=async()=>{
    await new Promise(resolve=>setTimeout(resolve))
    verify()
  }
  signal.throwIfAborted()
  const headVertices=await tools.headVertices()
  onProgress?.('Posing the character…')
  await breathe()
  // A fresh poser: the editor's own buffers and pose stay as they are.
  const rig=await tools.createPoser({...body,...model.skin,poseSkin:null})
  await breathe()
  const transfer=[]
  const frame=(name,{positions,joints,rotations,skinMatrices=null,posed})=>copy({name,positions,joints,rotations,
    skinMatrices,...!skinMatrices&&posed&&{posed:{rotations:posed.rotations,skinMatrices:posed.skinMatrices}}},transfer)
  const poses=[frame('current',model)]
  const options={correctives:settings.correctives,detail:settings.custom?settings.detail:null}
  for(const name of poseNames){
    poses.push(frame(name,rig(model.rest,name,options)))
    await breathe()
  }
  const {garment,skeleton,bodyMask}=clothing
  const {offsets,jointIds,weights}=model.skin
  const layout=template&&{count:template.count,uv:template.uv,vertex:template.vertex,tex:template.tex,faces:template.faces}
  const message={clothing:copy({garment,skeleton},transfer),headVertices,poses,
    model:copy({jointNames:body.jointNames,triangles:body.triangles,restPositions:model.restPositions,
      restJoints:model.restJoints,restRotations:model.restRotations,skin:{offsets,jointIds,weights}},transfer),
    ...copy({authorMask:bodyMask??null,template:layout??null},transfer)}

  return new Promise((resolve,reject)=>{
    const worker=tools.createWorker()
    const end=(settle,value)=>{
      signal.removeEventListener('abort',abort)
      worker.terminate()
      settle(value)
    }
    const abort=()=>end(reject,signal.reason)
    signal.addEventListener('abort',abort)
    worker.onmessage=({data})=>{
      try{verify()}catch(e){return end(reject,e)}
      if(data.progress!==undefined)onProgress?.(steps[data.progress])
      else if(data.error!==undefined)end(reject,Error(data.error))
      else end(resolve,data.result)
    }
    worker.onerror=worker.onmessageerror=event=>{
      event?.preventDefault?.()
      end(reject,Error(failed))
    }
    try{worker.postMessage(message,transfer)}catch(e){end(reject,e)}
  })
}
