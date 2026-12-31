// Private review-guides.mjs only. Neither the live assistant nor regular
// Wizard submissions request these measurements or extra depth passes.
import {hasClothing} from '../clothing/visibility.js'
import {inspectLocks} from '../hair-studio/design/inspect.js'
import {captureSilhouette} from '../hair-studio/silhouette.js'
import {digest} from '../platform/web/projects.js'
import {projectionKey} from './controls.js'
import {CommandError} from './errors.js'

const fingerprint=data=>digest(new TextEncoder().encode(JSON.stringify(data)))
const poseKey=frame=>fingerprint([Array.from(frame.joints),Array.from(frame.rotations)])

// All geometry reads happen in this call. Only immutable fingerprints may
// finish later, once the private figure has been disposed.
export function reviewGuides({studio,frame,look,cameras,width,height,renderer,scene},ctx,masks=false){
  if(look.hair!=='studio'||!look.groom?.strandOnly||!look.groom.lockGroups?.length||
     !studio?.root.visible||!studio.styled||!studio.base?.src)
    throw new CommandError('Show a settled strand design with named locks for guide review.')
  const {s,model,stage}=ctx
  // reviewLook deliberately stops wind. Other differences could apply
  // the captured guide IDs to a later cut or a different attachment.
  const asset=s.attachments?.groom?.id
  if(s.look.hair!==look.hair||asset!==studio.assetId||
      JSON.stringify({...s.look.groom,wind:0})!==JSON.stringify(look.groom))
    throw new CommandError('The hair changed during review. Capture again.')
  const groups=look.groom.lockGroups
  const isolated={context:'isolated',locks:inspectLocks(studio,groups),cameras:{}}
  const images={}
  for(const [i,camera] of cameras.entries()){
    const name=i?'profile':'front'
    isolated.cameras[name]={width,height,cameraKey:projectionKey(camera,width,height)}
    if(masks){
      const {mask,bounds}=captureSilhouette({renderer,scene,camera},studio,width,height)
      isolated.cameras[name].maskBounds=bounds
      images[name]={mask,width,height}
    }
  }
  const worn=s.look.clothing!==false&&hasClothing(s)
  const live=stage.figure.studio
  let dressed
  if(worn){
    dressed={context:'dressed',pose:s.pose}
    if(!live?.root.visible||!live.styled||!live.base?.src)dressed.unavailable='Editor groom hidden or unsettled.'
    else{
      if(asset!==live.assetId)
        throw new CommandError('The hair changed during review. Capture again.')
      dressed.locks=inspectLocks(live,groups)
    }
  }
  const revisions=Promise.all([poseKey(frame),worn&&poseKey(model),fingerprint(s.head),
    fingerprint([asset,s.look.groom])]).then(([pose,wornPose,head,groom])=>{
    isolated.revisions={head,groom,pose}
    if(dressed)dressed.revisions={head,groom,pose:wornPose}
    return {isolated,dressed}
  })
  return {revisions,images}
}
