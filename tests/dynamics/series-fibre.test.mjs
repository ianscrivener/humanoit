import test from 'node:test'
import assert from 'node:assert/strict'
import {ankleUnits,anklePath,solveAnkle} from '../../src/dynamics/ankle-mechanics.js'

const near=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b)
const rad=Math.PI/180,units=ankleUnits(.4)

function check(s){
  s.fibres.forEach((f,i)=>{
    const u=units[i],p=anklePath(u,s.angle,s.knee)
    assert.ok(f.fibre>u.width&&f.slack>=0&&f.extension>=0)
    near(Math.sqrt(f.fibre*f.fibre-u.width*u.width)+f.extension-f.slack,p.projection)
    assert.equal(f.extension*f.slack,0)
    assert.ok(f.error<.0001)
    near(f.active+f.passive,f.force,.0001)
    if(f.slack)assert.equal(f.force+f.energy+f.kneeMoment,0)
  })
  near(s.moment,s.torque+s.residual)
}

test('heel sit releases both heads and soleus without a fictitious plantar effort',()=>{
  for(const moment of [-10,0,20])for(const flex of [89,115,145,155]){
    const s=solveAnkle(units,{angle:59*rad,knee:flex*rad,moment})
    check(s)
    for(const f of s.fibres.slice(0,3)){
      assert.ok(f.slack>0&&f.ratio>.4)
      assert.equal(f.activation,0)
    }
    assert.equal(s.achilles,0)
    assert.ok(Math.abs(s.residual)>1)
  }
  // Voluntary effort can shorten a slack belly but cannot pull on air.
  const pose={angle:1.02,knee:2.6}
  const a=solveAnkle(units,{...pose,command:0}),b=solveAnkle(units,{...pose,command:.7})
  check(b)
  assert.ok(b.fibres[0].fibre<a.fibres[0].fibre)
  assert.equal(b.achilles,0)
  assert.throws(()=>solveAnkle(units,{...pose,moment:NaN}),RangeError)
})

test('shortening speed is bounded through release, length closes and time gaps reset history',()=>{
  for(const command of [0,.31,1]){
    let last=solveAnkle(units,{angle:-.32,knee:.16,time:0,command})
    for(let i=1;i<=33;i++){
      const t=Math.min(1,i/4,(33-i)/6)
      const s=solveAnkle(units,{angle:-.32+1.4*t,knee:.16+2.55*t,command,time:i/60},last)
      check(s)
      s.fibres.forEach((f,j)=>{
        const before=last.fibres[j]
        near(f.velocity,(f.fibre-before.fibre)*60)
        if(before.ratio<=1)assert.ok(f.velocity>=-10*units[j].l0-1e-8)
      })
      last=s
    }
    const seek={angle:.5,knee:2.55,command,time:2}
    assert.deepEqual(solveAnkle(units,seek,last),solveAnkle(units,seek))
  }
})

test('both moment arms are path derivatives; no reversal in extreme flexion',()=>{
  const h=1e-6
  for(const u of units)for(const a of [-.7,0,.32,1.12])for(const k of [.1,100*rad,2.74,2.9]){
    const p=anklePath(u,a,k),x=(a,k)=>anklePath(u,a,k).projection
    near(p.arm,(x(a-h,k)-x(a+h,k))/(2*h))
    near(p.kneeArm,(x(a,k-h)-x(a,k+h))/(2*h))
    assert.ok(p.kneeArm>=0)
  }
})

test('a released head is not recruited for a reachable torque on the others',()=>{
  const s=solveAnkle(units,{angle:.3,knee:2,moment:120})
  check(s)
  near(s.torque,120,.0001)
  assert.equal(s.fibres[0].activation,0)
  assert.ok(s.fibres[0].slack>0&&s.fibres[2].force>0)
})

test('the visible belly releases smoothly without taking capacity from the inverse',()=>{
  for(const moment of [45,120,1000]){
    let last
    for(let i=0;i<=1400;i++){
      const u=i/1400,pose={angle:.45+.65*u,knee:(20+140*u)*rad}
      const s=solveAnkle(units,{...pose,moment})
      const max=solveAnkle(units,{...pose,command:1})
      near(s.torque,Math.min(moment,max.torque),.0001)
      const cues=s.fibres.map(f=>f.belly??f)
      if(last)cues.forEach((f,k)=>{
        near(f.activation,last[k].activation,.12)
        near(f.ratio,last[k].ratio,.03)
      })
      last=cues
    }
  }
})

test('a released head takes up slack across ticks without a false first-frame contraction',()=>{
  let first
  for(const hz of [30,60,120]){
    let last,takeUp
    for(let i=0;i<=hz*1.4;i++){
      const time=i/hz,angle=59*rad-.35*time
      const s=solveAnkle(units,{angle,knee:145*rad,moment:90,time},last)
      const soleus=s.fibres[2]
      if(soleus.activation&&takeUp==null){
        takeUp=time
        assert.equal(soleus.force,0)
        assert.equal(soleus.belly.activation,0)
      }
      last=s
    }
    assert.ok(last.fibres[2].force>0)
    first??=takeUp
    near(takeUp,first,1/30)
  }
})

test('taking up slack against a small load does not overshoot into a large antagonist pulse',()=>{
  for(const hz of [30,60,120,240]){
    let last
    for(let i=0;i<=2*hz;i++){
      const time=i/hz,angle=59*rad-.35*time
      const s=solveAnkle(units,{angle,knee:145*rad,moment:1,time},last)
      // Early in the ramp passive dorsiflexion alone exceeds 10 Nm.
      // Do not mask it by asserting absolute torque tracking in slack.
      assert.ok(s.torque<=1.0001)
      assert.ok(s.fibres[3].activation<.1)
      last=s
    }
    near(last.torque,1,.0001)
  }
})
