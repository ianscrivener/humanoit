// A persistent worker owns one fitted actor and outfit. Only its current
// interval is in flight. The first key beyond each interval permits smooth
// interpolation without requiring a second worker to finish first.
import {takeTrack,bakeFaceKeys} from './take.js'
import {faceReference,refitPreviewFace} from './preview-face.js'
import {openBake} from '../dynamics/cache.js'
import {Vector3} from 'three'
import {poseFromFit} from '../head/index.js'
import {loadClip} from './clip.js'
import {seatedTrack} from './sitting.js'
import {animateIdentity} from './frame.js'
import {createDynamics} from '../dynamics/engine.js'
import {createLayer} from '../clothing/layers.js'
import {fittedBandKeys,prepareContacts} from '../clothing/contact.js'
import {encodePreview} from './preview-encode.js'
import {previewHair} from '../hair-studio/preview.js'
import {N} from '../hair-studio/curves.js'

export async function sittingSection(input){
  const {body,model,state,items,fit,cuff,db,tracks,stride,groom,take}=input
  const clip=take?await takeTrack(take):seatedTrack(tracks.Sitting,await loadClip('Idle'))
  body.head={rawControls:db.raw,previewPose:settings=>poseFromFit(db,body.anchor,settings,fit)}
  for(const cages of [model.rest.breastCages,model.rest.gluteCages]){
    for(const cage of cages??[]){
      for(const v of [cage.root,cage.normal,...cage.rest,...cage.upright])Object.setPrototypeOf(v,Vector3.prototype)
    }
  }
  const cached=take?.bytes&&openBake(take.bytes,model,body)
  const actor=cached?{pose:cached.sample}:animateIdentity(body,model,state,clip,{ground:false,faceTrack:take?!!take.raw:!state.sittingBodyOnly})
  const bakeFace=take?.raw&&take.stride!==1&&bakeFaceKeys(take,refitPreviewFace(input,faceReference(model,body)))
  const sim=createDynamics(body,model),instances=new Map()
  const layerFor=id=>instances.get(id)
  const garments=items.slice().reverse(),encode=encodePreview()
  const bands=fittedBandKeys({items})
  const fps=clip.fps/stride
  const sample=take?.physics&&!cached?actor.forDynamics:actor.pose
  function dress(time,reset){
    const pose=sample(time,reset)
    const tools=cached?null:{...state.controls,...prepareContacts({items},layerFor,model),cuff,contactTime:time*1000}
    // The captured feet already contain their own support and pressure.
    // The standing stance pass would put them back on the floor.
    if(reset)sim.reset()
    const frame=cached?pose:take?.physics?sim.step(pose,state.dynamics,tools,time):sim.garments(pose,state.dynamics,tools)
    const layers=[],meshes=[]
    for(const item of garments){
      let g=instances.get(item.id)
      if(!g){
        g=createLayer(body,item,frame,layers.length,()=>model)
        instances.set(item.id,g)
      }
      g.update(frame,item,reset?0:1/fps,'',layers,null,item.pattern?bands:null)
      if(g.cloth)layers.push(g.cloth)
      for(const mesh of g.group.children)meshes.push({mesh,id:item.id})
    }
    return {frame,meshes}
  }
  // Bind the skirt to a consistent lap, even when starting at a heel lift.
  dress(0,true)
  return ({start,end},progress)=>{
    const samples=[],transfer=[]
    // Only legacy guides run here. The stream coordinator owns the lock
    // rig so its history survives parallel workers and disk page reloads.
    const hairStride=take?Math.max(1,Math.round(fps/5)):5
    const advance=groom&&!groom.rig&&previewHair(body,model.head,groom,fps/hairStride,4)
    let previous,previousKey
    sim.clearGarments()
    const first=start-(take?2:1)
    for(let i=first;i<=end;i++){
      const t=Math.min(clip.length,i<0?(take?0:clip.length+i/fps):i/fps)
      const {frame,meshes}=dress(t,i===first)
      if(i<start)continue
      const sample=encode({...frame,dynamics:frame.dynamics??{loads:frame.footLoads??[0,0]}},meshes)
      if(bakeFace&&samples.length){
        const prev=samples.at(-1)
        bakeFace(prev,sample,(i-1)*stride)
        for(const delta of prev.expressions)transfer.push(delta.buffer)
      }
      if(advance&&((i-start)%hairStride===0||i===end)){
        sample.motion=advance(frame,t,meshes.map(({mesh:{geometry:g}})=>({positions:g.attributes.position.array,index:g.index.array})))
        if(groom.fibers){
          sample.contact=advance.contacts(groom.fibers)
          sample.contactSize=Math.ceil(groom.fibers.ids.length*N/1024)*4096
          transfer.push(sample.contact.buffer)
        }
        transfer.push(sample.motion.buffer)
        if(previous)for(let k=previousKey+1;k<i;k++){
          const key=samples[k-start],f=(k-previousKey)/(i-previousKey)
          const a=previous.motion,b=sample.motion,c=key.motion=new Float32Array(a.length)
          for(let j=0;j<a.length;j++)c[j]=a[j]+f*(b[j]-a[j])
          transfer.push(c.buffer)
          key.contact=f<.5?previous.contact:sample.contact
          key.contactSize=sample.contactSize
        }
        previous=sample;previousKey=i
      }
      samples.push(sample)
      for(const a of [...sample.positions,...sample.strain,sample.knit])if(a)transfer.push(a.buffer)
      progress((i-start+1)/(end-start+1))
    }
    return {samples,transfer}
  }
}
