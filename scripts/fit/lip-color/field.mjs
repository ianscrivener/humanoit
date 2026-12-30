// Learn a smooth, asymmetric vermilion correction from disjoint strips of
// the neutral, visible lip. All lengths below are in template millimetres.
import {delta,ratios,score} from './chroma.mjs'

const norm=([u,v])=>Math.hypot(u,v)
const sat=x=>Math.max(0,Math.min(1,x))
const halves=['upper','lower'],views=['front','left']
const component=([a,b],x)=>[a*x,b*x]

export function responseAt(row,{red,blue,step}){
  const {k,j}=row
  if(!(step>0&&step<=.17))throw Error('Invalid chroma difference interval')
  const slope=([lo,hi])=>component(delta(ratios(hi[k],j),ratios(lo[k],j)),.5/step)
  const [a,b]=slope(red),[c,d]=slope(blue)
  const det=a*d-b*c
  if(!(a>.18&&d>.18&&det>.12&&Math.hypot(a,b,c,d)<2.6))return null
  return {a,b,c,d,det}
}
const strip=x=>Math.floor(x/1.5)
function candidate(r){
  const {a,b,c,d,det}=r.response,[u,v]=r.goal
  const change=[(d*u-c*v)/det,(a*v-b*u)/det]
  if(!change.every(Number.isFinite)||norm(change)>1.2)return null
  return change
}

// A robust local estimate in the same half of the 3D lip. The two view
// estimates stay independent until we have checked them for disagreement.
function local(row,points){
  const near=[]
  let w=0,r=0,b=0
  for(const p of points){
    const dx=(row.x-p.x)/2.65
    if(Math.abs(dx)>2.6)continue
    const d2=dx*dx+((row.y-p.y)/1.6)**2+((row.z-p.z)/1.8)**2+((row.roll-p.roll)/.33)**2
    if(d2>6.76)continue
    const weight=p.weight*Math.exp(-.5*d2)
    const [x,y]=p.change
    w+=weight;r+=weight*x;b+=weight*y
    near.push({weight,x,y})
  }
  if(near.length<6||w<1.3)return null
  for(let pass=0;pass<4;pass++){
    const a=r/w,c=b/w
    w=r=b=0
    for(const {weight,x,y} of near){
      const q=weight/Math.max(1,Math.hypot(x-a,y-c)/.085)
      w+=q;r+=q*x;b+=q*y
    }
  }
  if(w<1)return null
  const v=[r/w,b/w]
  const coherence=near.reduce((s,p)=>s+p.weight*Math.min(.3,Math.hypot(p.x-v[0],p.y-v[1])),0)
    /near.reduce((s,p)=>s+p.weight,0)
  const confidence=sat((w-1)/5)*sat((.24-coherence)/.14)
  return confidence>.035?{v,confidence}:null
}
const weight=r=>sat((r.facing-.27)/.36)*sat((1.18-Math.abs(r.ev))/.46)*r.quality

function blend(a,b){
  if(!a&&!b)return
  if(!a||!b){
    const single=a??b
    return {...single,confidence:single.confidence*.83}
  }
  const gap=norm(delta(a.v,b.v))
  const lower=Math.min(a.confidence,b.confidence),upper=Math.max(a.confidence,b.confidence)
  const agree=1-sat((gap-.065)/.16)*sat(2*lower/upper)
  const f=a.confidence/(a.confidence+b.confidence)
  const v=a.v.map((x,i)=>f*x+(1-f)*b.v[i])
  // A vector d helps a camera's local estimate e whenever
  // |e - d|² < |e|². Keep at most the minimum-error step of either
  // estimate, even when one camera contributes fewer visible rays.
  const step=e=>(v[0]*e[0]+v[1]*e[1])/Math.max(1e-12,v[0]**2+v[1]**2)
  const confidence=Math.min(agree*upper,step(a.v),step(b.v))
  return {v,confidence,conflict:confidence<=.01}
}

export function solveField(rows){
  const bins=halves.map(()=>views.map(()=>[]))
  for(const r of rows){
    // The same physical strip is held out in both cameras. Query locations
    // and visibility are known. Their target colours never enter the fit.
    r.hold=((strip(r.x)%4)+4)%4===0
    if(r.hold||!r.response)continue
    const change=candidate(r),w=weight(r)
    if(change&&w>0)bins[r.which][r.k].push({...r,change,weight:w})
  }
  const samples=[]
  let conflict=0,unsupported=0,peerVeto=0
  for(const row of rows){
    delete row.predicted
    const {triangle,u,v,response}=row
    if(!response){unsupported++;continue}
    const estimates=bins[row.which].map(b=>local(row,b))
    const fit=blend(...estimates)
    if(fit?.conflict){conflict++;continue}
    if(!fit||fit.confidence<.02){unsupported++;continue}
    const [logRG,logBG]=component(fit.v,Math.min(1,.35/Math.max(1e-8,...fit.v.map(Math.abs))))
    // A second camera on this patch may see glare, a fold or a different
    // lip band. Require its own clean colour estimate, or taper smoothly
    // to identity. This uses visibility, never the held-out target hue.
    const peer=estimates[1-row.k]
    const opacity=1-(row.peerVisible??0)*(1-(row.peerQuality??0)*(peer?.confidence??0))
    if(opacity<.025){peerVeto++;continue}
    const confidence=fit.confidence*opacity
    // Below a single midtone sRGB byte the quantized pigment direction
    // can reverse. Suppress that unreliable fringe before UV filtering.
    if(Math.max(Math.abs(logRG),Math.abs(logBG))*confidence<.015)continue
    const {a,b,c,d}=response
    const predicted=[a*logRG+c*logBG,b*logRG+d*logBG]
    row.predicted=delta(row.goal,component(predicted,confidence))
    samples.push({triangle,u,v,logRG,logBG,confidence})
  }
  const training=bins.map(pair=>pair.map(a=>a.length))
  return {samples,report:{training,counts:{visible:rows.length,emitted:samples.length,conflict,unsupported,peerVeto},
    forecast:assess(rows,r=>r.predicted??r.goal)}}
}

export function assess(rows,error){
  const results={}
  for(const [h,half] of halves.entries()){
    results[half]={}
    for(const [k,view] of views.entries()){
      const part=rows.filter(r=>r.k===k&&r.which===h).map(r=>({...r,err:error(r)}))
      const held=part.filter(r=>r.hold)
      const read=group=>{
        const report=score(group)
        if(!group.length)return report
        const diff=group.map(r=>norm(r.goal)-norm(r.err))
        report.blocks=new Set(group.map(r=>strip(r.x))).size
        report.meanGain=diff.reduce((s,x)=>s+x,0)/group.length
        report.worse=diff.filter(x=>x<-.005).length
        report.changed=group.filter(r=>norm(delta(r.goal,r.err))>.005).length
        return report
      }
      results[half][view]={all:read(part),held:read(held)}
    }
  }
  return results
}

// A side camera may only have a narrow view of a closed upper lip. Never
// claim an improvement there from a handful of rays. Even a sparse view
// must independently avoid a mean or median regression.
export function lipVerdict(scores){
  let pass=true
  const limited=[]
  for(const half of halves)for(const angle of views){
    const {all,held}=scores[half][angle]
    const enough=held.count>=12&&held.blocks>=2
    if(!enough)limited.push(half+'/'+angle)
    if(all.count<12||!(all.meanGain>=0&&all.after<=all.before)||!held.count||
      !(held.meanGain>=0&&held.after<=held.before)||
      (enough?!(held.changed>=6&&held.meanGain>.001&&held.before>held.after):angle==='front'))pass=false
  }
  return {pass,limited}
}
