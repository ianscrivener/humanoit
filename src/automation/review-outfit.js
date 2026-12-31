import {garmentInfo} from '../studio/garment-meshes.js'
import {committedBody} from '../app/committed-body.js'
import {fittedBandKeys} from '../clothing/contact.js'
import {createLayerLight} from '../clothing/layer-light.js'
import {supportedGarments} from '../clothing/support.js'
import {createLayer,underLayer} from '../clothing/layers.js'
import {samePose} from '../clothing/rest-fit.js'
import {hasClothing} from '../clothing/visibility.js'
import {CommandError} from './errors.js'

export function checkOutfit({s,clothing}){
  // An outfit with no layers shows the painted Studio base and is valid.
  // Hidden layers are not an empty outfit.
  const empty=!s.wardrobe?.items?.length
  if(s.look.clothing===false||!hasClothing(s)&&!empty)
    throw new CommandError('Show the outfit before capturing Clothing.')
  if(clothing?.baking||clothing?.hasDraft?.()||clothing?.instances?.().some(({instance:g})=>
    g.pulling||g.pinCount||g.pinIndices?.().length))
    throw new CommandError('Finish the clothing bake, resolve draft damage and release temporary pins before capturing Clothing.')
}

// Let the native garment constructor validate topology, layer dependencies
// and pose. A compatible offset array alone can still belong to another pose.
export function checkDrape(layer,item,frame,preview){
  if(!layer.rest)return
  const {key,pose,preview:fit}=layer.rest.snapshot()
  const valid=record=>record?.key===key&&record.rotations&&samePose(pose,record.rotations)
  if(layer.baked&&valid(item.drape))return
  if(!item.drape&&!layer.rest.needed&&fit&&valid(fit))return
  if(!item.drape&&!preview&&frame.rotations&&samePose(pose,frame.rotations))return
  throw new CommandError('For '+item.name+', use T-pose at 100% without translations or captured offsets. Settle or rebake the layer in Clothing at the fitted pose, then capture again.')
}

// Recreate the committed stack inside-out as the editor does during
// publication. No live instance, test, pin, overlay or solver is advanced.
export function reviewOutfit(ctx,figure,model,look,instances){
  const {s}=ctx
  const items=structuredClone(supportedGarments(ctx,model))
  const live=new Map(ctx.clothing?.instances?.().map(({item,instance})=>[item.id,instance]))
  // Collision caches are keyed by body object, even for a detached frame.
  const root={...ctx.runtime.root}
  const frame=committedBody({model,s,runtime:{root}})
  const layers=[],parts=[],bands=fittedBandKeys(s.wardrobe)
  for(const item of items.reverse()){
    if(item.visible===false)continue
    const layer=createLayer(root,item,frame,layers.length,()=>model)
    instances.push(layer)
    const preview=live.get(item.id)?.rest?.snapshot().preview
    if(preview)layer.rest?.apply(structuredClone(preview))
    const {group}=layer
    group.userData.ultrahumanGarment=garmentInfo(item)
    figure.group.add(group)
    layer.update(frame,item,0,'',layers,null,item.type==='skirt'||item.type==='dress'?bands:null)
    checkDrape(layer,item,ctx.model,preview)
    if(layer.cloth)layers.push(layer.cloth)
    parts.push({type:item.type,mesh:group.children[0],shift:group.position})
  }
  createLayerLight()(parts)
  figure.update(frame,underLayer(look,items))
}
