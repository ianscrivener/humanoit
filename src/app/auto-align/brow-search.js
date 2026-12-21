import {browTrials} from './brow-field.js'

const names=['right','left']
const keys=['hairStart','hairEnd','hairHead','hairDip','hairBodyY','hairPeak','hairBend','hairTail','hairApex',
  'hairInnerWidth','hairMidWidth','hairOuterWidth','hairBrush','hairTuft','hairGauge','hairFan','hairSpread']
const shared=['browLength','browDensity','browSoftness','browFill']
const dimensions=['browLengthMm','browDiameterMm','browDirection']
const clamp=(x,l=0,h=100)=>Math.min(h,Math.max(l,x))
const mean=a=>a.reduce((s,v)=>s+v,0)/Math.max(1,a.length)
const round=x=>Math.round(clamp(x,-100,100))
const color=rgb=>'#'+rgb.map(x=>Math.round(clamp(x,0,225)).toString(16).padStart(2,'0')).join('')
// The rendered mix contains skin and indirect light. Fitting each RGB
// component freely can cancel a warm shadow with an implausible green hair.
// Search a neutral-to-warm pigment range in brightness and saturation.
function pigment(tone,warmth){
  const g=clamp(tone,8,185),a=clamp(warmth,0,1.6)
  return color([g*(1+.57*a),g,g*(1-.29*a)])
}
const square=x=>x*x

// Use the visible width, directional contrast and span, independently of
// whatever eyebrow preset the artist happened to start with.
function guess(target){
  const obs=target.sides.flat().filter(q=>q.visible)
  const inner=obs.filter(q=>q.i<16&&q.goal.mass>1.5)
  const middle=obs.filter(q=>q.i>=15&&q.i<=28)
  if(!middle.length)middle.push(...obs)
  const width=mean(middle.map(q=>q.goal.width))
  const thick=round((width-4.3)*39)
  const density=clamp(Math.round(28+5*mean(middle.map(q=>q.goal.mass))),40,92)
  const texture=mean(inner.map(q=>q.goal.flow[2]))
  const brush=round(100*mean(inner.map(q=>Math.max(0,-q.goal.flow[1])+.25*Math.max(0,-q.goal.flow[0]))))
  const tuft=clamp(Math.round((texture-9)*6))
  const end=Math.max(0,...target.sides.flat().filter(p=>p.w>.45&&p.goal.mass>2).map(p=>p.i))
  const length=clamp(Math.round((end-34)*8))
  const first=Math.min(14,...obs.filter(p=>p.goal.mass>1.2).map(p=>p.i))
  const values={hairStart:round(16*(first-8)),hairEnd:round((end-34)*7),hairFan:Math.max(0,thick),
    hairInnerWidth:thick,hairMidWidth:thick,hairOuterWidth:thick,hairTuft:tuft,hairBrush:brush,
    hairGauge:round((density-60)*1.6)}
  if(obs.filter(p=>p.broad).length>=5){
    values.hairSpread=75
    values.hairInnerWidth=values.hairMidWidth=100
  }
  const [r,g,b]=target.color,tone=g,warmth=clamp((r-b)/Math.max(g,1),.1,1.3)
  return {look:{browDensity:density,browLength:length,browSoftness:25,browColor:pigment(tone,warmth)},values,tone,warmth}
}

function combine(state,look,values){
  const anatomy={...state.head.anatomy}
  for(const [i,k] of names.entries()){
    if(!values[i])continue
    const side=anatomy[k]={...anatomy[k]}
    for(const key of keys){
      if(values[i][key])side[key]=values[i][key]
      else delete side[key]
    }
  }
  return {...state,head:{...state.head,anatomy},look:{...state.look,...look}}
}
function controls(state){
  return names.map(k=>state.head.anatomy?.[k]??{})
}
function differences(a,b){
  const changes=[]
  for(const [i,side] of names.entries()){
    for(const key of keys){
      const delta=(controls(b)[i][key]||0)-(controls(a)[i][key]||0)
      if(delta)changes.push({side,key,delta})
    }
  }
  for(const key of [...shared,...dimensions,'browColor']){
    if(a.look[key]!==b.look[key])changes.push({key,before:a.look[key],after:b.look[key]})
  }
  return changes
}
export async function searchBrows(state,sampler,target,progress,derive){
  const opts={hideHair:true,rect:target.rect}
  target.prepare(await sampler.render(state,{...opts,hideBrows:true}))
  let renders=1
  async function evaluate(candidate){
    renders++
    const result=target.compare(await sampler.render(candidate,opts))
    const cost=result.parts.map(a=>a.reduce((s,v)=>s+v*v,0))
    return {state:candidate,cost,total:result.total}
  }
  const initial=await evaluate(state)
  let {look,values,tone,warmth}=guess(target)
  const active=target.support.map(n=>n>=4)
  // Fill darkens the skin even with pale strands. Check it on the original
  // groom first so a tint correction alone can preserve a good shape.
  const both=active.every(Boolean),fidelity=state.look.faceFidelity===true
  const keepShared=fidelity&&!both
  let tintOnly=initial
  if(both){
    // A heavy cosmetic shadow can hide a missing patch of actual hair.
    // In fidelity mode prefer visible strands to adding a new makeup layer.
    for(const browFill of fidelity?[0,12,25]:[0,25,50,75,100]){
      if(browFill===(state.look.browFill??0))continue
      const trial=await evaluate({...state,look:{...state.look,browFill}})
      if(trial.total<tintOnly.total)tintOnly=trial
    }
    look.browFill=tintOnly.state.look.browFill??0
  }else{
    for(const k of shared)look[k]=state.look[k]
    if(keepShared)look.browColor=state.look.browColor
  }
  const seed=combine(state,look,active.map(ok=>ok?values:null))
  let best=await evaluate(seed)
  // A faint patch can be a pale fibre or dark skin tint between sparse
  // fibres. Evaluate the alternatives under the actual studio lighting
  // before letting the continuous fit adjust width and hair thickness.
  for(const [value,chroma] of [[28,.2],[115,.75],[155,.53]]){
    if(keepShared)break
    const test={...look,browColor:pigment(value,chroma)}
    const lighter=value>90
    const q={...values}
    if(lighter){
      if(both)test.browDensity=55
      q.hairGauge=0
      q.hairSpread=0
      q.hairInnerWidth=q.hairMidWidth=q.hairOuterWidth=0
    }
    const trial=await evaluate(combine(state,test,active.map(ok=>ok?q:null)))
    if(trial.total<best.total){best=trial;tone=value;warmth=chroma}
  }
  // Global color and opacity parameters couple the two brows. Side-specific
  // probes move both sides at once then choose their best signs separately.
  // The weak bilateral prior matters most where the fringe hides samples.
  for(const [pass,size] of [48,26,13].entries()){
    await progress('Comparing rendered brow silhouettes · '+(pass+1)+'/3')
    for(const key of keys){
      const center=controls(best.state),trials=[best]
      // The broad follicle field is only needed when the local widths saturate.
      if(key==='hairSpread'&&!center.some(q=>q.hairSpread||q.hairMidWidth>=90&&q.hairInnerWidth>=90))continue
      for(const sign of [-1,1]){
        const floor=key==='hairGauge'?-35:key==='hairSpread'?0:-100
        const sides=center.map((q,i)=>active[i]?{...q,[key]:Math.max(floor,round((q[key]||0)+sign*size))}:null)
        trials.push(await evaluate(combine(best.state,best.state.look,sides)))
      }
      let winner=Infinity,pair
      for(const a of trials)for(const b of trials){
        const right=controls(a.state)[0],left=controls(b.state)[1]
        const regularizer=key==='hairStart' ? .004 : .001
        const symmetry=both ? regularizer*square((right[key]||0)-(left[key]||0)) : 0
        const prior=['hairFan','hairGauge','hairApex'].includes(key) ? .00018 : 0
        const score=a.cost[0]+b.cost[1]+symmetry+prior*(square(right[key]||0)+square(left[key]||0))
        if(score<winner){winner=score;pair=[a,b]}
      }
      if(pair&&(pair[0]!==best||pair[1]!==best)){
        const [a,b]=pair
        const sides=pair.map((q,i)=>active[i]?controls(q.state)[i]:null)
        best=a===b?a:await evaluate(combine(best.state,best.state.look,sides))
      }
    }
    await progress('Comparing rendered brow pigment and density · '+(pass+1)+'/3')
    if(keepShared)continue
    const global=both?(fidelity?[...shared,...dimensions]:shared):[]
    for(const key of [...global,'tone','warmth']){
      const base=best.state,t=tone,a=warmth
      for(const sign of [-1,1]){
        const look={...base.look}
        const value=key==='tone'?clamp(t+size*.48*sign,8,185):t
        const chroma=key==='warmth'?clamp(a+.01*size*sign,0,1.6):a
        if(key==='tone'||key==='warmth')look.browColor=pigment(value,chroma)
        else if(key==='browLengthMm')look[key]=Math.round(10*clamp((look[key]??6)+size*.044*sign,2,12))/10
        else if(key==='browDirection')look[key]=clamp((look[key]??0)+Math.round(size*.3)*sign,-45,45)
        else if(key==='browDiameterMm')look[key]=Math.round(1000*clamp((look[key]??.075)+size*.00048*sign,.035,.135))/1000
        else look[key]=clamp((look[key]??0)+Math.round(size*.5)*sign,key==='browDensity'?35:0,key==='browFill'&&fidelity?25:100)
        if(fidelity&&look[key]===base.look[key]&&key!=='tone'&&key!=='warmth')continue
        const trial=await evaluate({...base,look})
        if(trial.total<best.total){best=trial;tone=value;warmth=chroma}
      }
    }
  }
  // Require a real image change beyond readback noise. Do not improve
  // one side by severely degrading an already matched opposite brow.
  const improves=q=>q.total<.98*initial.total&&q.cost.every((v,i)=>v<=initial.cost[i]*1.1+1)
  if(!improves(best))best=initial
  if(improves(tintOnly)&&tintOnly.total<=best.total)best=tintOnly
  let photo
  if(derive&&fidelity){
    await progress('Checking local brow gaps and direction…')
    const base=best.state
    const {details}=target.compare(await sampler.render(base,opts),true)
    renders++
    const evidence=derive(base,details)
    for(const look of browTrials(base.look,evidence,both)){
      const trial=await evaluate({...base,look})
      if(improves(trial)&&trial.total<best.total*.997){
        best=trial
        photo={lighting:evidence.lighting,samples:evidence.samples}
      }
    }
  }
  const changes=differences(state,best.state)
  if(photo)changes.push({key:'faceGroomPhoto',region:'brow'})
  const sides=names.map((side,i)=>({side,samples:target.support[i],start:initial.cost[i],end:best.cost[i]}))
  const info={changes,changed:changes.length,sides,start:initial.total,end:best.total,units:'rendered profile loss',renders}
  if(photo)info.photo=photo
  if(!both)info.obscured=names[active.indexOf(false)]
  if(!changes.length)info.reason='No reliable improvement to rendered brows.'
  return {state:best.state,info}
}
