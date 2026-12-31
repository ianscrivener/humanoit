import {bodyFrameScore} from '../character/body-controls.js'
import {updateAnimeUniforms} from './anime-lighting.js'
import {updateSkinHighlights} from '../skin/material.js'
import {resolvePipeline} from './preview-pipelines.js'
import {animeAttachment} from '../portrait/anime.js'
import {animeHair} from '../portrait/anime-hair.js'
import {eyeAccessories} from '../portrait/anime-accessories.js'
import {garmentMeshes} from './garment-meshes.js'
import {neckSurface} from '../portrait/anime-neck.js'
import {createToeRefinement} from '../extremities/toe-refinement.js'
import {createFootDetail,coveredFootDetail} from '../extremities/foot-detail.js'
import {updateCalfRelief} from '../extremities/calf-relief.js'
import {createHandDetail,raisedFingernails} from '../extremities/hand-detail.js'
import {syncToePlates,disposeToePlates,recolorToePlates} from '../extremities/toe-plates.js'
import {syncFingerNails,disposeFingerNails,recolorFingerNails} from '../extremities/finger-nails.js'
import {expand,normals} from '../math/mesh.js'
import {flowShading} from '../character/surface-flow.js'
import {contactSurface} from './contact-surface.js'
import {knitNormals} from './base-layer.js'
import {eyePreview} from '../portrait/eye-preview.js'
import {hairStudio} from '../hair-studio/index.js'
import {createStrandShadows} from '../hair-studio/strand-shadow.js'
import * as T from 'three'
import {fiberShadows} from '../portrait/fiber-shadow.js'
import {createPortrait} from '../portrait/index.js'
import {createWardrobe} from '../wardrobe/index.js'
import {garmentSupport} from '../clothing/support.js'
import {createSkirt} from '../skirt/index.js'
import {createSurface,studioLook} from './fabric.js'
import {inheritSource} from './material-slots.js'
import {eyeKeys} from '../portrait/eye-settings.js'
import {lashDefaults} from '../portrait/head-properties.js'
import {hiddenSkin} from './hidden-skin.js'
import {HEAD} from '../head/archive.js'

// The source switch gates the whole material pass, independently of
// slot assignment. Keep clothes, pose, camera and authored values unchanged.
const defaultInputs=Object.fromEntries([...Object.keys(studioLook).filter(k=>/^(skin|nail|lip)/.test(k)),...eyeKeys].map(k=>[k,studioLook[k]]))
export function materialView(look){
  if(inheritSource(look))return look
  return {...look,...defaultInputs,skinSource:'studio',eyeSource:'studio',faceMap:null,lipMap:null,
    textureOverrides:false,creatorSkin:null,creatorMakeup:null,creatorDental:undefined,
    creatorLashes:{...lashDefaults,bEnableGrooms:look.creatorLashes?.bEnableGrooms??lashDefaults.bEnableGrooms}}
}
// The temporary standing routine has no decoded garment group, but it
// shares the final player's presentation path. Ordinary pose edits and
// unrecorded clip playback retain the interactive update path.
export function isDynamicFrame(frame){
  return !!(frame?.preview||frame?.routinePreview)
}

export function updateBodyBounds(geometry,frame,editing=false){
  geometry.computeBoundingBox()
  const position=geometry.attributes.position
  if(editing||frame.preview||frame.blendPreview){
    geometry.boundingBox.getBoundingSphere(geometry.boundingSphere??=new T.Sphere())
  }else if(!geometry.morphAttributes.position&&position?.isBufferAttribute&&position.itemSize===3&&position.array instanceof Float32Array){
    // Keep the same tight picking sphere as computeBoundingSphere without
    // its second bounding-box scan. Body positions are packed XYZ triples.
    const sphere=geometry.boundingSphere??=new T.Sphere()
    const {x,y,z}=geometry.boundingBox.getCenter(sphere.center)
    const p=position.array
    let radius2=0
    for(let i=0;i<p.length;i+=3){
      const dx=x-p[i],dy=y-p[i+1],dz=z-p[i+2]
      radius2=Math.max(radius2,dx*dx+dy*dy+dz*dz)
    }
    sphere.radius=Math.sqrt(radius2)
  }else geometry.computeBoundingSphere()
}

export async function createFigure(body) {
  let smoothKnit,seatNormals
  const geometry=new T.BufferGeometry()
  geometry.setIndex(new T.BufferAttribute(body.triangles||body.indices,1))
  const surface=await createSurface(body,{studio:true})
  // The UV baker compiles fabricGLSL separately and retains the export layer.
  surface.material.defines.STUDIO_PREVIEW=1
  // A viewport-only sculpt material. The fitted material stays ready for UV baking.
  const clay=new T.MeshStandardMaterial({name:'Plain clay',color:new T.Color(.48,.477,.485),roughness:.72})
  for(const [key,attr] of Object.entries(surface.attributes))geometry.setAttribute(key,attr)
  const mesh=new T.Mesh(geometry,surface.material)
  mesh.castShadow=mesh.receiveShadow=true
  mesh.name='Fitted body'
  const group=new T.Group()
  group.add(mesh)
  const portrait=body.engine==='epic'?createPortrait(body,surface.uniforms.eyeClosure.value,surface.uniforms.lashShadow):null
  const studio=portrait?hairStudio(body,portrait.group):null
  // Before fiberShadows, which chains the earlier onBeforeRender.
  const underCloth=hiddenSkin(mesh,HEAD)
  if(portrait)fiberShadows(mesh,portrait)
  const strandShadows=studio&&createStrandShadows(group,studio,surface)
  const skirt=body.engine==='epic'?createSkirt(body):null
  const wardrobe=body.engine==='epic'?createWardrobe(body):null
  if(wardrobe)group.add(wardrobe.group)
  if(portrait)group.add(portrait.group)
  if(skirt)group.add(skirt.group)
  // Keep simulation, picking and sculpting on welded points. Only expand the
  // render mesh at UV seams for materials that sample the texture tiles.
  const contact=contactSurface(),tips=createToeRefinement(body),neck=neckSurface()
  let anime,illustratedHair,eyewear
  let first=true,preview,current,split,patch,mapped=geometry,slotUVs=false
  function show(source){
    underCloth.restore()
    mapped=contact.update(source,patch)
    mesh.geometry=neck.update(mapped,anime)
  }
  function syncMapped(){
    surface.animeNormals(geometry.attributes.normal,geometry.attributes.position)
    const bodyUVs=surface.uniforms.bodyDetailMap.value&&mesh.material===surface.material&&surface.uniforms.clayMode.value===0
    if(!(bodyUVs||surface.overrides.enabled||surface.makeup.enabled||slotUVs)||body.engine!=='epic'){return show(geometry)}
    const indices=body.baseIndex
    if(!split){
      split=new T.BufferGeometry()
      split.setIndex(new T.BufferAttribute(body.indices,1))
      const uv=body.tileUV?body.uv:Float32Array.from(body.uv,(v,i)=>i%2?v:v*.5)
      split.setAttribute('uv',new T.BufferAttribute(uv,2))
      if(body.tileUV)split.setAttribute('tileUV',new T.BufferAttribute(body.tileUV,2))
      split.userData.toWelded=indices
    }
    for(const [key,attr] of Object.entries(geometry.attributes)){
      let dst=split.attributes[key]
      const stride=attr.itemSize
      if(!dst){
        dst=new T.BufferAttribute(new attr.array.constructor(indices.length*stride),stride,attr.normalized)
        split.setAttribute(key,dst)
      }else if(dst.sourceVersion===attr.version&&dst.source===attr.array)continue
      if(stride===3)expand(attr.array,indices,dst.array)
      else for(let j=0,k=0;j<indices.length;j++){
        const s=indices[j]*stride
        for(let c=0;c<stride;c++)dst.array[k++]=attr.array[s+c]
      }
      if(key==='optics'&&body.lining)for(let i=0;i<indices.length;i++)dst.setZ(i,body.lining[i])
      dst.sourceVersion=attr.version;dst.source=attr.array;dst.needsUpdate=true
    }
    split.boundingSphere=geometry.boundingSphere
    split.boundingBox=geometry.boundingBox
    show(split)
  }
  function animateEyes(sample,settings){
    if(anime?.group.visible)return anime.gaze(current,sample)
    if(!sample){
      if(!preview)return false
      preview.restore();preview=null
      surface.motion.frame(current.head.raw)
    }else{
      if(!portrait?.group.visible||!current?.head)return false
      preview??=eyePreview(body,geometry,portrait,current,settings)
      surface.motion.frame(preview.update(sample))
    }
    syncMapped()
    return true
  }
  function fittedNormals(source,tailored){
    smoothKnit??=knitNormals(body)
    const normals=smoothKnit(source)
    if(!tailored||body.engine!=='epic')return normals
    seatNormals??=knitNormals(body,true)
    return seatNormals(normals)
  }
  function exportNormals(){
    const normal=geometry.attributes.normal
    if(!surface.uniforms.baseLayer.value)return normal
    return new T.BufferAttribute(fittedNormals(normal.array,surface.uniforms.tailored.value),3)
  }
  // Exporters use Creator topology, UVs and accessories. Supply the
  // original untrimmed surface for synchronous geometry collection only.
  function withSourcePortrait(collect){
    if(!anime?.group.visible)return collect()
    const trimmed=mesh.geometry
    mesh.geometry=mapped
    anime.group.visible=false
    portrait.face.visible=true
    illustratedHair.present(false)
    try{return collect()}
    finally{
      mesh.geometry=trimmed
      anime.group.visible=true
      portrait.face.visible=false
      illustratedHair.present(true)
    }
  }
  const shadeFlow=flowShading(body)
  function setSurface(m){
    if(anime?.group.visible)anime.surface(m)
    const shading=shadeFlow?shadeFlow(m.positions,m.normals):m.normals
    for(const [key,src] of [['position',m.positions],['normal',shading]]){
      if(!geometry.attributes[key])geometry.setAttribute(key,new T.BufferAttribute(src,3).setUsage(T.DynamicDrawUsage))
      else {geometry.attributes[key].array=src;geometry.attributes[key].needsUpdate=true}
    }
  }
  function previewSurface(m){
    surface.shadows.update(group)
    setSurface(m)
    // Partial sculpt previews have no newly posed nails or toe normals.
    if(!patch?.seated)patch=current.refinement
    syncMapped()
  }
  function syncDigits(m,look){
    syncFingerNails({body,mesh,m,look,geometry})
    const plates=syncToePlates({body,mesh,m,look,geometry})
    patch=tips.update(m,look,plates)
    if(patch?.seated)setSurface(patch.seated)
    syncMapped()
  }
  let detail,detailKey,detailRest,detailPositions,detailNormals
  let hands,handKey,handRest
  function update(m,look=studioLook,contactOnly=false){
    underCloth.set(look.hiddenSkin,m.positions.length/3)
    surface.uniforms.shinDefinition.value=m.shinDefinition??0
    updateCalfRelief(surface.uniforms,m)
    const settings=body.engine==='epic'&&coveredFootDetail(look.footDetail,m.digits)
    if(settings&&settings!==look.footDetail)look={...look,footDetail:settings}
    const key=settings&&Object.keys(settings).length?JSON.stringify(settings):''
    if(key!==detailKey||key&&detailRest!==m.restPositions&&!detail.sameRest(m.restPositions)){
      detail?.dispose()
      detailKey=key
      detail=key?createFootDetail({body,mesh:{geometry},rest:m.restPositions,settings}):null
    }
    detailRest=m.restPositions
    const skin=body.engine==='epic'&&look.handDetail
    const handSettings=skin&&Object.keys(skin).length?JSON.stringify([
      skin,raisedFingernails(m.digits,'left'),raisedFingernails(m.digits,'right')
    ]):''
    if(handKey!==handSettings){
      hands?.dispose()
      handRest=m.restPositions
      handKey=handSettings
      hands=handSettings?createHandDetail({body,mesh:{geometry},rest:handRest,settings:skin,digits:m.digits}):null
    }else if(hands&&handRest!==m.restPositions){
      handRest=m.restPositions
      hands.rebind(handRest)
    }
    if(hands&&!hands.displaced)hands.update(m)
    if(detail||hands?.displaced){
      // Keep all sculpt, simulation and undo buffers in their authored state.
      detailPositions??=new Float32Array(m.positions.length)
      detailNormals??=new Float32Array(m.normals.length)
      detailPositions.set(m.positions)
      detail?.update({positions:detailPositions,digits:m.digits,time:performance.now()*.001,
        seatMask:m.seatMask,pressure:m.footPressure??m.dynamics?.pressure,covered:look.fittedStockings||look.closedFootwear})
      if(hands?.displaced)hands.update({positions:detailPositions,normal:m.normals})
      // Face playback already computed exact welded normals. Contact
      // and simulation can replace them while retaining the face flag.
      const faceOnly=m.facePlayback&&!m.garmentPressure&&!m.dynamics&&!m.refinement
      if(hands?.displaced){
        // The hand and foot patches are disjoint. Keep authored normals
        // on the rest of the body, including simulated contact surfaces.
        detail?.shade(detailPositions,m.normals,detailNormals)
        hands.shade(detailPositions,detail?detailNormals:m.normals,detailNormals)
      }else if(look.bodyEditing||isDynamicFrame(m)||faceOnly)detail.shade(detailPositions,m.normals,detailNormals)
      else normals(detailPositions,body.triangles,detailNormals)
      m={...m,positions:detailPositions,normals:detailNormals}
    }
    const custom=portrait&&look.renderStyle==='anime'&&look.animeFace===true&&look.shade==='studio'&&m.head&&m.restPositions&&m.restJoints&&m.restRotations
    if(custom){
      if(!anime){
        anime=animeAttachment(body)
        illustratedHair=animeHair(body,portrait,studio,anime)
        eyewear=eyeAccessories(anime)
        group.add(anime.group)
        // The alternate Side mesh shares this material with the live figure.
        surface.material.onBeforeRender=(_,scene,camera)=>anime.projectChin(surface.uniforms,camera)
      }
      anime.update(m,materialView(look))
    }
    if(anime)anime.group.visible=!!custom
    current=m
    surface.shadows.update(group)
    setSurface(m)
    updateBodyBounds(geometry,m,look.bodyEditing)
    look=materialView(look)
    if(contactOnly&&!first&&!preview){
      surface.motion.frame((m.head??m.rest?.head)?.raw,body.head?.rawControls,look)
      syncDigits(m,look)
      return
    }
    preview=null
    const dressed=look.clothing!==false
    const sculpt=!dressed&&look.shade!=='studio'
    mesh.material=sculpt?clay:surface.material
    if(sculpt)plainClay(look)
    const mode=look.shade==='rig'?'clay':look.shade
    const frame=bodyFrameScore(body,m)
    const covered=look.showHair===false||dressed&&look.head&&look.head!=='none'
    const options=portrait&&{...look,mode,frame,hair:covered?'none':look.hair,skin:new T.Color(look.skin),hairColor:new T.Color(look.hairColor)}
    const dirty=portrait?.update(m,options)
    if(portrait)portrait.face.visible=!custom
    studio?.update(m,look,!covered&&mode!=='wire')
    illustratedHair?.update(m,options)
    // The material switch can disable the source maps. Slot selection still needs both UV tiles.
    slotUVs=look.creatorMaterials?.enabled===true
    surface.update(look,dirty||first?portrait?.tint:null,!!custom,m.head??m.rest?.head??null)
    syncDigits(m,look)
    if(skirt){
      skirt.group.visible=dressed&&!!look.skirt&&(!look.bottom||look.bottom==='none')&&
        garmentSupport(body,m,{type:'skirt'}).status==='available'
      if(skirt.group.visible)skirt.update(m,{mode,color:new T.Color(look.shorts),trim:new T.Color(look.trim),length:look.skirtLength*.01})
    }
    wardrobe?.update(m,look)
    first=false
  }
  function plainClay(look){
    const p=look.shade==='clay'?(look.clayShading??look.pipelineSettings?.clay):null
    if(p?.tint&&p.tint!=='#b8b8b9')clay.color.set(p.tint)
    else clay.color.setRGB(.48,.477,.485)
    clay.roughness=(p?.roughness??72)*.01
  }
  function updateClayShading(look){
    plainClay(look)
    surface.updateClayShading(look)
  }
  function updateAnimeShading(look){
    updateAnimeUniforms(surface.uniforms,look)
    anime?.shading(look)
  }
  function updateRealisticShading(look){
    const view=materialView(look)
    updateSkinHighlights(surface.uniforms,view)
    recolorToePlates(mesh,view)
    recolorFingerNails(mesh,view)
  }
  function updatePolish(look){
    // Inline polish edits arrive directly from the project without the
    // stage projection. Retain the same exposure and catchlight as playback.
    const view=materialView(resolvePipeline(look).look)
    surface.updatePolish(view)
    recolorToePlates(mesh,view)
    recolorFingerNails(mesh,view)
  }
  function dispose(){
    neck.dispose();illustratedHair?.dispose();anime?.dispose()
    strandShadows?.dispose()
    tips.dispose();patch=null
    detail?.dispose();hands?.dispose();disposeToePlates(mesh);disposeFingerNails(mesh)
    group.removeFromParent();contact.dispose();split?.dispose();geometry.dispose();surface.material.dispose();clay.dispose()
    studio?.dispose();portrait?.dispose();skirt?.dispose();wardrobe?.dispose()
  }
  return {body,group,mesh,geometry,portrait,studio,strandShadows,skirt,wardrobe,surface,
    preparePortraitFit(){
      if(anime?.group.visible)return eyewear(garmentMeshes(group,current.preview,'eyes'),current.restPositions)
    },
    get animeFaceActive(){return anime?.group.visible===true},
    update,previewSurface,updatePolish,updateRealisticShading,updateAnimeShading,updateClayShading,exportNormals,withSourcePortrait,animateEyes,dispose}
}
