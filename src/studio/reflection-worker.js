import * as T from 'three'
import {environmentTexture} from './environment-texture.js'
import {validReflection} from './reflection-texture.js'
import {cachedReflection,cacheReflection} from './reflection-cache.js'

let renderer,generator,job,converterReady=false
const progress=(id,phase)=>postMessage({type:'progress',id,phase})
const finish=(id,entry,timings,cache)=>postMessage({type:'done',id,entry,timings,cache},[entry.data.buffer])
function init(){
  if(renderer)return
  if(typeof OffscreenCanvas==='undefined')throw Error('This browser does not support background WebGL rendering.')
  const canvas=new OffscreenCanvas(1,1)
  renderer=new T.WebGLRenderer({canvas,antialias:false,alpha:false,powerPreference:'high-performance'})
  if(!renderer.extensions.has('EXT_color_buffer_float'))throw Error('The reflection worker requires floating-point render targets.')
  generator=new T.PMREMGenerator(renderer)
}
function readAtlas(target){
  const gl=renderer.getContext(),width=target.width,height=target.height
  renderer.setRenderTarget(target)
  try{
    if(gl.isContextLost())throw Error('Reflection worker graphics context lost.')
    // RGBA16F readback type is driver-specific. FLOAT is also legal on
    // float-renderable buffers; convert on the worker if necessary.
    const type=gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE)
    const format=gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT)
    let data=new Uint16Array(width*height*4)
    if(type===gl.HALF_FLOAT&&format===gl.RGBA){
      gl.readPixels(0,0,width,height,gl.RGBA,gl.HALF_FLOAT,data)
      if(gl.getError()!==gl.NO_ERROR)throw Error('Half-float reflection readback failed.')
    }else{
      const floats=new Float32Array(data.length)
      gl.readPixels(0,0,width,height,gl.RGBA,gl.FLOAT,floats)
      if(gl.getError()!==gl.NO_ERROR)throw Error('Float reflection readback failed.')
      for(let i=0;i<floats.length;i++)data[i]=T.DataUtils.toHalfFloat(floats[i])
    }
    if(gl.isContextLost())throw Error('Reflection worker graphics context lost.')
    return {width,height,data}
  }finally{renderer.setRenderTarget(null)}
}
self.onmessage=async({data:message})=>{
  const {id}=message
  try{
    if(message.type==='start'){
      job=message
      const start=performance.now()
      progress(id,'Checking reflection cache')
      const entry=await cachedReflection(message.key)
      if(validReflection(entry,message.width)){
        finish(id,entry,{cacheLookupMs:performance.now()-start},'disk');job=null
      }else{
        job.cacheLookupMs=performance.now()-start
        postMessage({type:'source',id})
      }
      return
    }
    if(message.type!=='source'||job?.id!==id)return
    const {key,width,cacheLookupMs}=job
    const timings={cacheLookupMs}
    let original,source,target
    try{
      progress(id,'Preparing lighting source')
      let start=performance.now()
      original=new T.DataTexture(message.pixels,message.width,message.height,T.RGBAFormat,message.textureType)
      original.colorSpace=message.colorSpace;original.flipY=message.flipY
      original.mapping=T.EquirectangularReflectionMapping
      original.minFilter=original.magFilter=T.LinearFilter;original.needsUpdate=true
      source=environmentTexture(original,width)
      if(source.image.width<64){
        const image=source.image,expanded=new image.data.constructor(64*32*4)
        for(let y=0;y<32;y++)for(let x=0;x<64;x++){
          const offset=4*(Math.floor(y*image.height/32)*image.width+Math.floor(x*image.width/64))
          expanded.set(image.data.subarray(offset,offset+4),4*(y*64+x))
        }
        source=new T.DataTexture(expanded,64,32,T.RGBAFormat,original.type)
        source.colorSpace=original.colorSpace;source.flipY=original.flipY
        source.mapping=T.EquirectangularReflectionMapping
        source.minFilter=source.magFilter=T.LinearFilter;source.needsUpdate=true
      }
      timings.downsampleMs=performance.now()-start
      progress(id,'Generating reflection maps')
      start=performance.now();init();if(!converterReady){generator.compileEquirectangularShader();converterReady=true}
      timings.rendererAndConverterMs=performance.now()-start
      start=performance.now();target=generator.fromEquirectangular(source)
      timings.filterSubmissionMs=performance.now()-start
      progress(id,'Reading reflection maps')
      start=performance.now();const entry=readAtlas(target)
      timings.readbackMs=performance.now()-start
      if(!validReflection(entry,width))throw Error('Unexpected Three.js reflection atlas dimensions.')
      // Release large GPU resources before serving the viewport. Keep the
      // renderer and its converter/program cache alive, not the PMREM scratch.
      target.dispose();target=null
      if(width>2048){generator.dispose();generator=new T.PMREMGenerator(renderer);converterReady=false}
      source.dispose();if(source!==original)original.dispose();source=original=null
      progress(id,'Caching reflection maps')
      start=performance.now();await cacheReflection(key,entry)
      timings.cacheWriteMs=performance.now()-start
      finish(id,entry,timings,'generated')
    }finally{
      target?.dispose();source?.dispose();if(original!==source)original?.dispose()
      job=null
    }
  }catch(error){job=null;postMessage({type:'error',id,error:error?.message??String(error)})}
}
