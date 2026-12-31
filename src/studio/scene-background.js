import {sceneTrace,sceneSpan,sceneAction,traceSpan,traceNote} from './scene-timing.js'
import {groundedProjection,panoramaOrientation} from './ground-projection.js'
import {checkedBackgroundAsset,environmentIntensityScale,lightingResolution} from './background-settings.js'
import {decodeBackground,coverTransform} from './background-texture.js'
import {reflectionWorker} from './reflection-map.js'
import {reflectionKey} from './reflection-texture.js'
import {reflectionCacheUsage,clearReflectionCache} from './reflection-cache.js'

const backgroundBudget=512*1024*1024,lightingBudget=384*1024*1024
// Separate bounded caches for the backdrop and finished CubeUV atlases.
// No equirectangular source is ever installed as scene.environment.
export function sceneBackground(scene,renderer,{decode=decodeBackground,reflections=reflectionWorker(),onStatus=()=>{},onReady=()=>{},enabled=()=>true,
  reflectionStorage={usage:reflectionCacheUsage,clear:clearReflectionCache}}={}){
  const cache=new Map(),lights=new Map(),cacheListeners=new Set()
  let retained=null,clearing=false
  let active=null,activeLight=null,desired=null,disposed=false,grounded=null,pending=null,failed=null,settings=null
  const touch=(map,key,item)=>{map.delete(key);map.set(key,item)}
  function removeLight(key){const item=lights.get(key);if(item){lights.delete(key);item.texture.dispose()}}
  function removeBackground(id){
    const item=cache.get(id)
    if(!item)return
    cache.delete(id)
    if(![...cache.values()].some(other=>other.texture===item.texture))item.texture.dispose()
  }
  const backgroundBytes=()=>[...new Map([...cache.values()].map(item=>[item.texture,item.bytes])).values()].reduce((a,b)=>a+b,0)
  function trim(protect){
    for(const [id] of cache){
      if(cache.size<=4&&backgroundBytes()<=backgroundBudget)break
      if(id===active||id===protect)continue
      removeBackground(id)
    }
    let bytes=[...lights.values()].reduce((n,item)=>n+item.bytes,0)
    for(const [key,item] of lights){
      if(lights.size<=12&&bytes<=lightingBudget)break
      if(key===activeLight||key===desired?.key)continue
      removeLight(key);bytes-=item.bytes
    }
  }
  function descriptor(entry,requested){
    const sourceWidth=entry.texture.image?.width||entry.width
    const width=Math.min(sourceWidth,lightingResolution(requested))
    return {key:reflectionKey(entry.sourceKey,sourceWidth,width),width,source:entry.texture}
  }
  function disposeRetained(){
    retained?.item.texture.dispose()
    retained=null
  }
  function cacheState(){return {generating:!!pending,clearing,cached:lights.size}}
  function cacheChanged(){for(const listener of cacheListeners)listener(cacheState())}
  function watchReflectionCache(listener){
    cacheListeners.add(listener)
    listener(cacheState())
    return ()=>cacheListeners.delete(listener)
  }
  function cancel(){
    if(pending){pending=null;reflections.cancel();cacheChanged()}
  }
  async function clearReflections(){
    if(disposed)throw Error('The editor is closed.')
    if(clearing||pending)throw Error('Wait for reflection generation to finish before clearing the cache.')
    clearing=true;cacheChanged()
    try{
      // Stop the idle worker too, releasing its GPU scratch resources.
      // No new work may start while the atomic disk clear is outstanding.
      reflections.cancel()
      await reflectionStorage.clear()
      if(disposed)return
      const current=activeLight&&lights.get(activeLight)
      if(current){
        disposeRetained()
        retained={key:activeLight,item:current}
        lights.delete(activeLight)
      }
      // The active atlas is detached from the cache, not disposed while
      // bound to the scene. It is discarded on the next lighting selection.
      for(const key of lights.keys())removeLight(key)
    }finally{
      clearing=false
      if(!disposed){show();cacheChanged();start(desired)}
    }
  }
  function status(){
    if(!desired)return {state:'idle'}
    if(activeLight===desired.key)return {state:'ready',width:desired.width}
    if(failed===desired.key)return {state:'failed',width:desired.width}
    return {state:'pending',width:desired.width,phase:clearing?'Clearing reflection cache':pending?.phase??'Preparing lighting source'}
  }
  function show(){onStatus(status())}
  function applyLight(){
    const cached=desired&&lights.get(desired.key)
    const item=cached??(retained?.key===desired?.key?retained?.item:null)
    activeLight=item?desired.key:null
    if(cached)touch(lights,activeLight,cached)
    scene.environment=item?.texture??null
    scene.environmentIntensity=item?settings.lightingIntensity*environmentIntensityScale*scene.backgroundIntensity:1
    scene.environmentRotation.copy(scene.backgroundRotation)
    if(retained&&retained.item!==item)disposeRetained()
  }
  function start(next){
    if(!next||clearing||activeLight===next.key||pending?.key===next.key||failed===next.key||lights.has(next.key)||!enabled())return
    const token={key:next.key,phase:'Checking reflection cache'}
    pending=token;show();cacheChanged()
    // The first paint of the backdrop uses studio lights; the worker's
    // cache lookup, downsample, filtering and readback are independent.
    Promise.resolve().then(()=>{
      if(disposed||pending!==token)return
      return sceneAction('Generate reflection maps',{width:next.width},async trace=>{
        const result=await traceSpan(trace,'Reflection worker',()=>reflections.generate({...next,onProgress:phase=>{
          if(pending===token){token.phase=phase;show()}
        }}))
        traceNote(trace,'Reflection worker phases',{cache:result.cache,...result.timings})
        if(disposed||pending!==token||desired?.key!==next.key||!enabled()){
          result.texture.dispose();return
        }
        pending=null
        const texture=result.texture
        lights.set(next.key,{texture,bytes:texture.image.data.byteLength})
        applyLight();trim()
        show();cacheChanged()
        // The character and camera retain their current live state. The
        // final draw may still compile environment-aware material variants.
        traceSpan(trace,'Apply completed reflections',()=>onReady())
      })
    }).catch(error=>{
      if(disposed||pending!==token)return
      pending=null;failed=next.key
      console.warn('Humanoit reflection maps:',error.message)
      show();cacheChanged()
    })
  }
  function lost(){
    cancel();desired=null;activeLight=null;failed=null;scene.environment=null;disposeRetained();show();cacheChanged()
  }
  renderer.domElement?.addEventListener?.('webglcontextlost',lost)
  function adoptDecoded(asset,item){
    const meta=checkedBackgroundAsset(asset)
    if(disposed||cache.has(meta.id)||item.width!==meta.width||item.height!==meta.height)return false
    cache.set(meta.id,{...item,meta,sourceKey:meta.id});trim(meta.id)
    return true
  }
  async function prepare(asset,read,{trace=sceneTrace()}={}){
    const meta=checkedBackgroundAsset(asset)
    traceNote(trace,'Backdrop cache',{cache:cache.has(meta.id)?'hit':'miss',width:meta.width,height:meta.height})
    if(cache.has(meta.id)){
      const entry=cache.get(meta.id)
      if(['format','size','width','height'].some(key=>entry.meta[key]!==meta[key]))throw Error('Scene background metadata does not match the cached file.')
      touch(cache,meta.id,entry)
    }else{
      const data=await traceSpan(trace,'Read scene asset',()=>read(meta.id)),raw=data instanceof Uint8Array?data:new Uint8Array(data)
      if(raw.length!==meta.size)throw Error('Scene background file size changed.')
      const item=await traceSpan(trace,'Decode panorama/image',()=>decode(raw,meta.format,renderer.capabilities.maxTextureSize))
      if(disposed||item.width!==meta.width||item.height!==meta.height){
        item.texture.dispose();throw Error('Scene background changed or no longer fits this renderer.')
      }
      if(cache.has(meta.id))item.texture.dispose()
      else cache.set(meta.id,{...item,meta,sourceKey:meta.id})
    }
    traceSpan(trace,'Trim background cache',()=>trim(meta.id))
  }
  function aliasCalibratedScene(sourceId,asset){
    const original=cache.get(sourceId),meta=checkedBackgroundAsset(asset)
    if(!original||cache.has(meta.id))return
    if(meta.format!=='hdr'||original.meta.format!=='hdr'||meta.width!==original.width||meta.height!==original.height)
      throw Error('Calibrated copy does not match the source panorama.')
    cache.set(meta.id,{...original,meta});trim(meta.id)
  }
  function apply(nextSettings,resolution){
    const id=nextSettings?.id??null,entry=id&&cache.get(id)
    if(id&&!entry)throw Error('Load the selected background before rendering.')
    const panorama=nextSettings?.mode==='panorama',ground=panorama&&nextSettings.projection==='grounded'
    const next=panorama&&nextSettings.lighting&&enabled()?descriptor(entry,resolution):null
    if(next?.key!==desired?.key){cancel();failed=null}
    desired=next;settings=nextSettings
    active=id;if(entry)touch(cache,id,entry)
    sceneSpan('Grounded projection',()=>{
      if(ground&&!grounded)grounded=groundedProjection(scene)
      grounded?.apply(ground?entry.texture:null,nextSettings)
    })
    scene.background=ground?null:entry?.texture??null
    scene.backgroundRotation.copy(panoramaOrientation(panorama?nextSettings:undefined))
    scene.backgroundIntensity=entry?nextSettings.brightness/100:1
    scene.backgroundBlurriness=0
    applyLight();trim();show();start(next)
  }
  function frame(camera){
    const entry=active&&cache.get(active)
    if(!entry||scene.background!==entry.texture||entry.texture.isDataTexture)return
    const {width,height}=renderer.domElement
    if(!width||!height)return
    const v=coverTransform(entry.width,entry.height,width,height,camera.view)
    entry.texture.repeat.set(v.x,v.y);entry.texture.offset.set(v.u,v.v)
  }
  return {prepare,adoptDecoded,aliasCalibratedScene,apply,frame,status,
    reflectionCacheUsage:()=>reflectionStorage.usage(),watchReflectionCache,clearReflections,
    get pending(){return !!desired&&activeLight!==desired.key},
    has:id=>cache.has(id),
    dispose(){
      disposed=true;cancel();reflections.dispose();grounded?.dispose();scene.background=scene.environment=null
      renderer.domElement?.removeEventListener?.('webglcontextlost',lost)
      for(const id of cache.keys())removeBackground(id)
      for(const key of lights.keys())removeLight(key)
      disposeRetained();cacheListeners.clear()
      active=activeLight=desired=null;show()
    }}
}
