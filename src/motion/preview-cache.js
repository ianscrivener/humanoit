import {Box3,Sphere} from 'three'
import {normals} from '../math/mesh.js'
import {previewSurfaceMesh} from '../clothing/preview-geometry.js'
import {BufferAttribute,BufferGeometry,Group,Mesh,DynamicDrawUsage} from 'three'
import {createGarmentMaterial,updateGarmentMaterial} from '../clothing/shader.js'
import {nightDesigns} from '../clothing/night.js'
import {bindTears} from '../clothing/tear-render.js'
import {damageRun} from '../clothing/knit-damage.js'
import {createPatch} from '../dynamics/refine.js'
import {seamNormals} from '../clothing/own-skin.js'

const byteChannels=['contact','supportA','supportB','fan','layerShadow']

function garmentGroup(items,descriptions){
  const group=new Group()
  for(const desc of descriptions){
    const item=items.find(i=>i.id===desc.id)
    const g=new BufferGeometry()
    g.setIndex(new BufferAttribute(desc.index,1))
    for(const {start,count,materialIndex} of desc.groups)g.addGroup(start,count,materialIndex)
    for(const [key,a] of Object.entries(desc.attributes))g.setAttribute(key,new BufferAttribute(a.array,a.itemSize))
    for(const key of ['position','normal'])g.setAttribute(key,new BufferAttribute(new Float32Array(3*desc.count),3).setUsage(DynamicDrawUsage))
    if(desc.waleIndices)for(const key of ['waleStrain','knitMagnitude'])
      g.setAttribute(key,new BufferAttribute(new Float32Array(desc.count),1).setUsage(DynamicDrawUsage))
    const materials=desc.regions.map(region=>createGarmentMaterial((item.regions[region]??item.regions.whole).material,
      {region,type:item.type,topstitch:!!item.pattern?.shirt&&['placket','cuffLeft','cuffRight'].includes(region),pleated:!!desc.attributes.pleatGrain,legOpacity:item.regions.leg?.material.opacity}))
    const mesh=new Mesh(g,materials)
    if(desc.tearIds&&item.damageBake){
      const active=new Set(desc.tearIds)
      bindTears(materials,item.damageBake.marks.filter(m=>active.has(m.id)).map(damageRun),undefined,mesh)
    }
    // Older shawl previews carried just the two original dye regions.
    // Reapplying the region colour would draw a seam across a fold.
    const dyed=desc.dyed??(item.type==='sunveil'?['veil','mantle']:[])
    if(desc.attributes.color){
      for(const m of materials)if(dyed.includes(m.name)){
        m.vertexColors=true
        m.color.set(0xffffff)
      }
    }
    nightDesigns[item.type]?.preparePreview?.(mesh)
    if(nightDesigns[item.type]&&!nightDesigns[item.type].preparePreview)previewSurfaceMesh(mesh,true)
    mesh.userData.previewGarmentId=desc.id
    mesh.name=item.name
    mesh.renderOrder=desc.renderOrder
    mesh.receiveShadow=true;mesh.castShadow=desc.castShadow
    mesh.frustumCulled=false
    group.add(mesh)
  }
  return group
}

// Standard lock loops are stored at 10 keys/s on a 30 Hz source clock.
// The worker accepts fractional source indices and interpolates *all*
// channels together. Keep the worker, bake identity and game clip at the
// source rate. Strands have integer-indexed contact corrections and streamed
// takes have their own clock, page boundaries and facial samples.
function subdivisions({fps,hairKey,seated,streamed}){
  return !seated&&!streamed&&fps===30&&hairKey&&hairKey!=='strands'?2:1
}

export function previewIndex(info,time){
  const n=subdivisions(info)
  const index=(Math.round(time*info.fps*n)%(info.count*n))/n
  return index<0?index+info.count:index
}

// The renderer owns stable geometry. A single decoded sample can wait
// ahead of the playhead, regardless of monitor refresh rate or tab stalls.
export function openPreview(body,model,items,client,info,first,prepareOrder){
  const {layouts,length,seated,streamed,hairKey,contactSlots}=info
  const n=subdivisions(info),fps=info.fps*n,count=info.count*n
  let {coverage}=info
  let queued=first,error,shown=-1
  client.onerror=e=>{error=e}
  client.onmessage=({data})=>{
    if(data.error)error=Error(data.stack||data.error)
    else if(data.coverage)coverage=data.coverage
    else if(data.waiting)buffering=true
    else{
      queued=data
      buffering=false
      if(hairKey==='strands'&&data.motion)data.strandOrder=prepareOrder?.(data,contactSlots)
    }
  }
  // Face attachment systems use buffer identity as their change signal.
  const parts=['anchor','teeth','eyeLeft','eyeRight','lashes']
  const heads=[0,1].map(()=>{
    const h={...model.head,raw:model.head.raw.slice()}
    for(const key of parts)h[key]=new Float32Array(h[key].length)
    return h
  })
  let head=heads[0]
  const frame={...model,values:model.values.slice(),head,rest:{...model.rest,head},positions:new Float32Array(model.positions.length),
    normals:new Float32Array(model.positions.length),joints:model.joints.slice(),rotations:model.rotations.slice(),
    skinMatrices:null,localTRS:null,dynamics:{loads:[0,0]}}
  if(streamed||seated)frame.seated=!!seated
  const patch=createPatch(body)
  let header,group,displayed,footPressure
  function send(index,buffer,direction){
    // Visibility is only a hint. A seek, camera cut, shadow or layer-light
    // consumer can still obtain the exact normals of this sample.
    const hidden=group?.children.filter(m=>m.userData.outOfView&&m.geometry.attributes.position.count>=2000).map(m=>m.userData.previewGarmentId)
    client.postMessage({index,buffer,...(direction===undefined?{}:{direction}),
      ...(hidden?.length?{hidden}:{})},buffer?[buffer]:[])
  }
  function release(){
    if(!group)return
    group.removeFromParent()
    for(const child of group.children){
      child.geometry.dispose()
      for(const m of child.material)m.dispose()
    }
    group=null
  }
  function setup(layout){
    release()
    header=layout
    if(layout.mask){
      frame.refinement=patch(layout.mask)
      frame.refinement.weights.set(layout.weights)
    }else delete frame.refinement
    group=garmentGroup(items,layout.meshes)
    frame.preview={group,items,scalp:model.head,hairKey,contactSlots}
  }
  function apply(sample){
    const {positions,normal,shading,strain,knit,loads,motion}=sample
    if(header!==layouts[sample.id])setup(layouts[sample.id])
    if(frame.refinement){
      frame.refinement.positions.set(positions[0])
      frame.refinement.normals.set(normal)
    }
    frame.positions.set(positions[0].subarray(0,frame.positions.length))
    frame.normals.set(normal.subarray(0,frame.normals.length))
    head=head===heads[0]?heads[1]:heads[0]
    frame.head=frame.rest.head=head
    for(let j=0;j<parts.length;j++)head[parts[j]].set(positions[j+1])
    head.raw.set(sample.raw)
    frame.joints.set(sample.joints)
    frame.rotations.set(sample.rotations)
    frame.dynamics.loads=loads
    frame.calfMotion=sample.calfMotion
    if(sample.feet){
      const {contact,digits}=sample.feet
      footPressure??=new Float32Array(body.anchor.length/3)
      footPressure.fill(0)
      for(let i=0;i<contact.length;i+=2)footPressure[contact[i]]=contact[i+1]
      frame.footsie=frame.airToes=true
      frame.digits=digits
      frame.footLoads=loads
      frame.footPressure=frame.dynamics.pressure=footPressure
    }
    frame.preview.pupil=sample.pupil
    // Consumers retain these views across draws and buffer swaps.
    const preview=frame.preview
    preview.strandOrder=sample.strandOrder
    for(const key of byteChannels){
      const src=sample[key]
      if(!src){preview[key]=undefined;continue}
      if(preview[key]?.length!==src.length)preview[key]=new Uint8Array(src.length)
      preview[key].set(src)
    }
    preview.supportMix=sample.supportMix
    preview.layerKey=sample.layerKey
    if(motion){
      if(preview.motion?.length!==motion.length)preview.motion=new Float32Array(motion.length)
      preview.motion.set(motion)
    }else preview.motion=undefined
    // Alternate two transferable sample buffers for dense outfits. Keep
    // BufferAttribute identity stable so Three reuses its GL allocations.
    const borrow=sample.buffer?.byteLength>=1048576&&group.children.length>0
    const spare=borrow?displayed??new ArrayBuffer(sample.buffer.byteLength):sample.buffer
    displayed=borrow?sample.buffer:null
    let offset=0
    for(let j=0;j<group.children.length;j++){
      const mesh=group.children[j],g=mesh.geometry,a=g.attributes
      if(sample.bounds){
        const box=g.boundingBox??=new Box3()
        box.min.fromArray(sample.bounds[j]);box.max.fromArray(sample.bounds[j],3)
        box.getBoundingSphere(g.boundingSphere??=new Sphere())
        mesh.frustumCulled=true
      }
      const points=positions[j+1+parts.length]
      if(borrow)a.position.array=points
      else a.position.array.set(points)
      if(sample.deferred?.includes(j)){
        const data=borrow?shading[j]:new Float32Array(shading[j].length)
        Object.defineProperty(a.normal,'array',{configurable:true,enumerable:true,
          get(){
            normals(a.position.array,g.index.array,data)
            const skin=items.find(i=>i.id===mesh.userData.previewGarmentId)?.geometry?.skin
            if(skin)seamNormals(skin,data)
            this.array=data
            return data
          },
          set(value){Object.defineProperty(this,'array',{value,writable:true,enumerable:true,configurable:true})}
        })
      }else if(borrow)a.normal.array=shading[j]
      else a.normal.array.set(shading[j])
      a.position.needsUpdate=a.normal.needsUpdate=true
      if(strain[j]){
        a.strain.array.set(strain[j])
        a.strain.needsUpdate=true
      }
      const {waleIndices,count}=header.meshes[j]
      if(waleIndices){
        a.knitMagnitude.array.set(knit.subarray(offset,offset+count))
        offset+=count
        for(const id of waleIndices)a.waleStrain.array[id]=knit[offset++]
        a.knitMagnitude.needsUpdate=a.waleStrain.needsUpdate=true
      }
    }
    return spare
  }
  // A streamed take may be paused or scrubbed across an uncached section.
  // Keep one request in flight. On seeks, discard stale replies before draw.
  // Footsie keeps its closing key for exact scrubs and exports. During
  // playback it aliases frame zero to avoid spending two ticks on one pose.
  const period=info.footsie?count-1:count
  let requested=-1,buffering=false,sent=0,spareForSeek
  function stream(target,force,direction){
    const exact=force||!direction
    if(!exact)target%=period
    if(target<0)target+=exact?info.count:period
    const request=(index,buffer)=>{
      requested=index;sent=performance.now()
      send(index,buffer,direction)
    }
    if(shown===target){buffering=false;return force?frame:null}
    if(!queued){
      if(requested<0||exact&&requested!==target){
        request(target,spareForSeek)
        spareForSeek=undefined
      }
      if(exact||performance.now()-sent>250)buffering=true
      return null
    }
    const {buffer,index}=queued
    if(index!==target&&exact){
      queued=null
      request(target,buffer)
      buffering=true
      return null
    }
    const spare=apply(queued)
    shown=index;queued=null;requested=-1;buffering=false
    if(direction)request((target+direction+period)%period,spare)
    else if(!streamed&&!seated)spareForSeek=spare
    return frame
  }
  let presented=-1,catchingUp=false
  // Local previews recycle one decoded buffer, whether they sample whole or half frames.
  function localPose(target,force,direction){
    const exact=force||!direction
    if(target===shown){buffering=false;return force?frame:null}
    if(!queued||(!exact&&target===presented)){buffering=exact;return null}
    const {buffer,index}=queued
    const decoded=index*n,dir=direction<0?-1:1
    const lag=((target-decoded)*dir+count)%count
    const advance=((decoded-shown)*dir+count)%count
    // Playback needs the first sample immediately for swapping models. Later,
    // discard wrong-way prefetches and jump to a seek instead of showing a
    // stale pose. A slow but advancing decoder must still get to paint.
    const stale=!catchingUp&&(advance>count/2||lag>3)
    const skip=lag!==0&&(exact||shown!==-1&&(lag>count/2||stale))
    let spare=buffer
    if(!skip){
      spare=apply(queued)
      shown=decoded
      presented=target
    }
    catchingUp=skip
    buffering=exact&&skip
    queued=null
    const next=skip?target:(target+dir+count)%count
    send(next/n,spare)
    return skip?null:frame
  }
  function pose(time,force=false,direction=1){
    if(error)throw error
    const target=Math.round(time*fps)%count
    if(streamed||seated)return stream(target,force,direction)
    return localPose(target<0?target+count:target,force,direction)
  }
  // Review starts paused at zero and requests exact source frames.
  // Use the seek path so even a late prefetched sample cannot stand in
  // for the requested time. Never advance the real-time playback clock.
  function reviewFrame(seconds){
    if(error)throw error
    return stream(Math.round(seconds*info.fps)%info.count,true,0)
  }
  function updateOutfit(next){
    items=next
    if(!group)return
    frame.preview.items=items
    for(const [i,desc] of header.meshes.entries()){
      const item=items.find(item=>item.id===desc.id)
      const mesh=group.children[i]
      mesh.name=item.name
      for(const material of mesh.material){
        const region=material.name
        updateGarmentMaterial(material,(item.regions[region]??item.regions.whole).material,
          {region,type:item.type,legOpacity:item.regions.leg?.material.opacity})
      }
    }
  }
  function updateFace({model:next,fit,state}){
    client.postMessage({face:{model:next,fit,state}})
    model=next
    frame.preview.scalp=next.head
    for(const h of heads){
      h.brows=next.head.brows
      h.dentition=next.head.dentition
      h.lashStyle=next.head.lashStyle
    }
  }
  function dispose(){client.release();release()}
  return {length,fps,pose,reviewFrame,dispose,updateFace,updateOutfit,model:frame,get coverage(){return coverage},get buffering(){return buffering},get index(){return shown}}
}

// A redraw while playing (for example after taking a project snapshot)
// must immediately return to the decoded frame. An exact request on every
// advancing tick could otherwise chase the clock forever. Paused seeks do
// need the exact pose and report buffering until the matching reply arrives.
export function dynamicPose(player,time,direction,redraw){
  const frame=player.pose(time,!direction,direction)
  if(frame||!redraw||!direction)return frame
  return player.model
}
