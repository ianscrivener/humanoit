import {Vector3} from 'three'
import {poseFromFit} from '../head/index.js'
import {loadRoutine} from './routines.js'
import {animateIdentity} from './frame.js'
import {createDynamics} from '../dynamics/engine.js'
import {createLayer} from '../clothing/layers.js'
import {prepareContacts} from '../clothing/contact.js'
import {encodePreview} from './preview-encode.js'

export async function bake({body,model,state,items,template,fit,cuff,db,start,end,fps,warm,overlap}){
  const clip=await loadRoutine(template,undefined,db.raw)
  body.dynamicPreview=true
  body.head={rawControls:db.raw,previewPose:settings=>poseFromFit(db,body.anchor,settings,fit)}
  for(const cages of [model.rest.breastCages,model.rest.gluteCages]){
    for(const cage of cages??[]){
      for(const v of [cage.root,cage.normal,...cage.rest,...cage.upright])Object.setPrototypeOf(v,Vector3.prototype)
    }
  }
  const actor=animateIdentity(body,model,state,clip,{ground:false})
  const sim=createDynamics(body,model),instances=new Map()
  const layerFor=id=>instances.get(id)
  const {length}=clip
  const encode=encodePreview(),samples=[],transfer=[]

  // Waistband anchors supply pressure during the body solve. Free vertices
  // will be replaced by NeDO after all sections are joined.
  const garments=items.slice().reverse()
  // Run in order including the preceding settle and overlap samples.
  const first=start-warm-overlap
  for(let i=first;i<end;i++){
    const t=i/fps
    const tools={...prepareContacts({items},layerFor,model),cuff,contactTime:(i-first)*1000/fps}
    const frame=sim.step(actor.forDynamics(i<0?length+t:t),state.dynamics,tools,t)
    const layers=[],meshes=[]
    for(const item of garments){
      let g=instances.get(item.id)
      if(!g){
        g=createLayer(body,item,frame,layers.length,()=>model)
        instances.set(item.id,g)
      }
      g.update(frame,item,i===first?0:1/fps,'',layers)
      if(g.cloth)layers.push(g.cloth)
      for(const mesh of g.group.children)meshes.push({mesh,id:item.id})
    }
    self.postMessage({step:true})
    if(i<start-overlap)continue
    const sample=encode(frame,meshes)
    samples.push(sample)
    for(const a of [...sample.positions,...sample.strain,sample.knit])if(a)transfer.push(a.buffer)
  }
  self.postMessage({samples,start},transfer)
}
