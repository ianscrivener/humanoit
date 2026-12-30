// Independent readback on a reopened proposal. The measured camera, face
// normal, exact groom, lighting and every non-chroma field must still match.
import {reviewFrame,captureBranch} from '../../../src/automation/review-capture.js'
import {meshFromFrame} from '../skin-transfer/mesh.mjs'
import {rasterize,readHit} from '../skin-transfer/projection.mjs'
import {ratios,delta} from '../lip-color/chroma.mjs'
import {nativeScene,full} from './native.mjs'
import {hashes,loadPacket,normalInvariant} from './packet.mjs'
import {lightSheets} from './diagnostics.mjs'
import {normalStatus,sameReplayInputs} from './normal-score.mjs'
import {parityStats} from './confidence.mjs'
import {sample} from './alignment.mjs'
import {linearY} from './fit.mjs'

const names=['front','left']
const accurate=p=>p.meanByte<=.35&&p.changedFraction<=.005

// Use both an untouched set (ALL reliable, visible pixels) and a separate
// affected set. Never report the latter as whole-face improvement.
export function comparePigment(view,before,after,mesh,ray){
  const {photo,confidence,exclude}=view
  const stats={},hit={}
  const collect=(id,a,b,d,y)=>{
    const g=stats[id]??={n:0,better:0,before:0,after:0,change:0,brightness:0}
    g.n++;g.before+=a;g.after+=b;g.better+=+(b<a);g.change+=d;g.brightness+=y
  }
  for(let i=0;i<ray.triangle.length;i++){
    if(!readHit(mesh,ray,i,hit)||!hit.region||photo[4*i+3]!==255)continue
    const j=i*4,d=Math.max(...[0,1,2].map(k=>Math.abs(before[j+k]-after[j+k])))
    const reliable=!exclude[i]&&confidence[i]>=128
    if(!reliable&&d<1)continue
    const target=ratios(photo,j)
    const err=p=>Math.hypot(...delta(target,ratios(p,j)))
    const a=err(before),b=err(after)
    const y=Math.abs(linearY(before,i)-linearY(after,i))
    const tissue=hit.rim>.25&&hit.exterior>.58&&Math.abs(hit.roll??hit.band)<1?
      (hit.band>0?'upper lip':'lower lip'):hit.region
    if(reliable)collect('allReliable',a,b,d,y)
    if(d>=1){
      collect('changed',a,b,d,y)
      collect(tissue,a,b,d,y)
      if(reliable)collect('changedReliable',a,b,d,y)
    }
  }
  for(const g of Object.values(stats))for(const k of ['before','after','change','brightness'])g[k]/=g.n
  return stats
}

export async function replayChroma(ctx,{front,side,baseline,packet,diagnostics=false,progress=()=>{},
  signal=new AbortController().signal}){
  if(!import.meta.env?.DEV||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
    new URL(location.href).searchParams.get('qa')!=='1')throw Error('Use a local QA development editor')
  const {body,model,s,origin}=ctx
  function check(){
    signal.throwIfAborted()
    if(ctx.body!==body||ctx.model!==model||ctx.s!==s||ctx.origin!==origin||ctx.loading||ctx.pending)
      throw Error('Project changed during colour comparison')
  }
  check()
  const source=await loadPacket(packet)
  if(!baseline.ready||!baseline.normalBase?.hasMap||!s.attachments?.mapFaceChroma?.id)
    throw Error('Use a completed calibration with normal and a candidate with face chroma')
  const frame=reviewFrame(ctx,'head'),ids=await hashes(ctx,frame,front,side)
  const scene=await nativeScene(ctx,frame)
  try{
    const {look,attachments}=structuredClone({look:s.look,attachments:s.attachments})
    delete attachments.mapFaceChroma
    const base={s:{...s,look,attachments},body}
    let prior=await hashes(base,frame,front,side)
    if(prior.look!==baseline.hashes.look){
      delete look.mapFaceChromaStrength
      prior=await hashes(base,frame,front,side)
    }
    sameReplayInputs(baseline,source,prior,scene.cameras,await normalInvariant(base),{allowMapped:true})
    const normal=normalStatus(scene.overrides,s,scene.scatterPass)
    const u=scene.overrides.uniforms,slot=u.customFaceChroma.value
    if(slot.x<0||!(slot.y>0)||Math.abs(slot.y-(s.look.mapFaceChromaStrength??100)*.01)>1e-6)
      throw Error('The saved chroma is inactive or the wrong strength')
    const {settings,dimensions:size,relights,rakingLights,profileLight,alignment}=baseline
    const cameras=names.map(n=>source[n].camera),mesh=meshFromFrame(body,frame)
    const draw=(rig,opts)=>scene.draw(rig,size,{...opts,cameras})
    progress('Checking the recovered base and the reopened wizard capture')
    const reference={front,side}
    const control=await captureBranch(ctx,'head',{guard:check,signal})
    const native=scene.draw(scene.origin,full),daylightParity=[]
    for(const [k,name] of ['front','side'].entries()){
      const image=await createImageBitmap(control[name])
      try{daylightParity.push(parityStats(native[k],sample(image,full)))}
      finally{image.close()}
    }
    if(!daylightParity.every(accurate))throw Error('Chroma replay differs from the wizard daylight control')
    const off=draw(settings,{withoutChroma:true})
    const baselineParity=names.map((n,k)=>parityStats(off[k],source[n].render))
    if(!baselineParity.every(accurate))throw Error('The original image was not recovered after disabling chroma')
    const beforeNormal=draw(settings,{withoutChroma:true,channel:8})
    const normalParity=draw(settings,{channel:8}).map((p,k)=>parityStats(beforeNormal[k],p))
    if(!normalParity.every(accurate))throw Error('The chroma layer changed surface normals')
    progress('Checking every visible ray and two independent relights')
    const calibrated=draw(settings)
    const scores=names.map((n,k)=>{
      const view=source[n],ray=rasterize(mesh,view.camera,size.width,size.height)
      return comparePigment(view,off[k],calibrated[k],mesh,ray)
    })
    const shifted=relights.map(rig=>{
      const without=draw(rig,{withoutChroma:true})
      return draw(rig).map((p,k)=>parityStats(without[k],p))
    })
    if(!scores.every(v=>v.changed?.n>0)||shifted.some(a=>a.some(x=>!x.maxByte)))
      throw Error('Chroma has no measurable response on a required view')
    let sheets
    if(diagnostics){
      sheets=await lightSheets({reference,control,calibrated,leftKey:draw(rakingLights[0]),rightKey:draw(rakingLights[1]),
        profileTop:draw(profileLight),size,alignment,signal})
      const before=await lightSheets({reference,control:scene.draw(scene.origin,size,{withoutChroma:true}),
        calibrated:off,size,alignment,signal})
      for(const [f,p] of Object.entries(before))sheets[f.replace('study-','control-')]=p
    }
    check()
    const after=await hashes(ctx,reviewFrame(ctx,'head'),front,side)
    if(Object.keys(ids).some(k=>ids[k]!==after[k]))throw Error('Project changed during colour readback')
    return {sheets,report:{diagnosticOnly:true,hashes:ids,normal,daylightParity,baselineParity,normalParity,
      scores,shifted,summary:scores.map(v=>v.allReliable),chroma:{id:s.attachments.mapFaceChroma.id,strength:slot.y},
      notes:['Whole-face reliable rays are fixed before transfer. Per-region values are for changed pixels only.',
        'The score is mean log chroma distance. The independent spatial holdout is in the transfer report.']}}
  }finally{scene.dispose()}
}
