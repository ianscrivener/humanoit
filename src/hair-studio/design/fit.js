import {smooth} from '../../portrait/surface.js'
import {curlPaths} from '../lock-curl.js'
import {library} from './library.js'
import {envelope} from './sections.js'
import {designSchema} from './schema.js'

// Cheap orthographic envelope of lock centerlines plus approximate radii.
// Compare signed left/right errors separately. Never infer Z from front X.
// Section paths are always explicit, so their projected edges can be
// reused during the optimizer. Curl can change them afterwards.
function estimates(locks){
  return locks.map(l=>l.sections?{...l,points:envelope(l)}:l)
}
function errors(locks,rows,axis){
  return rows.map(([y,left,right])=>{
    let lo=Infinity,hi=-Infinity
    for(const {points,width,depth,sections} of locks){
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i]
        if((a[1]-y)*(b[1]-y)>0)continue
        const t=(y-a[1])/(b[1]-a[1]||1)
        const x=a[axis]+t*(b[axis]-a[axis])
        const edge=axis===0?3:4
        const r=sections?a[edge]+t*(b[edge]-a[edge]):(axis===0?width*.32:depth*.55)*(1-.65*smooth(.62,1,(i-1+t)/(points.length-1)))
        lo=Math.min(lo,x-r);hi=Math.max(hi,x+r)
      }
    }
    // When only one side reaches this row, don't drag the last lock
    // across the face to compensate for an absent opposite edge.
    if(!isFinite(lo))return [y,null,null]
    return [y,left<0&&lo>=0?null:lo-left,right>0&&hi<=0?null:hi-right]
  })
}
const loss=rows=>rows.reduce((s,[,l,r])=>s+((l===null?50:Math.abs(l))+(r===null?50:Math.abs(r))),0)/(2*rows.length||1)
const round=n=>Math.round(n*10)/10
function summary(rows){
  return {meanMm:rows.length?round(loss(rows)):null,uncovered:rows.filter(r=>r[1]===null||r[2]===null).length,
    rows:rows.map(row=>row.map(v=>v===null?v:round(v)))}
}
// A wall of hair must not turn sharply in unison at the bottom of a
// constrained band. Project the proposed edit onto smooth *changes* in
// slope along each descending lock. Keep intentional waves in the source.
function smoothEdits(paths,axis,prior,straight){
  for(const {points:p,name} of paths){
    const freeFall=straight&&!/ (tuck|fringe) /.test(name)
    const n=p.length
    for(let pass=0;pass<18;pass++){
      for(let k=1;k<n-1;k++){
        const i=pass%2?k:n-1-k
        const a=p[i-1],b=p[i],c=p[i+1],u=a[1]-b[1],v=b[1]-c[1]
        if(u<3||v<3)continue
        const side=Math.sign(b[axis])
        const chord=(x,y)=>(x*v+y*u)/(u+v)
        const target=chord(a[axis],c[axis])
        const original=chord(prior.get(a),prior.get(c))-prior.get(b)
        const correction=target-b[axis]-original
        // Convert the allowed slope change to an offset from this chord.
        const allowance=.036*u*v/(u+v)
        let shift=correction-Math.max(-allowance,Math.min(allowance,correction))
        if(freeFall&&Math.abs(b[axis])>30&&b[1]<76&&b[1]>-105){
          // A smooth outward curve can follow the head. A local inward
          // turn in a straight fall needs much stronger correction.
          const pinch=side*(target-b[axis])
          shift=side*(pinch>0?pinch:pinch*.055)*(1-smooth(38,76,b[1]))
        }
        b[axis]+=.8*shift
      }
    }
  }
}
function outcome(affected,reason){
  return affected.length?{affected}:{affected,reason}
}
function fitAxis(locks,rows,axis,fixed,straight,controls,key){
  const before=errors(locks,rows,axis)
  let current=before
  if(rows.length){
    // Smooth local changes over neighbouring stations. Keep the other view
    // invariant, preserve root points and never move explicit custom paths.
    const paths=locks.filter(l=>!fixed.has(l.name))
    const prior=new Map(paths.flatMap(l=>l.points.map(p=>[p,p[axis]])))
    const movable=paths.flatMap(l=>l.points.slice(1))
    const release=new Map()
    if(straight)for(const {points} of paths){
      const end=points.at(-1)[1]
      for(const p of points)release.set(p,.14+.86*smooth(0,55,p[1]-end))
    }
    for(let pass=0;pass<8;pass++){
      const prev=movable.map(p=>p[axis])
      for(let i=0;i<movable.length;i++){
        const p=movable[i],v=p[axis]
        let shift=0,total=0
        for(const [y,l,r] of current){
          if((v<0?l:r)===null)continue
          const w=Math.exp(-(((y-p[1])/36)**2))
          shift+=w*(v<0?l:r);total+=w
        }
        // Front strands near the face have little influence on the outer edge.
        const inner=straight?smooth(50,84,p[2])*(1-smooth(5,60,p[1])):0
        const k=(1-.94*inner)*smooth(30,88,Math.abs(v))*(1-smooth(90,116,p[1]))
        const delta=v-prior.get(p)-.78*k*shift/(.08+total)
        const lower=-10-24*smooth(48,118,-p[1])
        const extent=release.get(p)??1
        p[axis]=prior.get(p)+Math.sign(v)*Math.max(lower*extent,Math.min(36*extent,delta*Math.sign(v)))
      }
      smoothEdits(paths,axis,prior,straight)
      const next=errors(locks,rows,axis)
      if(loss(next)>=loss(current)){
        movable.forEach((p,i)=>{p[axis]=prev[i]})
        break
      }
      current=next
    }
    const moved=paths.filter(l=>l.points.some(p=>prior.get(p)!==p[axis])).map(l=>l.name)
    controls[key]=outcome(moved,!paths.length?'explicit-paths':
      before.every(([,l,r])=>l===null&&r===null)?'uncovered':'no-improvement')
  }else controls[key]=outcome([],'not-requested')
  return {before:summary(before),after:summary(current)}
}
export function designHair(input){
  const spec=designSchema.parse(input)
  const {name=spec.family,seed=17,color='#694636',rootColor='#30201d',accent='#a37352',omit=[],locks:custom=[]}=spec
  const fixed=new Set(custom.map(l=>l.name))
  const base=spec.family==='reference'?[]:library(spec)
  if(omit.some(k=>!base.some(l=>l.name===k)))throw Error('Unknown omitted lock. Inspect the group list first.')
  const locks=base.filter(l=>!omit.includes(l.name)&&!fixed.has(l.name)).concat(custom)
  const straight=['bob','straight'].includes(spec.family)&&(spec.wave??1)<=4
  // Deform the inner sweep before fitting, so the slope constraint
  // also applies to adjustments suggested by the settled photo review.
  const cheek=[]
  if(spec.cheek){
    for(const lock of locks){
      if(fixed.has(lock.name)||!/(frame|side|support|detail)/.test(lock.name))continue
      let moved=false
      for(const p of lock.points.slice(1)){
        const x=p[0]
        const weight=smooth(25,70,p[2])*(1-smooth(78,98,Math.abs(p[0])))
        p[0]+=Math.sign(p[0])*spec.cheek*weight*smooth(-47,34,-p[1])*(1-smooth(33,110,-p[1]))
        if(x!==p[0])moved=true
      }
      if(moved)cheek.push(lock.name)
    }
  }
  const controls={explicit:[...fixed],cheek:outcome(cheek,spec.cheek===undefined?'not-requested':
    spec.cheek===0?'zero':fixed.size===locks.length?'explicit-paths':'outside-region')}
  const outline=estimates(locks)
  const front=fitAxis(outline,spec.front??[],0,fixed,straight,controls,'front')
  const profile=fitAxis(outline,spec.profile??[],2,fixed,false,controls,'profile')
  const warnings=[]
  if(spec.family==='reference')
    warnings.push('Reference paths only. Check the part, fringe, turns and tips in both settled views. Shape settings and edge rows do not move these locks.')
  else if(fixed.size===locks.length)
    warnings.push('All locks are explicit. Family, wave, period, turnIn and outline fitting cannot change them. Use curl or edit the named paths.')
  const original=spec.curl&&locks.map(l=>l.points)
  const curls=spec.curl?curlPaths(locks,spec.curl):{changed:0,limited:0}
  controls.curl=outcome(spec.curl?locks.filter((l,i)=>l.points!==original[i]).map(l=>l.name):[],'not-requested')
  if(curls.changed){
    const curled=estimates(locks)
    front.after=summary(errors(curled,spec.front??[],0))
    profile.after=summary(errors(curled,spec.profile??[],2))
    if(curls.limited)warnings.push('Curl pitch increased on long locks to stay within the strand resolution.')
  }
  return {recipe:{name,seed,color,rootColor,accent,version:1,locks},front,profile,warnings,curls,controls}
}
export function finishDesign(groom,spec){
  Object.assign(groom,{width:spec.width??42,gloss:spec.gloss??31,tipFullness:spec.tipFullness??43,rootFade:10,strandDepth:spec.strandDepth??62,frizz:spec.frizz??6,
    strandChroma:25,rootFeather:19,stiffness:86,damping:32})
}
