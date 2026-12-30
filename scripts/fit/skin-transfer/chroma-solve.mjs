import {checkCalibration,logDelta} from './analysis.mjs'
import {atlasDepth} from './projection.mjs'
import {matchedRays,measureRays} from './color-rays.mjs'
import {ramp} from './pigment.mjs'
import {auditSurface} from './chroma-audit.mjs'

const views=['front','left']
const len=v=>Math.hypot(...v)
const diff=(a,b)=>a.map((x,i)=>x-b[i])
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]
const scale=(a,x)=>a.map(v=>v*x)
const blend=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t)
const median=a=>{
  a.sort((x,y)=>x-y)
  const n=a.length,m=n>>1
  return n%2?a[m]:.5*(a[m]+a[m-1])
}
const center=rows=>[0,1].map(k=>median(rows.map(p=>p.goal[k])))
const impact=(p,[r,b])=>[p.rr*r+p.rb*b,p.br*r+p.bb*b]
const limit=(v,range)=>scale(v,Math.min(1,range/(len(v)||1)))
const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)
const agree=(u,v)=>dot(u,v)>.32*len(u)*len(v)&&len(diff(u,v))<.15
const reserved=p=>(13*Math.floor(p.x/2.5)+7*Math.floor(p.y/2.5))%5===0

// Local inverse of measured *native* log chromaticity response. Discard
// low-determinant, clipped, exceptionally nonlinear or reversed signals.
export function invertProbe(p,probes,k,lit){
  const j=4*p.i
  const column=axis=>{
    const a=probes[axis][0][k],b=probes[axis][1][k]
    if([a,b].some(x=>x[j+3]<250||Math.max(x[j],x[j+1],x[j+2])>250||
      Math.min(x[j],x[j+1],x[j+2])<16))return null
    const before=logDelta(lit,a,j),after=logDelta(b,lit,j)
    if(len(diff(before,after))>.076)return null
    return scale(logDelta(b,a,j).slice(1),.5/probes.step)
  }
  const red=column('red'),blue=column('blue')
  if(!red||!blue)return false
  const [rr,br]=red,[rb,bb]=blue,det=rr*bb-rb*br
  if(rr<.4||bb<.4||Math.max(rr,bb)>1.65||Math.max(Math.abs(br),Math.abs(rb))>.48||
    det<.19||det>2.2||!Number.isFinite(det))return false
  const goal=[(p.red*bb-p.blue*rb)/det,(p.blue*rr-p.red*br)/det]
  if(len(goal)>.5)return false
  Object.assign(p,{rr,rb,br,bb,goal})
  return true
}

function gather(samples,view,direct){
  const grid=new Map()
  for(const p of samples){
    const x=Math.floor(p.x/2.5),y=Math.floor(p.y/2.5)
    const key=p.name+'/'+x+'/'+y
    // Both views of a physical control location are withheld together.
    const held=reserved(p)
    if(!grid.has(key))grid.set(key,{name:p.name,key,view,held,rows:[]})
    const cell=grid.get(key)
    p.direct=direct.has(p)
    cell.rows.push(p)
  }
  const cells=[]
  for(const cell of grid.values()){
    const {rows}=cell
    if(rows.length<3)continue
    for(const key of ['x','y','z','q'])cell[key]=median(rows.map(p=>p[key]))
    cell.goal=center(rows)
    cell.drift=median(rows.map(p=>len(diff(p.goal,cell.goal))))
    cell.support=rows.filter(p=>p.direct).length
    cells.push(cell)
  }
  return cells
}

function neighborhoods(p,training){
  const near=[]
  for(const s of training){
    if(p.key===s.key||s.name!==p.name||s.drift>.095)continue
    const d=distance(p,s)
    if(d<10)near.push({s,d})
  }
  if(near.length<3)return
  const c=center(near.map(x=>x.s))
  let sum=0,r=0,b=0,noise=0
  for(const {s,d} of near){
    const gap=len(diff(s.goal,c))
    const w=Math.max(.05,s.q)*Math.exp(-(d*d)/28)*ramp(10,5,d)/(1+(gap/.09)**2)
    sum+=w;r+=w*s.goal[0];b+=w*s.goal[1];noise+=w*gap
  }
  if(sum<.08||noise/sum>.135)return
  return {value:[r/sum,b/sum],support:ramp(.08,.7,sum)*ramp(.135,.045,noise/sum)}
}

// A screened pixel in the other view is *never* a source of pigment.
// It can disqualify an otherwise supported correction: the same surface
// will still be seen through that light, highlight or oblique angle.
// Hold out the same anatomical cells in both views before testing this.
function inspectPeer(lab){
  return (p,i,hit,dz,d)=>{
    const flags=lab.exclude[i],photo=lab.photo,render=lab.render,j=4*i
    const overlap=ramp(2.5,1,dz)*ramp(3,1.2,d)
    if(!overlap)return
    p.peer={flags,overlap,screened:!!flags||lab.confidence[i]<128}
    if(reserved(p)||reserved(hit)||flags&33||photo[j+3]<250||
      [photo,render].some(a=>Math.min(a[j],a[j+1],a[j+2])<17||Math.max(a[j],a[j+1],a[j+2])>248))return
    p.peer.error=logDelta(photo,render,j).slice(1)
  }
}

function peerVeto(c,training,value){
  if(!c.rows.some(p=>p.peer))return [1,1]
  const magnitude=len(value)
  if(magnitude<.001)return [0,0]
  let total=0,safe=0
  const channels=[0,0]
  for(const s of training){
    if(s.key===c.key||s.name!==c.name||!s.peerErrors?.length)continue
    const d=distance(c,s)
    if(d>=8)continue
    const w=Math.exp(-d*d/17)*ramp(8,4,d)
    const projection=median(s.peerErrors.map(e=>dot(value,e)/magnitude))
    total+=w
    // A positive response must have margin over display quantization.
    safe+=w*ramp(.008+.16*magnitude,.03+.36*magnitude,projection)
    for(let k=0;k<2;k++){
      const level=median(s.peerErrors.map(e=>e[k]))*Math.sign(value[k])
      channels[k]+=w*ramp(.01+.15*Math.abs(value[k]),.034+.4*Math.abs(value[k]),level)
    }
  }
  // If the views disagree in one axis, a shared axis can survive.
  // An excluded camera can only attenuate, never introduce colour.
  return channels.map(x=>total>.15?ramp(.15,.85,total)*Math.max(
    ramp(.38,.86,safe/total),ramp(.45,.87,x/total)):0)
}

// Every local prediction omits the target cell from both angles, even on
// the training split. A one-view detail must predict its own neighbourhood.
// When a second camera sees the same patch it can veto the correction.
function estimate(p,train,pairedOnly){
  const k=p.view,peer=1-k
  const local=neighborhoods(p,train[k])
  if(!local)return {reason:'isolated'}
  const cross=neighborhoods(p,train[peer])
  const both=p.support>0||train[peer].some(s=>distance(p,s)<1.6&&s.key!==p.key)
  let mode='single',value=local.value,certainty=local.support
  if(both){
    if(!cross)return {reason:'unsupportedPeer'}
    mode='paired'
    certainty=Math.sqrt(certainty*cross.support)
    if(agree(value,cross.value)){
      certainty*=ramp(.19,.07,len(diff(value,cross.value)))
      value=blend(value,cross.value,.5)
    }else{
      value=value.map((v,k)=>v*cross.value[k]>0?Math.sign(v)*Math.min(Math.abs(v),Math.abs(cross.value[k])):0)
      if(len(value)<.024)return {reason:'conflict'}
      certainty*=.68
    }
  }else if(cross&&agree(value,cross.value)){
    mode='regional'
    value=blend(value,cross.value,.33)
    certainty*=ramp(.16,.08,len(diff(value,cross.value)))
  }else if(pairedOnly)return {reason:'single'}
  const cap=mode==='single'?.15:.24
  const amount=mode==='paired'?.85:mode==='regional'?.7:.45
  certainty*=amount*ramp(.014,.044,len(value))
  if(certainty<.03)return {reason:'weak'}
  return {mode,value:limit(value,cap),certainty}
}

function scores(rows,observed){
  let mass=0,before=0,after=0,better=0,changed=0,delta=0
  for(const p of rows){
    const residual=[p.red,p.blue]
    const effect=observed?observed(p):p.effect
    const a=len(residual),b=len(diff(residual,effect)),q=p.q
    if(b<a-1e-7)better++
    if(len(effect)>.006)changed++
    delta+=q*len(effect)
    before+=q*a*a;after+=q*b*b;mass+=q
  }
  if(!mass)return {pixels:0,pass:false}
  const x=Math.sqrt(before/mass),y=Math.sqrt(after/mass)
  return {pixels:rows.length,changed,better,before:x,after:y,gain:x-y,meanResponse:delta/mass,pass:y<x}
}
function groups(rows,observed){
  const metrics=a=>({all:scores(a,observed),reserved:scores(a.filter(p=>p.held),observed)})
  const table=field=>Object.fromEntries([...new Set(rows.map(p=>p[field]))].map(k=>
    [k,metrics(rows.filter(p=>p[field]===k))]))
  return {...metrics(rows),regions:table('name'),support:table('mode')}
}
const reliable=stats=>stats.pixels>=12&&stats.changed>=6&&stats.gain>.001

export function solveSkinChroma({mesh,lab,ids,passes,masks={},probes,strength=.9,pairedOnly=false}){
  checkCalibration(lab,ids)
  if(!Number.isFinite(strength)||strength<=0||strength>1||!(probes?.step>=.025&&probes.step<=.17))
    throw Error('Invalid chroma strength or response probes.')
  const depth=atlasDepth(mesh)
  const rays=views.map(k=>measureRays(mesh,depth,lab[k],passes[k],masks[k]))
  const direct=rays.map((view,k)=>new Set(matchedRays(mesh,view,rays[1-k],inspectPeer(lab[views[1-k]]))))
  const report={strength,pairedOnly,gridMm:2.5,probeStep:probes.step}
  const cells=rays.map((v,k)=>{
    const valid=v.samples.filter(p=>invertProbe(p,probes,k,passes[views[k]].lit))
    report[views[k]]={...v.report,rays:v.samples.length,conditioned:valid.length,matched:direct[k].size}
    return gather(valid,k,direct[k])
  })
  const train=cells.map(a=>a.filter(c=>!c.held)),samples=[],targets=[]
  const reject=(c,why)=>{
    const table=report[views[c.view]].excludedCells
    table[why]=(table[why]??0)+1
  }
  for(const [k,key] of views.entries()){
    const details=report[key]
    details.cells=cells[k].length;details.train=train[k].length;details.excludedCells={}
    for(const c of train[k])c.peerErrors=c.rows.map(p=>p.peer?.error).filter(Boolean)
    const peer=details.peer={}
    for(const c of cells[k]){
      const est=estimate(c,train,pairedOnly)
      if(est.reason){reject(c,est.reason);continue}
      const {value,mode,certainty}=est
      const factor=peerVeto(c,train[k],value)
      c.predicted=[]
      for(const p of c.rows){
        // The held-out target colour is never used to set sample gain,
        // pick a colour or veto disagreement. Geometric confidence only.
        let weight=1,signal=value
        if(p.peer){
          const {flags,overlap,screened}=p.peer
          const row=peer[p.name]??={visible:0,screened:0,vetoed:0,attenuated:0}
          row.visible++
          if(screened)row.screened++
          const channels=factor.map(q=>1-overlap*(1-(flags&33?0:q*(screened?.68:1))))
          weight=Math.max(...channels)
          if(weight>0)signal=value.map((x,j)=>x*channels[j]/weight)
          if(weight<.05)row.vetoed++
          else if(weight<.95)row.attenuated++
        }
        const q=strength*certainty*Math.sqrt(p.q)*weight
        const effect=impact(p,scale(signal,q))
        if(len(effect)<.003)continue
        c.predicted.push({...p,effect,held:c.held,mode,logRG:signal[0],logBG:signal[1],confidence:q})
      }
    }
    // Leave-one-cell-out training scores select regions before opening
    // the reserved fold. Keep both successful and unsuccessful records.
    const training=train[k].flatMap(c=>c.predicted??[])
    const tests=details.training={}
    for(const name of new Set(cells[k].map(c=>c.name))){
      const rows=training.filter(p=>p.name===name),fit=scores(rows)
      // Robust one-parameter response gain on training cells only. Cap
      // amplification when confidence is low or the colour is clipped.
      let energy=0,cross=0
      for(const p of rows){
        const target=[p.red,p.blue],w=p.q/Math.max(1,len(diff(target,p.effect))/.1)
        energy+=w*dot(p.effect,p.effect);cross+=w*dot(target,p.effect)
      }
      const gain=Math.min(1.85,Math.max(0,.75*cross/(energy||1)))
      tests[name]={...fit,responseGain:gain,accepted:reliable(fit)&&fit.better>rows.length*.52&&gain>.4}
    }
    const supported=[]
    for(const c of cells[k]){
      if(!c.predicted?.length)continue
      if(!tests[c.name].accepted){reject(c,'failedTraining');continue}
      if(!c.held){
        if(c.drift>.115||!scores(c.predicted).pass){reject(c,'conflict');continue}
      }
      for(const p of c.predicted){
        const max=p.peer?.screened?.55:p.mode==='single'?.68:.9
        const gain=Math.min(max/p.confidence,tests[c.name].responseGain)
        p.confidence*=gain;p.effect=scale(p.effect,gain)
        supported.push(p)
      }
    }
    targets.push(supported)
    details.predicted=groups(supported)
    samples.push(...supported.map(({triangle,u,v,logRG,logBG,confidence})=>({triangle,u,v,logRG,logBG,confidence})))
  }
  const safe=q=>reliable(q.reserved)&&q.all.pass&&Object.values(q.regions).every(r=>
    r.all.pass&&(r.reserved.pixels<12||r.reserved.pass))
  report.pass=views.every(k=>safe(report[k].predicted))
  function verify(images){
    const out={audit:{}}
    for(const [i,k] of views.entries()){
      const render=passes[k].lit
      out[k]=groups(targets[i],p=>logDelta(images[i],render,4*p.i).slice(1))
      out.audit[k]=auditSurface(mesh,lab[k],rays[i],targets[i],render,images[i])
    }
    out.pass=views.every(k=>safe(out[k])&&out.audit[k].pass)
    return out
  }
  return {report,samples:report.pass?samples:[],verify,targets}
}
