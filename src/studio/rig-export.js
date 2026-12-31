import {preserveAccessoryImages} from '../accessories/images.mjs'
import {addAccessories} from '../accessories/runtime.mjs'
import {resolvedAccessories,accessoryFrame,visibleAccessories,requireFullRig} from '../accessories/assets.js'
import {globalScale} from '../character/global-scale.js'
import {portableDentition} from './enamel-export.js'
import {portableEye} from '../portrait/cornea.js'
import {performanceSettings} from '../head/performance.js'
import {bindLashCards,facialHairExport,portableLashCards,writeFiberMorphs} from './fiber-export.js'
import {expressionAtlas} from './expression-atlas.js'
import {expressionMetadata,faceCapabilities} from './face-capabilities.js'
import {imageCard,removeTextures} from './plain-materials.js'
import {portableTangents,shapeNormals} from '../rig/surface.js'
import {rigSupport} from '../rig/schema.js'
import {reduceGameRig} from '../rig/game.js'
import {neutralStockings,stockingBinder,visibleGarments,garmentReport,isFittedStocking} from '../rig/garments.js'
import {portableNailFilm} from '../extremities/finger-nail-film.js'
import * as T from 'three'
import {applySkin4} from '../math/mesh.js'
import {exportGeometry,bakeOutfit} from './bake.js'
import {readyGarmentMaps} from '../clothing/shader.js'
import {withTearPixels} from '../clothing/tear-render.js'
import {epicExportNotice} from '../epic/export-terms.js'
import {usesCharacterPackage} from '../character/export-source.js'
import {garmentBinder,importBinder,garmentCoverage,garmentMaterials,garmentOwner,garmentName,compactGarment,refineExportSurface} from '../clothing/export.js'

// Transform each world-space bind into a local transform without assuming
// storage order. The exported pose is the bind pose, preserving sculpt and
// nonlinear contact corrections already evaluated on the visible surface.
export function posedRig(b,m){
  const root=new T.Group();root.name='Skeleton'
  const rest=b.jointNames.map((name,i)=>new T.Matrix4().compose(
    new T.Vector3().fromArray(m.joints,3*i),new T.Quaternion().fromArray(m.rotations,i*4).normalize(),
    new T.Vector3().setScalar(m.scales?.[i]||1)
  ))
  const bones=b.jointNames.map(name=>Object.assign(new T.Bone(),{name}))
  for(let i=0;i<bones.length;i++){
    const parent=b.parents[i],bone=bones[i]
    const local=parent<0?rest[i]:rest[parent].clone().invert().multiply(rest[i])
    local.decompose(bone.position,bone.quaternion,bone.scale)
    ;(parent<0?root:bones[parent]).add(bone)
  }
  root.updateMatrixWorld(true)
  return {root,bones,skeleton:new T.Skeleton(bones)}
}
export function skinSurface(g,b,m){
  let skinIndices,skinWeights
  if(m.skin)({skinIndices,skinWeights}=applySkin4({...m.skin,baseIndex:b.baseIndex}))
  else{
    skinIndices=new Uint16Array(b.baseIndex.length*4);skinWeights=new Float32Array(skinIndices.length)
    for(let i=0;i<b.baseIndex.length;i++)for(let j=0;j<4;j++){
      skinIndices[i*4+j]=b.skinIndices[b.baseIndex[i]*4+j]
      skinWeights[i*4+j]=b.skinWeights[b.baseIndex[i]*4+j]
    }
  }
  for(let k=0;k<skinIndices.length;k+=4){
    let sum=0
    for(let j=0;j<4;j++)sum+=skinWeights[k+j]
    if(!(sum>0))throw Error('A vertex has no valid skin influences')
    for(let j=0;j<4;j++)skinWeights[k+j]/=sum
  }
  g.setAttribute('skinIndex',new T.BufferAttribute(skinIndices,4))
  g.setAttribute('skinWeight',new T.BufferAttribute(skinWeights,4))
}
function prepare(stage,...args){
  const collect=()=>prepareSource(stage,...args)
  return stage.figure.withSourcePortrait?stage.figure.withSourcePortrait(collect):collect()
}
function prepareSource(stage,title,resolution,rigged,assembly,shapes,items=[],textures=true,gameHair){
  const figure=stage.figure,b=figure.body,m=stage.model
  const out=new T.Group()
  out.name=title
  const {root,bones,skeleton}=assembly??(rigged?posedRig(b,m):{})
  if(rigged)out.add(root)
  const g=exportGeometry(figure)
  // Without a skin image there is nothing to project hair onto. Keep the strands.
  const look=textures||!['bake','both','hybrid'].includes(stage.look?.fiberOutput)?stage.look:{...stage.look,fiberOutput:'strands'}
  const fibers=facialHairExport(look,b,g,rigged?skeleton:null,assembly?'neutral':'posed',assembly?.fiberFit)
  if(fibers){
    out.userData.faceHair=fibers.manifest
    if(!textures)fibers.manifest.shading='Plain material without vertex color or opacity.'
  }
  const atlas=assembly&&textures&&expressionAtlas(stage,resolution)
  const material=rigged&&textures?bakeOutfit(stage,g,resolution,{
    expressionAtlas:atlas,
    onGroom:atlas=>{if(fibers)fibers.manifest.atlas=atlas}
  }):new T.MeshStandardMaterial({name:'Body'})
  if(rigged)skinSurface(g,b,m)
  if(!assembly&&m.refinement)refineExportSurface(g,m.refinement)
  const bind=(geometry,mat,name,garment=false)=>{
    let cards
    // Only known body parts participate in name-based face and shape layouts.
    if(!garment){
      assembly?.skin(geometry,name,shapes)
      if(rigged&&name==='Eyelash cards')portableLashCards(geometry,m.head?.layout.lashAtlas?.fans)
      if(rigged&&geometry.userData.lashBindings)cards=bindLashCards(geometry,b,g,assembly?.fiberFit)
      else assembly?.multi?.apply(geometry,name)
      if(assembly&&mat.normalMap)portableTangents(geometry,name==='Fitted body'?b.originalLayout:null)
      if(shapes&&name==='Fitted body')shapeNormals(geometry,b,m)
    }
    const mesh=rigged&&geometry.attributes.skinWeight?new T.SkinnedMesh(geometry,mat):new T.Mesh(geometry,mat)
    mesh.name=name;out.add(mesh)
    if(cards)mesh.userData.faceHair=cards
    if(mesh.isSkinnedMesh){
      mesh.bind(skeleton,new T.Matrix4())
      if(garment||!assembly?.multi||!assembly.mapping.has(name))mesh.normalizeSkinWeights()
      // Some cloth palettes pad a short row by repeating an existing joint
      // with weight zero. glTF reserves joint zero for unused components.
      const {skinIndex,skinWeight}=geometry.attributes
      for(let i=0;i<skinIndex.array.length;i++)if(!skinWeight.array[i])skinIndex.array[i]=0
    }
    return mesh
  }
  const origin=figure.group,local=new T.Matrix4(),owners=[]
  const head=bones?.[b.jointNames.indexOf('head')]
  const geometries=[g],baked=[],fabrics=garmentMaterials()
  let bindCloth,bindImport,cuticle
  function addGarment(geometry,mat,owner,name,inactiveMarks=0){
    const mesh=bind(geometry,mat,name,true)
    const {id,type}=owner
    mesh.userData.ultrahumanGarment={id,type,name:owner.name,snapshot:!assembly}
    if(inactiveMarks)mesh.userData.ultrahumanGarment.inactiveMarks=inactiveMarks
    owners.push(mesh.userData.ultrahumanGarment)
    return mesh
  }
  const collectHair=gameHair?.(figure,look,g,skeleton,local,mesh=>{
    geometries.push(mesh.geometry)
    baked.push(mesh.material)
    if(mesh.userData.faceHair)fibers?.manifest.layers.push(mesh.userData.faceHair)
    out.add(mesh)
  })
  function accessory(obj){
    if(obj.userData.accessory)return
    if(collectHair?.(obj))return
    if(!obj.isMesh||obj===figure.mesh||obj.userData.eyePreview)return
    if(obj.userData.faceFibers){
      // Peach fuzz is almost clear. As a solid mesh it would cover the face.
      if(!textures&&obj.userData.faceFibers.layer==='vellus')return
      const mesh=fibers?.collect(obj,new T.Matrix4().multiplyMatrices(local,obj.matrixWorld))
      if(mesh){
        geometries.push(mesh.geometry);baked.push(mesh.material)
        out.add(mesh)
      }
      return
    }
    if(obj.userData.portraitPreview)return
    if(!textures&&imageCard(obj.material)&&!garmentOwner(obj,origin))return
    if(obj.name==='Eyelash cards'&&fibers){
      if(fibers.manifest.output==='none')return
      fibers.manifest.layers.push({layer:'lashes',representation:'cards'})
    }
    const garment=garmentOwner(obj,origin)
    // stage.update has already fitted the outfit to the exported body.
    // Only stockings need the dedicated neutral shell and seam support.
    const joint=obj.userData.jewelryJoint
    const item=garment&&(obj.knitItem??items.find(item=>item.id===garment.id))
    if(assembly&&item&&isFittedStocking(item))return
    const geometry=obj.geometry.clone()
    geometry.applyMatrix4(new T.Matrix4().multiplyMatrices(local,obj.matrixWorld))
    geometries.push(geometry)
    if(garment){
      if(!compactGarment(geometry))return
      const name=garmentName(garment,obj)
      // Rigid pieces belong entirely to their chosen bone. Nearest-skin
      // weights would blend in a neighbouring finger on a closed hand.
      if(joint){
        const piece=addGarment(geometry,obj.material,garment,name)
        if(rigged)bones[b.jointNames.indexOf(joint)].attach(piece)
        return
      }
      let mat=obj.material
      if(rigged){
        if(obj.fitSamples){
          bindImport??=importBinder(b,g)
          bindImport(geometry,obj.fitSamples)
        }else{
          bindCloth??=garmentBinder(g)
          bindCloth(geometry)
        }
        if(item&&isFittedStocking(item)){
          if(!obj.knitShell)throw Error('Missing committed surface for “'+name+'”. Reopen this garment before exporting.')
          mat=fabrics.knit(mat,geometry,{resolution,name,shell:obj.knitShell,item})
        }else{
          garmentCoverage(geometry,mat)
          mat=fabrics.portable(mat,geometry)
          if([].concat(mat).some(m=>m.normalMap))portableTangents(geometry)
        }
      }
      addGarment(geometry,mat,garment,name)
      return
    }
    // Rigid nail plates follow the last phalanx in the exported skeleton.
    // Keep their two material groups out of the facial accessory binder.
    const plateJoint=obj.userData.toeJoint??obj.userData.fingerJoint
    if(plateJoint){
      const enamel=rigged&&obj.userData.fingerJoint&&portableNailFilm(geometry,obj.material[0])
      if(enamel){
        baked.push(enamel)
        // The studio can show the actual skin beneath the outer fold.
        // Keep a single opaque cuticle material on the portable rig.
        if(!cuticle){
          cuticle=obj.material[1].clone()
          cuticle.transparent=false
          baked.push(cuticle)
        }
      }
      const plate=new T.Mesh(geometry,enamel?[enamel,cuticle]:obj.material)
      plate.name=obj.name
      out.add(plate)
      if(rigged)bones[b.jointNames.indexOf(plateJoint)].attach(plate)
      return
    }
    const portable=geometry.userData.dental?(rigged&&portableDentition(geometry,obj.material)):
      (obj.name==='Left eye'||obj.name==='Right eye')&&portableEye(obj.material)
    if(!assembly&&portable?.mat?.normalMap)portableTangents(geometry)
    if(portable)baked.push(portable)
    const mesh=bind(geometry,portable?.mat??obj.material,obj.name||'Accessory')
    if(rigged&&head&&!mesh.isSkinnedMesh)head.attach(mesh)
  }
  function dispose(){
    fabrics.dispose()
    for(const geometry of geometries)geometry.dispose()
    for(const layer of baked)layer.dispose()
    for(const texture of new Set([material.map,material.roughnessMap,material.normalMap]))texture?.dispose()
    material.dispose();skeleton?.dispose()
  }
  try{
    const bodyMesh=bind(g,material,'Fitted body')
    if(atlas?.active){
      bodyMesh.userData.faceSkin=true
      assembly.skinSampler=atlas.sample
      assembly.writeFaceSkin=atlas.write
    }
    origin.updateMatrixWorld(true)
    local.copy(origin.matrixWorld).invert()
    origin.traverseVisible(accessory)
    if(assembly){
      let bindStocking
      neutralStockings(b,m,items,(item,obj,shell,inactiveMarks)=>{
        const geometry=shell.geometry.clone(),name=garmentName(item,obj)
        geometries.push(geometry)
        if(!compactGarment(geometry))throw Error('The stocking has no remaining faces.')
        bindStocking??=stockingBinder(b,g,bones.length)
        bindStocking(geometry,shell)
        const mat=fabrics.knit(obj.material,geometry,{resolution,name,shell,item})
        addGarment(geometry,mat,item,name,inactiveMarks)
      })
    }
    if(!textures)baked.push(...removeTextures(out))
    out.updateMatrixWorld(true)
    const garments=garmentReport(items,owners,assembly?.multi?'multi':assembly?'neutral':'posed')
    return {out,garments,dispose}
  }catch(error){dispose();throw error}
}
// Transform the export group once, after binding. The skeleton and every
// attachment inherit the same scale without changing the live scene.
function scaleExport(out,state){
  const scale=globalScale(state)
  if(scale===1)return
  out.scale.setScalar(scale)
  out.updateMatrixWorld(true)
}

export async function glb(stage,title,resolution,rig,{state=rig?.state,onGarments,textures=true}={}){
  const b=stage.figure.body,m=stage.model
  if(rig?.game)requireFullRig(state)
  const support=rigSupport(b,m,rig?.game?'game':rig?'animation':'glb',rig??{})
  if(support.status!=='available')throw Error(support.reason)
  await stage.figure.surface.library.ready()
  const {GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js')
  let assembly,stats
  if(rig&&b.assemble){
    assembly=b.assemble(posedRig(b,m),{model:m,portrait:stage.figure.portrait,shapes:rig.shapes})
    stats={changed:0}
  }else if(rig){
    const [{joinRig},{reduceWeights}]=await Promise.all([import('../rig/combined.js'),import('../rig/reduce.js')])
    const head=performanceSettings(rig.state)
    assembly=joinRig(posedRig(b,m),b,m,head)
    if(rig.game){
      stats={changed:0}
    }else if(rig.multi){
      const {multiWeightLayout}=await import('../rig/multi.js')
      assembly.multi=multiWeightLayout(assembly,b,m)
      stats={changed:0}
    }else{
      const {bodyMotionBasis,motionMetric}=await import('../rig/body-fit.js')
      await rig.progress?.('Reading motion samples…')
      const basis=await bodyMotionBasis(b,m,rig.state,t=>rig.progress?.('Sampling body motion · '+Math.round(t*100)+'%'))
      const metric=motionMetric(assembly,m,basis)
      if(stage.look?.faceFidelity===true&&stage.look.fiberOutput!=='none'){
        const {portableFiberFit}=await import('../rig/fiber-fit.js')
        assembly.fiberFit=portableFiberFit(assembly,rig.motion||rig.poseMix?null:basis)
      }
      const body=await metric.body(t=>rig.progress?.('Fitting body weights · '+Math.round(t*100)+'%'))
      stats=await reduceWeights(assembly,b,m,head,{metric,progress:t=>rig.progress?.('Fitting facial weights · '+Math.round(t*100)+'%')})
      stats.changed+=body
    }
    await rig.progress?.('Baking materials…')
  }
  await readyGarmentMaps(stage.figure.group)
  const items=visibleGarments(state)
  const hairOptions=rig?.game
  const gameHair=hairOptions?.hair||hairOptions?.cards?
    (await import('./game-hair.js')).gameHair.bind(null,hairOptions):null
  const {out,garments,dispose}=await withTearPixels(items,()=>prepare(stage,title,resolution,true,assembly,rig?.shapes,items,textures,gameHair))
  let disposeAccessories,restoreImages
  try{
    const animations=[]
    if(rig){
      const {animation,shapeReel}=await import('../rig/animation.js')
      if(rig.motion)animations.push(await animation(assembly,b,m,rig.state,rig.motion,(f,n)=>rig.progress?.('Sampling motion · '+(f+1)+' / '+n)))
      let mix
      if(rig.poseMix){
        const {exportPoseMix}=await import('../rig/pose-mix-export.js')
        mix=await exportPoseMix(assembly,b,m,rig.state,rig.poseMix,rig.progress,rig.motion?null:assembly.fiberFit)
      }
      if(assembly.fiberFit&&out.userData.faceHair)out.userData.faceHair.motionFit=await assembly.fiberFit.finish(rig.progress,animations[0]??mix?.clip,out)
      if(rig.reel&&rig.shapes?.length)animations.push(shapeReel(out,rig.poseGrid))
      out.userData.ultrahuman={version:1,units:'metres',bind:'A',...assembly.stats,optimized:stats.changed,
        maxInfluences:assembly.multi?.maximum||4,weightSets:assembly.multi?.sets||1,...expressionMetadata(rig)}
      if(rig.poseGrid)out.userData.ultrahuman.poseGrid=rig.poseGrid
      if(rig.gameMix){
        const {reducedMixClip}=await import('../rig/pose-mix-export.js')
        out.userData.ultrahuman.poseMix=rig.gameMix
        animations.push(reducedMixClip(out,rig.gameMix,b.head,assembly.skinSampler))
      }
      if(mix){
        out.userData.ultrahuman.poseMix=mix.model
        animations.push(mix.clip)
      }
      for(const layer of out.userData.faceHair?.layers??[]){
        const rigInfo=out.userData.ultrahuman
        rigInfo.maxInfluences=Math.max(rigInfo.maxInfluences,layer.maxInfluences??0)
      }
      if(rig.game){
        reduceGameRig(out,assembly,typeof rig.game==='object'?rig.game:undefined)
      }
      if(rig.lod){
        const {optimizeGameScene}=await import('../rig/optimize.js')
        await optimizeGameScene(out,typeof rig.lod==='object'?rig.lod:{ratio:rig.lod})
      }
      await rig.progress?.('Writing animation rig…')
    }
    if(garments.included.length||garments.omitted.length)out.userData.ultrahumanGarments=garments
    if(out.userData.faceHair){
      const kind=rig?.game?'game':rig?.performance?'performance':rig?'animation':'glb'
      const capabilities=faceCapabilities(stage.look,kind,{textures})
      if(!out.getObjectByName('Left eye')&&!out.getObjectByName('Right eye'))capabilities.eyes='Omitted'
      if(!out.getObjectByName('Teeth'))capabilities.mouth='Omitted'
      if(out.userData.faceHair.layers.some(l=>l.representation==='solid'))capabilities.hair='Solid brows or lashes with facial blendshapes'
      if(!out.userData.faceHair.layers.length)capabilities.hair='Omitted'
      capabilities.clips=animations.length
      capabilities.shapes=rig?.shapes?.length??0
      out.userData.faceFidelity=capabilities
    }
    onGarments?.(garments)
    const credits=usesCharacterPackage(b,state,rig?.speech?'voice':'glb')?epicExportNotice:[]
    const exporter=new GLTFExporter()
    exporter.register(writer=>({
      beforeParse(){
        if(credits.length)writer.json.asset.copyright=credits.join('\n').trim()
        assembly?.writeFaceSkin?.(writer)
      },
      writeMesh(mesh,definition){
        // Some importers name a skinned object after its mesh data and
        // keep the glTF node name only on an empty parent.
        if(mesh.userData.accessory||out.userData.faceHair&&(mesh.name==='Fitted body'||mesh.userData.faceHair))definition.name=mesh.name
        writeFiberMorphs(writer,mesh,definition)
      }
    }))
    const vrm=rig?.game?.vrm
    const avatar=vrm&&(await import('../rig/vrm.js')).prepareVrm(out,assembly,{
      ...vrm,name:state.name?.trim()||title,scale:globalScale(state)
    })
    if(visibleAccessories(state)){
      const items=await resolvedAccessories(state,b.jointNames,{textures})
      if(textures)restoreImages=preserveAccessoryImages(items)
      disposeAccessories=await addAccessories(T,out,items,animations,accessoryFrame(b,m))
      if(out.userData.faceFidelity)out.userData.faceFidelity.clips=animations.length
    }
    if(!avatar)scaleExport(out,state)
    const bytes=new Uint8Array(await exporter.parseAsync(out,{binary:true,onlyVisible:true,trs:true,animations}))
    const orderTextures=stage.look?.faceFidelity===true
    if(!rig&&!orderTextures&&!restoreImages)return bytes
    const {compactGlb}=await import('../rig/sparse.js')
    const file=compactGlb(bytes,{orderTextures,posed:!rig,restoreImages})
    return avatar?avatar(file):file
  }finally{disposeAccessories?.();dispose()}
}
export async function obj(stage,title,state){
  requireFullRig(state)
  const {OBJExporter}=await import('three/addons/exporters/OBJExporter.js')
  const {out,dispose}=prepare(stage,title,null,false)
  try{
    scaleExport(out,state)
    return new OBJExporter().parse(out)
  }finally{dispose()}
}
