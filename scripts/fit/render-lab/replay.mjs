import {reviewFrame,captureBranch} from '../../../src/automation/review-capture.js'
import {meshFromFrame} from '../skin-transfer/mesh.mjs'
import {rasterize} from '../skin-transfer/projection.mjs'
import {nativeScene,full} from './native.mjs'
import {hashes,loadPacket,normalInvariant} from './packet.mjs'
import {lightSheets,profileSection} from './diagnostics.mjs'
import {normalStatus,compareNormals,sameReplayInputs} from './normal-score.mjs'
import {parityStats} from './confidence.mjs'
import {sample} from './alignment.mjs'

const accurate=p=>p.meanByte<=.35&&p.changedFraction<=.005

export async function replayNormals(ctx,{front,side,baseline,packet,diagnostics=false,progress=()=>{},
  signal=new AbortController().signal}){
  if(!import.meta.env?.DEV||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
    new URL(location.href).searchParams.get('qa')!=='1')throw Error('Use a local QA development editor')
  if(!(front instanceof Blob&&side instanceof Blob))throw Error('Supply the exact baseline reference files')
  const {body,model,s,origin}=ctx
  function check(){
    signal.throwIfAborted()
    if(ctx.body!==body||ctx.model!==model||ctx.s!==s||ctx.origin!==origin||ctx.loading||ctx.pending)
      throw Error('The project changed during normal comparison')
  }
  check()
  progress('Checking the original cameras, geometry and reference fingerprints')
  const source=await loadPacket(packet)
  const frame=reviewFrame(ctx,'head'),ids=await hashes(ctx,frame,front,side)
  const invariant=await normalInvariant(ctx)
  const scene=await nativeScene(ctx,frame)
  try{
    sameReplayInputs(baseline,source,ids,scene.cameras,invariant)
    const cameras=[source.front.camera,source.left.camera]
    const draw=(rig,size,options)=>scene.draw(rig,size,{...options,cameras})
    const normal=normalStatus(scene.overrides,s,scene.scatterPass)
    const {settings,dimensions:size,relights,rakingLights,profileLight,alignment}=baseline
    const mesh=meshFromFrame(body,frame)
    progress('Checking the native daylight capture with the face normal enabled')
    const reference={front,side}
    const control=await captureBranch(ctx,'head',{guard:check,signal})
    const native=scene.draw(scene.origin,full),daylightParity=[]
    for(const [k,name] of ['front','side'].entries()){
      const image=await createImageBitmap(control[name])
      try{daylightParity.push(parityStats(native[k],sample(image,full)))}
      finally{image.close()}
    }
    if(!daylightParity.every(accurate))throw Error('Normal render differs from the wizard daylight control')
    const rigs={calibrated:settings,daylight:scene.origin,leftKey:rakingLights[0],
      rightKey:rakingLights[1],profileTop:profileLight,relight1:relights[0],relight2:relights[1]}
    const off={},on={}
    for(const [name,rig] of Object.entries(rigs)){
      check()
      off[name]=draw(rig,size,{withoutNormal:true})
      on[name]=name==='daylight'&&!baseline.cameraFit&&size.height===full.height?native:draw(rig,size)
    }
    const baselineParity=[source.front,source.left].map((view,k)=>parityStats(off.calibrated[k],view.render))
    if(!baselineParity.every(accurate))
      throw Error('Disabling the normal did not reproduce the baseline. Check other maps, pose, template and shader settings.')
    progress('Measuring the same visible rays with the face normal on and off')
    const normalOff=draw(settings,size,{withoutNormal:true,channel:8})
    const normalOn=draw(settings,size,{channel:8})
    const scores={}
    const scatterOnly=normal.scatter?{}:null
    const conventional=normal.scatter?draw(settings,size,{withoutFaceScatter:true}):null
    const unchanged=normal.scatter?draw(settings,size,{withoutFaceScatter:true,channel:8}):null
    let profile
    for(const [k,name] of ['front','left'].entries()){
      const view=source[name],ray=rasterize(mesh,view.camera,size.width,size.height)
      scores[name]=compareNormals(view,mesh,ray,{off:off.calibrated[k],on:on.calibrated[k],
        normalOff:normalOff[k],normalOn:normalOn[k]},k===1)
      if(scatterOnly)scatterOnly[name]=compareNormals(view,mesh,ray,{off:conventional[k],on:on.calibrated[k],
        normalOff:unchanged[k],normalOn:normalOn[k]},k===1)
      if(k===1){
        const highlights={reference:view.photo}
        for(const key of Object.keys(rigs)){
          highlights[key+'Off']=off[key][k]
          highlights[key+'On']=on[key][k]
        }
        profile=profileSection(highlights,ray,mesh,view.camera,view)
      }
    }
    const affected=['front','left'].some(key=>scores[key].visible?.normalPixels>0&&scores[key].visible?.changed>0)
    let sheets
    if(diagnostics){
      progress('Composing private comparisons under the frozen reference lighting')
      sheets=await lightSheets({reference,control,...on,size,alignment,signal})
      const daylight=baseline.cameraFit?scene.draw(scene.origin,size,{withoutNormal:true}):off.daylight
      const before=await lightSheets({reference,control:daylight,calibrated:off.calibrated,size,alignment,signal})
      for(const [name,file] of Object.entries(before))sheets[name.replace('study-','control-')]=file
    }
    check()
    const now=await hashes(ctx,reviewFrame(ctx,'head'),front,side)
    if(Object.keys(ids).some(key=>ids[key]!==now[key]))throw Error('The character changed during normal comparison')
    return {sheets,report:{
      diagnosticOnly:true,ready:false,hashes:ids,baselineHashes:baseline.hashes,baselineGates:baseline.gates,
      appearanceInvariant:baseline.normalBase?'checked':'legacy pixel replay',normal:{...normal,affected},
      baselineParity,daylightParity,dimensions:size,settings,relights,rakingLights,profileLight,alignment,cameraFit:baseline.cameraFit,
      scores,profile,scatterOnly,
      notes:[
        'The baseline provides the exact cameras, approved reference pixels, held mask and rigs. Nothing was optimized.',
        'Only the face normal sampler switches between off and on. Both measurements use the same visible rays.',
        'When active, scatterOnly keeps the map enabled and changes only how the diffused light uses the normal.',
        'Positive improvement means lower mean absolute luminance error in sRGB bytes. Detail compares local contrast at 1.5 mm.',
        'The visible and mouth diagnostics include uncertain areas. Only baselineSupport uses the original screening mask.',
        'This report cannot authorize pigment transfer or a wizard decision.'
      ]
    }}
  }finally{scene.dispose()}
}
