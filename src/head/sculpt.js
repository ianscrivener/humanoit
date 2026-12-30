import {Quaternion,Vector3} from 'three'
import {jacobianRow} from '../character/student.js'

// Solve (A^T W A + lambda I) x = A^T W d. Factor once per set of
// landmarks, then reuse it throughout a drag. A contains only the selected
// rows of this patch's identity basis, in native centimetres.
function factor(a,rows,cols,weights,lambda){
  const l=new Float64Array(cols*cols)
  for(let i=0;i<cols;i++)for(let j=0;j<=i;j++){
    let q=i===j?lambda:0
    for(let k=0;k<rows;k++)q+=weights[k]*a[k*cols+i]*a[k*cols+j]
    for(let k=0;k<j;k++)q-=l[i*cols+k]*l[j*cols+k]
    l[i*cols+j]=i===j?Math.sqrt(Math.max(q,1e-14)):q/l[j*cols+j]
  }
  return (d,x)=>{
    for(let i=0;i<cols;i++){
      let v=0
      for(let k=0;k<rows;k++)v+=a[k*cols+i]*weights[k]*d[k]
      for(let k=0;k<i;k++)v-=l[i*cols+k]*x[k]
      x[i]=v/l[i*cols+i]
    }
    for(let i=cols-1;i>=0;i--){
      let v=x[i]
      for(let k=i+1;k<cols;k++)v-=l[k*cols+i]*x[k]
      x[i]=v/l[i*cols+i]
    }
  }
}

// Markers belong to the strongest region, including ties on the midline.
function fit(p,ids,pins,lambda,samples){
  const cols=p.modes,rows=3*ids.length
  const a=new Float64Array(cols*rows),weights=new Float64Array(rows)
  const d=new Float64Array(rows),x=new Float64Array(cols)
  const {student,quant}=p,derivative=student&&new Float32Array(cols)
  const adjacent=student&&samples&&new Float32Array(cols)
  for(let i=0;i<ids.length;i++){
    const row=p.row[ids[i]]
    const weight=pins.has(ids[i])?2e4:1
    for(let k=0;k<3;k++){
      const r=3*i+k
      weights[r]=weight
      if(student){
        jacobianRow(student,3*row+k,derivative)
        for(let j=0;j<cols;j++)a[r*cols+j]=derivative[j]*quant[j]
      }else for(let j=0;j<cols;j++)a[r*cols+j]=p.pca[3*(j*p.ids.length+row)+k]*quant[j]
      // Use the same surface support as the visible handle. Keep the
      // centre derivative at neighbours outside this patch's domain.
      const support=samples?.get(ids[i])
      if(support&&student)for(const {vertex,weight} of support){
        const other=p.row[vertex]
        if(other<0)continue
        jacobianRow(student,3*other+k,adjacent)
        for(let j=0;j<cols;j++)a[r*cols+j]+=weight*(adjacent[j]-derivative[j])*quant[j]
      }
    }
  }
  const solve=factor(a,rows,cols,weights,lambda)
  return (state,deltas,settings)=>{
    d.fill(0)
    for(let i=0;i<ids.length;i++){
      const delta=deltas.get(ids[i])
      if(delta)d.set(delta,3*i)
    }
    solve(d,x)
    if(settings.stabilize!==false){
      // A second pass pushes untouched markers against the displacement
      // predicted by the initial solution. Pinned points stay constrained.
      for(let i=0;i<rows;i++){
        const v=ids[Math.floor(i/3)]
        if(deltas.has(v)||pins.has(v))continue
        let residual=0
        for(let j=0;j<cols;j++)residual+=a[i*cols+j]*x[j]
        d[i]=-residual
      }
      solve(d,x)
    }
    const limit=Math.max(.1,Math.min(10,Number(settings.threshold)||3))
    for(let j=0;j<cols;j++){
      // Some faces already contain coefficients outside the regular
      // sculpt envelope. Preserve their baseline when a neighbouring point moves.
      const initial=state.weights[j],extent=Math.max(limit,Math.abs(initial))
      state.weights[j]=Math.max(-extent,Math.min(extent,initial+x[j]))
    }
  }
}

function compensate(db,state,{vertex},delta){
  let scale=0,x=0,y=0,z=0,w=0
  for(const p of db.patches){
    const row=p.row[vertex]
    if(row<0)continue
    const a=p.weights[row],t=state[p.index],q=t.quaternion
    x+=q.x*a;y+=q.y*a;z+=q.z*a;w+=q.w*a;scale+=a*t.scale
  }
  const inverse=new Quaternion(x,y,z,w).normalize().conjugate()
  return new Vector3(...delta).applyQuaternion(inverse).multiplyScalar(scale*.1).toArray()
}

export function pinnedVertices(markers,settings){
  const pins=new Set(),pinned=new Set((settings.pins||[]).map(String))
  const registry=new Map(markers.map(m=>[m.id,m.vertex]))
  for(const m of markers){
    if(pinned.has(m.id)||pinned.has(String(m.vertex))){
      pins.add(m.vertex)
      if(settings.symmetry!==false&&registry.has(m.mirror))pins.add(registry.get(m.mirror))
    }
  }
  return pins
}

export function createSculpt(db,localDelta=compensate){
  const cache=db.patches.map(()=>new Map())
  return function sculpt(state,markers,targets,settings){
    if(!targets.size)return
    const pins=pinnedVertices(markers,settings),deltas=new Map()
    for(const m of markers){
      const delta=targets.get(m.vertex)
      if(delta)deltas.set(m.vertex,localDelta(db,state,m,delta,settings))
    }
    const lambda=Math.max(.00001,Math.min(1,Number(settings.regularization??.03)||.00001))
    for(const p of db.patches){
      const ids=[]
      let edited=false
      for(const {vertex} of markers){
        const row=p.row[vertex]
        if(row<0||p.weights[row]!==db.best[vertex])continue
        ids.push(vertex)
        if(deltas.has(vertex))edited=true
      }
      if(!edited)continue
      const id=lambda+':'+ids.map(v=>pins.has(v)?-v-1:v).join(',')
      const store=cache[p.index]
      if(!store.has(id)){
        if(store.size>=8)store.delete(store.keys().next().value)
        store.set(id,fit(p,ids,pins,lambda,db.markerSamples))
      }
      store.get(id)(state[p.index],deltas,settings)
    }
  }
}
