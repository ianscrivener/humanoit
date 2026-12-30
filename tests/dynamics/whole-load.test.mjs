import test from 'node:test'
import assert from 'node:assert/strict'
import {bindBody,bodyMomentum,carrySettings,rootDriver} from '../../src/dynamics/body-momentum.js'
import {normalSupport} from '../../src/dynamics/support-impulse.js'
import {groundSupport} from '../../src/dynamics/support-wrench.js'
import {ankleUnits} from '../../src/dynamics/ankle-mechanics.js'
import {ankleWork} from '../../src/dynamics/support-audit.js'

const near=(x,y,tol=1e-7)=>assert.ok(Math.abs(x-y)<tol,x+' vs '+y)
const match=(a,b)=>a.forEach((v,i)=>near(v,b[i]))
const both=[1,-1]
function rig(){
  const p={neck_01:[0,1.45,.04],head:[0,1.58,.04]}
  for(const i of both){
    const s=i>0?'l':'r'
    for(const [name,x,y,z] of [['upperarm',.18,1.4,.04],['lowerarm',.21,1.14,.04],
      ['hand',.22,.88,.04],['middle_01',.22,.8,.04],['thigh',.1,.9,.04],
      ['calf',.1,.48,.04],['foot',.1,.08,0],['ball',.1,.02,.14]])p[name+'_'+s]=[i*x,y,z]
  }
  const points=()=>Object.values(p).flat()
  const sample=bindBody({jointNames:Object.keys(p)},{joints:points()})
  return {p,sample:()=>sample(points())}
}
test('arms, spin, variable step, motion of the carried point and seek history are independent of the hips',()=>{
  const {p,sample}=rig(),options=carrySettings({carriedMass:10,carryForward:20})
  const initial=bodyMomentum(sample(),0,options)
  const step=bodyMomentum(sample(),.01,options,initial)
  p.hand_l[2]+=.01;p.middle_01_l[2]+=.01
  const moved=bodyMomentum(sample(),.03,options,step)
  near(moved.centre[2]-initial.centre[2],70*(.006+.016*.430)*.01/80)
  near(moved.force[2],70*(.006+.016*.430)*.01/(.02*.015))
  assert.ok(Math.hypot(...moved.moment)>1)
  assert.ok(Math.hypot(...moved.links.find(l=>l.name==='forearm_l').spin)>0)
  const saved=structuredClone(initial)
  for(const v of Object.values(p)){const [x,y,z]=v;v[0]=z;v[1]=y;v[2]=-x}
  const cut=bodyMomentum(sample(),1,options,moved)
  near(cut.payload[0],.24)
  near(cut.dt,0)
  assert.deepEqual(initial,saved)
  assert.deepEqual(cut,bodyMomentum(sample(),1,options))
  const edit=bodyMomentum(sample(),1.01,carrySettings({carriedMass:11}),cut)
  near(edit.dt,0)
  match(edit.force,[0,81*9.81,0])
  assert.equal(bindBody({jointNames:['foot_l']},{}),undefined)
})

test('a prescribed cyclic heave with no contact does not create net kinetic energy at the root',()=>{
  const {p,sample}=rig()
  const options=carrySettings({carriedMass:10})
  let last,net=0
  for(let k=-2;k<48;k++){
    const y=i=>.05*Math.sin(i*Math.PI/24)
    for(const v of Object.values(p))v[1]+=y(k)-y(k-1)
    const body=bodyMomentum(sample(),k/60,options,last)
    const driver=rootDriver(body,body)
    if(k>=0){
      const deltaKE=40*(body.speed[1]**2-last.speed[1]**2)
      near(driver.work.step,deltaKE+80*9.81*body.travel[1])
      net+=driver.work.step
    }
    last=body
  }
  near(net,0)
})

function feet(){
  return both.map(sign=>{
    const patches=[]
    for(const z of [-.04,.05,.14,.19])for(const x of [-.04,.04]){
      const id=patches.length
      patches.push({id,y:0,k:1,x:sign*(.1+x),z})
    }
    return {floor:0,patches}
  })
}

test('forward and offset cargo move the centre of pressure, without adding load to a lifted foot',()=>{
  const pose=rig().sample()
  const solve=(forward,side,contact=[1,1])=>{
    const body=bodyMomentum(pose,0,carrySettings({carriedMass:12,carryForward:forward,carrySide:side}))
    const trial=groundSupport(body,feet(),contact,.5)
    const [left,right]=trial.contacts.map(pads=>pads.reduce((s,c)=>s+c.normal,0))
    near(left+right,82*9.81)
    for(const {normal} of trial.contacts.flat())assert.ok(normal>=0)
    return {...trial,left,right,body}
  }
  const a=solve(0,0),b=solve(25,0),c=solve(0,24)
  near(a.left,a.right)
  near(b.cop[2]-a.cop[2],12*.25/82,.00001)
  assert.ok(c.left>a.left&&c.right<a.right)
  assert.ok(Math.hypot(...c.residual.moment)<.003)
  const single=solve(0,-24,[1,0])
  near(single.right,0)
  assert.equal(single.contacts[1].length,0)
  assert.ok(Math.hypot(...single.residual.moment)>1)
  match(single.transfer.pelvis.force,single.residual.force)
  const flight=groundSupport(a.body,feet(),[0,0],.5)
  assert.equal(flight.cop,undefined)
  match(flight.applied.force,[0,0,0])
  match(flight.transfer.pelvis.force,a.body.force)
})

test('limiting yaw and shear respects every friction cone and reports the unserved demand',()=>{
  const body=bodyMomentum(rig().sample(),0,{})
  body.force=[580,520,720]
  body.moment=[23,36,-16]
  const sample=groundSupport(body,feet(),[1,1],.3)
  near(sample.applied.force[1],520)
  for(const {force:[x,y,z]} of sample.contacts.flat())assert.ok(Math.hypot(x,z)<=.3*y+1e-8)
  assert.ok(Math.hypot(...sample.residual.force)>600)
})

test('ankle work splits the observed rotation between active, passive, residual and numerical terms',()=>{
  const units=ankleUnits(.4)
  const step=(time,angle,last)=>ankleWork(units,{time,angle,knee:.4,moment:470},last)
  const start=step(0,0),up=step(.02,.05,start)
  const close=t=>near(t.demand,t.active+t.passive+t.assist+t.defect)
  for(const item of [start,up]){
    close(item.terms)
    close(item.work)
  }
  assert.ok(up.work.active>0&&up.work.assist>0)
  near(up.work.demand,470*.05)
  const hold=step(.03,.05,up)
  assert.deepEqual(hold.work,up.work)
  const down=step(.05,0,hold)
  near(down.work.demand,0)
  const seek=step(1,.13,down)
  for(const value of Object.values(seek.work))near(value,0)
})

test('only a non-ballistic alternating run uses the landing prior; integrate it over actual ticks',()=>{
  for(const fps of [30,60,120]){
    const step=(previous,contact,required=750)=>normalSupport(
      {mass:75,speed:[0,0,1.7],force:[0,required,0],dt:previous?1/fps:0},contact,10,previous)
    for(const ballistic of [false,true]){
      let p=step(null,[1,0])
      for(let cycle=0;cycle<7;cycle++){
        const w=cycle%2?[0,1]:[1,0]
        let impulse=0
        for(let i=0;i<fps*.3;i++){
          p=step(p,w)
          impulse+=p.normal/fps
          if(ballistic||cycle<2)assert.equal(p.pace.load,undefined)
        }
        if(cycle>3&&!ballistic){
          assert.ok(p.pace.alternating)
          near(impulse,750*.4,1e-6)
        }
        for(let i=0;i<fps*.1;i++){
          p=step(p,[0,0],ballistic?0:750)
          near(p.normal,0)
        }
      }
      const restart=step(null,[0,1])
      near(restart.normal,750)
      assert.equal(restart.pace,undefined)
      assert.equal(step(p,[1,1]).pace,undefined)
    }
  }
})

test('vertical impulses close with irregular timesteps, loss of stance and a long flight',()=>{
  let previous,total=0,ground=0
  for(let i=0;i<160;i++){
    const dt=!i?0:[.012,.021,.015,.009][i%4]
    const contact=i<15?[.4,0]:i<50?[0,0]:[0,1]
    const force=i<60?750:650
    const s=normalSupport({mass:75,speed:[0,0,0],force:[0,force,0],dt},contact,10,previous)
    total+=dt*force
    ground+=dt*s.normal
    near(ground+75*s.deficit+s.discarded,total,1e-6)
    if(i===46){
      near(s.deficit,0)
      assert.ok(s.discarded>0)
    }
    previous=s
  }
})

test('a staggered landing accepts a reachable pressure centre rather than alternating feet',()=>{
  const soles=feet()
  for(const cell of soles[0].patches)cell.z+=.16
  soles[1].floor=.006
  for(const cell of soles[1].patches){cell.z-=.16;cell.y=soles[1].floor}
  const reflected=structuredClone(soles).reverse()
  for(const sole of reflected)for(const p of sole.patches)p.x=-p.x
  const body=bodyMomentum(rig().sample(),0,{})
  // Prescribe a feasible compression and reconstruct its force and
  // moment directly. The inverse must recover both despite the height step.
  for(const slope of [-.031,-.03,-.029]){
    let force=0,x=0,z=0
    const expected=[[],[]]
    for(const [side,{patches}] of soles.entries())for(const p of patches){
      const mm=1000*Math.max(0,.008+slope*(p.z-.075)-p.y)
      const f=2.35*p.k*mm**1.5*(1+(mm/(p.id<4?9:p.id<7?6:5))**4)
      expected[side].push(f)
      force+=f;x+=p.x*f;z+=p.z*f
    }
    body.force=[0,force,0]
    body.moment=[body.centre[2]*force-z,0,x-body.centre[0]*force]
    const {cop,contacts,applied,residual}=groundSupport(body,soles,[1,1],.6)
    near(applied.force[1],force)
    near(cop[0],x/force,.000002);near(cop[2],z/force,.000002)
    assert.ok(Math.hypot(...residual.moment)<.000002*force)
    body.moment[2]=-x-body.centre[0]*force
    const swapped=groundSupport(body,reflected,[1,1],.6).contacts.reverse()
    for(const [side,pads] of contacts.entries()){
      assert.ok(pads.some(p=>p.normal>0))
      for(const [i,p] of pads.entries()){
        assert.ok(p.normal>=0)
        near(p.normal,expected[side][i],force*1e-5)
        near(swapped[side][i].normal,expected[side][i],force*1e-5)
      }
    }
  }
})

test('an unreachable forward target uses the available tilt on both feet',()=>{
  const body=bodyMomentum(rig().sample(),0,{})
  body.force=[0,700,0]
  body.moment=[-700,0,0]
  for(const pads of groundSupport(body,feet(),[1,1],.6).contacts){
    near(pads.reduce((s,p)=>s+p.normal,0),350,.007)
    // Both forefoot rows carry load. At the slope limit their 50 mm
    // spacing gives 2.75 mm of differential compression.
    assert.ok(pads[4].normal>0)
    near(pads[6].sink-pads[4].sink,.055*.05)
  }
})

test('a single toe carries only the available wrench; a missing patch carries nothing',()=>{
  const body=bodyMomentum(rig().sample(),0,{}),soles=feet()
  const toe={x:.09,y:0,z:.2,id:11,k:.055}
  soles[0].patches=[toe]
  for(const load of [1e-7,150,3200]){
    body.force=[0,load,0]
    const s=groundSupport(body,soles,[1,0],.6)
    near(s.applied.force[1],load,load*1e-8)
    match(s.cop,[toe.x,0,toe.z])
    assert.ok(s.residual.moment.every(Number.isFinite))
  }
  toe.k=0
  const free=groundSupport(body,soles,[1,0],.6)
  assert.equal(free.cop,undefined)
  match(free.residual.force,body.force)
})

test('a remote target cannot leave rejected trial forces on the pads',()=>{
  const soles=feet(),body=bodyMomentum(rig().sample(),0,{})
  soles[1].floor=.006
  for(const p of soles[1].patches)p.y+=soles[1].floor
  for(const load of [1e-7,1e-3,1,700])for(const contact of [[1,1e-6],[1e-6,1]]){
    body.force=[0,load,0]
    body.moment=[-load,0,2*load]
    const {contacts,cop,applied,residual}=groundSupport(body,soles,contact,.6)
    const pads=contacts.flat()
    assert.ok(pads.every(p=>p.normal>=0&&Number.isFinite(p.sink)))
    near(applied.force[1],load,load*1e-8)
    for(const k of [0,2])near(cop[k],pads.reduce((s,p)=>s+p.normal*p.p[k],0)/load)
    assert.ok(residual.moment[2]>load)
  }
})
