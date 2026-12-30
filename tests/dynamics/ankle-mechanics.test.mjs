import test from 'node:test'
import assert from 'node:assert/strict'
import {segments,legBalance,ankleUnits,solveAnkle,pedalStep} from '../../src/dynamics/ankle-mechanics.js'
import {tissueMesh} from '../../src/dynamics/tissue-mesh.js'

const near=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b)

test('a rotated active contraction is stress free, while equal-volume shear costs energy',()=>{
  const nodes=[[.04,0,0],[0,.02,0],[.001,.001,.045],[.003,0,.007]].map(position=>({position}))
  const mesh=tissueMesh(nodes,[{ids:[0,1,2,3]}])
  function patch(h,shear){
    const displacement=Float64Array.from(nodes.flatMap(({position:[x,y,z]})=>
      [.06-h*y-x,(x+shear*z)/Math.sqrt(h)-y,z/Math.sqrt(h)-z]))
    return mesh.solve({strain:nodes.map(()=>1-h),activation:nodes.map(()=>.5),iterations:0,
      acceleration:[0,0,0],stiffness:1,dt:0,previous:{displacement,velocity:new Float64Array(12)}})
  }
  for(const h of [1,.8]){
    const a=patch(h,0),b=patch(h,.2)
    near(a.minJ,1);near(a.residual,0);near(a.energy,0)
    near(b.minJ,1);assert.ok(b.residual>0&&b.energy>0)
  }
})

test('shared tissue edges accumulate mixed layers and forget the preceding contraction',()=>{
  const nodes=[[0,0,0],[.03,0,0],[0,.04,0],[0,0,.02],[0,0,-.03],[0,-.04,0]]
    .map((position,i)=>({position,ring:0,skin:i===0,fascia:i===1}))
  const cells=[{ids:[0,1,2,3],braced:true},{ids:[0,1,2,4],cover:true},{ids:[0,1,5,4],glide:true}]
  const mesh=tissueMesh(nodes,cells),p=mesh.rest.slice()
  p[5]+=.004;p[7]-=.003
  function sample(m,strength){
    const g=new Float64Array(p.length),d=new Float64Array(p.length)
    m.prepare(nodes.map((_,i)=>strength*.04*i),nodes.map((_,i)=>strength/(i+1)),1.2,d)
    return [m.internal(p,g),...g,...d]
  }
  // Rest orientations differ. Assembling together must be equivalent
  // to summing the individual cell energies, forces and diagonal.
  const parts=cells.map(c=>sample(tissueMesh(nodes,[c]),1))
  const active=sample(mesh,1)
  active.forEach((x,i)=>near(x,parts.reduce((s,v)=>s+v[i],0),1e-9))
  assert.notDeepEqual(sample(mesh,0),active)
  assert.deepEqual(sample(mesh,1),active)
  const energy=()=>mesh.internal(p,new Float64Array(p.length))
  for(let i=0;i<p.length;i++){
    const x=p[i],h=1e-7
    p[i]=x+h;const plus=energy()
    p[i]=x-h;const minus=energy()
    p[i]=x
    near((plus-minus)/(2*h),active[1+i])
  }
  p[11]=-.01
  assert.equal(energy(),Infinity)
})

test('inverse dynamics includes the load arm, gravity and COM acceleration, without differentiating a seek',()=>{
  const links=segments(70,.14,.4)
  const load={p:[.11,0],x:13,y:320}
  const state=(t,prior)=>legBalance(links,{
    time:t,ankle:[0,.08+t*t],knee:[0,.48+t*t],ball:[.14,.08+t*t],contacts:[load]
  },prior)
  const f=state(0)
  near(f.ankleLoad.moment,.11*320+.08*13-.07*links.foot.mass*9.81)
  near(f.kneeLoad.moment-f.ankleLoad.moment,.4*13)
  const moving=state(.04,state(.02,f))
  near(moving.ankleLoad.y,links.foot.mass*11.81-320)
  near(state(3,moving).ankleLoad.y,f.ankleLoad.y)
})

test('turning the foot does not turn a constant world velocity into an acceleration',()=>{
  const links=segments(70,.14,.4)
  function turn(speed){
    let state
    for(const t of [0,.02,.04]){
      const c=Math.cos(5*t),s=Math.sin(5*t),x=2+speed*t
      state=legBalance(links,{time:t,forward:(x,z)=>c*x+s*z,
        ankle:[x,.08,0],knee:[x,.48,0],ball:[x+.14*c,.04,.14*s]},state)
    }
    return state
  }
  // Same pivot with and without a constant translation. The turning
  // forefoot still supplies its own centripetal acceleration.
  const fixed=turn(0),moving=turn(2)
  near(moving.proximal.x,0)
  assert.ok(Math.abs(moving.distal.x)>1)
  near(moving.distal.x,fixed.distal.x)
  near(moving.ankleLoad.moment,fixed.ankleLoad.moment)
})

test('series forces equilibrate the ankle; co-contraction can change tendon loads at the same net moment',()=>{
  const units=ankleUnits(.4)
  const at=brace=>solveAnkle(units,{moment:40,angle:.09,knee:.11,brace})
  const a=at(0),b=at(.55)
  near(a.torque,40,.01);near(b.torque,40,.01)
  assert.ok(b.achilles>a.achilles&&b.energy>a.energy)
  assert.ok(b.fibres.every(f=>f.error<.1&&f.extension>=0))
  const over=solveAnkle(units,{moment:1000,angle:0})
  assert.ok(over.residual>10&&over.input>.999)
  const knee=solveAnkle(units,{angle:.09,knee:1.3,command:a.input})
  near(knee.fibres[2].force,a.fibres[2].force)
  assert.ok(knee.fibres[0].force<a.fibres[0].force)
})

test('the same neural signal drives less rotation against a larger load and stops carry a separate reaction',()=>{
  const units=ankleUnits(.4)
  const pedal=load=>{
    let x={...solveAnkle(units,{angle:0,command:0,time:0}),omega:0}
    for(let j=0;j<60;j++){
      x=pedalStep(units,x,{command:.28,dt:1/120,load})
      assert.ok(x.angle>=0&&x.angle<=.45)
      near(x.net+x.stop,0,.03)
    }
    return x
  }
  const light=pedal(25),heavy=pedal(180)
  assert.ok(light.angle>heavy.angle&&heavy.stop>0)
})
