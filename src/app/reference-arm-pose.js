import {BufferGeometry,Mesh} from 'three'
import {disposeFingerNails,fingerNailGroup,syncFingerNails} from '../extremities/finger-nails.js'
import {createPoser} from '../posing/index.js'
import {stanceSolver} from '../epic/stance.js'
import {createExtremities} from '../extremities/index.js'
import {poseTorso} from '../epic/torso.js'
import {normals} from '../math/mesh.js'
import {animeGuidePass} from '../studio/anime-lighting.js'
import {calculate} from './models.js'
import {drawingReferences} from './reference-data.js'

function standing(s){
  return s.pose==='relaxed'&&s.amount===100&&!s.poseOffsets&&s.poseGround==null&&
    !Object.keys(s.translations).length
}

export function referenceArmPose(s){
  if(!standing(s)||!drawingReferences(s)||s.look.sideArmPose===false)return null
  return s.attachments?.referenceSide?.armPose??null
}

// A moving layer, garment simulation or an interactive skeleton is bound to
// the shared pose. Never display detached sleeves, jewelry or live handles.
export function sideArmPoseAvailable(ctx){
  const {s,stage,model}=ctx
  return s.engine==='epic'&&standing(s)&&!!model?.rest&&drawingReferences(s)&&
    !!s.attachments.referenceSide?.armPose&&stage.model===model&&
    !ctx.motion?.active&&!ctx.motion?.dynamic&&!ctx.footLift?.active&&!ctx.bodyPreview&&
    ctx.tab!=='Pose'&&!(ctx.tab==='Hands'&&ctx.sub==='Pose')&&
    (s.look.clothing===false||(!s.look.outer||s.look.outer==='none')&&!s.wardrobe?.items?.some(i=>i.visible))
}

// The live identity evaluator reuses its output arrays. Give each consumer
// its own FK, digit and normal buffers, reading only the fitted bind and skin.
// As in the main evaluator, output pose arrays last until the next evaluation.
export function createReferenceArmPoser(body){
  let pose,limbs,normal
  return (s,model)=>{
    const override=referenceArmPose(s)
    if(!override||!model?.rest||body.engine!=='epic')return model
    pose??=stanceSolver(body,createPoser(body))
    limbs??=createExtremities(body)
    normal??=new Float32Array(model.positions.length)
    const state={...s,angles:{...s.angles,...override.angles},digits:{...s.digits,...override.digits}}
    // Use the editor's pose settings, grounding and manual root correction.
    return calculate({contactBody:body,evaluate(_,id,options){
      const {rest}=model,{digits,amount,ground}=options
      const angles=limbs.angles(digits,options.angles,id,amount)
      const result=pose(rest,id,{...options,angles,previewSkin:model.skin})
      const frame=limbs.finish(result,digits,{rest,ground})
      poseTorso(body,rest,frame)
      return {...model,...frame,digits,normals:normals(frame.positions,body.triangles,normal)}
    }},state)
  }
}

// Start with the actual displayed surface, including UV seams, contact toes,
// local detail and the neck cut. Transfer only the change in skinned surface
// between poses. Subdivision vertices added at the feet stay where they are.
function updateSurface(geometry,source,base,side,guide){
  const {toWelded,contactLayout}=source.userData
  const count=contactLayout?.base??source.attributes.position.count
  for(const [key,attr] of Object.entries(source.attributes)){
    const dst=geometry.attributes[key]
    dst.array.set(attr.array)
    if(key==='position'||key==='normal'){
      const field=key==='position'?'positions':'normals'
      const a=base[field],b=side[field],p=dst.array
      for(let i=0;i<count;i++){
        const j=(toWelded?toWelded[i]:i)*3,k=i*3
        p[k]+=b[j]-a[j]
        p[k+1]+=b[j+1]-a[j+1]
        p[k+2]+=b[j+2]-a[j+2]
      }
    }
    dst.needsUpdate=true
  }
  guide?.(geometry.attributes,toWelded,count)
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
}

// The guide is a normal delta in the posed frame. Evaluate it on Side's
// detailed surface, welding UV duplicates but retaining the copied guide
// on any extra contact vertices. All scratch buffers belong to this view.
function sideGuide(body){
  const pass=animeGuidePass(body)
  let points,directions,packed
  return ({position,normal,animeGuide},map,count)=>{
    const p=position.array,n=normal.array,out=animeGuide.array
    if(!map)return pass(p,n,out)
    points??=new Float32Array(body.anchor.length)
    directions??=new Float32Array(body.anchor.length)
    packed??=new Float32Array(body.anchor.length/3*4)
    for(let i=0;i<count;i++){
      const j=3*map[i],k=3*i
      points[j]=p[k];points[j+1]=p[k+1];points[j+2]=p[k+2]
      directions[j]=n[k];directions[j+1]=n[k+1];directions[j+2]=n[k+2]
    }
    pass(points,directions,packed)
    for(let i=0;i<count;i++){
      const j=4*map[i],k=4*i
      out[k]=packed[j];out[k+1]=packed[j+1];out[k+2]=packed[j+2];out[k+3]=packed[j+3]
    }
  }
}

// A private mesh is used for both raycasts and the Side render. The live
// body, its GPU attributes and the pose solver are never written by Side.
export function createReferenceArmView(body){
  const pose=createReferenceArmPoser(body)
  let previous,override,frame,mesh,source,layout,revision,wire,shadow,light
  let shade,normalRevision,guide
  function release(){
    if(mesh){
      disposeFingerNails(mesh)
      mesh.geometry.dispose()
      mesh=null
    }
    wire?.dispose();wire=null
    shadow?.dispose();shadow=null
  }
  function update(ctx){
    const {stage,s,model}=ctx
    const main=stage.figure.mesh,geometry=main.geometry,arm=referenceArmPose(s)
    const changed=previous!==model||override!==arm
    if(changed){
      frame=pose(s,model)
      previous=model;override=arm
    }
    if(source!==geometry||geometry.userData.contactLayout!==layout){
      release()
      source=geometry
      mesh=new Mesh(source.clone(),main.material)
      layout=source.userData.contactLayout
      revision=null
      mesh.name='Side arm pose'
    }
    mesh.material=main.material
    mesh.matrixWorld.copy(main.matrixWorld)
    const {position,normal,animeGuide}=geometry.attributes
    if(changed||shade!==stage.look.shade||revision!==position.version||normalRevision!==normal.version){
      const anime=stage.look.shade==='studio'&&animeGuide&&body.topology
      if(anime)guide??=sideGuide(body)
      updateSurface(mesh.geometry,source,model,frame,anime?guide:null)
      // The copied surface already has the correct nail mask, even if its
      // vertex order differs from the welded body used for attachment.
      syncFingerNails({body,mesh,m:frame,look:stage.look,geometry:{attributes:{}}})
      if(stage.look.shade==='wire'&&!wire){
        const guides=stage.scene.getObjectByName('Topology guides').geometry
        wire=new BufferGeometry()
        wire.setIndex(guides.index.clone())
        wire.setDrawRange(guides.drawRange.start,guides.drawRange.count)
        wire.setAttribute('position',mesh.geometry.attributes.position)
      }
      shade=stage.look.shade
      revision=position.version
      normalRevision=normal.version
      if(shadow)shadow.needsUpdate=true
    }
  }
  function render(stage,camera){
    const {renderer,scene,figure}=stage,main=figure.mesh
    const nails=fingerNailGroup(main),visible=nails?.visible,plates=fingerNailGroup(mesh)
    const lines=stage.look.shade==='wire'&&scene.getObjectByName('Topology guides'),original=lines?.geometry
    const key=stage.light.activeKey,shared=key.shadow,pending=renderer.shadowMap.needsUpdate
    try{
      // Borrow the studio's exact material, head, hair and other attached
      // details for this single cell, and keep its shadow target separate.
      main.geometry=mesh.geometry
      if(nails)nails.visible=false
      if(plates)main.add(plates)
      if(lines)lines.geometry=wire
      if(light!==key||!shadow){
        shadow?.dispose()
        light=key;shadow=shared.clone();shadow.needsUpdate=true
      }
      if(shadow.needsUpdate){shadow.copy(shared);shadow.needsUpdate=true}
      key.shadow=shadow
      renderer.shadowMap.needsUpdate=shadow.needsUpdate
      renderer.render(scene,camera)
      mesh.matrixWorld.copy(main.matrixWorld)
    }finally{
      key.shadow=shared
      renderer.shadowMap.needsUpdate=pending
      if(lines)lines.geometry=original
      if(plates)mesh.add(plates)
      if(nails)nails.visible=visible
      main.geometry=source
    }
  }
  return {body,update,render,dispose:release,get model(){return frame},get mesh(){return mesh}}
}
