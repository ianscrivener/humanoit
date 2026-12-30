import {readHit} from '../skin-transfer/projection.mjs'
import {clamp,measuredPercentile,quantile} from './alignment.mjs'
import {evaluate,linearY,noWorse,wellLit} from './fit.mjs'

const average=v=>v.length?v.reduce((a,b)=>a+b)/v.length:null
const ev=(pixels,ids)=>quantile(ids.map(i=>Math.log2(Math.max(.002,linearY(pixels,i)))))
const contrast=(pixels,{up,down})=>ev(pixels,up)-ev(pixels,down)
const chroma=(photo,ids,j)=>quantile(ids.map(i=>Math.log2((photo[4*i+j]+1)/(photo[4*i+1]+1))))

function zone({region,x,y,z,facing}){
  if(facing<.35||z<42||y< -41||y>58)return
  const d=Math.abs(x)
  if(region==='Forehead'&&y>=35&&d<55)return 'forehead'
  if(region==='Cheeks'&&y<=-16&&d>18&&d<60)return 'cheek'
  if(region==='Glabella'&&d<10)return 'glabella'
  if(region==='Nose'&&z>95)return 'bridge'
  if(region==='Nose base'&&d>=8&&z>92&&y>=-36)return 'alar'
  if(region==='Sides'&&y>8&&d>54)return 'temple'
}

// Within one physical patch compare normals facing up to those facing down.
// Local signed exposure ratios cancel a constant albedo or exposure. Keep
// training and validation in the same 9 mm cells as the global light fit.
export function angularPairs({mesh,normals,ray,photo,base,bare,albedo,specular,risk}){
  const bins=new Map(),hit={}
  for(let i=0;i<ray.triangle.length;i++){
    if(risk?.[i]||photo[4*i+3]!==255||!readHit(mesh,ray,i,hit))continue
    const name=zone(hit)
    if(!name||linearY(photo,i)<.025||linearY(photo,i)>.9||linearY(base,i)<.025||
      linearY(specular,i)>.035||[0,1,2].some(k=>Math.abs(base[4*i+k]-bare[4*i+k])>5))continue
    const [x,y,z]=[hit.x,hit.y,hit.z].map(t=>Math.floor(t/9))
    const key=[name,x,y,z].join('/')
    if(!bins.has(key))bins.set(key,{name,hold:((x+3*y+5*z)&3)===0,points:[]})
    const f=ray.triangle[i]*3,u=ray.u[i],v=ray.v[i]
    const ny=j=>normals[3*mesh.index[f+j]+1]
    bins.get(key).points.push({i,ny:(1-u-v)*ny(0)+u*ny(1)+v*ny(2)})
  }
  const out=[]
  for(const {name,hold,points} of bins.values()){
    if(points.length<14)continue
    const n=Math.max(4,Math.floor(points.length*.25))
    points.sort((a,b)=>a.ny-b.ny)
    const low=points.slice(0,n),high=points.slice(-n)
    const tilt=quantile(high.map(p=>p.ny))-quantile(low.map(p=>p.ny))
    if(tilt<.08)continue
    const up=high.map(p=>p.i),down=low.map(p=>p.i)
    const pair={name,hold,up,down,tilt}
    // Prefer a missing measurement to a coloured mark driving the lamp.
    if(Math.abs(contrast(albedo,pair))>.12||
      [0,2].some(j=>Math.abs(chroma(photo,up,j)-chroma(photo,down,j))>.12))continue
    const target=contrast(photo,pair)
    if(Math.abs(target)<=1.6)out.push({...pair,target})
  }
  return out
}

export function angularScore(pixels,pairs,held){
  const byRegion={},errors=[]
  for(const p of pairs)if(p.hold===held){
    const predicted=contrast(pixels,p),error=Math.abs(predicted-p.target)
    byRegion[p.name]??=[]
    byRegion[p.name].push({error,predicted,target:p.target})
    errors.push(error)
  }
  const regions=Object.fromEntries(Object.entries(byRegion).map(([name,values])=>[name,{
    pairs:values.length,predictedEV:quantile(values.map(p=>p.predicted)),targetEV:quantile(values.map(p=>p.target)),
    errorEV:average(values.map(p=>Math.min(.6,p.error)))
  }]))
  // Soft balance by region. A single bridge pair cannot overrule a dozen
  // cheek observations, and the broadest region cannot dominate the rest.
  const groups=Object.values(regions),weight=r=>Math.sqrt(r.pairs)
  const score=groups.length?average(groups.map(r=>r.errorEV*weight(r)))/average(groups.map(weight)):null
  return {pairs:errors.length,medianEV:quantile(errors),score,regions}
}

export function angularValidation(images,sets){
  return images.map((p,k)=>angularScore(p,sets[k],true))
}

export function angularNoWorse(after,before){
  return after.every((v,k)=>v.pairs<3||v.score<=before[k].score+.004)
}

const viewRig=(settings,k)=>settings.views?.[k]??settings
const keyDirection=rig=>({azimuth:rig.lightAngle+Math.atan2(-2.45,3.25)*180/Math.PI,
  elevation:rig.keyElevation,exposure:rig.exposure,atElevationLimit:rig.keyElevation<=7.01||rig.keyElevation>=67.99,
  atExposureLimit:Math.abs(rig.exposure)>=.59,
  ...(rig.keySpot&&{distanceCm:rig.keyDistance,target:rig.keyTarget}),
  ...(rig.rimIndependent&&{second:{azimuth:rig.rimAngle+Math.atan2(2.2,-3.3)*180/Math.PI,
    elevation:rig.rimElevation,power:rig.rimPower}})})

// Diagnose an exposure ambiguity using the measured lighting components.
// An over-bright ambient floor cannot be fixed by moving the key. Record
// regional differences in stops, without turning them into pigment.
export function exposureReport(settings,draw,sets){
  const isolate=changes=>({...settings,...changes,...(settings.views&&{
    views:settings.views.map(v=>({...v,...changes}))})})
  const full=draw(settings),withoutKey=draw(isolate({keyPower:0}))
  const othersOff={fillPower:0,edgePower:0,rimPower:0}
  const indirect=draw(isolate({...othersOff,keyPower:0}))
  const keyOnly=draw(isolate({...othersOff,ambientPower:0}))
  const noAmbient=draw(isolate({ambientPower:0}))
  return sets.map((rows,k)=>{
    const groups={}
    for(const {name,ids,target,hold} of rows){
      const lit=ev(full[k],ids),base=ev(indirect[k],ids)
      const direct=ev(noAmbient[k],ids),solo=ev(keyOnly[k],ids)
      const value={hold,bias:target-lit,over:base>target+.1,keyOver:solo>target+.1,directOver:direct>target+.1,
        indirect:2**(base-lit),key:1-2**(ev(withoutKey[k],ids)-lit),fill:(2**direct-2**solo)/2**lit}
      groups[name]??=[]
      groups[name].push(value)
    }
    return Object.fromEntries(Object.entries(groups).map(([name,p])=>[name,{
      patches:p.length,medianBiasEV:measuredPercentile(p.map(v=>v.bias),.5),
      heldBiasEV:measuredPercentile(p.filter(v=>v.hold).map(v=>v.bias),.5),
      keyFraction:quantile(p.map(v=>v.key)),otherDirectFraction:quantile(p.map(v=>v.fill)),
      indirectFraction:quantile(p.map(v=>v.indirect)),indirectTooBright:p.filter(v=>v.over).length,
      directTooBright:p.filter(v=>v.directOver).length,keyTooBright:p.filter(v=>v.keyOver).length
    }]))
  })
}

// Large flat areas can hide a consistent error on a smaller part of the
// surface. Give each well sampled region one additional, capped vote after
// removing exposure. Never fit an independent gain or colour to a region.
export function regionalError(pixels,patches,bias){
  const groups=new Map()
  for(const {name,ids,target,hold} of patches){
    if(hold)continue
    if(!groups.has(name))groups.set(name,[])
    groups.get(name).push(target-ev(pixels,ids)-bias)
  }
  const errors=[...groups.values()].filter(v=>v.length>=4).map(v=>Math.min(.4,Math.abs(quantile(v))))
  return errors.length>=2?average(errors):0
}

// Try a bounded change to elevation, azimuth and ambient fill. Only training
// patches choose a trial. An additional held-out check uses the original
// absolute error limits, even when the signed angular error is improved.
export function fitAngular(lighting,draw,sets,pairs,progress=()=>{},{keyTarget}={}){
  const {settings,report}=lighting,base=draw(settings)
  const before=angularValidation(base,pairs)
  const active=pairs.map((p,k)=>report.count[k].training>=12&&report.count[k].heldOut>=4&&
    report.count[k].regions.length>=2&&p.length-before[k].pairs>=8&&before[k].pairs>=3&&
    new Set(p.filter(q=>!q.hold).map(q=>q.name)).size>=2)
  const studies=[]
  const separate=!!settings.views
  let probes=1
  function search(indices){
    const k=indices[0],initial=viewRig(settings,k)
    const info={indices,supported:indices.every(j=>active[j]),start:keyDirection(initial),sweep:[]}
    studies.push(info)
    if(!info.supported)return initial
    function render(rig){
      probes++
      if(!separate)return draw(rig)
      const views=settings.views.slice()
      views[k]=rig
      return draw({...settings,views},undefined,{only:k})
    }
    function measure(rig,images){
      const global=evaluate(indices.map(i=>images[i]),indices.map(i=>sets[i]),false)
      const local=indices.map(i=>angularScore(images[i],pairs[i],false))
      const angular=average(local.map(q=>q.score))
      const bias=average(global.views.map(q=>q.biasEV))
      const regional=average(indices.map((i,j)=>regionalError(images[i],sets[i],global.views[j].biasEV)))
      const score=global.score+.85*angular+.4*regional+.008*Math.abs(rig.exposure)
      return {rig,score,bias,angular,regional,global:global.score}
    }
    const start=measure(initial,base)
    if(start.global===null||start.angular<.012){info.reason='insufficient residual or coverage';return initial}
    let best=start
    function test(rig){
      let result=measure(rig,render(rig))
      const exposure=clamp(rig.exposure+result.bias,-.6,.6)
      if(Math.abs(rig.exposure-exposure)>.025){
        const adjusted={...rig,exposure}
        const other=measure(adjusted,render(adjusted))
        if(other.score<result.score)result=other
      }
      if(result.score<best.score-.0001&&result.global<=start.global+.02&&result.angular<start.angular)best=result
      return result
    }
    for(const keyElevation of [7,16,27,38,49,60,68]){
      const t=test({...initial,keyElevation})
      info.sweep.push({elevation:keyElevation,exposure:t.rig.exposure,biasEV:t.bias,angular:t.angular,global:t.global,regional:t.regional})
    }
    if(start.regional>.08){
      // A high oblique key can change two planes in opposite directions.
      // Probe coupled changes before refining each coordinate separately.
      for(const d of [-15,15])for(const keyElevation of [16,27,38]){
        test({...initial,keyElevation,lightAngle:clamp(initial.lightAngle+d,k?10:-75,k?235:130)})
      }
    }
    for(const [key,offset,low,high] of [['lightAngle',10,k?10:-75,k?235:130],
      ['ambientPower',18,separate?20:50,160],['keyPower',22,45,165],['keyElevation',5,7,68]]){
      const current=best.rig
      for(const sign of [-1,1])test({...current,[key]:clamp(current[key]+sign*offset,low,high)})
    }
    // A shallow key can coexist with overhead illumination. In that case
    // test moving some of the ambient energy to the existing independent
    // rim. Only a substantial training improvement justifies the extra lamp.
    if(separate&&best.rig.keyElevation<30&&best.rig.ambientPower>32){
      const simpler=best
      const {rig}=simpler
      const rimAngle=(k?90:0)-Math.atan2(2.2,-3.3)*180/Math.PI
      info.overhead=[]
      const amounts=new Set([.25,.5,.75].map(share=>Math.min(rig.ambientPower-20,rig.ambientPower*share)))
      for(const amount of amounts)for(const rimElevation of [48,68]){
        const candidate=test({...rig,ambientPower:rig.ambientPower-amount,rimIndependent:true,
          rimElevation,rimAngle,rimPower:amount})
        info.overhead.push({share:amount/rig.ambientPower,rimElevation,angular:candidate.angular,global:candidate.global})
      }
      if(best.score>simpler.score*.95||best.angular>=simpler.angular||best.global>simpler.global+.002)best=simpler
    }
    // A nearby key changes incidence and illumination across a face. Use a
    // wide, fixed cone aimed at the untouched Head camera centre so no local
    // cutoff or aim adjustment can paint a shadow onto a particular feature.
    if(separate&&keyTarget&&start.regional>.08){
      const simpler=best
      info.finite=[]
      for(const keyDistance of [140,100,60])for(const keyElevation of [7,16,27,38]){
        const t=test({...initial,keySpot:true,keyTarget,keyDistance,keyCone:110,keyFeather:15,keyElevation})
        info.finite.push({keyDistance,keyElevation,exposure:t.rig.exposure,
          global:t.global,regional:t.regional,angular:t.angular})
      }
      if(best.rig.keySpot&&(best.score>simpler.score*.97||best.regional>=simpler.regional))best=simpler
    }
    const metrics=({angular,global,regional})=>({angular,global,regional})
    info.training={before:metrics(start),after:metrics(best)}
    info.trial=keyDirection(best.rig)
    return best.rig
  }
  if(active.some(Boolean))progress('Testing key elevation against signed contrasts on neighbouring skin normals')
  const trial=separate?{...settings,views:sets.map((_,i)=>search([i]))}:search(sets.map((_,i)=>i))
  const changed=sets.some((_,i)=>viewRig(trial,i)!==viewRig(settings,i))
  const frames=changed?draw(trial):base
  const after=angularValidation(frames,pairs)
  const global=evaluate(frames,sets,true)
  const old=report.validation.final
  const improved=after.some((v,k)=>active[k]&&v.score<before[k].score*.96)
  const retain=changed&&improved&&angularNoWorse(after,before)&&noWorse(global,old)&&(!wellLit(old)||wellLit(global))
  const final=retain?after:before
  const summary={studies,before,after,global,retained:retain,final,
    directions:sets.map((_,k)=>keyDirection(viewRig(retain?trial:settings,k)))}
  report.probes+=probes+Number(changed)
  report.angular=summary
  if(retain){
    report.validation.beforeAngular=old
    report.validation.final=global
    report.training=evaluate(frames,sets,false)
    report.active='lighting'
    report.accepted=wellLit(global)
  }
  return {settings:retain?trial:settings,report}
}
