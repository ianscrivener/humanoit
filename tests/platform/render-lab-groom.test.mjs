import test from 'node:test'
import assert from 'node:assert/strict'
import {fitRig,linearY,trainRig} from '../../scripts/fit/render-lab/fit.mjs'
import {skinOnly,checkGroom} from '../../scripts/fit/render-lab/groom-check.mjs'
import {probes} from '../../scripts/fit/render-lab/response.mjs'

const origin={lightAngle:0,keyElevation:40,keyPower:100,ambientPower:100,fillPower:100,edgePower:100,
  keyShadow:76,scatter:.78,roughness:.5,shadowDiffusion:.42,specular:.52,exposure:0}
const color=(byte,n=160)=>Uint8ClampedArray.from({length:4*n},(_,j)=>j%4===3?255:byte)
const target=Math.log2(linearY(color(150),0))
const sets=[0,1].map(()=>Array.from({length:18},(_,i)=>({
  name:i%2?'temple':'cheek',hold:i>=12,ids:Array.from({length:8},(_,j)=>i*8+j),target,contrast:0
})))
const angles=sets.map(()=>Array.from({length:4},(_,i)=>({
  name:'bridge',hold:true,up:[144+i],down:[148+i],target:0
})))
const alignment=[{accepted:true},{accepted:true}]

test('skin-only light estimation isolates groom tint, probes and single-view trials',()=>{
  const simulate=tint=>{
    const calls=[]
    const draw=(rig,size,options={})=>{
      calls.push({size,...options})
      return sets.map((_,k)=>{
        if(options.only!==undefined&&k!==options.only)return null
        const angle=rig.views?.[k]?.lightAngle??rig.lightAngle
        const lit=color(150+(angle-40)*.5)
        if(!options.withoutGroom)for(let i=1;i<=17;i+=2)lit.fill(tint,32*i,32*i+32)
        return lit
      })
    }
    const skin=skinOnly(draw)
    const result=fitRig(origin,skin,sets)
    const size={width:16,height:10}
    probes(skin,result.settings,size)
    assert.equal(skin(result.settings,size,{only:1,withoutGroom:false})[0],null)
    assert.ok(calls.every(p=>p.withoutGroom))
    assert.ok(calls.some(p=>p.size===size&&p.channel===7))
    assert.ok(calls.some(p=>p.size===size&&p.channel===6))
    const bare=skin(result.settings),render=draw(result.settings)
    return {result,guard:checkGroom({bare,render,sets,angles,alignment})}
  }
  const clean=simulate(150),groom=simulate(40)
  assert.equal(clean.result.settings.lightAngle,40)
  assert.deepEqual(groom.result,clean.result)
  assert.equal(clean.guard.accepted,true)
  assert.equal(groom.guard.accepted,false)
  assert.equal(groom.guard.regions[0].cheek.changed,0)
  assert.equal(groom.guard.regions[1].temple.heldAffected,3)
  assert.equal(groom.guard.regions[1].temple.hair,72)
  assert.equal(groom.guard.validation.views[1].patches,6)
})

test('frozen replay keeps every held patch and can veto isolated angular changes or a poor registration',()=>{
  const bare=[color(150),color(150)],render=bare.map(p=>p.slice())
  const replay=(marks=alignment)=>checkGroom({bare,render,sets,angles,alignment:marks})
  assert.equal(replay().accepted,true)
  assert.equal(replay([alignment[0],{accepted:false}]).accepted,false)
  // A few sub-threshold changes still count in the report.
  render[1][14*32]=148
  const small=replay()
  assert.equal(small.regions[1].cheek.changed,1)
  assert.equal(small.regions[1].cheek.hair,0)
  assert.ok(small.accepted)
  render[0].fill(112,144*4,148*4)
  const disturbed=replay()
  assert.equal(disturbed.evidence.accepted,true)
  assert.equal(disturbed.stable,false)
  assert.equal(disturbed.accepted,false)
  assert.equal(disturbed.angular[0].pairs,4)
  assert.equal(disturbed.angular[1].score,0)
  assert.equal(checkGroom({bare,render,sets:[[],[]],angles:[[],[]],alignment}).accepted,false)
})

test('the training estimate tempers over-represented regions without reading reserved targets',()=>{
  const anchors=(n,name,bias)=>Array.from({length:n},()=>({name,ids:[0],contrast:0,hold:false,target:target+bias}))
  const rows=[...anchors(16,'temple',0),...anchors(4,'bridge',.09),
    {name:'bridge',hold:true,get ids(){throw Error('withheld patch reached training')}}]
  const result=trainRig(origin,()=>[color(150)],[rows],{supported:false})
  // Relative region influence sqrt(16) to sqrt(4) is 2:1.
  assert.ok(Math.abs(result.best.fit.views[0].biasEV-.03)<1e-6)
  assert.equal(result.probes,1)
  const unsupported=trainRig(origin,()=>[color(150)],[[...anchors(16,'temple',0),...anchors(1,'tip',.09)]],{supported:false})
  assert.ok(unsupported.best.fit.views[0].biasEV<.011)
})

test('another coarse angle can recover the right fill while duplicate training probes are cached',()=>{
  const seen=new Set()
  const draw=rig=>{
    const key=JSON.stringify(rig)
    assert.equal(seen.has(key),false)
    seen.add(key)
    // Directly overhead lighting has the lower initial residual. The
    // neighbouring direction explains the scene once fill is reduced.
    const direct=rig.lightAngle===25&&rig.keyElevation===16
    const adjacent=rig.lightAngle===45&&rig.keyElevation===16
    const recovered=adjacent&&rig.keyPower===145&&rig.ambientPower===42
    return [color(recovered?150:direct?131:adjacent?123:88)]
  }
  const result=trainRig(origin,draw,[sets[0]],{profile:true})
  assert.equal(result.best.settings.lightAngle,45)
  assert.equal(result.best.settings.keyPower,145)
  assert.equal(result.best.settings.ambientPower,42)
  assert.equal(result.best.settings.scatter,origin.scatter)
  assert.equal(result.probes,seen.size)
})
