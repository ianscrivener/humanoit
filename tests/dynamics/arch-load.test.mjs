import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {archEnergy,attach,footLinks,linkCount,solveArch} from '../../src/dynamics/arch-load.js'
import {archFoot} from '../../src/extremities/arch-foot.js'

const model=footLinks({span:.14,width:.10,height:.08})
const zero=[0,0,0,0,0],loads=[62,45,26,22,16]
const near=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b)

test('virtual work includes the moving attachment points of the ties and of the loads',()=>{
  const q=Float64Array.from({length:linkCount},(_,i)=>i?.012*Math.sin(i):.13)
  const state=archEnergy(model,loads,.84,q)
  const h=1e-6
  for(let j=0;j<q.length;j++){
    const energy=d=>{
      const x=q.slice()
      x[j]+=d
      return archEnergy(model,loads,.84,x).potential
    }
    near(state.torque[j],(energy(-h)-energy(h))/(2*h),2e-6)
  }
  for(const {id,parent,origin} of model.bones)if(parent){
    const a=attach(state.links[id],origin),b=attach(state.links[parent],origin)
    near(a.distanceTo(b),0)
  }
})

test('a fixed heel balances each ray, including when a joint reaches a stop',()=>{
  let limited=false
  for(const forces of [zero,loads,...zero.map((_,i)=>zero.with(i,100)),zero.map(()=>100)]){
    const trial=solveArch(model,forces)
    limited||=trial.stops>0
    assert.ok(trial.residual<1e-6)
    const moment=trial.moment.clone()
    near(trial.reaction+forces.reduce((a,b)=>a+b),0)
    near(attach(trial.links.calcaneus,model.heel).distanceTo(model.heel),0)
    forces.forEach((f,i)=>{
      const p=attach(trial.links['metatarsal'+(i+1)],model.pads[i])
      moment.add(p.sub(model.heel).cross(new Vector3(0,f,0)))
    })
    near(moment.length(),0)
  }
  assert.ok(limited)
  assert.deepEqual(solveArch(model,zero).lift,zero)
  assert.ok(solveArch(model,loads,2).stored<solveArch(model,loads,1).stored)
  assert.throws(()=>solveArch(model,[0,10,-1,10,10]),RangeError)
})

test('work over a quasistatic ramp accounts for stored energy, not final force times travel',()=>{
  let before=solveArch(model,zero),work=0
  const steps=128
  for(let j=1;j<=steps;j++){
    const after=solveArch(model,loads.map(f=>f*j/steps))
    assert.ok(after.residual<1e-6)
    for(let i=0;i<5;i++)work+=loads[i]*(j-.5)/steps*(after.lift[i]-before.lift[i])
    before=after
  }
  near(work,before.stored,.0001)
})

test('a reduced mirrored rig uses the same material frame without writing the editor mesh',()=>{
  const joints=[],anchor=[],triangles=[],jointNames=[]
  for(const s of [1,-1]){
    const i=anchor.length/3
    jointNames.push(...['foot','ball'].map(x=>x+(s===1?'_l':'_r')))
    joints.push(s*.1,.08,0,s*.1,.02,.14)
    anchor.push(s*.1,0,-.04,s*.068,0,.15,s*.14,0,.13,s*.1,.13,0)
    triangles.push(i,i+1,i+2,i+1,i+2,i+3)
  }
  const positions=new Float32Array(anchor),body={jointNames,anchor,triangles}
  const [a,b]=[0,1].map(i=>archFoot(body,{joints,positions},i))
  const shape=f=>f.deform(solveArch(f.model,loads).links)
  const left=shape(a),right=shape(b)
  assert.notDeepEqual(left,a.restMesh)
  left.forEach((x,i)=>near(x,i%3?right[i]:-right[i]))
  assert.deepEqual(positions,new Float32Array(anchor))
  assert.deepEqual(a.deform(solveArch(a.model,zero).links),a.restMesh)
})
