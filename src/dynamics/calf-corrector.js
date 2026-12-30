import {tissueMesh} from './tissue-mesh.js'
import {regionalDrive} from './tissue-activity.js'
import {substitute} from './small-system.js'

const dot=(a,b)=>{
  let v=0
  for(let i=0;i<a.length;i++)v+=a[i]*b[i]
  return v
}

// Evaluate the full nonlinear element and sheet energies in the reduced
// space. Use the factored small-strain tangent as a preconditioner only.
// Fixed iteration budget in playback; reject inversions in the line search.
export function corrector(cage,{modes,free,M,n},material){
  const mesh=tissueMesh(cage.nodes,cage.cells)
  const g=new Float64Array(mesh.rest.length),gradient=new Float64Array(n)
  const trial=gradient.slice(),force=new Float64Array(modes[0].length)
  function evaluate(q,inertia,external,tool){
    if(material.expand(q)>.016)return Infinity
    g.fill(0)
    let energy=mesh.internal(material.positions,g)
    if(!Number.isFinite(energy))return Infinity
    for(let j=0;j<free.length;j++){
      const p=free[j]
      if(p<0)continue
      force[p]=g[3*j];force[p+1]=g[3*j+1];force[p+2]=g[3*j+2]
    }
    // Interleave independent modal projections. One force stream;
    // the summation order inside each projection is unchanged.
    let i=0
    for(;i+3<n;i+=4){
      const a=modes[i],b=modes[i+1],c=modes[i+2],d=modes[i+3]
      let x=0,y=0,z=0,w=0
      for(let j=0;j<force.length;j++){
        const f=force[j]
        x+=f*a[j];y+=f*b[j];z+=f*c[j];w+=f*d[j]
      }
      gradient[i]=x;gradient[i+1]=y;gradient[i+2]=z;gradient[i+3]=w
    }
    for(;i<n;i++)gradient[i]=dot(force,modes[i])
    for(let i=0;i<n;i++){
      let dynamic=0
      for(let j=0;j<n;j++)dynamic+=M[n*i+j]*q[j]
      dynamic*=inertia
      gradient[i]=gradient[i]+dynamic-external[i]
      energy+=q[i]*(.5*dynamic-external[i])
    }
    if(tool){
      const {load,target,series}=tool
      const compression=Math.max(0,target-dot(q,load)),f=compression/series
      for(let i=0;i<n;i++)gradient[i]-=f*load[i]
      energy+=.5*compression*f
    }
    return energy
  }
  function prepare(state,stiffness){
    const {strain,activation}=regionalDrive(cage.nodes,state)
    mesh.prepare(strain,activation,stiffness)
  }
  function correct(q,l,inertia,external,iterations,tool){
    let value=evaluate(q,inertia,external,tool)
    const before=value
    let steps=0
    for(;steps<iterations&&Number.isFinite(value);steps++){
      const direction=substitute(l,gradient.slice())
      if(tool){
        const x=dot(tool.load,direction)/(tool.series+tool.compliance)
        for(let i=0;i<n;i++)direction[i]-=x*tool.response[i]
      }
      const slope=dot(direction,gradient)
      if(slope<1e-12)break
      let step=1,next
      do{
        for(let i=0;i<n;i++)trial[i]=q[i]-step*direction[i]
        next=evaluate(trial,inertia,external,tool)
        if(next<=value-.0001*step*slope)break
        step*=.5
      }while(step>=1/64)
      if(step<1/64){
        evaluate(q,inertia,external,tool)
        break
      }
      q.set(trial);value=next
    }
    return {steps,energy:value,decrease:before-value,residual:Math.max(...gradient.map(Math.abs))}
  }
  return {prepare,correct}
}
