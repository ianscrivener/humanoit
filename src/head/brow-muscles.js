import {mirrorVertex} from './symmetry.js'
import {folded} from '../precision/solve/step.js'
import {HEAD} from './archive.js'

// Reduced quasi-static model. Fibres attach to landmarks on the fitted
// neutral head. Their shortening is projected onto measured joint actions,
// keeping the full native skin weights, pose correctives and rig exports.
// Attachments and stiffnesses are design estimates, not measured physiology.
const groups=[
  ['frontalMedial','Inner lift · Frontalis'],
  ['frontalLateral','Outer lift · Frontalis'],
  ['corrugator','Gather · Corrugator'],
  ['depressorBrow','Lower · Depressor'],
  ['orbitalSqueeze','Squeeze · Orbicularis']
]
export const browMuscles=groups.flatMap(([id,label])=>['L','R'].map(side=>[id+side,label+' '+side,'Brow muscles']))
browMuscles.push(['procerus','Lower bridge · Procerus','Brow muscles'])

const clamp=x=>Math.max(0,Math.min(1,Number(x)||0))
const diff=(a,b)=>a.map((x,i)=>x-b[i])
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0)
const mix=(a,b,k)=>a.map((x,i)=>x+k*(b[i]-x))
const actions=['browRaiseIn','browRaiseOuter','browDown','browLateral','eyeCheekRaise','eyeSquintInner']
const marks=[5117,5120,5118,16044,2935,2949,4050,7636,5111,4019]

// Cache the local linear response for this identity. Evaluating just the
// new expression amounts then only needs a six-variable solve per orbit.
export function browMechanics(db,pose,toAnchor,data){
  const cache=new WeakMap()
  let patch
  function upperFace(){
    if(patch)return patch
    const faces=[]
    const {triangles:t,anchor:a}=data
    for(let k=0;k<t.length;k+=3){
      const i=t[k]*3
      if(t[k]<HEAD&&t[k+1]<HEAD&&t[k+2]<HEAD&&a[i+1]>1.566&&a[i+1]<1.67&&a[i+2]>.065)
        faces.push(t[k],t[k+1],t[k+2])
    }
    return patch=new Uint32Array(faces)
  }
  function calibrate(neutral,delta){
    const base=toAnchor(neutral)
    const result=['L','R'].map(side=>{
      const ids=marks.map(i=>side==='L'?i:mirrorVertex(db,i))
      const points=a=>ids.map(i=>[0,1,2].map(k=>1000*a[i*3+k]))
      const p=points(base)
      const indices=actions.map(id=>db.raw.indexOf(id+side))
      const columns=indices.map(i=>{
        const raw=new Float32Array(263)
        raw[i]=1
        const q=points(toAnchor(pose(neutral,delta,raw)))
        return q.map((v,j)=>diff(v,p[j]))
      })
      return {side,p,indices,columns}
    })
    cache.set(delta,result)
    return result
  }
  return (expr,raw,neutral,delta,overrides)=>{
    if(!expr||!browMuscles.some(([id])=>clamp(expr[id])))return
    const geometry=cache.get(delta)??calibrate(neutral,delta)
    const original=raw.slice()
    for(const {side,p,indices,columns} of geometry){
      const [inner,outer,gather,lower,ring]=groups.map(([id])=>clamp(expr[id+side]))
      const bridge=clamp(expr.procerus)
      if(!Math.max(inner,outer,gather,lower,ring,bridge))continue
      const [head,arch,tail,glabella,nose,forehead,upper,lid,cheek,canthus]=p
      const blink=raw[db.raw.indexOf('eyeBlink'+side)]
      const available=[inner,Math.max(outer,.42*lower,.4*bridge),Math.max(lower,gather,bridge),
        gather,ring*(1-blink),ring*(1-blink)]
      const rows=[]
      // Linearized fibre strain along the line of action. A moving second
      // insertion (orbital sling or skin segment) uses relative travel.
      function fibre(start,end,ratio,weight,travel){
        const line=diff(end,start),length=Math.hypot(...line)
        if(length<1)return
        const a=columns.map(col=>dot(travel(col),line)/length)
        rows.push({a,b:length*ratio,w:weight})
      }
      // Superior attachments follow the resting forehead height. Separate
      // vectors allow the medial and lateral regions to oppose a frown.
      const superior=v=>[v[0],forehead[1],forehead[2]]
      fibre(head,superior(head),.205*inner,inner,col=>col[0])
      fibre(arch,superior(arch),.158*outer,outer,col=>col[1])
      fibre(tail,superior(tail),.075*outer,.55*outer,col=>col[2])
      const origin=mix(glabella,nose,.18)
      fibre(mix(head,arch,.36),origin,.158*gather,1.6*gather,col=>mix(col[0],col[1],.36))
      fibre(head,canthus,.21*lower,lower,col=>col[0])
      // Both halves share one central insertion, each supplies half of
      // the desired shortening of the nasal root.
      fibre(glabella,nose,.06*bridge,2*bridge,col=>col[3])
      fibre(tail,cheek,.115*ring,ring,col=>diff(col[2],col[8]))
      fibre(upper,lid,.265*ring,ring,col=>diff(col[6],col[7]))
      // Passive strain along the brow and restraints at the orbit.
      for(const [i,j,w] of [[0,1,.24],[1,2,.21],[0,3,.18],[6,7,.25]])
        fibre(p[i],p[j],0,w,col=>diff(col[i],col[j]))
      for(const [i,w] of [[0,.05],[1,.09],[2,.1],[3,.045],[8,.06]]){
        for(let k=0;k<3;k++)rows.push({a:columns.map(col=>col[i][k]),b:0,w})
      }
      const x=indices.map(()=>0)
      // Minimize elastic energy with nonnegative recruitment and a finite
      // budget shared with the artist's existing expression channels.
      for(let step=0;step<16;step++)for(let i=0;i<x.length;i++){
        if(!available[i]||overrides?.has(indices[i]))continue
        let force=0,stiffness=.48
        for(const {a,b,w} of rows){
          if(!w)continue
          force+=w*a[i]*(b-dot(a,x)+a[i]*x[i])
          stiffness+=w*a[i]*a[i]
        }
        x[i]=Math.min(available[i],1-raw[indices[i]],Math.max(0,force/stiffness))
      }
      indices.forEach((id,i)=>{raw[id]+=x[i]})
    }
    // Preserve any pre-existing eye pose. Test the nonlinear combination,
    // including pose correctives, against the same expression without the
    // extra recruitment. Shorten the motion before a crease turns over.
    const reference=toAnchor(pose(neutral,delta,original))
    const safe=()=>!folded(upperFace(),reference,toAnchor(pose(neutral,delta,raw)))
    if(safe())return
    const candidate=raw.slice()
    const scale=t=>{
      for(let i=0;i<raw.length;i++)raw[i]=original[i]+t*(candidate[i]-original[i])
    }
    let lo=0,hi=1
    for(let k=0;k<7;k++){
      const t=(lo+hi)/2
      scale(t)
      if(safe())lo=t
      else hi=t
    }
    scale(lo)
  }
}
