import {supportedGarments} from '../clothing/support.js'
import {surfaceFamily} from '../clothing/definitions.js'
import {fullFitKey} from '../clothing/drape.js'
import {createLayer} from '../clothing/layers.js'
import {fittedBandKeys} from '../clothing/contact.js'
import {garmentSurfaces} from './contact.js'

// Hiding clothing in the viewport does not unequip it. In particular,
// Dynamic replaces the visible garment groups with an interpolated frame.
// Keep the corresponding static drape, or fit detached layers when opening
// a project that has never been shown dressed. Never alter the playhead.
export function fittedOutfit(ctx,records,make=createLayer){
  let saved
  function worn(frame){
    return supportedGarments(ctx,frame).filter(item=>item.visible&&surfaceFamily(item)!=='jewelry')
  }
  function key(frame,items){
    return JSON.stringify([frame.rotations&&fullFitKey(frame.rotations),frame.joints&&fullFitKey(frame.joints),
      items.map(i=>[i.id,i.type,i.side,i.pattern,i.drape?.key,Object.values(i.regions).map(r=>[r.fit,r.physical,r.contact])])])
  }
  function fitted(id){
    return records.get(id)?.instance.rest?.snapshot()?.preview??
      ctx.saved.find(r=>r.id===ctx.saveId)?.cloth?.find(r=>r.id===id)?.preview
  }
  function remember(frame){
    if(frame.preview)return
    // Live clips move the same vertex buffers. Dynamic uses its own group.
    if(frame.loadPreview||frame.hairPlayback||ctx.motion.active){saved=null;return}
    const items=worn(frame)
    if(!items.length){saved=null;return}
    const layers=[]
    // Match layer creation order and detached fitting, inside to outside.
    for(let i=items.length-1;i>=0;i--){
      const item=items[i],group=records.get(item.id)?.instance.group
      if(!group?.visible){saved=null;return}
      layers.push(...garmentSurfaces(group))
    }
    saved={key:key(frame,items),rest:frame.rest,layers}
  }
  function read(frame){
    const items=worn(frame)
    if(!items.length){saved=null;return []}
    const id=key(frame,items)
    if(saved?.rest===frame.rest&&saved?.key===id)return saved.layers
    const layers=[],cloth=[],instances=[],fits=[]
    const bands=fittedBandKeys(ctx.s.wardrobe)
    try{
      for(const item of items.reverse()){
        const g=make(ctx.runtime.root,item,frame,cloth.length,()=>frame)
        instances.push(g)
        const fit=fitted(item.id)
        if(fit)g.rest?.apply(fit)
        g.update(frame,item,0,'',cloth,null,item.type==='skirt'||item.type==='dress'?bands:null)
        if(g.rest)fits.push({id:item.id,...g.rest.snapshot()})
        if(g.cloth)cloth.push(g.cloth)
        layers.push(...garmentSurfaces(g.group))
      }
      saved={key:id,rest:frame.rest,layers,fits}
      return layers
    }finally{for(const instance of instances)instance.dispose()}
  }
  // A saved project can start with its garments hidden. In that case no
  // live instance owns the saved drape. Have the real layer check topology
  // and pose, then return the validated snapshot to both Dynamic and Save.
  function snapshots(frame){
    const result=new Map()
    for(const [id,{instance}] of records){
      if(instance.rest){
        const fit={id,...instance.rest.snapshot()}
        // Live Dynamic playback reuses the editor's fitted garments. Their
        // current rotations belong to the playhead. Validate saved drapes
        // against the author's pose for the entire job, including handoff.
        if(ctx.motion?.dynamic&&frame?.rotations)fit.pose=frame.rotations.slice()
        result.set(id,fit)
      }
    }
    if(frame&&ctx.s.look?.clothing===false&&worn(frame).some(item=>fitted(item.id))){
      read(frame)
      for(const fit of saved?.fits??[])result.set(fit.id,fit)
    }
    return [...result.values()]
  }
  return {remember,read,snapshots,clear(){saved=null}}
}
