import {previewSurfaceMesh} from '../clothing/preview-geometry.js'
import * as T from 'three'
import {controlsFor} from './controls.js'
import {handTone} from './hand-color.js'
import {fingerBeds,fingerBedSurface,fingerFrame} from './finger-nail-fit.js'
import {nailSupport} from './nails.js'
import {fingerPlate} from './finger-nail-plate.js'
import {bedResponse,enamelMaps} from './toe-enamel.js'
import {cuticleShader} from './finger-cuticle.js'
import {nailFilm} from './finger-nail-film.js'
import {enamelLight} from './enamel-light.js'
import {clamp} from '../math/mesh.js'

const bindings=new WeakMap()
const sides=['left','right']
const layer=/^fingerPlate(Tint|Red|Green|Blue|Gloss|Sheer|Cool)$/
const creatorSkin=look=>look.skinSource==='creator'&&look.creatorSkin?.Skin

function paint({geo,channels,thick,enamel,map,film},c,look){
  const creator=creatorSkin(look),local=c.fingerPlateTint>0
  const polish=local?new T.Color().setRGB(c.fingerPlateRed/255,c.fingerPlateGreen/255,c.fingerPlateBlue/255,T.SRGBColorSpace)
    :creator?new T.Color().fromArray(creator.FingernailTintColor):new T.Color(look.nailColor??'#edc5b7')
  const tint=local?c.fingerPlateTint*.01:creator?creator.FingernailTintIntensity:(look.nailTint??18)*.01
  const gloss=c.fingerPlateGloss*.01,sheer=c.fingerPlateSheer*.01
  const skin=new T.Color(look.skin??'#e7bbaa'),detail=look.handDetail?.[map.side]
  const warmth=(detail?.cuticleWarmth??0)*.01+.004*(detail?.tipWarmth??0)
  const rim=handTone(skin.clone().multiply(new T.Color(1.02,.92,.88)),detail,warmth)
  const nail=handTone(skin.clone().lerp(new T.Color('#f5c8c2'),.24),detail,0)
  const moon=nail.clone().lerp(new T.Color('#ffe8dc'),.42)
  const bed=bedResponse(nail.clone().multiply(new T.Color(.82,.62,.79)),moon,thick,0)
  // The translucent free margin is no longer backed by pink tissue.
  // Approximate the thinner unbacked layer with less diffuse return, while
  // leaving the dielectric highlight responsive to the real studio lights.
  const edge=nail.clone().lerp(new T.Color(.86,.95,1),.82).multiplyScalar(1-.52*sheer)
  // Adjust absorption in the exposed keratin independently of the vascular
  // bed. Positive settings remove red, negative settings remove blue.
  const cool=.01*c.fingerPlateCool
  edge.r*=Math.exp(-.6*Math.max(0,cool))
  edge.g*=Math.exp(-.04*Math.abs(cool))
  edge.b*=Math.exp(.54*Math.min(0,cool))
  edge.lerp(polish,tint*(1-(1-tint)*sheer))
  const attr=geo.attributes.color,color=new T.Color()
  for(let i=0;i<channels.length;i+=4){
    color.copy(bed).lerp(moon,.32*channels[i+1]).lerp(polish,tint)
      .lerp(edge,channels[i]).lerp(rim,channels[i+2]).multiplyScalar(channels[i+3])
    attr.setXYZ(i/4,color.r,color.g,color.b)
  }
  attr.needsUpdate=true
  film?.set(enamel,skin,edge,bed,polish,tint,sheer)
  enamel.normalScale.setScalar(.52-.43*tint)
  enamel.roughness=clamp((creator?creator.FingernailRoughness:.37-.13*tint)-.30*gloss,.1,.9)
  const coat=clamp(.32+.55*tint+gloss,0,1)
  if((coat>0)!==(enamel.clearcoat>0))enamel.needsUpdate=true
  enamel.clearcoat=coat
  enamel.clearcoatRoughness=clamp(.19-.05*tint-.21*gloss,.055,.46)
  enamel.metalness=creator?creator.FingernailMetallic:0
}

const controls=digits=>Object.fromEntries(sides.map(s=>[s,controlsFor(digits,s,'fingerPlates')??{}]))
const clayMode=look=>look.clothing===false&&look.shade&&look.shade!=='studio'
const shapeKey=(bySide,look)=>JSON.stringify([!!clayMode(look),bySide],(k,v)=>layer.test(k)?undefined:v)

export function fingerNailGroup(mesh){
  return bindings.get(mesh)?.group
}
export function disposeFingerNails(mesh){
  bindings.get(mesh)?.dispose()
}
export function recolorFingerNails(mesh,look){
  bindings.get(mesh)?.recolor(look)
}

export function createFingerNails({body,mesh,rest,restRotations=body.jointRotation,look={},digits={},geometry=mesh.geometry}){
  disposeFingerNails(mesh)
  const features=geometry.attributes.features
  const group=new T.Group()
  group.name='Fingernails'
  const plates=[],prior=[]
  const light=enamelLight({fingers:true})
  const clay=clayMode(look),maps=clay?{}:enamelMaps()
  const folds=new T.MeshStandardMaterial({name:'Cuticles',roughness:.54,vertexColors:true})
  if(!clay){
    folds.transparent=true
    folds.onBeforeCompile=shader=>cuticleShader(shader,maps.roughnessMap)
  }
  let bySide=controls(digits),finish
  for(const map of fingerBeds(body)){
    const c=bySide[map.side]
    if(!c.fingerPlates)continue
    const bed=fingerBedSurface(map,rest,restRotations,c.fingerPlateContourFit>0)
    const shape=fingerPlate(map,bed,c)
    const enamel=new T.MeshPhysicalMaterial({name:'Fingernail enamel',vertexColors:true,...maps})
    const film=clay?null:nailFilm(body,map,shape.thick)
    if(film){
      enamel.clearcoatNormalMap=maps.normalMap
      enamel.clearcoatNormalScale.setScalar(.92)
      enamel.clearcoatRoughnessMap=maps.roughnessMap
    }
    const plate=new T.Mesh(shape.geo,clay?[mesh.material,mesh.material]:[enamel,folds])
    previewSurfaceMesh(plate)
    plate.name=map.side+' '+map.id+' nail'
    plate.userData.fingerJoint=map.jointName
    plate.matrixAutoUpdate=false
    plate.castShadow=plate.receiveShadow=true
    group.add(plate)
    plates.push({...shape,map,plate,enamel,film,frame:bed.frame})
    if(features)for(const i of map.mask){
      prior.push([i,features.getW(i)])
      features.setW(i,0)
    }
  }
  if(features)features.needsUpdate=true
  mesh.add(group)
  function update(positions,joints){
    for(const {plate,map,frame,film} of plates){
      const {origin,x,y,z}=fingerFrame(map,positions,frame)
      film?.update(joints,frame)
      plate.matrix.makeBasis(x,y,z).setPosition(origin)
      plate.matrixWorldNeedsUpdate=true
    }
  }
  function recolor(look,next=bySide){
    bySide=next
    light(look,plates)
    const skin=creatorSkin(look)
    const key=JSON.stringify([look.skin,look.nailColor,look.nailTint,
      skin&&[skin.FingernailTintColor,skin.FingernailTintIntensity,skin.FingernailRoughness,skin.FingernailMetallic],
      sides.map(s=>{
        const d=look.handDetail?.[s]
        return d&&[d.saturation,d.lightness,d.cool,d.cuticleWarmth,d.tipWarmth]
      }),
      sides.map(s=>Object.entries(bySide[s]).filter(([k])=>layer.test(k)))])
    if(key===finish)return
    for(const p of plates)paint(p,bySide[p.map.side],look)
    finish=key
  }
  function dispose(){
    if(bindings.get(mesh)!==api)return
    group.removeFromParent()
    for(const {geo,enamel} of plates){geo.dispose();enamel.dispose()}
    maps.normalMap?.dispose()
    maps.roughnessMap?.dispose()
    folds.dispose()
    if(features){
      for(const [i,value] of prior)features.setW(i,value)
      features.needsUpdate=true
    }
    bindings.delete(mesh)
  }
  function changed(next,rotations=body.jointRotation){
    if(restRotations!==rotations)for(const {map} of plates){
      const k=4*map.joint
      for(let i=k;i<k+4;i++)if(restRotations[i]!==rotations[i])return true
    }
    if(rest===next)return false
    for(const {map} of plates)for(const i of map.indices){
      const k=3*i
      if(rest[k]!==next[k]||rest[k+1]!==next[k+1]||rest[k+2]!==next[k+2])return true
    }
    return false
  }
  const api={update,recolor,dispose,changed,group,key:shapeKey(bySide,look)}
  bindings.set(mesh,api)
  recolor(look)
  update(rest)
  return api
}

export function syncFingerNails({body,mesh,m,look,geometry}){
  const digits=m.digits??{}
  if(look.shade==='wire'||!sides.some(s=>(digits[s]?.fingerPlates??digits.fingerPlates)&&nailSupport(body,'fingers',s).status==='available')){
    disposeFingerNails(mesh)
    return
  }
  const bySide=controls(digits)
  let api=bindings.get(mesh)
  if(!api||api.key!==shapeKey(bySide,look)||api.changed(m.restPositions,m.restRotations))
    api=createFingerNails({body,mesh,rest:m.restPositions,restRotations:m.restRotations,digits,look,geometry})
  else api.recolor(look,bySide)
  api.update(m.positions,m.joints)
}
