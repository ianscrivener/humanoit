import * as T from 'three'
import {selectFiberPages,restoreFiberPages} from './fiber-pages.js'
import {fiberState} from './fiber-light.js'
import {materialSource} from '../studio/material-variants.js'

// One fade for all eligible layers so areas of overlap keep their total
// optical depth. Lashes and longer curves always keep their silhouette.
export function fiberBlend(quality,pixelsPerMm){
  if(quality==='high')return 0
  const limit=quality==='low'?3.2:1.14
  return 1-T.MathUtils.smoothstep(pixelsPerMm,.42*limit,limit)
}

const skipped=new WeakMap()

export function fiberInView(camera,obj){
  return skipped.get(obj)?.camera===camera||camera.layers.test(obj.layers)
}

// The skin film and the early draw decision must use the same transition.
// Long authored tips retain geometry even when the nominal style is short.
export function fiberTransfer(state){
  const reach=Math.max(state.length,(state.reach??0)*1000)
  return state.fiberShadowOnly.value?0:1-T.MathUtils.smoothstep(reach,8,12)
}

const center=new T.Vector3()
export function fiberPixels(face,camera,viewport){
  center.set(0,1.57,.09).applyMatrix4(face.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
  return .0005*viewport.w*Math.abs(camera.projectionMatrix.elements[5])*face.matrixWorld.getMaxScaleOnAxis()/
    (camera.isOrthographicCamera?1:Math.max(.0001,-center.z))
}

// Three uploads vertex buffers when collecting the render list, even for
// an empty draw range. Mask only this camera's color submissions before
// collection. The skin still traverses the real, visible contributors.
export function previewFiberCulling(){
  const viewport=new T.Vector4(),projection=new T.Matrix4(),frustum=new T.Frustum()
  const sphere=new T.Sphere(),masked=[],partial=[]
  function restore(){
    for(const geo of partial)restoreFiberPages(geo)
    partial.length=0
    for(const obj of masked){
      obj.layers.mask=skipped.get(obj).mask
      skipped.delete(obj)
    }
    masked.length=0
  }
  let camera
  function outside(obj,bounds){
    // Only the live deformation path guarantees up-to-date bounds. Allow
    // extra room for the shader's pixel filter and projected contact skirt.
    if(!bounds)return false
    sphere.copy(bounds).applyMatrix4(obj.matrixWorld)
    center.copy(sphere.center).applyMatrix4(camera.matrixWorldInverse)
    const depth=camera.isOrthographicCamera?1:Math.max(camera.near,-center.z+sphere.radius)
    const p=camera.projectionMatrix.elements
    const focal=.5*Math.min(viewport.z*Math.abs(p[0]),viewport.w*Math.abs(p[5]))
    sphere.radius+=.002*obj.matrixWorld.getMaxScaleOnAxis()+3*depth/focal
    return !frustum.intersectsSphere(sphere)
  }
  function prepare(renderer,lens,figure){
    camera=lens
    const face=figure?.portrait?.face
    if(!camera.userData.studioViewport||camera.isArrayCamera||!face?.visible||
      !figure.group.visible||!figure.portrait.group.visible)return
    renderer.getCurrentViewport(viewport)
    if(!(viewport.z>0&&viewport.w>0))return
    projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(projection,camera.coordinateSystem,camera.reversedDepth)
    const body=figure.mesh
    const film=body.visible&&body.material.visible&&materialSource(body.material)===figure.surface.material&&
      body.geometry.drawRange.count>0&&camera.layers.test(body.layers)&&
      (!body.frustumCulled||frustum.intersectsObject(body))
    let fade
    face.traverseVisible(obj=>{
      const state=fiberState(obj)
      if(!(state?.pose||state?.points)||!obj.material.visible||!camera.layers.test(obj.layers)||!obj.geometry.drawRange.count||
        state.fiberDebug.value||obj.userData.fiberLayer==='lash')return
      fade??=film?fiberBlend(state.quality,fiberPixels(face,camera,viewport)):0
      if(obj.castShadow||state.fiberShadowOnly.value)return
      if(!(fade===1&&fiberTransfer(state)===1)&&!outside(obj,state.bounds)){
        const pages=selectFiberPages(obj,state.pose,outside)
        if(pages)partial.push(pages)
        if(pages!==0)return
      }
      skipped.set(obj,{camera,mask:obj.layers.mask})
      masked.push(obj)
      obj.layers.mask=0
    })
  }
  return {prepare,restore}
}
