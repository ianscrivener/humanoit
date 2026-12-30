import {readHit} from '../skin-transfer/projection.mjs'
import {clamp,gradients,measuredPercentile,quantile} from './alignment.mjs'

const srgb=Float64Array.from({length:256},(_,i)=>i<=10?i/(255*12.92):((i/255+.055)/1.055)**2.4)
export const linearY=(p,i)=>.2126*srgb[p[4*i]]+.7152*srgb[p[4*i+1]]+.0722*srgb[p[4*i+2]]
const stops=(p,i)=>Math.log2(Math.max(.002,linearY(p,i)))
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null

// Only smooth, exposed tissue constrains illumination. Deliberately avoid
// the lower cheeks, brows, lids, beard, moles, lips and eye glints.
export function zone({x,y,z,region,facing}){
  if(!(facing>.38)||!region)return
  const d=Math.abs(x)
  if(region==='Forehead'&&y>38&&y<58&&d<54&&z>70)return 'forehead'
  if(region==='Cheeks'&&y< -16&&y> -31&&d>24&&d<56&&z>74)return 'cheek'
  if(region==='Nose'&&y> -22&&y<6&&d<9&&z>95)return 'bridge'
  if(region==='Glabella'&&y>10&&y<26&&d<9)return 'glabella'
  if(region==='Sides'&&y>14&&y<54&&d>53&&z>46)return 'temple'
}

export function patches(mesh,ray,photo,baseline,risk){
  const gradientsA=gradients(photo,ray.width,ray.height)
  const gradientsB=gradients(baseline,ray.width,ray.height)
  const groups=new Map(),hit={}
  for(let i=0;i<ray.triangle.length;i++){
    if(risk?.[i]||photo[4*i+3]!==255||gradientsA[i]>13||gradientsB[i]>13)continue
    if(!readHit(mesh,ray,i,hit))continue
    const name=zone(hit)
    if(!name||linearY(photo,i)<.03||linearY(photo,i)>.935||linearY(baseline,i)<.03)continue
    const [x,y,z]=[hit.x,hit.y,hit.z].map(v=>Math.floor(v/9))
    const key=[name,x,y,z].join('/')
    if(!groups.has(key))groups.set(key,{name,key,hold:((x+3*y+5*z)&3)===0,ids:[]})
    groups.get(key).ids.push(i)
  }
  // One vote per physical patch. A large nearby region cannot drown out
  // the profile. A patch has the same validation assignment in both views.
  return [...groups.values()].filter(g=>g.ids.length>=7).map(g=>{
    const values=g.ids.map(i=>stops(photo,i))
    return {...g,target:quantile(values),contrast:quantile(values,.8)-quantile(values,.2)}
  })
}

function loss(x){
  const d=Math.min(.85,Math.abs(x))
  return d<.1?5*d*d:d-.05
}
// Balance only training data. Each well-sampled region carries weight
// proportional to the square root of its patch count. A lone patch cannot
// gain more influence than a patch in a group of four. Fit one global EV
// offset by solving the Huber estimating equation with the same 0.1 EV knee
// as loss(). This avoids a quantized median jumping between two patches.
function trainingLoss(residual,detail,names){
  const counts=new Map()
  for(const name of names)counts.set(name,(counts.get(name)??0)+1)
  const weights=names.map(name=>1/Math.sqrt(Math.max(4,counts.get(name))))
  const sum=weights.reduce((a,b)=>a+b,0)
  const weighted=fn=>weights.reduce((s,w,j)=>s+w*fn(j),0)/sum
  let low=Math.min(...residual),high=Math.max(...residual),biasEV=0
  for(let iteration=0;iteration<22;iteration++){
    biasEV=(low+high)*.5
    const slope=weighted(j=>clamp(residual[j]-biasEV,-.1,.1))
    if(Math.abs(slope)<1e-8)break
    if(slope>0)low=biasEV
    else high=biasEV
  }
  const score=weighted(j=>loss(residual[j]-biasEV)+.34*loss(detail[j]))+.55*loss(biasEV)
  return {score,biasEV}
}
function scoreFrame(pixels,groups,hold,training=false){
  const residual=[],detail=[],regions={},names=[]
  for(const patch of groups){
    if(patch.hold!==hold)continue
    const values=patch.ids.map(i=>stops(pixels,i))
    const delta=patch.target-quantile(values)
    residual.push(delta)
    if(training)names.push(patch.name)
    if(hold){
      regions[patch.name]??=[]
      regions[patch.name].push(delta)
    }
    detail.push(patch.contrast-(quantile(values,.8)-quantile(values,.2)))
  }
  const bias=quantile(residual)
  if(!residual.length)return {patches:0,score:null}
  if(training)return trainingLoss(residual,detail,names)
  const centered=residual.map(x=>Math.abs(x-bias))
  const contrast=mean(detail.map(loss))
  const regional=Object.fromEntries(Object.entries(regions).map(([name,v])=>[name,{
    patches:v.length,biasEV:measuredPercentile(v,.5),absoluteEV:measuredPercentile(v.map(Math.abs),.5)
  }]))
  return {patches:residual.length,biasEV:bias,medianEV:measuredPercentile(centered,.5),p90EV:measuredPercentile(centered,.9),
    ...(hold&&{regional}),contrast,score:mean(centered.map(loss))+.55*loss(bias)+.34*contrast}
}

export function evaluate(frames,sets,hold){
  const views=frames.map((f,k)=>scoreFrame(f,sets[k],hold))
  const valid=views.every(v=>v.score!==null)
  return {views,score:valid?mean(views.map(v=>v.score)):null}
}

// The search can only see training patches. Retain scores, never full
// render targets, for identical probes within this view and material.
export function trainRig(origin,draw,sets,{progress=()=>{},profile=false,supported=true}={}){
  const cache=new Map()
  function score(settings){
    const key=lightKeys.map(k=>settings[k]).join(',')
    if(cache.has(key))return cache.get(key)
    const frames=draw(settings)
    const views=frames.map((p,k)=>scoreFrame(p,sets[k],false,true))
    const fit={views,score:views.every(v=>v.score!==null)?mean(views.map(v=>v.score)):null}
    const prior=.008*Math.abs(settings.exposure)+.001*Math.abs(settings.lightAngle)/45+
      .016*Math.abs(settings.scatter-origin.scatter)+.022*Math.abs(settings.roughness-origin.roughness)+
      .012*Math.abs(settings.specular-origin.specular)+.01*Math.abs(settings.shadowDiffusion-origin.shadowDiffusion)
    const result={settings,fit,cost:fit.score===null?Infinity:fit.score+prior}
    cache.set(key,result)
    return result
  }
  const initial=score(origin)
  let best=initial
  function probe(settings,matchExposure=false){
    let trial=score(settings)
    if(matchExposure){
      const bias=mean(trial.fit.views.map(v=>v.biasEV))
      const exposure=clamp(settings.exposure+bias,-.6,.6)
      if(Math.abs(exposure-settings.exposure)>.01){
        const adjusted=score({...settings,exposure})
        if(adjusted.cost<trial.cost)trial=adjusted
      }
    }
    if(trial.cost<best.cost-1e-5)best=trial
    return trial
  }
  function search(key,values){
    const base=best.settings
    for(const v of new Set(values))if(v!==base[key])probe({...base,[key]:v},['lightAngle','keyElevation','ambientPower','keyPower'].includes(key))
  }
  function step(key,delta,min,max){
    const v=best.settings[key]
    search(key,[clamp(v-delta,min,max),clamp(v+delta,min,max)])
  }
  if(supported){
    progress('Fitting shared directional light and exposure')
    const bias=mean(initial.fit.views.map(v=>v.biasEV))
    const start={...origin,exposure:clamp(bias,-.6,.6)}
    const angles=profile?[25,45,65,85,105,125,145,165,185,205,225]:[-60,-40,-20,0,20,40,60,80,100,120]
    const directions=[]
    for(const lightAngle of angles)
      for(const keyElevation of [16,31,46,61])directions.push(probe({...start,lightAngle,keyElevation},true))
    if(sets.length===1){
      // Direction and key/fill ratio interact. Keep three distinct coarse
      // directions, at least one full grid step apart, before local search.
      const seeds=[best.settings]
      for(const {settings:s} of directions.sort((a,b)=>a.cost-b.cost)){
        if(seeds.every(p=>Math.abs(p.lightAngle-s.lightAngle)>=20||Math.abs(p.keyElevation-s.keyElevation)>=15))
          seeds.push(s)
        if(seeds.length===3)break
      }
      const powers=[[145,42,35,40],[110,32,25,15],[70,140,135,65],[80,70,70,60]]
      for(const base of seeds)for(const [keyPower,ambientPower,fillPower,edgePower] of powers)
        probe({...base,keyPower,ambientPower,fillPower,edgePower},true)
    }
    for(const scale of [.75,.42,.18]){
      step('lightAngle',14*scale,profile?10:-75,profile?235:130)
      step('keyElevation',10*scale,7,68)
      step('keyPower',35*scale,45,165)
      step('ambientPower',27*scale,sets.length===1?20:50,160)
      step('fillPower',55*scale,15,200)
      step('edgePower',45*scale,10,165)
      step('exposure',.21*scale,-.6,.6)
    }
  }
  return {initial,best,probes:cache.size}
}

function optimize(origin,draw,sets,progress=()=>{},profile=false){
  const count=sets.map(a=>({training:a.filter(p=>!p.hold).length,heldOut:a.filter(p=>p.hold).length,
    regions:[...new Set(a.map(p=>p.name))]}))
  const supported=count.every(g=>g.training>=12&&g.heldOut>=4&&g.regions.length>=2)
  const search=trainRig(origin,draw,sets,{progress,profile,supported})
  const {initial,probes}=search
  let {best}=search
  const frames=draw(initial.settings),trial=best===initial?frames:draw(best.settings)
  const before=evaluate(frames,sets,true),afterLight=evaluate(trial,sets,true)
  // The held-out checks can veto a result, never drive an optimization.
  if(!supported||!noWorse(afterLight,before)||afterLight.score>=before.score-.0001)best=initial
  const active=best===initial?'baseline':'lighting'
  const final=best===initial?before:afterLight
  const accepted=supported&&wellLit(final)
  const training=evaluate(best===initial?frames:trial,sets,false)
  return {settings:best.settings,report:{count,probes,active,accepted,training,
    validation:{before,afterLight,final}}}
}

export const wellLit=fit=>fit.views.every(v=>v.patches>0&&Math.abs(v.biasEV)<=.32&&v.medianEV<=.145&&v.p90EV<=.4)
// The global median can look excellent even when a small but repeatably
// observed region is badly lit. Require two independently supported regions
// per view and use the absolute 0.4 stop limit without exposure centering.
export function lightingEvidence(fit,alignment){
  const aligned=alignment.length===2&&alignment.every(v=>v.accepted===true)
  const regions=fit.views.map(v=>{
    const supported=Object.entries(v.regional??{}).filter(([,r])=>r.patches>=2)
    const rejected=supported.filter(([,r])=>!(r.absoluteEV<=.4)).map(([name])=>name)
    return {supported:supported.map(([name])=>name),rejected}
  })
  const regional=regions.length===2&&regions.every(r=>r.supported.length>=2&&!r.rejected.length)
  const global=fit.views.length===2&&wellLit(fit)
  return {aligned,global,regional,regions,accepted:aligned&&regional&&global}
}

export const noWorse=(a,b)=>a.score!==null&&a.score<=b.score+.002&&
  a.views.every((v,i)=>v.score<=b.views[i].score+.008)

// A generated profile can use an entirely different setup. Try that extra
// freedom only when the shared fit actually fails. Require a substantial
// independent validation gain, keep the same absolute acceptance limits,
// and never place tissue or pigment parameters inside a camera override.
const lightKeys=['lightAngle','keyElevation','keyPower','ambientPower','fillPower','edgePower','exposure']
function rigOnly(settings){
  return Object.fromEntries(lightKeys.map(k=>[k,settings[k]]))
}
export function fitRig(origin,draw,sets,progress=()=>{}){
  const shared=optimize(origin,draw,sets,progress)
  const {settings,report}=shared
  report.mode='shared'
  if(report.accepted||report.count.length!==2||
    report.count.some(c=>c.training<12||c.heldOut<4||c.regions.length<2))return shared
  const previous=report.validation.final
  progress('Checking whether separate reference lights explain conflicting held-out patches')
  const independent=sets.map((set,k)=>optimize(origin,
    s=>[draw(s,undefined,{only:k})[k]],[set],()=>{},k===1))
  const views=independent.map((result,k)=>{
    const current=result.report.validation.final.views[0]
    return rigOnly(current.score<previous.views[k].score*.9?result.settings:settings)
  })
  const candidate={...settings,views}
  const final=evaluate(draw(candidate),sets,true)
  const use=noWorse(final,previous)&&final.score<.85*previous.score
  report.probes+=independent.reduce((n,result)=>n+result.report.probes,0)
  report.independent={retained:use,shared:previous,trial:final}
  if(!use)return shared
  report.mode='per-view'
  report.active='lighting'
  report.accepted=wellLit(final)
  report.validation.final=final
  report.training=evaluate(draw(candidate),sets,false)
  return {settings:candidate,report}
}
