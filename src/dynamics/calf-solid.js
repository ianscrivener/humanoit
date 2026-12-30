import {sampleCage,buildCage,cageGrid} from './calf-cage.js'
import {projectCalf} from './calf-projection.js'
import {corrector} from './calf-corrector.js'
import {calfMaterial} from './calf-material.js'
import {calfSurface} from './calf-surface.js'
import {factor,substitute} from './small-system.js'

const dot=(a,b)=>{
  let sum=0
  for(let i=0;i<a.length;i++)sum+=a[i]*b[i]
  return sum
}

function movingShape(leg,{sides=14,rows=12}={}){
  return sampleCage(leg,leg.padding??0,sides,rows,true)
}

function surface(leg,cage,fit){
  if(!fit)return
  const skin=calfSurface(leg,cage,fit)
  if(!skin)return
  const keys=fit.modes.map((_,i)=>'solid'+i)
  const read=drive=>Float64Array.from(keys,k=>drive?.[k]??0)
  const displace=drive=>skin.displace(read(drive),1)
  return {skin,keys,read,displace}
}

// Cached drives already encode the displacement. Fit just the basis,
// optionally off the UI thread; never integrate another frame.
export function calfReplay(leg){
  const shape=movingShape(leg)
  const finish=(fit=projectCalf(buildCage(shape),true))=>surface(leg,cageGrid(shape),fit)??null
  return {shape,finish}
}

// One reduced 3D solve for contraction, apparent weight, pressure and
// slip. The fitter owns immutable operators and scratch, NOT history.
// Units m, kg, N, s; stress readouts use kPa.
export function calfSolid(leg,options){
  const cage=buildCage(movingShape(leg,options))
  const fit=projectCalf(cage)
  const projection=surface(leg,cage,fit)
  if(!projection)return
  const {skin,keys,read,displace}=projection
  const {M,B,loads,passive,n}=fit
  const material=calfMaterial(cage,fit)
  const nonlinear=corrector(cage,fit,material)
  const empty=()=>new Float64Array(n)
  function solve({activation,strain,acceleration=[0,0,0],dt=0,previous,stiffness=1,
    damping=22,probe,iterations=1,reference}){
    const matrix=new Float64Array(n*n),rhs=empty(),target=empty(),external=empty()
    const old=read(previous?.drive),rate=dt?1/dt:0,decay=Math.exp(-damping*dt)
    for(let i=0;i<n;i++)target[i]=rate*(rate*old[i]+decay*(previous?.velocity?.[i]??0))
    for(let i=0;i<n;i++){
      let f=0
      for(let h=0;h<activation.length;h++){
        const law=loads[h]
        let source=law[i]
        for(let j=0;j<activation.length;j++)source+=activation[j]*law[(1+j)*n+i]
        f+=strain[h]*source
      }
      const contraction=f*stiffness
      f=0
      for(let j=0;j<3;j++)f-=B[3*i+j]*acceleration[j]
      for(let j=0;j<n;j++){
        const k=n*i+j
        f+=M[k]*target[j]
        if(i<j)continue
        let elastic=passive[k]
        for(let h=0;h<activation.length;h++)elastic+=activation[h]*fit.activation[h][k]
        matrix[k]=M[k]*rate*rate+(i===j?1:0)-passive[k]+stiffness*elastic
      }
      external[i]=f;rhs[i]=f+contraction
    }
    const l=factor(matrix.slice(),n)
    const q=substitute(l,rhs.slice())
    let scale=1
    // A strong impulse or tool can take the predictor outside the
    // material domain. Only the predictor is attenuated, not a rendered
    // copy of an inverted state. Record any limiting for inspection.
    function guard(base){
      for(let step=0;step<=30;step++){
        const v=material.inspect(q)
        if(v.minJ>=.36&&v.maxJ<=1.8&&v.magnitude<=.016)return v
        for(let i=0;i<n;i++)q[i]=base[i]+.82*(q[i]-base[i])
        scale*=.82
      }
      q.set(base);scale=0
      return material.inspect(q)
    }
    nonlinear.prepare({strain,activation},stiffness)
    guard(empty())
    let step=nonlinear.correct(q,l,rate*rate,external,iterations)
    const patch=probe&&skin.patch(probe)
    let contact
    const start=patch?(reference?read(reference.drive):q.slice()):empty()
    if(patch){
      const {load,center}=patch,response=substitute(l,load.slice())
      const compliance=dot(load,response)
      const series=.00012*.027/Math.max(.004,probe.radius??.027)
      const depth=Math.max(0,probe.depth??0)
      const target=depth+dot(start,load)
      const force=Math.max(0,probe.force??(target-dot(q,load))/(compliance+series))
      const tool=probe.force==null?{load,series,compliance,response,target}:null
      for(let i=0;i<n;i++){
        q[i]+=force*response[i]
        if(!tool)external[i]+=force*load[i]
      }
      guard(start)
      step=nonlinear.correct(q,l,rate*rate,external,iterations,tool)
      contact={force,compliance,series,vertex:probe.vertex}
    }
    const report=guard(start)
    if(contact){
      const delta=q.map((v,i)=>v-start[i])
      contact.travel=dot(delta,patch.load)
      contact.center=dot(delta,patch.center??patch.load)
      if(probe.force==null)contact.force=Math.max(0,((probe.depth??0)-contact.travel)/contact.series)
    }
    const velocity=empty(),drive={}
    for(let i=0;i<n;i++){
      drive[keys[i]]=q[i]
      velocity[i]=(q[i]-old[i])*rate
    }
    return {drive,velocity,cover:{...report,...step,scale,contact,volume:skin.volume(q)}}
  }
  function advance(activity,acceleration,dt,previous,stiffness,damping,probe){
    if(probe&&!skin.has(probe.vertex))probe=null
    const args={...activity,acceleration,dt,previous,stiffness,damping}
    // An indentation is measured from the unpressed trajectory. A tool
    // held at 5 mm must not add another 5 mm with every physics tick.
    const reference=probe&&solve({...args,previous:previous?.unpressed??previous})
    const solution=solve({...args,probe,reference})
    if(reference)solution.unpressed={drive:reference.drive,velocity:reference.velocity}
    return solution
  }
  const inspect=drive=>material.inspect(read(drive),true)
  return {advance,displace,solve,inspect,cage,rest:fit.rest,n}
}
