import * as T from 'three'
import {garmentOwner} from '../clothing/export.js'
import {ExtendedTriangle,MeshBVH} from 'three-mesh-bvh'
import {validateSet,encodeSet} from './contract.mjs'
import {mountAccessory} from './runtime.mjs'
import {inspectContact} from './contact.mjs'
import {accessoryFrame,resolvedAccessories} from './assets.js'
import {makeKit} from './catalog.mjs'
import {accessoryPanel} from './panel.js'
import {pairedAccessory} from './pair.js'

const summary=({id,kind,label,side,anchor,visible,offset,rotation,scale,motion,joints,parts})=>
  structuredClone({id,kind,label,side,anchor,visible,offset,rotation,scale,motion,jointCount:joints.length,partCount:parts.length})
const empty=[]
export function workshop(ctx){
  let stage,records,bindings=[],pending=Promise.resolve(),generation=0,seconds=0,handle=0,last=0
  let selection='',paired=false,diagnosis=''
  const data=()=>ctx.s.accessories??empty
  const frame=m=>accessoryFrame(stage.figure.body,m)
  function clear(){
    for(const b of bindings)b.dispose()
    bindings=[]
  }
  function refresh(m){
    if(records!==data())sync()
    for(const b of bindings)b.update(frame(m),seconds)
  }
  function render(){
    if(!stage?.model)return
    refresh(stage.model)
    api.clock?.(seconds)
    stage.renderer.shadowMap.needsUpdate=true
    stage.render()
  }
  function sync(){
    const token=++generation
    records=data()
    const source=records
    const group=stage.figure.group
    if(!source.length){clear();stop();pending=Promise.resolve();return}
    // No partially loaded group is visible. Superseded mounts release their resources.
    for(const b of bindings)b.group.visible=false
    pending=(async()=>{
      const next=[]
      try{
        const ready=await resolvedAccessories({...ctx.s,accessories:source},stage.figure.body.jointNames)
        if(token!==generation)return
        for(const item of ready){
          const b=mountAccessory(T,item,group,frame(stage.model))
          b.group.visible=false
          next.push(b)
        }
        await Promise.all(next.map(b=>b.ready))
        if(token!==generation){for(const b of next)b.dispose();return}
        clear()
        bindings=next
        for(const b of bindings)b.group.visible=true
        if(source.length)render()
      }catch(error){
        for(const b of next)b.dispose()
        if(token===generation){
          clear()
          ctx.error(error)
          throw error
        }
      }
    })()
    pending.catch(()=>{}) // Reported to the editor above. ready() still rejects.
  }
  function stop(){
    cancelAnimationFrame(handle)
    handle=0
  }
  function play(){
    stop()
    last=performance.now()
    const tick=now=>{
      if(ctx.loading||!bindings.length||ctx.tab!=='Clothing'||ctx.sub!=='Accessories'){stop();return}
      seconds+=(now-last)/1000
      last=now
      render()
      handle=requestAnimationFrame(tick)
    }
    handle=requestAnimationFrame(tick)
  }
  function attach(){
    stop()
    paired=false
    seconds=0
    diagnosis=''
    stage?.onUpdate.delete(refresh)
    if(stage!==ctx.stage){clear();stage=ctx.stage}
    records=undefined
    stage.onUpdate.add(refresh)
  }
  function change(items){
    if(ctx.loading||ctx.pending||ctx.motion.active)throw Error('Stop playback and finish the current edit first.')
    if(ctx.s.engine!=='epic')throw Error('Use an Epic character for these attachments.')
    validateSet(items,ctx.s.attachments,stage.figure.body.jointNames)
    for(const item of items)if(item.motion.link)
      for(const driver of ['clavicle','hand']){
        if(item.side==='center'||!stage.figure.body.jointNames.includes(driver+'_'+item.side[0]))
          throw Error('This side has no '+driver+' driver.')
      }
    encodeSet(items,ctx.s.attachments)
    diagnosis=''
    ctx.edit(s=>{s.accessories=items},'commit',{panel:true,scene:false})
    if(ctx.s.accessories!==items)throw Error('The accessory edit was rejected.')
    sync()
    stage.render()
  }
  function install(items){
    const owned=structuredClone(items)
    if(!Array.isArray(owned)||!owned.length)throw Error('Choose an accessory set.')
    const old=selection
    paired=false
    selection=owned[0].id
    try{change([...data(),...owned])}catch(e){selection=old;throw e}
  }
  function patch(id,fields,mirror=false){
    const row=data().find(i=>i.id===id)
    if(!row)throw Error('Unknown accessory.')
    const keys=['visible','offset','rotation','scale','anchor','motion','joints','parts']
    if(!Object.keys(fields).every(k=>keys.includes(k)))throw Error('Unsupported adjustment.')
    const mate=mirror&&pairedAccessory(row,data())
    if(mirror&&!mate)throw Error('This piece has no matching side.')
    const edit=structuredClone(fields)
    const next=data().map(i=>{
      if(i!==row&&i!==mate)return i
      const v={...i,...edit}
      if(edit.motion)v.motion={...i.motion,...edit.motion}
      if(i===mate){
        if(edit.offset)v.offset=[-edit.offset[0],...edit.offset.slice(1)]
        if(edit.rotation)v.rotation=edit.rotation.map((n,k)=>k?-n:n)
        if(edit.anchor)v.anchor=edit.anchor.replace(/_[lr]$/,'_'+i.side[0])
        if(edit.joints)v.joints=i.joints.map((j,k)=>({...j,pose:(edit.joints[k]?.pose??[0,0,0]).map((n,a)=>a?-n:n)}))
        if(edit.parts)v.parts=i.parts.map((p,k)=>{
          const material={...p.material}
          for(const key of ['color','opacity','metalness','roughness'])
            if(edit.parts[k]?.material[key]!==row.parts[k]?.material[key])material[key]=edit.parts[k].material[key]
          return {...p,material}
        })
      }
      return v
    })
    change(next)
    return summary(next.find(i=>i.id===id))
  }
  async function inspect(options={}){
    stop()
    await pending
    const {figure}=stage
    const garments=[]
    figure.group.traverseVisible(node=>{
      if(node.isMesh&&!node.userData.accessory&&(garmentOwner(node,figure.group)||node.userData.outfit))garments.push(node)
    })
    const mounts=[]
    for(const b of bindings){
      const record=records.find(i=>i.id===b.group.userData.accessory.id)
      for(const zone of record.mounts??[]){
        const center=new T.Vector3().fromArray(zone.center).applyMatrix4(b.group.matrix).toArray()
        for(const mesh of b.meshes)if(!zone.part||zone.part===mesh.userData.accessory.name)
          mounts.push({center,radius:zone.radius,mesh})
      }
    }
    const result=inspectContact({...T,MeshBVH,ExtendedTriangle},bindings.flatMap(b=>b.meshes),
      figure.mesh.geometry,{parent:figure.group,garments,mounts,...options})
    const {complete,reason,crossings,touches,near,mountCrossings,mountTouches,mountNear,
      collapsed,stretched,groundPenetrations,suspectedInside}=result
    diagnosis=[
      !complete&&('Incomplete scan. '+(reason??'')),
      crossings+' crossings',touches+' touches',near+' near pairs',
      mountCrossings+' mount crossings',mountTouches+' mount touches',mountNear+' near mounts',
      collapsed+' collapsed',stretched+' stretched',groundPenetrations+' vertices below ground',
      suspectedInside+' possible interior points',garments.length+' garment meshes'
    ].filter(Boolean).join(' · ')
    return result
  }
  const api={
    attach,install,patch,inspect,play,stop,list:()=>data().map(summary),
    ready:()=>pending,
    sample(t){if(!Number.isFinite(t)||t<0)throw Error('Invalid sample time.');stop();seconds=t;render()},
    addKit:(name,options)=>install(makeKit(name,options)),
    remove:id=>change(data().filter(i=>i.id!==id)),
    panel:()=>accessoryPanel(ctx,api),
    select(id){selection=id;paired=false;ctx.panel(true)},
    get selected(){return data().find(i=>i.id===selection)??data()[0]},
    get paired(){return paired},set paired(v){paired=v},
    get time(){return seconds},get playing(){return !!handle},get diagnosis(){return diagnosis},
    get meshes(){return bindings.flatMap(b=>b.meshes)}
  }
  return api
}
