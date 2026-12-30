import {groomVisibility} from './fiber-visibility.js'
import {applyLashSlot} from '../studio/material-slots.js'
import {lashColor} from './lash-color.js'
import * as T from 'three'
import {lashTypes,lashDefaults} from './head-properties.js'
import {lashCoverage,lashSize} from './lash-coverage.js'
import {fitLashCards} from './lash-attachment.js'

// Generate only the visible style. Alpha carries the same coverage into GLB.
function coverage(id,layout){
  const canvas=Object.assign(document.createElement('canvas'),{width:lashSize,height:lashSize})
  const image=new ImageData(lashCoverage(id,layout),lashSize,lashSize)
  canvas.getContext('2d').putImageData(image,0,0)
  const t=new T.CanvasTexture(canvas)
  t.anisotropy=8;t.name=id+' coverage'
  return t
}
export const hasHeadMaps=()=>typeof document!=='undefined'&&typeof ImageData!=='undefined'
export function lashTint(settings,color){
  if(settings)color.fromArray(lashColor(settings))
}
export function showLashCards(head,opts){
  return opts?.creatorLashes?.bEnableGrooms===false&&head?.lashStyle!=='none'&&
    lashTypes.includes(head?.lashStyle)&&!!head.layout.lashAtlas?.vertex&&hasHeadMaps()
}

// Use the same pigment and source material overrides on strands and cards.
// A card averages the proportion of white hairs across each painted bundle.
export function lashPigment(settings,look){
  const pigment=white=>{
    const color=new T.Color()
    lashTint(white?{...settings,Melanin:0,Redness:0}:settings,color)
    // The picker describes a thin film. A dense pigmented shaft transmits
    // much less light than that sample. Leave undyed whites neutral.
    const depth=white?0:T.MathUtils.smoothstep(settings.Melanin,0,.3)
    color.r*=1-.82*depth
    color.g*=1-.74*depth
    color.b*=1-.56*depth
    color.multiplyScalar(2**((settings.Lightness-.5)*5)*(white?.53:1))
    color.setRGB(Math.min(1,color.r),Math.min(1,color.g),Math.min(1,color.b))
    const finish={color,roughness:settings.Roughness}
    applyLashSlot(finish,look)
    return finish
  }
  return {...pigment(false),white:pigment(true).color,fraction:settings.SaltAndPepper**4}
}
export function lashCards(group,head,updatePositions,data){
  const {faces,vertex,uv,fans}=head.layout.lashAtlas
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(vertex.length*3),3).setUsage(T.DynamicDrawUsage))
  g.setAttribute('uv',new T.BufferAttribute(uv,2));g.setIndex(new T.BufferAttribute(faces,1))
  const mat=new T.MeshPhysicalMaterial({side:T.DoubleSide,depthWrite:false,transparent:true,alphaTest:.015,specularIntensity:.04})
  mat.name='Eyelash coverage'
  const obj=new T.Mesh(g,mat)
  obj.name='Eyelash cards';obj.visible=false
  obj.receiveShadow=true
  group.add(obj)
  let selected,fit
  return {
    update(current,opts,rim){
      const id=current?.lashStyle,s=opts?.creatorLashes||lashDefaults
      obj.visible=showLashCards(current,opts)&&opts[groomVisibility]?.lash!==false
      if(!obj.visible)return
      if(selected!==id){
        mat.map?.dispose()
        mat.map=coverage(id,head.layout)
        mat.needsUpdate=true
        selected=id
      }
      if(opts.faceFidelity===true){
        const {color,white,fraction,roughness,metalness}=lashPigment({...lashDefaults,...s},opts)
        mat.color.copy(color).lerp(white,fraction)
        mat.roughness=roughness
        mat.metalness=metalness
        fit??=fitLashCards(head.layout,data)
        g.userData.lashBindings=fit.bindings
        updatePositions(g,vertex,fit(current,rim),fans)
      }else{
        delete g.userData.lashBindings
        mat.roughness=s.Roughness
        lashTint(s,mat.color)
        applyLashSlot(mat,opts)
        updatePositions(g,vertex,current.lashes,fans)
      }
    },
    dispose(){obj.removeFromParent();g.dispose();mat.map?.dispose();mat.dispose()}
  }
}
