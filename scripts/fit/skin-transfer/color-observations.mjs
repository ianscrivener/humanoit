import {atlasDepth,splat} from './projection.mjs'
import {matchedRays,measureRays} from './color-rays.mjs'
import {checkEvidence,checkCalibration} from './analysis.mjs'
import {responseModel} from './chroma-response.mjs'
import {confounds} from './illuminants.mjs'
import {mapSize as N} from '../../../src/skin/face-map.js'
import {proposedSkin,ramp} from './pigment.mjs'

const views=['front','left'],axes=['red','blue']
const median=(rows,field)=>{
  const values=rows.map(field).sort((a,b)=>a-b),m=values.length>>1
  return values.length%2?values[m]:(values[m-1]+values[m])*.5
}
const pairs=rows=>axes.map(k=>median(rows,r=>r[k]))
const diff=(p,q)=>p.map((x,i)=>x-q[i])
const length=x=>Math.hypot(...x)
const bins=rows=>{
  const result=new Map()
  for(const row of rows){
    const x=Math.floor(row.x/3),y=Math.floor(row.y/3),id=row.name+'/'+x+'/'+y
    if(!result.has(id))result.set(id,{x,y,name:row.name,rows:[]})
    result.get(id).rows.push(row)
  }
  return result
}
function summarize(rows,model){
  const names=new Set(rows.map(s=>s.name)),summary={}
  for(const name of names){
    const group=rows.filter(s=>s.name===name)
    const pixels=group.length
    if(pixels<12){summary[name]={pixels};continue}
    const rgb=k=>[0,1,2].map(c=>Math.round(median(group,s=>s[k][c])))
    const delta=pairs(group)
    const dispersion=median(group,s=>Math.hypot(s.red-delta[0],s.blue-delta[1]))
    const bounded=group.map(s=>model.fit(s,...delta)).filter(Boolean)
    const approximate=bounded.length?{requested:length(delta),remaining:median(bounded,s=>s.gap),
      absoluteLogLuminance:median(bounded,s=>Math.abs(s.energy)),
      minFullRgbBlend:median(bounded,s=>s.minBlend),
      minMaxLogRgbChart:median(bounded,s=>s.chartGap),
      minMaxLogRgbWithAccents:median(bounded,s=>s.regionalGap),
      withinTwoPercentWithAccents:bounded.filter(p=>p.regionalGap<Math.log(1.02)).length/bounded.length}:null
    summary[name]={pixels,source:rgb('observed'),lit:rgb('predicted'),nativePigment:rgb('native'),
      chromaAtNativeLuminance:rgb('unlit'),logRatios:delta,medianChromaDistance:dispersion,
      medianExposureGapEV:median(group,s=>s.exposure),medianRelightDrift:median(group,s=>s.drift),
      nativeTwoChannelEstimate:approximate}
  }
  return summary
}

function metric(rows,filter=()=>true){
  rows=rows.filter(filter)
  if(!rows.length)return {count:0}
  const rms=k=>Math.sqrt(rows.reduce((s,p)=>s+p[k]**2,0)/rows.length)
  const baseline=rms('baseline'),predicted=rms('predicted')
  return {count:rows.length,baseline,predicted,change:baseline-predicted,
    improved:rows.filter(s=>s.predicted<s.baseline).length}
}

// Spatial folds are fixed by neutral-space location, before looking at
// colours. Both views of a held-out cell stay out of the fit for that fold.
// Scores include failures and contradictory colours, with no agreement cut.
export function validatePairs(rows){
  const checks=[],changes=new Map()
  for(let f=0;f<5;f++){
    const train=rows.filter(r=>r.fold!==f),test=rows.filter(r=>r.fold===f)
    if(train.length<6)continue
    const centers=views.map(k=>[0,1].map(i=>median(train,s=>s[k][i])))
    for(const s of test){
      const residual=views.map((k,i)=>diff(s[k],centers[i]))
      const region=train.filter(r=>r.name===s.name)
      const near=train.filter(r=>r.name===s.name&&Math.hypot(s.x-r.x,s.y-r.y)<=3.2)
      const details=[],predictions=[]
      for(let i=0;i<2;i++){
        const other=1-i
        const baseline=length(residual[i])
        const observed=residual[other]
        const direct=length(diff(residual[i],observed))
        const row={name:s.name,view:views[i],fold:f,baseline,direct}
        if(near.length>=3){
          // No held-out colour, location-specific gain, or reference
          // brightness enters the prediction. Use the other camera's
          // surrounding training samples on the same anatomical surface.
          const estimate=[0,1].map(c=>median(near,r=>r[views[other]][c])-centers[other][c])
          predictions.push(estimate)
          row.predicted=length(diff(residual[i],estimate))
          if(region.length>=5){
            // A contrast that merely separates cheek from forehead can
            // score well above. Test variation *within* the cheek too.
            const own=[0,1].map(c=>median(region,r=>r[views[i]][c]))
            const peer=[0,1].map(c=>median(region,r=>r[views[other]][c]))
            const target=diff(s[views[i]],own)
            const guess=diff(estimate,diff(peer,centers[other]))
            row.local={view:row.view,name:s.name,baseline:length(target),predicted:length(diff(target,guess))}
          }
        }
        details.push(row)
      }
      checks.push(...details)
      changes.set(s,{residual,predictions,gap:length(diff(...residual))})
    }
  }
  const all=checks.filter(r=>r.predicted!==undefined)
  const regions={}
  for(const name of new Set(rows.map(r=>r.name)))regions[name]={
    front:metric(all,p=>p.view==='front'&&p.name===name),left:metric(all,p=>p.view==='left'&&p.name===name)}
  const byView=Object.fromEntries(views.map(view=>[view,metric(all,p=>p.view===view)]))
  const local=all.map(p=>p.local).filter(Boolean)
  const withinRegion={}
  for(const name of Object.keys(regions))withinRegion[name]=Object.fromEntries(views.map(view=>
    [view,metric(local,p=>p.name===name&&p.view===view)]))
  const enough=views.every(k=>byView[k].count>=12)
  const direct=metric(checks.map(r=>({...r,predicted:r.direct})))
  return {changes,report:{pairedCells:rows.length,otherCameraOnly:direct,spatial:byView,regions,withinRegion,
    folds:Array.from({length:5},(_,f)=>metric(all,p=>p.fold===f)),
    generalizes:enough&&views.every(k=>byView[k].change>0)&&direct.change>0}}
}

export function checkObservation(views,ids){
  checkEvidence(views,ids)
  for(const key of ['alignment','shadow','shader','sss','materials']){
    if(views.report.gates?.[key]!==true)throw Error('Missing diagnostic prerequisite: '+key)
  }
}

function collect(mesh,lab,ids,passes,groom,look){
  checkObservation(lab,ids)
  const model=responseModel(look)
  const depth=atlasDepth(mesh)
  const front=measureRays(mesh,depth,lab.front,passes.front,groom.front)
  const left=measureRays(mesh,depth,lab.left,passes.left,groom.left)
  const a=matchedRays(mesh,front,left),b=matchedRays(mesh,left,front)
  const other=bins(b),rows=[]
  for(const [key,cell] of bins(a)){
    const peer=other.get(key)
    if(!peer||Math.min(cell.rows.length,peer.rows.length)<4)continue
    const {name,x,y}=cell
    const fold=((x*13+y*7)%5+5)%5
    const s={x,y,name,fold,front:pairs(cell.rows),left:pairs(peer.rows),
      samples:[cell.rows,peer.rows]}
    rows.push(s)
  }
  const {changes,report:validation}=validatePairs(rows)
  const regions={}
  for(const s of rows){
    const region=regions[s.name]??={paired:0,compatible:0,redder:0,warmer:0,conflict:0,ambiguous:0}
    region.paired++
    const v=changes.get(s)
    let state=3
    if(!v){region.ambiguous++}
    else{
      const [u,t]=v.residual
      const min=Math.min(length(u),length(t)),dot=u[0]*t[0]+u[1]*t[1]
      if(min<.024)region.ambiguous++
      else if(v.gap>.07||dot<.6*length(u)*length(t)){region.conflict++;state=4}
      else{
        region.compatible++
        state=5
        // Hue labels describe relative axes, not melanin or blood volume.
        if(Math.min(u[0],t[0])>.024){state=6;region.redder++}
        if(Math.max(u[1],t[1])<-.024){state=7;region.warmer++}
      }
    }
    for(const sample of s.samples[0])front.states[sample.i]=state
    for(const sample of s.samples[1])left.states[sample.i]=state
  }
  const report={purpose:'chromaticity observations only',importable:false,
    unresolved:Object.entries(lab.report.gates).filter(([,v])=>v!==true).map(([k])=>k),
    controls:model.controls,
    front:{...front.report,regions:summarize(front.samples,model),matched:a.length},
    left:{...left.report,regions:summarize(left.samples,model),matched:b.length},
    regions,validation,
    illuminants:passes.front.alternatives?{
      front:confounds(front.samples,lab.front,passes.front),
      left:confounds(left.samples,lab.left,passes.left)
    }:undefined,
    notes:[
      'Unlit swatches hold the native shader pigment luminance fixed. Absolute skin darkness and illumination are unresolved.',
      'Log ratios are natural log R/G and B/G in linear RGB relative to the lit render. Exposure gaps are source minus render.',
      'Three-millimetre cells retain left and right separately. Only cells with four samples per view are compared.',
      'Direct errors use the other camera. Spatial errors predict from other-camera neighbours in four training folds. Lower RMS is better.',
      'Within-region errors compare local variation against the training median of each region. Large-scale hue shifts alone cannot pass this comparison.',
      'Native two-channel estimates use a linearized skin shader at current gains and fixed brightness. They are a feasibility estimate, not rendered corrections.',
      'minMaxLogRgb values bound the largest absolute log RGB channel error at native luminance. WithAccents generously allows separate local tone and flush values per pixel. The shader shares them across a region. The model assumes 100% saturation and exposed skin.',
      'minFullRgbBlend is the median minimum strength of a hypothetical whole-tile RGB replacement in linear light. It also reduces or replaces the remaining procedural colour on the rest of that tile.',
      'Illuminants compare the measured rig, -25/+25 key warmth and white lamps on common pixels. Original is the packet image. Selection and constant camera cast omit the entire target region.',
      'Warmth cannot identify brown pigmentation by itself.'
    ]}
  return {report,states:{front:front.states,left:left.states},
    weights:{front:front.weights,left:left.weights},rows,changes,model,depth}
}

// Only the categorical review overlay and regional aggregates can leave
// an observation. Private colour samples and fitted controls stay local.
export function observeColors(mesh,lab,ids,passes,groom={},look={}){
  const {report,states,weights}=collect(mesh,lab,ids,passes,groom,look)
  report.notes.push('No tint, albedo, normal, lip, skin or project file is emitted.')
  return {report,states,weights}
}

const passesBoth=table=>views.every(k=>table?.[k]?.count>=6&&table[k].change>.002)

// Freeze fold zero before fitting. No colour in that fold influences the
// chosen cells, centering, gains or proposed values. Its fixed visibility
// and original material coverage are reused for the two validation renders.
export function calibratedBlush(mesh,lab,ids,passes,groom,look){
  checkCalibration(lab,ids)
  if(views.some(k=>passes[k].risk||passes[k].alternatives))throw Error('Recalibrate without diagnostic comparisons.')
  const {report,states,weights,rows,model,depth}=collect(mesh,lab,ids,passes,groom,look)
  const train=rows.filter(s=>s.fold!==0),test=rows.filter(s=>s.fold===0)
  const {report:checks,changes}=validatePairs(train)
  const centers=views.map(k=>train.length?[0,1].map(i=>median(train,p=>p[k][i])):[0,0])
  const counts={training:train.length,reserved:test.length,nodes:0,supported:0}
  const area=N*N,field=()=>new Float32Array(area)
  const map={pigment:field(),redness:field(),confidence:field(),status:new Uint8Array(area)}
  const coverage=[field(),field()],native=new Map(),nodes=[]
  for(const cell of rows){
    for(const [k,list] of cell.samples.entries())for(const p of list){
      splat(p,depth,(i,w)=>{
        coverage[k][i]+=w*p.q
        if(!native.has(i)||native.get(i).q<p.q)native.set(i,p)
      })
    }
  }
  for(const cell of train){
    if(!checks.generalizes||!passesBoth(checks.regions[cell.name])||
       !passesBoth(checks.withinRegion[cell.name]))continue
    const c=changes.get(cell)
    if(!c||c.gap>.07||c.predictions.length!==2)continue
    const [r,s]=views.map((k,i)=>diff(cell[k],centers[i]))
    const target=r.map((x,i)=>(x+s[i])*.5)
    const magnitude=length(target)
    if(magnitude<=.015||length(diff(target,r))>magnitude*.6||
      length(diff(target,s))>magnitude*.6||c.predictions.some(p=>length(diff(target,p))>magnitude))continue
    const samples=cell.samples.flat()
    const q=ramp(.07,.02,c.gap)*median(samples,p=>p.q)
    nodes.push({x:median(samples,p=>p.x),y:median(samples,p=>p.y),z:median(samples,p=>p.z),target,q})
  }
  counts.nodes=nodes.length
  // Reconstruct a continuous field in neutral 3D, never fill a 3 mm grid
  // square. A node tap cannot cross a depth jump or an unmeasured chart
  // gap. Fade both the lobe and its independent camera support to zero.
  const connected=(i,p)=>{
    let last=depth[i]
    const x=i%N,y=Math.floor(i/N),dx=(p.x+90)*N/180-.5-x,dy=(p.y+100)*N/180-.5-y
    const n=Math.ceil(Math.hypot(dx,dy))
    for(let k=1;k<=n;k++){
      const j=Math.round(x+dx*k/n)+N*Math.round(y+dy*k/n),z=depth[j]
      if(!z||Math.abs(z-last)>2)return false
      last=z
    }
    return true
  }
  for(const [i,p] of native){
    const seen=Math.min(coverage[0][i],coverage[1][i])
    if(seen<=.015)continue
    const x=(i%N+.5)*180/N-90,y=(Math.floor(i/N)+.5)*180/N-100,z=depth[i]
    let sum=0,r=0,b=0
    for(const node of nodes){
      const distance=Math.hypot(node.x-x,node.y-y,node.z-z)
      if(distance>=9||!connected(i,node))continue
      const w=node.q*Math.exp(-(distance*distance)/25)*ramp(9,5,distance)
      r+=node.target[0]*w;b+=node.target[1]*w;sum+=w
    }
    if(sum<=.02)continue
    const fit=model.fit({...p,x,y,z},r/sum,b/sum)
    if(!fit||fit.before<.01)continue
    const confidence=ramp(.02,.45,sum)*ramp(.015,.45,seen)*
      ramp(.7,.28,fit.gap/fit.before)*ramp(.025,.012,Math.abs(fit.energy))
    if(confidence<.01)continue
    map.status[i]=3
    map.pigment[i]=fit.pigment
    map.redness[i]=fit.redness
    map.confidence[i]=confidence
    counts.supported++
  }
  const samples=k=>({reviewSamples(chart,visit){
    for(const cell of test)for(const p of cell.samples[k]){
      let q=0
      splat(p,depth,(i,w)=>q+=w*chart.confidence[i])
      if(q>.04)visit(4*p.i,q*p.q,0,p.red-centers[k][0],p.blue-centers[k][1])
    }
  }})
  return {report:{...report,blush:counts,trainingValidation:checks},states,weights,fused:{map},
    front:samples(0),left:samples(1),propose(strength){
      checkCalibration(lab,ids)
      return proposedSkin(look,{map},strength)
    }}
}
