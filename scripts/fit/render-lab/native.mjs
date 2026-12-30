// Detached copy of the wizard Head scene. Keep the public review capture as a
// control and compare its pixels before trusting a calibration from this pass.
import {Box3,Color,Scene,SRGBColorSpace,Vector3,WebGLRenderTarget} from 'three'
import {reviewLook} from '../../../src/automation/review-capture.js'
import {reviewCameras} from '../../../src/automation/review-render.js'
import {createFigure} from '../../../src/studio/figure.js'
import {makeLight,defaultKeyElevation} from '../../../src/studio/rig-light.js'
import {resolvePipeline} from '../../../src/studio/preview-pipelines.js'
import {previewMaterials} from '../../../src/studio/preview-materials.js'
import {getAsset} from '../../../src/app/storage.js'
import {groomVisibility} from '../../../src/portrait/fiber-visibility.js'
import {configurePortraitShadows,disposePortraitShadows} from './portrait-shadows.mjs'

export const full={width:1024,height:1152}
export const small={width:384,height:432}
const lipFields={
  lipGloss:['cosmetics','y'],lipWetness:['lipFilm','y'],lipTint:['cosmetics','x'],
  lipLowerMix:['lipControls','x'],lipGradient:['lipFinish','x'],lipFeather:['lipFinish','z'],
  lipCorners:['lipFinish','w'],lipDefinition:['lipResponse','y'],lipScattering:['lipResponse','x']
}

function headCenter(body,frame){
  const joint=body.jointNames.indexOf('head')
  if(joint<0)throw Error('A fitted head joint is required')
  const center=new Vector3().fromArray(frame.joints,3*joint)
  center.y+=.052
  center.z+=.024
  return center
}

export function headCameras(body,frame){
  return reviewCameras(new Box3(),{center:headCenter(body,frame),span:.38})
}

export async function nativeScene(ctx,frame){
  const {s,body,stage:{renderer}}=ctx
  const pipeline=resolvePipeline(reviewLook(s.look,'head'))
  if(pipeline.id!=='realistic')throw Error('Calibration requires the Realistic Full renderer')
  const scene=new Scene(),figure=await createFigure(body),materials=previewMaterials()
  scene.background=new Color(0xeeeeee)
  const targets=new Map()
  let light
  function dispose(){
    for(const t of targets.values())t.dispose()
    disposePortraitShadows(light)
    light?.dispose()
    materials.dispose()
    figure.dispose()
  }
  try{
    const files={...s.attachments}
    for(const slot of Object.keys(files))if(slot.includes('Underwear'))delete files[slot]
    await figure.surface.overrides.restore(files,getAsset,renderer.capabilities.maxTextureSize)
    scene.add(figure.group)
    const update=look=>{
      figure.update(frame,look)
      figure.surface.material.defines.REVIEW_FITTING_SET=1
      figure.surface.uniforms.baseTint.value.set('#555866')
      figure.studio.stop()
    }
    update(pipeline.look)
    await figure.surface.library.ready()
    light=makeLight(scene)
    const center=headCenter(body,frame),cameras=headCameras(body,frame)
    const u=figure.surface.uniforms
    const origin={lightAngle:0,keyElevation:defaultKeyElevation,keyPower:100,fillPower:100,
      ambientPower:100,edgePower:100,keyShadow:76,exposure:0,
      scatter:u.skinSpread.value.w,transmission:u.skinBack.value.x,
      shadowDiffusion:u.skinBack.value.w,specular:u.skinLight.value.x,roughness:u.skinFinish.value.y}
    const bare={...pipeline.look,browDensity:0,browFill:0,beardDensity:0,beardSoulPatchDensity:0,
      beardMustacheDensity:0,[groomVisibility]:{brow:false,beard:false,mustache:false,follicles:false,stubble:false}}
    let shaved=false
    function draw(settings=origin,{width,height}=small,{withoutGroom=false,withoutNormal=false,withoutFaceScatter=false,
      channel=0,only,cameras:activeCameras=cameras,lipTints,lipProperties,chromaProbe,withoutChroma=false}={}){
      if(chromaProbe!==undefined){
        if(!Array.isArray(chromaProbe)||chromaProbe.length!==2||
          chromaProbe.some(x=>!Number.isFinite(x)||Math.abs(x)>.35)||!u.faceChromaProbe)
          throw Error('Invalid or unavailable native chroma probe')
        // Compile only on this disposable figure, leaving the live material
        // and the ordinary calibration pass completely unchanged.
        const material=figure.surface.material
        if(!material.defines.FACE_CHROMA_PROBE){
          material.defines.FACE_CHROMA_PROBE=1
          material.needsUpdate=true
        }
      }
      if(shaved!==withoutGroom){
        update(withoutGroom?bare:pipeline.look)
        shaved=withoutGroom
      }
      const {scatter,transmission,shadowDiffusion,specular,roughness,views,...rig}=settings
      // Exactly the native shader uniforms, in the units of skin/material.js.
      // Leave the actual albedo, photo layer, LUT, normal and lip maps alone.
      u.skinSpread.value.w=scatter
      u.skinBack.value.x=transmission
      u.skinBack.value.w=shadowDiffusion
      u.skinLight.value.x=specular
      u.skinFinish.value.y=roughness
      u.skinLight.value.z=channel
      const key=width+'x'+height
      if(!targets.has(key))targets.set(key,new WebGLRenderTarget(width,height,{colorSpace:SRGBColorSpace,samples:4}))
      const target=targets.get(key)
      const prev=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
      const {needsUpdate,enabled}=renderer.shadowMap
      const normalAmount=u.customFace.value.y,faceScatter=u.customFaceScatter.value
      const chromaAmount=u.customFaceChroma.value.y
      const tints=lipTints&&[u.vermilionTint.value,u.lowerLipTint.value]
      const saved=tints?.map(c=>c.clone())
      const fields=Object.entries(lipProperties??{}).map(([id,value])=>{
        if(!Object.hasOwn(lipFields,id)||!Number.isFinite(value)||value<0||value>100)
          throw Error('Invalid lip finish control')
        const [name,axis]=lipFields[id],vector=u[name].value
        return {vector,axis,prior:vector[axis],next:value*.01}
      })
      try{
        for(const f of fields)f.vector[f.axis]=f.next
        if(chromaProbe)u.faceChromaProbe.value.set(...chromaProbe)
        if(withoutChroma)u.customFaceChroma.value.y=0
        tints?.forEach((c,i)=>c.set(lipTints[i]))
        if(withoutNormal)u.customFace.value.y=0
        if(withoutFaceScatter)u.customFaceScatter.value=0
        renderer.setRenderTarget(target)
        renderer.shadowMap.enabled=true
        return activeCameras.map((camera,k)=>{
          if(only!==undefined&&k!==only)return null
          const config=views?{...rig,...views[k]}:rig
          light.setMood('daylight',config)
          renderer.shadowMap.needsUpdate=true
          renderer.clear()
          scene.updateMatrixWorld()
          const restore=config.portraitShadows?configurePortraitShadows(light,camera,{center,renderer}):null
          try{
            materials.prepare({figure,pipeline,renderer,camera})
            try{renderer.render(scene,camera)}
            finally{materials.restore()}
          }finally{restore?.()}
          const stride=4*width,raw=new Uint8Array(stride*height),pixels=new Uint8ClampedArray(raw.length)
          renderer.readRenderTargetPixels(target,0,0,width,height,raw)
          for(let i=0,j=raw.length-stride;i<raw.length;i+=stride,j-=stride)
            pixels.set(raw.subarray(j,j+stride),i)
          return pixels
        })
      }finally{
        if(chromaProbe)u.faceChromaProbe.value.set(0,0)
        u.customFaceChroma.value.y=chromaAmount
        for(const f of fields)f.vector[f.axis]=f.prior
        tints?.forEach((c,i)=>c.copy(saved[i]))
        u.customFace.value.y=normalAmount
        u.customFaceScatter.value=faceScatter
        u.skinLight.value.z=0
        Object.assign(renderer.shadowMap,{needsUpdate,enabled})
        renderer.setRenderTarget(prev,face,level)
      }
    }
    return {draw,origin,cameras,dispose,overrides:figure.surface.overrides,
      get scatterPass(){return !!figure.surface.material.defines.FACE_SCATTER_MAP}}
  }catch(e){dispose();throw e}
}
