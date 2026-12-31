import {materialSource} from '../studio/material-variants.js'
import {packImage} from '../platform/pack-reader.js'
import {nightDesigns} from './night.js'
import {surfaceProfile} from './night-surface.js'
import {textileURL} from './textile-pack.js'
import {installMetal} from './metal.js'
import * as T from 'three'
import {stockingDetail} from './stocking-pack.js'
import {receiveSoftbox} from '../studio/softbox.js'
import {shaderOptions,materialFields,normalizeMaterial,stockingFoldSlot,isSheer} from './shader-settings.js'
import {installFabric,knitShadowShader,readOrmRoughness} from './shader-glsl.js'
import {measureStoredMap,storedMap} from './stored-maps.js'
// Read the store directly: storage.js would pull the whole editor into every
// bundle which draws a garment.
import {tx} from '../app/project-library.js'
import {bindTwill} from './shader-twill.js'
import {bindWool} from './shader-wool.js'
import {bindTextile} from './shader-textile.js'
import {garmentTextureRole,rigidShoeMaterial,rgbaMipBytes,maxDecodedMaps} from './texture-budget.js'

export * from './shader-settings.js'

// Keep scalar inputs and texture resources out of userData. Exports can rely
// on the standard material's PBR fallback even after cloning a scene.
const owners=new WeakMap()
const textures=new Map()
const stockingWeave='/stockings/stocking-weave.png'
const stockingFolds='/stockings/stocking-folds.png'
const allFields=new Map(shaderOptions.flatMap(([id])=>materialFields(id,2)).map(f=>[f.key,f]))
const diagnostics=['none','strain','contact','damage']

export function garmentUniforms(material){return owners.get(materialSource(material))?.uniforms}

// Report the binding on the live material. A saved data URI alone does not
// establish that decoding succeeded, or that the shader is sampling it.
export function garmentMapStatus(material,key,expectedProjectMap){
  const state=owners.get(materialSource(material))
  const binding=state?.images.get(key)
  const uri=binding?.uri??(allFields.get(key)?.type==='texture'&&state?.settings?.[key])
  const {ready=false,failed=false,texture}=binding?.resource??{}
  const project=typeof uri==='string'&&uri.startsWith('data:')||storedMap(key,uri)
  const status={configured:!!uri,project,ready,failed}
  if(expectedProjectMap!==undefined)status.matches=uri===expectedProjectMap
  if(ready){
    status.width=texture.image.naturalWidth
    status.height=texture.image.naturalHeight
  }
  return status
}

// Fitted preview only. Keep the two lightweight packing variants between
// grabs. Neither draws while settled and neither is part of the export.
const shadows=new WeakMap()
function knitCaster(source){
  const material=new T.ShaderMaterial({
    ...knitShadowShader(source),clipping:true,
    uniforms:{
      knitDensity:{value:new T.Vector4()},knitOptions:{value:new T.Vector4()},
      knitMask:{value:null},knitMaskSet:{value:false},knitOpacity:{value:null},knitOpacitySet:{value:false},
      referencePosition:{value:new T.Vector3()},nearDistance:{value:0},farDistance:{value:1}
    }
  })
  material.depthPacking=T.RGBADepthPacking
  return material
}
function prepareKnitShadow(renderer,mesh,camera,light,geometry,material,group){
  const state=shadows.get(mesh)
  const region=group?mesh.material[group.materialIndex]:mesh.material
  const {uniforms}=material
  const u=garmentUniforms(region)
  // One depth material serves every group, including an ordinary ribbed
  // cuff or an artist's replacement fabric. Refresh for each draw.
  if(state.active&&u?.g_knitVersion.value===2&&!u.g_diagnostic.value){
    const angle=T.MathUtils.degToRad(u.g_rotation.value),scale=u.g_mapScale.value
    uniforms.knitDensity.value.set(region.opacity,u.g_frostBodyCoverage.value,u.g_frostFootCoverage.value,u.g_thinningStretch.value)
    uniforms.knitOptions.value.set(u.g_regionFoot.value,+u.g_tensionMode.value,scale*Math.cos(angle),scale*Math.sin(angle))
    uniforms.knitMask=u.g_footMask
    uniforms.knitMaskSet=u.g_footMaskSet
    uniforms.knitOpacity=u.g_opacityMap
    uniforms.knitOpacitySet=u.g_opacityMapSet
  }else uniforms.knitDensity.value.x=0
  if(material===mesh.customDistanceMaterial){
    uniforms.referencePosition.value.setFromMatrixPosition(light.matrixWorld)
    uniforms.nearDistance.value=light.near
    uniforms.farDistance.value=light.far
  }
  material.uniformsNeedUpdate=true
}
// Three tracks uploads by geometry and frame. The shadow pass uses the
// next frame's counter, so a caster that stops casting can miss its first
// ordinary pose upload. Give lifted draws a separate cache identity while
// sharing the exact same dynamic buffers, cut, draw groups and bounds.
function liftedView(surface){
  const view=new T.BufferGeometry()
  view.index=surface.index
  view.attributes=surface.attributes
  view.groups=surface.groups
  view.drawRange=surface.drawRange
  if(!surface.boundingSphere)surface.computeBoundingSphere()
  if(!surface.boundingBox)surface.computeBoundingBox()
  view.boundingSphere=surface.boundingSphere
  view.boundingBox=surface.boundingBox
  return view
}
export function syncKnitShadow(mesh,active){
  let cast=false
  for(const material of mesh.material){
    const u=garmentUniforms(material)
    if(u?.g_knitVersion.value!==2)continue
    const lifted=!!active&&!u.g_diagnostic.value
    if(material.forceSinglePass===lifted){
      material.forceSinglePass=!lifted
      material.needsUpdate=true
    }
    if(lifted&&material.opacity>0)cast=true
  }
  let state=shadows.get(mesh)
  if(cast&&!state){
    state={before:mesh.onBeforeShadow,surface:mesh.geometry,lifted:liftedView(mesh.geometry)}
    shadows.set(mesh,state)
    mesh.customDepthMaterial=knitCaster(T.ShaderLib.depth)
    mesh.customDistanceMaterial=knitCaster(T.ShaderLib.distanceRGBA)
    mesh.onBeforeShadow=prepareKnitShadow
  }
  if(state){
    state.active=cast
    mesh.geometry=cast?state.lifted:state.surface
  }
  mesh.castShadow=cast
}
export function disposeKnitShadow(mesh){
  const state=shadows.get(mesh)
  if(!state)return
  mesh.castShadow=false
  mesh.onBeforeShadow=state.before
  mesh.geometry=state.surface
  // Only the original geometry owns the shared GPU buffers.
  state.lifted.attributes={}
  state.lifted.index=null
  state.lifted.dispose()
  shadows.delete(mesh)
  mesh.customDepthMaterial.dispose()
  mesh.customDistanceMaterial.dispose()
  mesh.customDepthMaterial=mesh.customDistanceMaterial=undefined
}

function newUniforms(){
  const uniforms={
    g_pullEdges:{value:new Float32Array(256)},g_pullRect:{value:new T.Vector4()},
    g_pullViewport:{value:new T.Vector4()},g_pullCount:{value:0},g_pullFade:{value:0},
    g_builtinWeave:{value:false},g_tearTable:{value:null},g_tearAtlas:{value:null},g_tearRange:{value:new T.Vector2()},
    g_ribbon:{value:false},g_regionFoot:{value:0},g_regionBand:{value:false},g_legOpacity:{value:-1},
    g_diagnostic:{value:0},g_kind:{value:0},g_woolLoops:{value:null},g_twill:{value:null},g_knitVersion:{value:1},
    g_textile:{value:null}
  }
  for(const [key,field] of allFields){
    const u='g_'+key
    let value=field.default
    if(field.type==='texture'){
      value=null
      uniforms[u+'Set']={value:false}
    }
    if(field.type==='color')value=new T.Color(value)
    uniforms[u]={value}
  }
  return uniforms
}

// Bind each map immediately, but let panels using the same redraw callback
// present their changes together. A panel may disappear before the frame.
const pendingMaps=new Set()
let mapFrame=false
function presentMaps(){
  mapFrame=false
  const ready=[...pendingMaps],drawn=new Set()
  pendingMaps.clear()
  for(const {state,resource,apply} of ready){
    if(!resource.listeners.has(apply)||!state.refresh||drawn.has(state.refresh))continue
    drawn.add(state.refresh)
    state.refresh()
  }
}
function refreshMap(binding){
  pendingMaps.add(binding)
  if(mapFrame)return
  mapFrame=true
  if(typeof requestAnimationFrame==='function')requestAnimationFrame(presentMaps)
  else queueMicrotask(presentMaps)
}

// A linked pair of stockings typically shares all of its images, as do the
// in-flight and committed versions of a project while dragging a control.
function releaseImage(state,key){
  const binding=state.images.get(key)
  if(!binding)return
  pendingMaps.delete(binding)
  state.images.delete(key)
  const {resource,apply}=binding
  resource.listeners.delete(apply)
  if(!resource.listeners.size){
    textures.delete(resource.id)
    resource.texture.dispose()
  }
  state.uniforms['g_'+key].value=null
  state.uniforms['g_'+key+'Set'].value=false
}
// A sparse cutout atlas can average below the alpha cutoff at distant mips.
export function preserveCutoutSampling(texture){
  texture.generateMipmaps=false
  texture.minFilter=T.LinearFilter
  texture.magFilter=T.LinearFilter
  texture.needsUpdate=true
  return texture
}
// Local library restores bypass the archive reader. Reserve a stored image
// before giving it to the browser. The resource key already includes the
// sampler role, and disposal removes it from the live texture table.
function reserveMap(resource,width,height,cutout=false){
  const bytes=cutout?4*width*height:rgbaMipBytes(width,height)
  let total=bytes
  for(const other of textures.values())if(other!==resource)total+=other.bytes??0
  if(total>maxDecodedMaps)return false
  resource.bytes=bytes
  return true
}
function assignImage(state,key,uri){
  // A compile-only material needs the map defines, never the image bytes.
  if(state.precompile)return
  const role=garmentTextureRole(key,state.settings,state.rigidShoe)
  const srgb=role==='color',cutoutOpacity=role==='cutout'
  const id=role+':'+uri
  if(uri===state.images.get(key)?.uri&&id===state.images.get(key)?.resource.id)return
  releaseImage(state,key)
  if(!uri||typeof Image==='undefined')return
  const stored=storedMap(key,uri)&&uri.slice(6,70)
  let resource=textures.get(id)
  if(!resource){
    const image=new Image(),texture=new T.Texture(image)
    texture.colorSpace=srgb?T.SRGBColorSpace:T.NoColorSpace
    texture.wrapS=texture.wrapT=T.RepeatWrapping
    texture.anisotropy=4
    if(cutoutOpacity)preserveCutoutSampling(texture)
    resource={id,texture,listeners:new Set(),ready:false}
    textures.set(id,resource)
    resource.loaded=new Promise(resolve=>{
      let url
      const settle=()=>{
        if(url)URL.revokeObjectURL(url)
        resolve()
      }
      image.onerror=()=>{resource.failed=true;settle()}
      image.onload=()=>{
        settle()
        if(!resource.listeners.size)return
        if(uri!==stockingFolds&&uri!==stockingWeave&&(image.naturalWidth>4096||image.naturalHeight>4096)){
          resource.failed=true
          return
        }
        if(uri.startsWith('data:image/')&&!reserveMap(resource,image.naturalWidth,image.naturalHeight,cutoutOpacity)){
          resource.failed=true
          return
        }
        resource.ready=true
        texture.needsUpdate=true
        for(const listener of resource.listeners)listener(true)
      }
      // A stored PNG goes through an ordinary image, which keeps flipY.
      if(stored)tx('assets','readonly',t=>t.get(stored)).then(bytes=>{
        if(!bytes)return image.onerror()
        if(!resource.listeners.size)return resolve()
        const {width,height}=measureStoredMap(stored,bytes instanceof Uint8Array?bytes:new Uint8Array(bytes))
        if(!reserveMap(resource,width,height))return image.onerror()
        url=URL.createObjectURL(new Blob([bytes],{type:'image/png'}))
        image.src=url
      }).catch(image.onerror)
      else image.src=uri===stockingFolds||uri===stockingWeave||uri.startsWith('/textiles/')?packImage(uri.slice(1),uri):uri
    })
  }
  const apply=refresh=>{
    state.uniforms['g_'+key].value=resource.texture
    state.uniforms['g_'+key+'Set'].value=true
    if(refresh&&state.refresh)refreshMap(binding)
  }
  const binding={state,resource,uri,apply}
  resource.listeners.add(apply)
  state.images.set(key,binding)
  if(resource.ready)apply(false)
}

// Export may run in the same tick as a fit or a material change. Wait for
// the same image objects that drive the shader, including their size checks.
export async function readyGarmentMaps(group){
  const pending=new Set()
  group.traverseVisible(obj=>{
    if(!obj.isMesh)return
    for(const material of [].concat(obj.material)){
      const state=owners.get(material)
      if(state)for(const {resource} of state.images.values()){
        if(!resource.ready)pending.add(resource)
      }
    }
  })
  await Promise.all(Array.from(pending,async resource=>{
    await resource.loaded
    if(resource.id==='data:'+stockingFolds||resource.id==='data:'+stockingWeave)return
    if(!resource.ready)throw Error('A garment texture could not load. Check the material maps before exporting.')
  }))
}

function changed(state,input){
  if(!state.settings||input?.shader!==state.shader)return true
  if(input?.knitVersion!==state.previous.knitVersion)return true
  for(const field of materialFields(state.settings.shader,state.settings.knitVersion)){
    if(input?.[field.key]!==state.previous[field.key])return true
  }
  return false
}
export function updateGarmentMaterial(material,input,options={}){
  const state=owners.get(material)
  if(!state)return material
  const {uniforms}=state
  if(options.refresh)state.refresh=options.refresh
  uniforms.g_ribbon.value=options.type==='ribbon'
  const oldBand=uniforms.g_regionBand.value
  if(options.region!=null){
    uniforms.g_regionFoot.value=['foot','heel','toe'].includes(options.region)?1:0
    uniforms.g_regionBand.value=options.region==='band'
  }
  uniforms.g_legOpacity.value=Number.isFinite(options.legOpacity)?options.legOpacity:-1
  const mode=Math.max(0,diagnostics.indexOf(options.diagnostic))
  const fallback=options.type==='stocking'?'hosiery':'woven'
  const changedSettings=state.fallback!==fallback||oldBand!==uniforms.g_regionBand.value||changed(state,input)
  if(!changedSettings&&uniforms.g_diagnostic.value===mode)return material
  if(changedSettings){
    const settings=normalizeMaterial(input,fallback)
    state.shader=input?.shader
    state.previous={...input}
    state.settings=settings
    state.fallback=fallback
    const {shader,color,roughness,metalness,opacity}=settings
    // Reuse the fold slot so a custom map replaces the built-in one. Keep
    // the asset URL out of project settings, clones and motion cache keys.
    const stocking=options.type==='stocking'&&shader==='hosiery'
    if(stocking!==!!material.defines.CLOTH_STOCKING){
      if(stocking)material.defines.CLOTH_STOCKING=1
      else delete material.defines.CLOTH_STOCKING
      material.needsUpdate=true
    }
    const weave=stockingDetail&&stocking&&!uniforms.g_regionBand.value&&!settings.weaveNormalMap
    uniforms.g_builtinWeave.value=weave
    const folds=stockingDetail&&stockingFoldSlot(options.type,options.region??material.name,shader)&&!settings.wrinkleMap
    if(folds!==!!material.defines.CLOTH_STOCKING_FOLDS){
      if(folds)material.defines.CLOTH_STOCKING_FOLDS=1
      else delete material.defines.CLOTH_STOCKING_FOLDS
      material.needsUpdate=true
    }
    uniforms.g_knitVersion.value=settings.knitVersion??1
    const revised=settings.knitVersion===2
    if(revised!==!!material.defines.CLOTH_KNIT){
      if(revised)material.defines.CLOTH_KNIT=1
      else delete material.defines.CLOTH_KNIT
      material.forceSinglePass=revised
      material.needsUpdate=true
    }
    const interlock=state.interlock&&shader==='jersey'
    if(interlock!==!!material.defines.CLOTH_INTERLOCK){
      if(interlock)material.defines.CLOTH_INTERLOCK=1
      else delete material.defines.CLOTH_INTERLOCK
      material.needsUpdate=true
    }
    const orm=storedMap('roughnessMap',settings.roughnessMap)
    if(orm!==!!material.defines.CLOTH_ORM){
      if(orm)material.defines.CLOTH_ORM=1
      else delete material.defines.CLOTH_ORM
      material.needsUpdate=true
    }
    material.color.set(color)
    material.roughness=roughness
    material.metalness=metalness
    material.opacity=opacity
    uniforms.g_kind.value=shaderOptions.findIndex(([name])=>name===shader)
    bindTextile(material,uniforms.g_textile,shader,state.precompile)
    bindTwill(material,uniforms.g_twill,state.pleated&&shader==='woven'||state.couture&&['satin','woven','jersey','velvet'].includes(shader),state.couture)
    if(state.precompile&&shader==='wool')material.defines.CLOTH_WOOL=1
    else bindWool(material,uniforms.g_woolLoops,shader==='wool')
    if(state.swatch){
      const uri=state.swatch.fabric===shader?textileURL(state.swatch.name):null
      assignImage(state,'swatch',uri)
    }
    for(const [key,field] of allFields){
      const value=folds&&key==='wrinkleMap'?stockingFolds:
        weave&&key==='weaveNormalMap'?stockingWeave:settings[key]??field.default
      if(field.type==='texture'){
        // Recompile only on slot changes, never per slider tick.
        const flag='CLOTH_MAP_'+key
        if(!!value!==!!material.defines[flag]){
          if(value)material.defines[flag]=1
          else delete material.defines[flag]
          material.needsUpdate=true
        }
        assignImage(state,key,value)
      }
      else if(field.type==='color')uniforms['g_'+key].value.set(value)
      else uniforms['g_'+key].value=value
    }
  }
  uniforms.g_diagnostic.value=mode
  const settings=state.settings
  // Keep stocking coverage and pearl shading out of ordinary programs.
  // The artist can assign either hosiery fabric to any garment.
  const hosiery=Number(settings.shader==='hosiery'||settings.shader==='silk')
  if(material.defines.CLOTH_HOSIERY_SURFACE!==hosiery){
    material.defines.CLOTH_HOSIERY_SURFACE=hosiery
    material.needsUpdate=true
  }
  const sheer=isSheer(settings.shader)
  // A rigid opaque leather shoe uses its opacity map as a cutout, not as
  // blended transparent leather; otherwise a sheer stocking can draw over it.
  const cutout=!mode&&settings.opacity===1&&!!settings.opacityMap&&(settings.opacityCutout===true||state.rigidShoe&&settings.shader==='leather')
  if(!!material.defines.CLOTH_RIGID_SHOE_CUTOUT!==cutout){
    if(cutout)material.defines.CLOTH_RIGID_SHOE_CUTOUT=1
    else delete material.defines.CLOTH_RIGID_SHOE_CUTOUT
    material.needsUpdate=true
  }
  const translucent=!mode&&!cutout&&(sheer||settings.opacity<1||!!settings.opacityMap)
  if(state.rigidShoe){
    // Match the stocking's existing physical-depth tie bias for opaque
    // cutout shoe walls. A common offset cancels from shoe-vs-knit depth;
    // the stocking's strict depth test leaves ties to the opaque wall.
    material.polygonOffset=cutout
    material.polygonOffsetUnits=cutout?-4:0
    material.polygonOffsetFactor=0
  }
  const side=settings.twoSided===false?T.FrontSide:T.DoubleSide
  if(material.transparent!==translucent||material.side!==side){
    material.transparent=translucent
    material.side=side
    material.depthWrite=!translucent
    material.needsUpdate=true
  }
  return material
}

export function createGarmentMaterial(input,options={}){
  const design=nightDesigns[options.type]
  const material=design?.materialFor?.(options.region)??new T.MeshStandardMaterial({side:T.DoubleSide})
  material.name=options.region||'Fabric'
  // The covered ankle can be just 0.07 mm below the knit. Keep its
  // depth-unit tie bias against skin; opaque cutout shoes share that bias.
  // Only a strictly nearer stocking fragment may cover a shoe depth tie.
  if(options.type==='stocking'){
    material.polygonOffset=true
    material.polygonOffsetUnits=-4
    material.polygonOffsetFactor=0
    material.depthFunc=T.LessDepth
  }
  if(options.type==='stocking'&&options.region!=='band')material.defines.CLOTH_TEAR=1
  material.defaultAttributeValues={tearSupport:[0,0,0],occlusion:[0],ankleRest:[0,0,0],waleStrain:[0],knitMagnitude:[0],strain:[0],contact:[0],lift:[0],damage:[0],foot:[0],footBlend:[-1],edgeDistance:[1],toeClearance:[0],uv:[0,0]}
  const couture=['suntunic','sunveil','sandTop','sandShorts'].includes(options.type)&&!['gold','jewel','snaps'].includes(options.region)
  const interlock=couture&&['sandTop','sandShorts'].includes(options.type)
  const rigidShoe=rigidShoeMaterial(options.type,options.region)
  const state={couture,interlock,rigidShoe,pleated:!!options.pleated,precompile:options.precompile,uniforms:newUniforms(),images:new Map()}
  const profile=surfaceProfile(options.type,options.region,design)
  if(profile&&textileURL(profile.name)){
    state.swatch=profile
    material.defines.CLOTH_SWATCH=1
    if(['flannel','crepe','denim','fleece','woven'].includes(profile.name))
      material.defines.CLOTH_BUNDLES=1
    Object.assign(state.uniforms,{
      g_swatch:{value:null},g_swatchSet:{value:false},
      g_sampleProperties:{value:new T.Vector4(...profile.params)}
    })
  }
  const metal=design?.regions[options.region]?.material?.metalness>.4&&
    ['hardware','eyelets','snaps'].includes(options.region)&&options.type!=='eyeletBelt'
  owners.set(material,state)
  if(metal)material.defines.CLOTH_TRIM=1
  if(options.topstitch)material.defines.CLOTH_TOPSTITCH=1
  // Three includes define order in the program key. Reserve the slot
  // before any optional maps so fabric swaps can reuse the same program.
  material.defines.CLOTH_HOSIERY_SURFACE=0
  material.customProgramCacheKey=()=> 'ultrahuman-fabric-v1'
  material.onBeforeCompile=shader=>{
    receiveSoftbox(shader)
    installFabric(shader,state.uniforms,allFields,shaderOptions)
    if(material.defines.CLOTH_ORM)readOrmRoughness(shader)
    if(metal)installMetal(shader)
  }
  material.addEventListener('dispose',()=>{
    bindTextile(material,state.uniforms.g_textile)
    bindTwill(material,state.uniforms.g_twill,false)
    bindWool(material,state.uniforms.g_woolLoops,false)
    for(const key of state.images.keys())releaseImage(state,key)
    owners.delete(material)
    state.refresh=null
  })
  updateGarmentMaterial(material,input,options)
  design?.finish?.(material,options.region,options)
  return material
}
