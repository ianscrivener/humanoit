import {previewSurfaceMesh} from './preview-geometry.js'
import {poseProjectGeometry,projectAnchorPose,preservesProjectShape,rigidClearance} from './project-geometry.js'
import {nightDesigns} from './night.js'
import {garmentSlot,templates,usesPulloverGrid} from './definitions.js'
import {contactPanels,supportsPullover} from './pullover-contact.js'
import {restFit} from './rest-fit.js'
import {sweaterBody,bindSweaterCollar} from './sweater-body.js'
import {sweaterSleeves} from './sweater-sleeves.js'
import {BufferAttribute,BufferGeometry,Group,Mesh,Vector3} from 'three'
import {cutKey,drapeKey,fitKey,fullFitKey,readDrape} from './drape.js'
import {bind} from './tailored-bind.js'
import {bindGarment} from './leg-bind.js'
import {createPoser} from '../posing/index.js'
import {bodyColliders} from './cloth-contact.js'
import {fittingBody} from './support.js'
import {stretchCuts,cutPanels,project} from './stretch-fit.js'
import {followWearer,wearerFit} from './wearer-fit.js'
import {queueWearerFit} from './wearer-queue.js'
import {ownSkin,seamNormals} from './own-skin.js'
import {normals} from '../math/mesh.js'
import {jacketBody} from './jacket-body.js'
import {jacketSleeves} from './jacket-sleeves.js'
import {jacketCollar} from './jacket-collar.js'
import {jacketBows} from './jacket-bows.js'
import {createGarmentMaterial,updateGarmentMaterial} from './shader.js'


const cuts={...stretchCuts,sweater:[sweaterBody,sweaterSleeves],jacket:[jacketBody,jacketSleeves,jacketCollar,jacketBows]}

// Cut in the model's spread-arm pose, even when loading a saved walking pose.
// Keep a private copy because the body solver reuses its output arrays.
function spreadArms(body,model){
  const wrist=body.jointNames.indexOf('hand_l')*3,arm=body.jointNames.indexOf('upperarm_l')*3
  return Math.abs(model.joints[wrist+1]-model.joints[arm+1])<.065&&model.joints[wrist]>.49
}
export function fittingPose(body,model,canonical=false){
  const ref=!canonical&&spreadArms(body,model)?model:createPoser({...body,...model.skin,poseSkin:null})(model.rest,'asianFitted',{})
  return {...model,positions:ref.positions.slice(),joints:ref.joints.slice(),rotations:ref.rotations.slice(),refinement:null}
}

// Non-stretch layers do not retain collision triangles. Bind their display
// buffers once per gesture, leaving the pattern, pins and drape untouched.
export function garmentPreview(body,model,base,groups,shells){
  const ref={positions:base,rotations:model.rotations,skin:model.skin}
  let tree
  const surfaces=[]
  for(const group of groups)group.traverseVisible(mesh=>{
    if(!mesh.isMesh)return
    const {position,normal}=mesh.geometry.attributes,index=mesh.geometry.index
    if(!position?.count||position.itemSize!==3)return
    const p=position.array,n=normal?.array
    const shell=shells?.get(mesh.geometry)
    const fitted=shell?.posePreview(shell.collision)
    let update,out,shade
    surfaces.push((frame,pose)=>{
      if(!out){
        if(!frame)return
        // A knee drag needn't bind all the sleeves and trim. Check both
        // the old and new skin positions before building the lattice.
        const box=mesh.geometry.boundingBox
        if(frame.pose&&box&&!fitted){
          let near=false
          for(let i=0;i<base.length;i+=3){
            const y=base[i+1],v=pose.positions[i+1]
            if(Math.max(y,v)<box.min.y-.04||Math.min(y,v)>box.max.y+.04)continue
            const d=frame.delta
            if(Math.abs(d[i])+Math.abs(d[i+1])+Math.abs(d[i+2])>.0001){near=true;break}
          }
          if(!near)return
        }
        if(!fitted){
          tree??=bodyColliders({triangles:body.triangles},ref)[0].tree
          update=bind(body,ref,p,tree).surface
        }
        out=p.slice()
        shade=n&&index?n.slice():null
      }
      if(frame){
        if(fitted)fitted(pose,out,shade)
        else update(frame,out)
      }
      position.array=frame?out:p;position.needsUpdate=true
      if(shade){
        if(frame&&!fitted)normals(out,index.array,shade)
        normal.array=frame?shade:n;normal.needsUpdate=true
      }
    })
  })
  return (frame,pose)=>{for(const update of surfaces)update(frame,pose)}
}

export function createTailored(body,item,{refresh,identity,prepared,backgroundFit=false}={}){
  const group=new Group(),pins=new Map()
  let key,geometry,rest,ref,mesh,cut,pose,collar,base,positions,strain,cloth,last,drag,peak=0,dirty=false
  const support={triangles:body.triangles}
  let contacts,previewPositions,previewNormals,worker,clearanceIssues=[],refAnchors,lastAnchors
  // mover: set for a garment with its own skin. boundJoints: the rest joints a
  // refitted one was bound to. posedBy: the skinning inputs it last moved
  // by, kept as copies because a frame reuses its arrays.
  let mover,boundJoints,posedBy,stopWearer,steering,latestPreview,sourceSkin
  function cancelFit(){
    worker?.terminate()
    worker=null
  }
  function previewSurface({delta,scale,frame}){
    // A foot lift hands over its displayed frame. Other gestures wait for
    // the committed pose.
    if(mover){
      if(stopWearer)latestPreview={delta,scale,frame}
      // A refitted garment also follows the skin while the body is dragged.
      if(!frame&&!geometry.wearer)return
      const attr=mesh.geometry.attributes.position,normal=mesh.geometry.attributes.normal
      const out=previewPositions??=new Float32Array(positions.length)
      if(frame)mover(frame,cut.positions,out)
      else{
        out.set(positions)
        // Still publish the return to zero after a previous displacement.
        if(!followWearer(geometry,delta,scale,out,steering)&&!previewNormals)return
      }
      attr.array=out
      attr.needsUpdate=true
      previewNormals??=normal.array
      if(normal.array===previewNormals)normal.array=new Float32Array(positions.length)
      normals(attr.array,cut.indices,normal.array)
      seamNormals(geometry.skin,normal.array)
      normal.needsUpdate=true
      return
    }
    if(!contacts)return
    cancelFit()
    const t=body.triangles,attr=mesh.geometry.attributes.position
    const out=previewPositions??=new Float32Array(positions.length)
    out.set(positions)
    let moved=false
    for(let i=0;i<contacts.length;i+=3){
      const f=contacts[i]
      if(f<0)continue
      const a=t[f]*3,b=t[f+1]*3,c=t[f+2]*3
      const u=contacts[i+1],v=contacts[i+2],w=1-u-v
      for(let j=0;j<3;j++){
        out[i+j]+=scale*(w*delta[a+j]+u*delta[b+j]+v*delta[c+j])
        if(out[i+j]!==positions[i+j])moved=true
      }
    }
    // A local edit may not move any contact. After a previous displacement
    // still publish the return to zero and restore its normals.
    if(!moved&&!previewNormals)return
    attr.array=out;attr.needsUpdate=true
    const normal=mesh.geometry.attributes.normal
    previewNormals??=normal.array
    if(normal.array===previewNormals)normal.array=new Float32Array(out.length)
    normals(out,cut.indices,normal.array)
    normal.needsUpdate=true
  }
  let cutId,settings,legacyFit,applied,delta,original,rotations
  const still=templates[item.type].stretchFit?null:restFit({pullover:usesPulloverGrid(item.type)})
  let supports=[]
  // The dependency follows the lower cut and fit (including its adjustments),
  // independently of dye edits and the transient pose sampled for this bake.
  function currentKey(){
    return drapeKey(cutId,item,undefined,supports.map(layer=>layer.contactKey))
  }
  function bakeInput(){
    const unbaked=original??base
    const pinIds=Array.from(pins.keys())
    const stamp=currentKey(),start=rotations.slice(),record=item.drape
    return {
      key:stamp,base:unbaked.slice(),rotations:start,
      valid:()=>stamp===currentKey()&&record===item.drape&&!drag&&
        pinIds.length===pins.size&&pinIds.every(i=>pins.has(i))&&
        start.every((x,i)=>Math.abs(x-rotations[i])<1e-5),
      input:{
        type:item.type,positions:Array.from(pinIds.length?positions:unbaked),
        indices:Array.from(cut.indices),groups:cut.groups,bodyPositions:Array.from(last),
        bodyIndices:Array.from(body.triangles),pins:pinIds,
        ...(supports.length?{supports:supports.map(layer=>layer.contactSurface())}:{}),
        physical:Object.fromEntries(Object.entries(item.regions).map(([name,r])=>[name,r.physical]))
      }
    }
  }
  function clear(){
    stopWearer?.()
    stopWearer=latestPreview=steering=undefined
    cancelFit()
    mesh?.removeFromParent()
    mesh?.geometry.dispose()
    mesh?.material.forEach(m=>m.dispose())
    pins.clear();drag=null
  }
  function build(model,signature,fit,frame){
    // A library cut is only offered on this instance's first update. Edits
    // and later pose changes always go through the live fitter as usual.
    // Imported coordinates are absolute in asianFitted. A translated or
    // edited pose can still have horizontal arms, so always pose from rest
    // and avoid cached library cuts and the current-frame refit shortcut.
    const canonical=item.type==='projectGarment'
    const initial=canonical||preservesProjectShape(item)?null:prepared?.(body,model,frame,item)
    prepared=null
    // A saved pose can have horizontal arms and a turned head or foot.
    // Bind rigid geometry to the same rest pose after reopening or refitting.
    const bindRigid=preservesProjectShape(item)&&!!model.rest
    // A garment with a skin stays in the model's rest space, and its wearer
    // record refits it.
    let skin=item.geometry?.skin,request
    ref=skin?model:initial?.ref??fittingPose(body,model,canonical||bindRigid)
    let next=initial?.cut??cutPanels(body,ref,item,cuts[item.type])
    if(skin&&item.geometry.wearer){
      const input={geometry:item.geometry,points:next.positions,triangles:next.indices,body,model}
      if(backgroundFit&&typeof Worker!=='undefined')request=input
      else next={...next,positions:wearerFit(input)}
      // The mesh is bound to the joints of this body, which may move while the
      // skin does not.
      skin={...skin,bindJoints:skin.joints.flatMap(name=>{
        const j=body.jointNames.indexOf(name)
        return Array.from(model.restJoints.slice(3*j,3*j+3))
      })}
    }
    refAnchors=preservesProjectShape(item)?projectAnchorPose(body,ref,item):null
    lastAnchors=null
    const geo=new BufferGeometry()
    const materials=next.groups.map(({name,start,count},i)=>{
      geo.addGroup(start,count,i)
      return createGarmentMaterial(item.regions[name].material,{region:name,type:item.type,refresh})
    })
    // Show the last bound cut (or the original joint-driven garment on
    // import) until the exact refit arrives. Never save this approximation.
    const reuse=request&&geometry===item.geometry&&sourceSkin===model.skin
    const previous=steering
    if(reuse)next={...next,positions:cut.positions}
    clear()
    cut=next
    const fittedMover=skin?ownSkin(body,skin,cut.positions.length/3):null
    if(request){
      if(reuse)steering=previous
      else mover=ownSkin(body,item.geometry.skin,cut.positions.length/3)
      sourceSkin=model.skin
      stopWearer=queueWearerFit(request,steering,result=>{
        stopWearer=null
        cut.positions=result.positions
        steering=result.binding
        mover=fittedMover
        // The pose may have changed many times while the worker ran.
        const [joints,rotations,skinMatrices,sourceRotations]=posedBy
        mover({joints,rotations,posed:{skinMatrices,rotations:sourceRotations??rotations}},cut.positions,base)
        positions.set(base)
        const attrs=mesh.geometry.attributes
        attrs.position.array=positions
        if(previewNormals)attrs.normal.array=previewNormals
        previewPositions=null
        publish()
        if(latestPreview)previewSurface(latestPreview)
        latestPreview=null
        refresh?.(true)
      })
    }else mover=fittedMover
    boundJoints=item.geometry?.wearer?model.restJoints.slice():null
    geometry=item.geometry
    cutId=cutKey(model.restPositions,cut,item.type,fit)
    if(body.dynamicPreview&&item.drape)legacyFit=fullFitKey(model.restPositions)
    original=applied=delta=null
    collar=item.type==='sweater'?bindSweaterCollar(body,ref,item,cut):null
    positions=cut.positions.slice()
    contacts=preservesProjectShape(item)?null:initial?.contacts??(!still&&!skin&&!body.dynamicPreview?new Float32Array(positions.length):null)
    previewPositions=previewNormals=null
    base=initial?.base??positions.slice()
    strain=new Float32Array(cut.regions.length)
    if(cut.occlusion)geo.setAttribute('occlusion',new BufferAttribute(cut.occlusion,1))
    geo.setIndex(new BufferAttribute(cut.indices,1))
    geo.setAttribute('position',new BufferAttribute(positions,3))
    geo.setAttribute('uv',new BufferAttribute(cut.uv,2))
    geo.setAttribute('strain',new BufferAttribute(strain,1))
    mesh=new Mesh(geo,materials)
    if(!body.dynamicPreview&&nightDesigns[item.type]?.preparePreview){
      nightDesigns[item.type].preparePreview(mesh)
      // Share the compact full index list with the fitter. A prepared
      // library cut can still belong to the worker cache.
      cut={...cut,indices:geo.index.array}
    }else if(!body.dynamicPreview&&nightDesigns[item.type])previewSurfaceMesh(mesh)
    mesh.castShadow=mesh.receiveShadow=true
    group.add(mesh)
    cloth={positions,indices:cut.indices,thickness:.002,waistband:garmentSlot(item.type)==='bottom'}
    if(supportsPullover(item.type)){
      let contact
      cloth.contactKey=[item.type,signature,cutId]
      cloth.contactSurface=()=>{
        contact??=contactPanels(item.type,cut.indices,cut.groups)
        return {positions:Array.from(contact.sample(positions)),indices:contact.indices}
      }
    }
    rest=model.restPositions;key=signature;pose=null;last=initial?.base?frame.positions.slice():null;dirty=true
  }
  // During a body edit the stretch panels already follow the skin.
  // Leave that preview visible while finishing the exact cut off-thread.
  // A new gesture, pose, project or garment update supersedes this job.
  function finishStretch(model,fit){
    const next=fittingPose(body,model)
    const {positions:points,joints,stature,tapes}=next
    const regions=Object.fromEntries(Object.entries(item.regions).map(([k,r])=>[k,{fit:r.fit}]))
    const job=worker=new Worker(new URL('./stretch-worker.js',import.meta.url),{type:'module'})
    job.onmessage=({data})=>{
      if(job!==worker)return
      cancelFit()
      ref=next;rest=model.restPositions;pose=null;last=points.slice()
      cutId=cutKey(rest,cut,item.type,fit)
      if(cloth.contactKey)cloth.contactKey[2]=cutId
      cut.positions=data.positions
      cut.uv.set(data.uv);cut.occlusion.set(data.occlusion)
      const attrs=mesh.geometry.attributes
      attrs.uv.needsUpdate=attrs.occlusion.needsUpdate=true
      base=data.base;contacts=data.contacts;positions.set(base)
      publish()
      refresh?.(true)
    }
    job.onmessageerror=job.onerror=e=>{
      if(job!==worker)return
      cancelFit()
      console.warn('Finishing stretch garment fit on the main thread.',e.message)
      update(model,item,0)
      refresh?.(true)
    }
    job.postMessage({body:fittingBody(body),
      ref:{positions:points,joints,stature,tapes},item:{type:item.type,regions,geometry:item.geometry}})
    positions.set(previewPositions)
    mesh.geometry.attributes.position.array=positions
    previewPositions=null
    last=null
  }
  function update(frame,next,dt,diagnostic='',layers=[]){
    cancelFit()
    item=next
    const model=identity?.()??frame
    const signature=JSON.stringify(Object.values(item.regions).map(r=>r.fit))
    const changed=key!==signature||geometry!==item.geometry
    // A refitted garment is bound to the joints as well as to the surface.
    const jointsMoved=boundJoints?.some((v,i)=>v!==model.restJoints[i])
    if(changed||jointsMoved||rest!==model.restPositions){
      const fit=fitKey(model.restPositions,body,item)
      if(item.type!=='projectGarment'&&!preservesProjectShape(item)&&previewPositions&&!changed&&fit!==cutId.slice(0,8)&&model===frame&&
        !pins.size&&!drag&&spreadArms(body,model)&&typeof Worker!=='undefined'){
        return finishStretch(model,fit)
      }
      if(changed||jointsMoved||fit!==cutId.slice(0,8))build(model,signature,fit,frame)
      else rest=model.restPositions
    }
    latestPreview=null
    mesh.name=group.name=item.name
    for(let i=0;i<cut.groups.length;i++){
      const region=cut.groups[i].name
      updateGarmentMaterial(mesh.material[i],item.regions[region].material,{type:item.type,region,diagnostic})
    }
    const p=frame.positions
    rotations=frame.rotations
    const drape=item.drape
    if(usesPulloverGrid(item.type))supports=layers.filter(layer=>layer.contactSurface)
    settings=currentKey()
    let current
    if(!still||preservesProjectShape(item))current=null
    else if(body.dynamicPreview){
      const match=drape&&(drape.key===settings||drape.key===legacyFit+settings.slice(8))
      current=match&&drape.offsets.length===base.length/3*8&&drape.rotations.length===rotations.length?drape:null
      if(usesPulloverGrid(item.type))mesh.userData.preSettled=!!current
    }else current=still.choose(drape,settings,rotations,base.length,rest)
    let moved=!last||current!==applied,same=true
    const anchorPose=refAnchors&&projectAnchorPose(body,frame,item)
    if(anchorPose){
      // A joint can rotate or translate without changing any body sample.
      // In that case neither the no-op nor the canonical-cut shortcut is valid.
      moved||=!lastAnchors||anchorPose.some((v,i)=>v!==lastAnchors[i])
      same=anchorPose.every((v,i)=>v===refAnchors[i])
    }
    if(current!==applied){
      applied=current
      delta=applied?readDrape(applied):null
      original=applied?new Float32Array(base.length):null
    }
    for(let i=0;i<p.length;i++){
      if(!moved&&last[i]!==p[i])moved=true
      if(same&&ref.positions[i]!==p[i])same=false
      if(moved&&!same)break
    }
    // A corrective scale or shear can change without moving a body vertex.
    const source=mover&&(frame.skinMatrices?frame:frame.posed)
    const inputs=mover&&[frame.joints,frame.rotations,source?.skinMatrices,
      source===frame?null:source?.rotations??frame.restRotations]
    if(mover&&!moved)moved=inputs.some((values,k)=>
      values?.length!==posedBy[k]?.length||values?.some((v,i)=>v!==posedBy[k][i]))
    if(previewNormals){
      const {position:attr,normal}=mesh.geometry.attributes
      attr.array=positions;attr.needsUpdate=true
      normal.array=previewNormals;normal.needsUpdate=true
      previewNormals=null
    }
    previewPositions=null
    if(!moved&&!dirty)return
    if(moved){
      lastAnchors=anchorPose
      if(!last)last=p.slice()
      else last.set(p)
      if(mover){
        mover(frame,cut.positions,base)
        posedBy=inputs.map(values=>values?.slice())
      }else if(same)base.set(cut.positions)
      else if(item.type==='projectProp'||item.type==='projectShoes')poseProjectGeometry(cut,ref,frame,body,base,item)
      else {
        pose??=item.type==='projectGarment'?bindGarment(body,ref,cut.positions,cut.indices):
          bind(body,ref,cut.positions)
        pose(frame,base)
        collar?.(frame,base)
        nightDesigns[item.type]?.pose?.(cut,ref,frame,body,base,item)
      }
      const tree=mover?null:bodyColliders(support,{positions:p})[0].tree
      if(preservesProjectShape(item))clearanceIssues=rigidClearance(tree,base,cut.regions,.002,cut.indices)
      else{clearanceIssues=[];if(tree)project(tree,base,contacts,nightDesigns[item.type]?.clearance)}
      if(applied){
        original.set(base)
        if(rotations.every((v,i)=>Math.abs(v-applied.rotations[i])<1e-6)){
          for(let i=0;i<base.length;i++)base[i]+=delta[i]
        }else{
          pose??=bind(body,ref,cut.positions)
          pose.drape(frame,base,delta,applied.rotations)
          project(tree,base,null,nightDesigns[item.type]?.clearance)
        }
      }
    }
    positions.set(base);strain.fill(0);peak=0
    function lift(index,target){
      const j=3*index,dx=target[0]-base[j],dy=target[1]-base[j+1],dz=target[2]-base[j+2]
      const length=Math.hypot(dx,dy,dz),radius=.07+Math.min(.1,length*.6)
      for(let i=0;i<base.length;i+=3){
        const x=base[i]-base[j],y=base[i+1]-base[j+1],z=base[i+2]-base[j+2]
        const r=(x*x+y*y+z*z)/(radius*radius)
        if(r>=1)continue
        const f=(1-r)**3
        positions[i]+=f*dx;positions[i+1]+=f*dy;positions[i+2]+=f*dz
        strain[i/3]=Math.max(strain[i/3],f*length/radius)
        peak=Math.max(peak,strain[i/3])
      }
    }
    if(mover||preservesProjectShape(item)){pins.clear();drag=null}
    else{
      for(const [i,target] of pins)lift(i,target)
      if(drag)lift(drag.index,drag.target)
      if(pins.size||drag)project(bodyColliders(support,{positions:p})[0].tree,positions,null,nightDesigns[item.type]?.clearance)
    }
    publish()
  }
  function publish(){
    const g=mesh.geometry
    previewNormals=null
    g.attributes.position.needsUpdate=g.attributes.strain.needsUpdate=true
    // Section workers transfer positions and strain only. The decoder
    // computes normals on the final solved surface at playback time.
    if(!body.dynamicPreview){
      g.computeVertexNormals();g.computeBoundingSphere();g.computeBoundingBox()
      if(mover)seamNormals(geometry.skin,g.attributes.normal.array)
    }
    dirty=false
  }
  return {group,update,previewSurface:still?undefined:previewSurface,bakeInput:still?bakeInput:undefined,rest:still,get baked(){return !!applied&&applied===item.drape&&applied.key===settings},dispose:clear,get cloth(){return cloth},get positions(){return positions},
    get refitting(){return !!stopWearer},get active(){return dirty},diagnostics:()=>({strain:peak,damage:0,rigidClearance:clearanceIssues}),
    pick(hit){
      if(hit.object!==mesh||!hit.face)return
      const {a,b,c,materialIndex}=hit.face,local=group.worldToLocal(hit.point.clone()),v=new Vector3()
      const dist=i=>v.fromArray(positions,i*3).distanceToSquared(local)
      return {index:[a,b,c].sort((i,j)=>dist(i)-dist(j))[0],region:cut.groups[materialIndex].name}
    },
    pull(index,target){if(preservesProjectShape(item))return false;drag={index,target};dirty=true},
    release(){drag=null;dirty=true},
    pin(index,enabled){
      if(mover||preservesProjectShape(item))return false
      const set=enabled??!pins.has(index)
      if(set)pins.set(index,positions.slice(index*3,index*3+3))
      else pins.delete(index)
      dirty=true;return set
    },
    pinIndices:()=>Array.from(pins.keys()),
    reset(){pins.clear();drag=null;dirty=true}
  }
}
