import test from 'node:test'
import assert from 'node:assert/strict'
import {createFootContact,bindSole} from '../../src/extremities/foot-contact.js'
import {soleMap} from '../../src/epic/soles.js'
import {createPadContact} from '../../src/dynamics/pad-contact.js'
import {heelSink,motionPadInputs} from '../../src/dynamics/plantar.js'

// Synthetic welded heel with five independently supported rays. Distances
// in metres, descending from the wall at positive Y to the plantar centre.
function fixture(){
  const anchor=[],offsets=[],jointIds=[]
  const jointNames=['foot_l',...['big','index','middle','ring','little'].map(id=>id+'toe_02_l')]
  function node(x,y,z,joint){
    offsets.push(jointIds.length)
    jointIds.push(joint)
    anchor.push(x,y,z)
    return anchor.length-3
  }
  function pad(x,z,id,w,h){
    return [node(x,0,z,id),node(x-w,h,z,id),node(x+w,h,z,id)]
  }
  const heel=pad(.15,-.025,0,.030,.014),ball=[],tips=[]
  for(let i=0;i<5;i++){
    ball.push(pad(.11+i*.02,.118,0,.008,.008))
    tips.push(pad(.11+i*.02,.170,i+1,.006,.005))
  }
  const instep=node(.11,.056,.06,0),wall=node(.11,.014,.05,0)
  const other=node(-.15,0,-.025,0)
  const data={anchor:new Float32Array(anchor),offsets,jointIds,jointNames}
  data.soles=soleMap(data)
  const contact=createFootContact(data)
  function solve(settings,params={},lift=[]){
    const p=data.anchor.slice()
    for(const k of lift)p[k+1]+=.025
    contact.apply(p,{digits:{left:settings},left:.50,right:0,...params})
    return {p,pressure:contact.pressure.slice()}
  }
  return {heel,ball,tips,instep,wall,other,data,solve}
}

test('motion keys include active physical controls and retain authored toe locks',()=>{
  const pose={left:{indextoeIp:0},right:{relax:{enabled:true}}}
  assert.equal(motionPadInputs({left:{heelSoftness:75}}),undefined)
  assert.equal(motionPadInputs({left:{padResponse:0}},pose),pose)
  const copy=motionPadInputs({heelSoftness:45,left:{padResponse:60,tipSoftness:0,nailHue:45}},pose)
  assert.equal(copy.left.heelSoftness,45)
  assert.equal(copy.left.indextoeIp,0)
  assert.equal(copy.left.tipSoftness,0)
  assert.equal(copy.left.ballSoftness,100)
  assert.equal(copy.left.nailHue,undefined)
  assert.deepEqual(copy.right,pose.right)
  assert.equal(pose.left.padResponse,undefined)
})

test('only ground support drives heel sink, bounded at high compliance',()=>{
  const side={padResponse:100}
  assert.equal(heelSink({},.5),0)
  assert.equal(heelSink(side,.5,.008),0)
  assert.equal(heelSink(side,0,0,1),0)
  assert.equal(heelSink({...side,heelSoftness:0},1),0)
  assert.ok(heelSink(side,.35)<heelSink(side,.8))
  assert.ok(heelSink({...side,padRecovery:190},.25,0,1)<heelSink({...side,padRecovery:5},.25,0,1))
  assert.equal(heelSink({...side,heelSoftness:200},1),.0058)
})

test('11 independent chamber signals, raised pads release, pressure and wall deformation agree',()=>{
  const {heel,ball,tips,data,other}=fixture()
  const sole=bindSole(data,'left')
  const field=createPadContact(sole.surface)
  const p=data.anchor.slice(),pressure=new Float32Array(p.length/3)
  for(const k of [...ball[2],...tips[3]])p[k+1]+=.015
  const before=p.slice()
  const chambers=field(sole.sample(data,p,pressure),{padResponse:100},{share:.5})
  assert.equal(chambers.length,11)
  for(const [i,c] of chambers.entries()){
    assert.equal(c.travel>0,i!==3&&i!==9)
    assert.equal(c.pressure>0,i!==3&&i!==9)
  }
  assert.equal(pressure[heel[0]/3],1)
  assert.equal(pressure[ball[2][0]/3],0)
  assert.equal(pressure[tips[3][0]/3],0)
  assert.ok(p[heel[1]+1]<before[heel[1]+1])
  assert.ok(p[heel[1]]<before[heel[1]]&&p[heel[2]]>before[heel[2]])
  assert.equal(p[heel[0]+1],0)
  assert.equal(p[other],before[other])
  assert.ok(p.every((v,i)=>Number.isFinite(v)&&(i%3!==1||v>=0)))
})

test('disable restores original contacts, and settings affect only their intended bands',()=>{
  const {heel,tips,solve,data}=fixture()
  assert.deepEqual(solve(),solve({padResponse:0,heelSoftness:0,padRecovery:0}))
  const active={padResponse:100}
  const base=solve(active)
  const firm=solve({...active,heelSoftness:0})
  assert.equal(firm.p[heel[1]+1],data.anchor[heel[1]+1])
  assert.equal(firm.p[tips[0][1]+1],base.p[tips[0][1]+1])
  assert.ok(firm.p[tips[0][1]+1]<data.anchor[tips[0][1]+1])
  const lifted=solve(active,{},heel)
  assert.equal(lifted.p[heel[1]],data.anchor[heel[1]])
  assert.equal(lifted.pressure[heel[0]/3],0)
  assert.deepEqual(solve(active,{left:0}).p,data.anchor)
  assert.equal(solve({...active,padSpread:0}).p[heel[1]],data.anchor[heel[1]])
  assert.ok(solve({...active,soleFriction:0}).p[heel[1]]<solve({...active,soleFriction:200}).p[heel[1]])
  assert.deepEqual(base,solve(active))
})

test('a lifted toe recovers its thickness while its neighbour still bears the IK drop',()=>{
  const {data,tips}=fixture()
  const sole=bindSole(data,'left')
  const field=createPadContact(sole.surface)
  const pressure=new Float32Array(data.anchor.length/3),whole=.004
  const big=tips[0][0],second=tips[1][0]
  let previous=0
  for(let i=0;i<=24;i++){
    const p=data.anchor.slice(),rise=i*.0005
    for(const k of data.soles.left.indices)p[k+1]-=whole
    for(const k of tips[0])p[k+1]+=rise
    pressure.fill(0)
    field(sole.sample(data,p,pressure),{padResponse:100},{share:.5,whole})
    assert.ok(p[big+1]>=previous)
    assert.equal(p[second+1],0)
    assert.equal(pressure[second/3],1)
    if(i===24){
      assert.ok(Math.abs(p[big+1]-(rise-whole))<1e-7)
      assert.equal(pressure[big/3],0)
    }
    previous=p[big+1]
  }
})

test('forefoot support releases the raised heel without changing a planted or airborne foot',()=>{
  const {heel,data,ball,tips}=fixture()
  const sole=bindSole(data,'left')
  const field=createPadContact(sole.surface),points=data.soles.left.indices
  function step(gap,share=1,toeGap){
    const p=data.anchor.slice(),pressure=new Float32Array(p.length/3)
    const whole=.004
    for(const k of points)p[k+1]-=whole
    for(const k of heel)p[k+1]+=gap
    if(toeGap!==undefined){
      for(const k of [...ball.flat(),...tips.slice(1).flat()])p[k+1]+=.030
      for(const k of tips[0])p[k+1]+=toeGap
    }
    const before=p[heel[0]+1]
    const chambers=field(sole.sample(data,p,pressure),{padResponse:100},{share,whole,previous:1})
    return {chambers,y:p[heel[0]+1],before,pressure}
  }
  const plant=step(0),released=step(.015),clear=step(.015,1,.030)
  assert.equal(plant.y,0)
  assert.ok(plant.pressure[heel[0]/3]>0)
  assert.equal(released.chambers[0].travel,0)
  assert.equal(released.pressure[heel[0]/3],0)
  assert.ok(released.y>released.before&&released.y<clear.y-.001)
  assert.ok(released.y>.003)
  assert.ok(released.pressure[tips[0][0]/3]>0)
  assert.ok(clear.pressure.every(x=>x===0))
  // A released load retains some prior strain but supplies no support.
  const flight=step(.015,0)
  assert.equal(flight.y,clear.y)
  assert.ok(flight.pressure.every(x=>x===0))
  let last=plant.y
  for(let k=1;k<=220;k++){
    const {y}=step(k*.0001)
    assert.ok(y>=last-1e-8&&y-last<.0004)
    last=y
  }
  // Unload the last supporting toe in 0.1 mm steps without a snap.
  last=step(.015,1,0).y
  assert.ok(last<clear.y-.001)
  for(let k=1;k<=55;k++){
    const {y}=step(.015,1,k*.0001)
    assert.ok(y>=last-1e-8&&y-last<.00025)
    last=y
  }
  assert.equal(last,clear.y)
})

test('an IK-compressed heel remains seated and is never lowered twice',()=>{
  const {heel,data}=fixture(),side={padResponse:100}
  const drop=heelSink(side,.5)
  const p=data.anchor.slice()
  for(const k of heel)p[k+1]-=drop
  const wall=p[heel[1]+1]
  createFootContact(data).apply(p,{left:.5,right:0,digits:{left:side},compression:{left:drop}})
  assert.equal(p[heel[0]+1],0)
  assert.equal(p[heel[1]+1],wall)
})

test('equal standing support fades from zero without injecting a classic gesture',()=>{
  const {heel,solve,data}=fixture()
  const mild=solve({padResponse:1},{manual:{left:{}}})
  const full=solve({padResponse:100},{manual:{left:{}}})
  const k=heel[1]+1
  assert.ok(Math.abs((data.anchor[k]-mild.p[k])/(data.anchor[k]-full.p[k])-.01)<1e-5)
  assert.ok(mild.pressure[heel[0]/3]<.011)
})

test('a change of supporting leg recovers the contour independently of its present pressure',()=>{
  const {heel,solve}=fixture()
  const options={left:.25,previousLoad:{left:.85}}
  const slow=solve({padResponse:100,padRecovery:0},options)
  const fast=solve({padResponse:100,padRecovery:200},options)
  assert.ok(slow.p[heel[1]+1]<fast.p[heel[1]+1])
  assert.equal(slow.pressure[heel[0]/3],fast.pressure[heel[0]/3])
  assert.deepEqual(solve({padResponse:100,padRecovery:0},options),slow)
})

test('arch deflection follows the posed foot, independent of the IK drop',()=>{
  const {data,instep}=fixture()
  const sole=bindSole(data,'left')
  const field=createPadContact(sole.surface)
  const sag=whole=>{
    const p=data.anchor.slice(),pressure=new Float32Array(p.length/3)
    for(const k of data.soles.left.indices)p[k+1]-=whole
    const y=p[instep+1]
    field(sole.sample(data,p,pressure),{padResponse:100},{share:.5,whole})
    return y-p[instep+1]
  }
  assert.ok(sag(0)>0)
  assert.ok(Math.abs(sag(.004)-sag(0))<1e-7)
})

test('heel rise draws the arch over planted toes even with firm toe pads',()=>{
  const {data,heel,instep,tips,solve}=fixture(),contact=createFootContact(data)
  const y=instep+1,rest=data.anchor[y]
  const height=(mm,tipSoftness=100)=>{
    const p=data.anchor.slice()
    for(const k of heel)p[k+1]+=mm*.001
    contact.apply(p,{left:.5,right:0,digits:{left:{padResponse:100,tipSoftness}}})
    return p[y]
  }
  let last=height(0)
  assert.ok(last<rest)
  for(let mm=.5;mm<=40;mm+=.5){
    const next=height(mm)
    assert.ok(next>=last&&next-last<.0005)
    last=next
  }
  assert.ok(last>rest)
  assert.equal(height(25,0),height(25))
  assert.equal(solve({padResponse:100},{},[...heel,...tips.flat()]).p[y],rest)
})

test('zero support retains only the recovering shape, not pressure or airborne deflection',()=>{
  const {data,instep,heel}=fixture(),contact=createFootContact(data)
  const sample=(left,lift=0)=>{
    const p=data.anchor.slice()
    for(let y=1;y<p.length;y+=3)p[y]+=lift
    if(lift)for(const k of heel)p[k+1]+=.025
    const rest=p[instep+1]
    contact.apply(p,{left,right:0,previousLoad:{left:.5},digits:{left:{padResponse:100}}})
    if(!left)assert.ok(contact.pressure.every(x=>x===0))
    return p[instep+1]-rest
  }
  const recovered=sample(0)
  assert.ok(recovered<0)
  assert.ok(Math.abs(sample(1e-8)-recovered)<1e-7)
  assert.equal(sample(0,.02),0)
  assert.equal(sample(.5,.02),0)
})

test('an unloaded forefoot cannot steer a spreading heel toward the world origin',()=>{
  const {wall,data,solve,ball,tips}=fixture()
  const raised=[...ball.flat(),...tips.flat()]
  const base=solve({padResponse:100},{},raised)
  const p=data.anchor.slice()
  for(const k of raised)p[k+1]+=.025
  for(let k=0;k<p.length;k+=3)p[k]+=1
  createFootContact(data).apply(p,{left:.5,right:0,digits:{left:{padResponse:100}}})
  assert.ok(Math.abs(p[wall]-1-base.p[wall])<1e-6)
  assert.ok(Math.abs(p[wall+2]-base.p[wall+2])<1e-6)
})
