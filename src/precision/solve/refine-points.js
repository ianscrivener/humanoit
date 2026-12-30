// Optional second stage of a registered head fit. Use the same surface and
// split as fitSurface. Keep its slider fit if validation or motion fails.
import {HEAD} from '../../head/archive.js'
import {maxPoints} from '../../head/precision.js'
import {relaxWeight,smoothingPins} from '../../head/smoothing.js'
import {measureSurface,point} from './surface.js'
import {regionalRegressions,fitSamples,validationStats} from './fit.js'
import {folded,step} from './step.js'
import {sweep} from './expression-sweep.js'

const regions=new Set(['Cheeks','Forehead','Chin','Jaw'])

// Pick broad, coherent errors. Isolated spikes in a scan are poor targets.
// Project onto the surface normal so tangential registration error does
// not pull one feature sideways to meet another.
function patches(rows,guards,budget,radius){
  const separation=radius*.5
  const ranked=[]
  for(const row of rows){
    if(Math.abs(row.residual)<.1)continue
    let sum=0,n=0
    for(const other of rows)if(row.center.distanceToSquared(other.center)<separation**2){
      sum+=other.residual;n++
    }
    if(n<5||sum*row.residual<=0)continue
    const score=Math.abs(sum/n)
    if(score>.08)ranked.push({row,score})
  }
  ranked.sort((a,b)=>b.score-a.score)
  const selected=[]
  for(const {row} of ranked){
    if(selected.some(s=>row.center.distanceToSquared(s.center)<separation**2))continue
    if(guards.some(q=>row.center.distanceToSquared(q)<radius**2))continue
    selected.push(row)
    if(selected.length>=budget)break
  }
  return selected
}

// Cover the skull evenly with wide, overlapping kernels instead of chasing
// the largest errors. Sparse or uneven handles leave ridges between them.
// Shrink each kernel toward the protected neck and ears so the correction
// tapers out instead of ending in a step.
function vaultPatches(rows,guards,budget,radius){
  const reach=rows.map(row=>Math.min(radius,...guards.map(q=>row.center.distanceTo(q))))
  const selected=[],gap=rows.map((_,i)=>reach[i]<24?-1:Infinity)
  while(selected.length<budget){
    let best=-1
    for(let i=0;i<rows.length;i++)if(gap[i]>(best<0?.45:gap[best]))best=i
    if(best<0)break
    selected.push({...rows[best],radius:reach[best]})
    for(let i=0;i<rows.length;i++)
      gap[i]=Math.min(gap[i],rows[i].center.distanceTo(rows[best].center)/Math.min(reach[i],reach[best]))
  }
  return selected
}

export function refinePoints({data,pose,head,sampleHead=head,bvh,rig,mode='broad',vault}){
  const radius=vault?64:mode==='fine'?12:20
  const travel=vault?8:1.2
  const nearest=measureSurface(bvh)
  const initial=pose(sampleHead).slice(),start=pose(head).slice()
  const {samples:skin,candidates}=fitSamples(data,initial,nearest)
  const samples=vault?[...skin,...vault]:skin
  const measure=p=>samples.map(s=>{
    const u=point(p,s.i),hit=nearest(u)
    return {...s,distance:hit.distance,residual:hit.target.sub(u).dot(hit.normal),axis:hit.normal}
  })
  const rows=measure(start),before=validationStats(rows)
  const skip=(reason,details={})=>({head,report:{accepted:false,reason,added:0,before,after:before,...details}})
  if(!before.All)return skip('No reserved samples')
  const layer=head.precision??{version:1,strength:1,points:{}}
  if(layer.version!==1||layer.strength===0)return skip('Inactive precision layer')
  const authored=Object.keys(layer.points).map(Number)
  const budget=Math.min(mode==='fine'?128:64,maxPoints-authored.length)
  if(budget<=0)return skip('Precision point limit reached')

  const locked=new Set([...smoothingPins(rig,head),...authored])
  // Include the hidden returns of lids, lips and neck. The template's
  // protection weights are independent of the current pose and scan.
  for(let i=0;i<HEAD;i++)if(!relaxWeight(data.anchor,i))locked.add(i)
  // Leave a full kernel radius to regions this solve does not model.
  // Anchor labels are fixed independently of the registration or residual.
  for(const {i,name} of candidates)if(vault||!regions.has(name))locked.add(i)
  const guards=Array.from(locked,i=>point(data.anchor,i))
  const train=rows.filter(s=>!s.hold&&(vault?['Crown','Back','Sides'].includes(s.name):regions.has(s.name))&&s.distance<(vault?16:4)&&
    s.normal.dot(s.axis)>.65&&rig.canDetail(s.i)&&!locked.has(s.i))
  for(const s of train)s.center=point(data.anchor,s.i)
  const handles=vault?vaultPatches(train,guards,budget,radius):patches(train,guards,budget,radius)
  if(!handles.length)return skip('No coherent accessible residual patches')

  // Add only new handles. Inherit any existing field at their centers
  // so the zero step reproduces the artist's surface.
  const origins=handles.map(({i})=>rig.precisionOffset(layer,i))
  function candidate(x,scale=1){
    const points={...layer.points}
    handles.forEach(({i,normal,radius:size=radius},j)=>{
      const v=origins[j].map((a,k)=>a+normal.getComponent(k)*x[j]*scale)
      points[i]=[...v,size]
    })
    return {...head,precision:{...layer,points}}
  }
  const x=new Float64Array(handles.length)
  const base=pose(candidate(x)).slice()
  if(!base.every((v,i)=>Math.abs(v-start[i])<.00001))return skip('Adding handles changed the baseline')
  const penalty=[]
  // Keep neighbouring skull handles close to each other however many skin
  // samples there are. Otherwise the data term outweighs smoothness.
  const tie=vault?Math.max(.5,.6*Math.sqrt(train.length/handles.length)):.5
  handles.forEach(({center},j)=>{
    for(let k=0;k<j;k++)if(center.distanceToSquared(handles[k].center)<radius**2)
      penalty.push([j,k])
  })
  // Probe the actual coupled kernels, including native transforms and
  // smoothing. Regularize magnitude and differences of adjacent handles.
  const rhs=Float64Array.from([...train.map(s=>s.residual),...penalty.map(()=>0)])
  const cols=handles.map((_,j)=>{
    x[j]=1
    const p=pose(candidate(x))
    x[j]=0
    const col=new Float64Array(rhs.length)
    train.forEach(({i,axis},k)=>{col[k]=point(p,i).sub(point(base,i)).dot(axis)})
    penalty.forEach(([a,b],k)=>{col[train.length+k]=j===a?tie:j===b?-tie:0})
    return col
  })
  const dx=step(cols,rhs,x,handles.map(()=>({lo:-travel,hi:travel})),.45)
  const loss=p=>train.reduce((v,s)=>v+nearest(point(p,s.i)).distance**2,0)
  const oldLoss=loss(start)
  for(const scale of [1,.5,.25]){
    const next=candidate(dx,scale)
    if(handles.some(({i})=>next.precision.points[i].slice(0,3).some(v=>!Number.isFinite(v)||Math.abs(v)>20)))continue
    const p=pose(next)
    if(!p.every(Number.isFinite)||folded(data.triangles,start,p))continue
    let peakMm=0,protectedMm=0
    for(let i=0;i<HEAD;i++){
      const d=point(start,i).distanceTo(point(p,i))
      peakMm=Math.max(peakMm,d)
      if(locked.has(i))protectedMm=Math.max(protectedMm,d)
    }
    if(peakMm>travel*1.25||protectedMm>.01||loss(p)>=oldLoss)continue

    // Validate once, after choosing the step on training samples only.
    const after=validationStats(measure(p)),regressions=regionalRegressions(before,after)
    if(after.All.mean>=before.All.mean||after.All.p90>before.All.p90||
      Object.keys(before.All.withinMm).some(t=>after.All.withinMm[t]<before.All.withinMm[t])||
      regressions.some(r=>r.increaseMm>.03))
      return skip('Reserved surface check failed',{trial:after,regressions})
    const motion=sweep(data.triangles,h=>rig.apply({positions:data.anchor},h).head.anchor,head,next)
    if(motion.flags.length)return skip('Motion check failed',{worst:motion.worst})
    return {head:next,report:{accepted:true,reason:'Reduced residual on reserved skin',added:handles.length,
      before,after,regressions,peakMm,protectedMm,scale,poses:motion.steps+motion.extraPoses.length}}
  }
  return skip('No safe improving step')
}
