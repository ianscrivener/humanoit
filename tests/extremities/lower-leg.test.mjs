import {replayFit} from '../../src/app/calf-replay.js'
import {buildCage} from '../../src/dynamics/calf-cage.js'
import {projectCalf} from '../../src/dynamics/calf-projection.js'
import {calfSolid} from '../../src/dynamics/calf-solid.js'
import {tissueActivity} from '../../src/dynamics/tissue-activity.js'
import {calfVolume} from '../../src/dynamics/calf-volume.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferAttribute,BufferGeometry,Matrix4,Quaternion,Vector3,Vector4} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {applyLowerLeg,beforeLegIK,finishKnees,lowerLeg,lowerLegDrive,motionLegInputs,movingCalfMask,shapeCalves} from '../../src/extremities/lower-leg.js'
import {coverField,createLowerLegAnatomy} from '../../src/extremities/lower-leg-anatomy.js'
import {updateCalfRelief} from '../../src/extremities/calf-relief.js'
import {encodePreview} from '../../src/motion/preview-encode.js'
import {heelInsertion} from '../../src/extremities/leg-cover.js'
import {bindLegAtlas} from '../../src/extremities/leg-atlas.js'
import {calfLayers,enclosedVolume} from '../../src/extremities/calf-layers.js'
import {calfSurface} from '../../src/extremities/calf-surface.js'
import {achillesSurface} from '../../src/extremities/calf-achilles.js'
import {calfStep} from '../../src/extremities/lower-leg-motion.js'
import {calfMechanics} from '../../src/dynamics/calf-mechanics.js'

// Mirrored tapered tubes. No character, foot pack or pose assets.
function fixture(rows=54){
  const jointNames=[],joints=[],rotations=[],p=[],triangles=[]
  const count=24
  for(const sign of [1,-1]){
    for(const [name,y,z] of [['thigh',.87,0],['calf',.48,0],['foot',.08,0],['ball',.04,.14]]){
      jointNames.push(name+(sign>0?'_l':'_r'))
      joints.push(.09*sign,y,z);rotations.push(0,0,0,1)
    }
    for(let k=0;k<=rows;k++){
      const row=p.length/3
      const r=.035+.02*Math.exp(-(((k-35)/13)**2))
      for(let i=0;i<count;i++){
        const t=i*2*Math.PI/count
        p.push(sign*(.09+r*Math.cos(t)),k*.01,1.18*r*Math.sin(t))
        if(!k)continue
        const a=row+i,b=row+(i+1)%count
        const pair=[a-count,a,b-count,b-count,a,b]
        triangles.push(...(sign>0?pair:pair.reverse()))
      }
    }
  }
  const rest={positions:Float32Array.from(p),joints:Float32Array.from(joints),rotations:Float32Array.from(rotations)}
  const body={jointNames,anchor:rest.positions.slice(),triangles:Uint32Array.from(triangles)}
  const frame=structuredClone(rest)
  for(const i of [3,7]){
    frame.joints[3*i+1]=-.015
    frame.joints[3*i+2]=.105
    new Quaternion().setFromAxisAngle(new Vector3(1,0,0),.46).toArray(frame.rotations,4*(i-1))
  }
  return {body,rest,frame}
}

test('radial cover keeps the first cut in every quadrant, including the seam and the axes',()=>{
  // Slice two nested octagons at y = 0.5. The short diagonal faces
  // stay in one quadrant; the long faces straddle a cardinal ray.
  const ring=[[2,1],[1,2],[-1,2],[-2,1],[-2,-1],[-1,-2],[1,-2],[2,-1]]
  const anchor=[],triangles=[]
  for(const radius of [1/16,1/8])for(let i=0;i<ring.length;i++){
    const [x,z]=ring[i],[u,v]=ring[(i+1)%ring.length],j=anchor.length/3,r=radius/2
    anchor.push(.25+r*x,.5,r*z,.25+r*u,.5,r*v,.25,.507,0)
    triangles.push(j,j+1,j+2)
  }
  const row={section:[.25,0]}
  const solve=coverField({anchor,triangles},new Map([[50,row]]),0)
  solve(anchor,{ankle:new Vector3(),up:new Vector3(0,1,0),out:new Vector3(1,0,0),front:new Vector3(0,0,1),length:1})
  for(let i=0;i<48;i++){
    const angle=i*Math.PI/24,x=Math.abs(Math.cos(angle)),z=Math.abs(Math.sin(angle))
    const expected=1/16/Math.max(x,z,(x+z)/1.5)
    assert.ok(Math.abs(row.cover[i]-expected)<1e-8,'ray '+i)
  }
})

test('a force-driven probe loads both mirrored calves without crossing the skin or modifying a pose',()=>{
  const {body,rest}=fixture()
  const frame=structuredClone(rest),original=frame.positions.slice()
  const run=(side,force)=>{
    const lab=calfMechanics(body,rest,side)
    const state=lab.solve(frame,{probe:{force},iterations:200,vertical:330,cop:.08})
    const {contact,volume,minJ,interface:tip}=state.tissue
    assert.ok(Math.abs(contact.force-force)<.08)
    assert.ok(minJ>0&&Math.abs(volume-1)<.025)
    assert.ok(tip.remaining<.000003)
    const p=state.positions,t=new Vector3()
    for(const i of lab.leg.map)assert.ok(t.fromArray(p,3*i).distanceTo(state.tool)>.027-.000004)
    return contact.depth
  }
  const shallow=run('left',3),deep=run('left',11)
  assert.ok(deep>shallow&&Math.abs(deep-run('right',11))<.0001)
  const lab=calfMechanics(body,rest,'left')
  const {tissue}=lab.solve(frame,{probe:{depth:deep},iterations:200,vertical:330,cop:.08})
  assert.ok(Math.abs(tissue.contact.force-11)<.1&&tissue.residual<.1)
  assert.deepEqual(frame.positions,original)
})

test('muscle and padding change the bind independently without resizing the skeleton',()=>{
  const {body,rest,frame}=fixture()
  const original=rest.positions.slice()
  assert.equal(shapeCalves(body,rest,[null,null]),rest)
  const edit=(calfMass,calfFat)=>shapeCalves(body,rest,[{calfMass,calfFat},null])
  const built=edit(90,0),soft=edit(0,100),mixed=edit(90,100)
  assert.deepEqual(rest.positions,original)
  assert.deepEqual(mixed.calfCore,built.positions)
  const base=lowerLeg(body,rest,0),muscle=lowerLeg(body,built,0),padded=lowerLeg(body,soft,0)
  assert.deepEqual(base.section(.64),muscle.section(.64,true))
  assert.deepEqual(base.section(.64),padded.section(.64))
  assert.ok(muscle.section(.64)[3]>base.section(.64)[3])
  for(let j=0;j<original.length;j+=3)if(original[j]<0||original[j+1]<.11||original[j+1]>.47){
    for(let k=j;k<j+3;k++)assert.equal(mixed.positions[k],original[k])
  }
  const digits={left:{calfResponse:100}}
  const map=Int32Array.from({length:original.length/3},(_,i)=>i)
  const lift=leg=>leg.skinLift(frame,digits,map,new Float32Array(map.length)).peak
  assert.ok(lift(base)>lift(padded)&&lift(padded)>0)
  const bones=skin=>{
    const model=createLowerLegAnatomy(body,'left',skin)
    model.update(skin)
    return model.parts.filter(p=>p.kind==='bone').map(p=>p.positions)
  }
  const ref=bones(rest)
  for(const [i,bone] of bones(mixed).entries())
    assert.ok(bone.every((v,k)=>Math.abs(v-ref[i][k])<1e-6))
})

test('belly length and soleus height move only the selected insertion, not the heel or opposite leg',()=>{
  const {body,rest}=fixture()
  function measure(settings){
    const edit=shapeCalves(body,rest,[settings,null])
    const model=createLowerLegAnatomy(body,'left',edit)
    model.update(edit)
    assert.equal(edit.joints,rest.joints)
    assert.ok(rest.positions.every((v,i)=>rest.positions[i-i%3]>0||v===edit.positions[i]))
    const end=name=>{
      const {positions}=model.parts.find(p=>p.layer===name)
      let low=Infinity
      for(let i=1;i<positions.length;i+=3)low=Math.min(low,positions[i])
      return low
    }
    return ['medial','lateral','soleus','achilles'].map(end)
  }
  const neutral=measure({})
  const ids=['calfMedialLength','calfLateralLength','soleusHeight']
  for(const [i,id] of ids.entries()){
    const edited=measure({[id]:100})
    assert.ok(i===2?edited[i]>neutral[i]:edited[i]<neutral[i])
    for(let j=0;j<4;j++)if(j!==i)assert.equal(edited[j],neutral[j])
  }
})

test('the paired lower borders move with their own insertions and keep their volume in a held pose',()=>{
  const {body,rest}=fixture()
  function troughs(settings){
    const leg=lowerLeg(body,shapeCalves(body,rest,[settings,null]),0)
    const {drive}=leg.sample(rest,[1,1])
    leg.fibres.push(drive,0)
    const flux=leg.points.reduce((s,p)=>s+p.flux*p.lift,0)
    assert.ok(Math.abs(flux)<1e-10)
    return [-1,1].map(sign=>{
      // Follow a rear meridian on the synthetic tube, up from soleus.
      const strip=leg.points.filter(p=>p.b<0&&Math.abs(sign*p.a-.5)<.06&&p.t>.32&&p.t<.7)
      const low=strip.reduce((a,b)=>a.lift<b.lift?a:b)
      assert.ok(low.lift<0&&strip.some(p=>p.lift>0))
      return low.t
    })
  }
  const [inner,outer]=troughs({})
  assert.ok(inner<outer)
  const [longer]=troughs({calfMedialLength:100})
  const [,shorter]=troughs({calfLateralLength:-100})
  assert.ok(longer<inner&&shorter>outer)
})

test('a knee reacts on the selected side only and can be removed before IK',()=>{
  const {body,rest}=fixture(69),digits={left:{kneeResponse:100,calfStiffness:-25}}
  const frame=structuredClone(rest),p=frame.positions,original=p.slice()
  assert.equal(finishKnees(body,rest,frame,{}),undefined)
  assert.equal(finishKnees(body,rest,rest,digits),undefined)
  assert.deepEqual(p,original)
  assert.deepEqual(motionLegInputs(digits),{left:digits.left,right:{}})
  frame.kneeFold=finishKnees(body,rest,frame,digits)
  let lift=0
  for(let i=0;i<p.length;i+=3){
    const local=original[i]>0&&original[i+1]>.35&&original[i+1]<.66
    for(let j=i;j<i+3;j++){
      if(!local)assert.equal(p[j],original[j])
      lift=Math.max(lift,Math.abs(p[j]-original[j]))
    }
  }
  assert.ok(lift>.002&&lift<.009)
  const blocked=structuredClone(rest),pressure=new Float32Array(p.length/3).fill(1)
  finishKnees(body,rest,blocked,digits,undefined,pressure)
  assert.deepEqual(blocked.positions,original)
  const posed=p.slice()
  const undone=beforeLegIK(body,rest,frame,digits,new Float32Array(p.length))
  assert.ok(undone.every((x,i)=>Math.abs(x-original[i])<1e-7))
  assert.deepEqual(p,posed)
  assert.deepEqual(frame.joints,rest.joints)
  assert.deepEqual(rest.positions,original)
})

test('the same extension demand gives the same relief on mirrored legs',()=>{
  const {body,rest}=fixture(69)
  const muscle=(flexion,external)=>({balance:{kneeLoad:{moment:external}},muscle:{kneeMoment:flexion}})
  const frame=structuredClone(rest)
  frame.calfMotion=[muscle(12,-48),muscle(0,-60)]
  finishKnees(body,rest,frame,{kneeResponse:100})
  const p=frame.positions,half=p.length/2
  let error=0
  for(let i=0;i<half;i++){
    error=Math.max(error,Math.abs(p[i]-(i%3?p[i+half]:-p[i+half])))
  }
  assert.ok(error<2e-7)
  const passive=structuredClone(rest)
  passive.calfMotion=[muscle(12,20),muscle(0,0)]
  finishKnees(body,rest,passive,{kneeResponse:100})
  assert.ok(p.some((x,i)=>Math.abs(x-passive.positions[i])>.0008))
})

test('a planted knee spreads under load but a high knee never reaches for the floor',()=>{
  function press(weight,height,stiffness=0,size=1){
    const {body,rest}=fixture(69)
    for(const p of [rest.positions,rest.joints])for(let i=0;i<p.length;i++)p[i]*=size
    const f=structuredClone(rest)
    const rot=new Quaternion().setFromAxisAngle(new Vector3(1,0,0),Math.PI/2)
    for(const p of [f.positions,f.joints])for(let i=0;i<p.length;i+=3){
      new Vector3().fromArray(p,i).applyQuaternion(rot).toArray(p,i)
      p[i+1]+=height*size
    }
    for(let i=0;i<f.rotations.length;i+=4)rot.toArray(f.rotations,i)
    f.kneel={weight}
    const orig=f.positions.slice()
    finishKnees(body,rest,f,{kneeResponse:100,calfStiffness:stiffness})
    let contact=0
    for(let i=1;i<orig.length;i+=3){
      assert.ok(f.positions[i]>=Math.min(0,orig[i])-1e-7)
      if(f.positions[i]<1e-7&&orig[i]>1e-6)contact++
    }
    return {p:f.positions,contact}
  }
  const high=press(0,.09)
  assert.equal(high.contact,0)
  assert.deepEqual(press(680,.09),high)
  // A near miss is not support. A zero load must have the same
  // shape as the unweighted guide, even inside the search distance.
  for(const h of [.067,.069,.071,.073])assert.deepEqual(press(0,h),press(undefined,h))
  // A relief that already reaches the floor must not pop up as the
  // gravity control moves off zero.
  for(const h of [.054,.058,.061,.063]){
    const a=press(0,h),b=press(.001,h)
    assert.ok(a.p.every((x,i)=>Math.abs(x-b.p[i])<1e-6))
  }
  const supported=press(680,.063)
  assert.ok(supported.contact>press(0,.063).contact)
  // Same material: area scales as length², indentation as length.
  // A proportionally heavier character should have the same shape.
  for(const size of [.85,1.15]){
    const scaled=press(680*size**3,.063,0,size)
    assert.ok(scaled.p.every((x,i)=>Math.abs(x/size-supported.p[i])<1e-6))
  }
  const stiff=press(680,.063,80)
  assert.ok(supported.contact>=stiff.contact)
  assert.ok(supported.p.some((x,i)=>Math.abs(x-stiff.p[i])>.0001))
})

test('a small change in muscle response cannot switch the whole knee to a new load',()=>{
  function sample(response,z,padding=0){
    const {body,rest}=fixture(69)
    rest.calfPadding=[padding,0]
    const f=structuredClone(rest)
    f.joints[3*3+2]=z
    if(response)f.calfMotion=[{drive:{response},balance:{kneeLoad:{moment:-150}},muscle:{kneeMoment:10}}]
    finishKnees(body,rest,f,{left:{kneeResponse:100}})
    return f.positions
  }
  const reference=sample(0,.14),low=sample(.01,.14)
  assert.ok(reference.every((x,i)=>Math.abs(x-low[i])<.00004))
  assert.deepEqual(sample(1,0),sample(0,0))
  // The drive already contains the transmission factor. At the same
  // demand the *contrast* changes, not the blend of the two loads.
  const full=sample(1,.14),soft=sample(.34,.14,1),base=sample(0,.14,1)
  // Measure below the kneecap, away from thigh volume redistribution.
  let peak=0
  for(let i=2;i<full.length;i+=3){
    if(reference[i-1]>.46)continue
    const lift=full[i]-reference[i]
    peak=Math.max(peak,lift)
    assert.ok(Math.abs(lift*.34-(soft[i]-base[i]))<2e-7)
  }
  assert.ok(peak>.0002)
})

test('load, knee flexion and ankle pitch drive different compartments',()=>{
  const rest={pitch:.37,flexion:.02}
  const raised={...rest,pitch:.81}
  const straight=lowerLegDrive(rest,raised,1)
  const flexed=lowerLegDrive(rest,{...raised,flexion:1.5},1)
  assert.ok(straight.gastro>flexed.gastro&&flexed.soleus>straight.soleus)
  assert.ok(lowerLegDrive(rest,raised,0).achilles<straight.achilles)
  assert.ok(lowerLegDrive(rest,{...rest,pitch:0},1).anterior>straight.anterior)
  assert.equal(lowerLegDrive(rest,rest,1).gastro,0)
})

function sample(height,load=1,flexion=0,pitch=0){
  const space={hip:{y:height},ankle:{y:.08},flexion,pitch}
  return {space,load,drive:lowerLegDrive({pitch:0,flexion:0},space,load)}
}

test('material changes recoil time but not the impulse cue or the resting response',()=>{
  const hit={...sample(.8,0),impact:.8}
  const start=calfStep(null,0,sample(.8,0))
  const step=k=>calfStep(start,.02,hit,undefined,k)
  const soft=step(.5),firm=step(1.8)
  assert.equal(soft.drive.gastro,firm.drive.gastro)
  assert.ok(soft.glide<firm.glide&&firm.glide<0)
  const digits={calfResponse:100,left:{calfStiffness:-50},right:{calfStiffness:80}}
  assert.deepEqual(motionLegInputs(digits),{
    left:{calfResponse:100,calfStiffness:-50},right:{calfResponse:100,calfStiffness:80}})
  assert.equal(motionLegInputs({calfStiffness:80}),undefined)
})

test('direction and support distinguish braking from propulsion in the same pose',()=>{
  const target=sample(.7,1,.8)
  const down=calfStep(calfStep(null,0,sample(.73,1,.74)),.02,target)
  const up=calfStep(calfStep(null,0,sample(.67,1,.86)),.02,target)
  assert.ok(down.brake>0&&down.propel===0)
  assert.ok(up.propel>0&&up.brake===0)
  assert.notEqual(down.drive.soleus,up.drive.soleus)
  assert.ok(down.drive.soleus>down.drive.gastro)
  const air=calfStep(up,.04,sample(.79,0,.5))
  assert.equal(air.propel,0)
  assert.equal(air.glide,0)
})

test('a drop needs both descent and support, rebounds, settles and resets across a seek',()=>{
  const fall=calfStep(calfStep(null,0,sample(1,0)),.02,sample(.95,0))
  const foot=sample(.9)
  const hit=calfStep(fall,.04,foot)
  assert.ok(hit.glide<-.001&&hit.glide>=-.005&&hit.brake>0)
  assert.equal(calfStep(calfStep(null,.02,sample(.9,0)),.04,foot).glide,0)
  assert.equal(calfStep(fall,.04,sample(.9,0)).glide,0)
  assert.deepEqual(calfStep(hit,.01,foot),calfStep(null,.01,foot))
  assert.deepEqual(calfStep(hit,.5,foot),calfStep(null,.5,foot))
  let last=hit,rebound=0
  for(let i=1;i<=50;i++){
    last=calfStep(last,.04+i/50,foot)
    rebound=Math.max(rebound,last.glide)
  }
  assert.ok(rebound>0&&rebound<Math.abs(hit.glide))
  assert.ok(Math.abs(last.glide)<1e-6&&last.drive.soleus<.001)
})

test('fast extension braces a free foot without inventing a target or a ground impulse',()=>{
  const start=calfStep(null,0,sample(.91,0,1,.3))
  const kick=sample(.91,0,.6,.45)
  const free=calfStep(start,.04,kick)
  assert.ok(free.drive.anterior>0)
  assert.equal(free.glide,0)
  const contact={...kick,impact:1}
  const hit=calfStep(start,.04,contact)
  assert.equal(hit.load,0)
  assert.equal(hit.propel,0)
  assert.equal(hit.brake,0)
  assert.ok(hit.glide<0&&hit.drive.gastro>free.drive.gastro)
  assert.equal(calfStep(start,.04,contact,{inertia:0}).glide,0)
  assert.ok(calfStep(start,.1,contact).glide<0)
})

test('only repeated supported work builds the slow response; holding the end pose lets it fade',()=>{
  const held=sample(.91,1,.1,.33)
  let still,active
  for(let i=0;i<3000;i++){
    still=calfStep(still,i/25,held)
    active=calfStep(active,i/25,sample(.87,1,.1,.2+.18*Math.cos(.45*i)))
  }
  assert.equal(still.fullness,0)
  assert.ok(active.fullness>.1&&active.fullness<1)
  let recovery=calfStep(active,120,held)
  for(let i=1;i<1500;i++)recovery=calfStep(recovery,120+i/25,held)
  assert.ok(recovery.fullness<active.fullness)
})

test('pre-IK removal uses the actual active sample once, not a fresh static estimate',()=>{
  const {body,rest,frame}=fixture()
  const previous=calfStep(calfStep(null,0,sample(1,0)),.02,sample(.95,0))
  const digits={right:{calfResponse:100}}
  frame.footLoads=[1,1]
  frame.calfMotion=applyLowerLeg(body,rest,frame,digits,frame.footLoads,null,
    {time:.04,previous:[,previous]})
  assert.equal(frame.calfMotion[0],undefined)
  assert.ok(frame.calfMotion[1].glide<0)
  const once=frame.positions.slice()
  const raw=beforeLegIK(body,rest,frame,digits,new Float32Array(once.length))
  assert.deepEqual(frame.positions,once)
  assert.ok(raw.every((x,i)=>Math.abs(x-rest.positions[i])<1e-7))
})

test('an unkeyed clip transfers weight across both feet even with one response disabled, but not in flight',()=>{
  const {body,rest}=fixture()
  const support=(left,right,shift=0)=>{
    const frame=structuredClone(rest)
    for(let k=0;k<frame.positions.length;k+=3)frame.positions[k+1]+=frame.positions[k]>0?left:right
    for(const i of [0,4])frame.joints[3*i]+=shift
    return applyLowerLeg(body,rest,frame,{left:{calfResponse:100}},null,null,{time:.1})[0].load
  }
  assert.equal(support(0,0),1)
  assert.ok(support(0,0,.05)>1.5)
  assert.equal(support(0,.05),2)
  assert.equal(support(.05,0),0)
  assert.equal(support(.05,.05),0)
})

test('ordinary playback resolves the support arm, individual fibres and pressure without doubling weight after IK',()=>{
  const {body,rest}=fixture()
  // Two small support patches below the synthetic left ankle.
  const base=rest.positions.length/3
  for(const z of [-.04,.13]){
    const i=rest.positions.length/3
    rest.positions=Float32Array.of(...rest.positions,.08,0,z-.01,.1,0,z-.01,.1,0,z+.01,.08,0,z+.01)
    body.triangles=Uint32Array.of(...body.triangles,i,i+1,i+2,i+2,i+3,i)
  }
  body.anchor=rest.positions.slice()
  const digits={left:{calfResponse:100}}
  function sample(foot,load=1,settings,solvedLoads=false,prior){
    const frame=structuredClone(rest)
    const pressure=new Float32Array(body.anchor.length/3)
    pressure.fill(1,base+4*foot,base+4*foot+4)
    frame.calfMotion=applyLowerLeg(body,rest,frame,digits,[load,0],pressure,{time:prior?1/60:0,previous:prior&&[prior],settings,solvedLoads})
    assert.equal(frame.calfMotion[1],undefined)
    assert.deepEqual(frame.joints,rest.joints)
    assert.deepEqual(frame.rotations,rest.rotations)
    return frame.calfMotion[0]
  }
  const rear=sample(0),push=sample(1),air=sample(1,0)
  assert.ok(Math.abs(rear.arm+.04)<1e-6&&Math.abs(push.arm-.13)<1e-6)
  assert.ok(Math.abs(push.muscle.moment-rear.muscle.moment-.17*push.force)<.001)
  assert.ok(push.muscle.achilles>rear.muscle.achilles)
  assert.ok(push.drive.anterior<rear.drive.anterior)
  assert.notEqual(push.drive.medial,push.drive.lateralHead)
  assert.equal(air.force,0)
  assert.deepEqual(air.muscle,sample(0,0).muscle)
  // A transfer can saturate recruitment while the contour is still settling.
  const snap=sample(0,1,{inertia:0},false,push)
  const follow=sample(0,1,{},false,push)
  assert.deepEqual(follow.muscle,snap.muscle)
  assert.ok(push.drive.anterior<follow.drive.anterior&&follow.drive.anterior<snap.drive.anterior)
  const release=sample(1,1,{},false,rear)
  assert.ok(push.drive.anterior<release.drive.anterior&&release.drive.anterior<rear.drive.anterior)
  const settings={weight:150,gravity:80}
  const raw=sample(1,1,settings),solved=sample(1,1.2,settings,true)
  assert.ok(Math.abs(raw.force-solved.force)<1e-8)
  assert.ok(Math.abs(raw.muscle.achilles-solved.muscle.achilles)<.001)
  assert.ok(Math.abs(raw.drive.lateral-solved.drive.lateral)<1e-10)
  assert.equal(sample(1,2,{weight:0}).drive.lateral,0)
  const full=sample(1,2),heavy=sample(1,2,{weight:200})
  const rising=sample(1,2,{weight:200},false,full)
  assert.ok(full.drive.lateral<rising.drive.lateral&&rising.drive.lateral<heavy.drive.lateral)
})

test('the rolling patch recruits the mirrored outer shins even at fixed joint angles',()=>{
  const {body,rest}=fixture()
  const base=rest.positions.length/3
  // Three equal triangles per side: heel, fifth ray and first ray.
  for(const sign of [1,-1])for(const [x,z] of [[0,-.02],[.023,.10],[-.023,.10]]){
    const i=rest.positions.length/3,u=.09+x
    rest.positions=Float32Array.of(...rest.positions,sign*(u-.006),0,z-.004,
      sign*(u+.006),0,z-.004,sign*u,0,z+.008)
    body.triangles=Uint32Array.of(...body.triangles,i,i+1,i+2)
  }
  body.anchor=rest.positions.slice()
  const digits={calfResponse:100}
  function step(patch,load=1,last,time=last?1/60:0){
    const f=structuredClone(rest),pressure=new Float32Array(body.anchor.length/3)
    for(const k of [base,base+9])pressure.fill(1,k+3*patch,k+3*patch+3)
    f.calfMotion=applyLowerLeg(body,rest,f,digits,[load,load],pressure,
      {time,previous:last?.calfMotion})
    assert.deepEqual(f.joints,rest.joints)
    assert.deepEqual(f.positions.subarray(base*3),rest.positions.subarray(base*3))
    return f
  }
  const heel=step(0),outer=step(1),inner=step(2),air=step(2,0),returning=step(1,1,inner)
  assert.deepEqual(air.positions,step(1,0).positions)
  const coarse=step(1,1,inner,1/30),fine=step(1,1,returning,1/30)
  // Turning the whole pose must not exchange the first and fifth rays.
  for(const yaw of [Math.PI/2,Math.PI]){
    const q=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),yaw)
    const f=structuredClone(rest),v=new Vector3(),pressure=new Float32Array(body.anchor.length/3)
    for(const p of [f.joints,f.positions])for(let k=0;k<p.length;k+=3)v.fromArray(p,k).applyQuaternion(q).toArray(p,k)
    for(let k=0;k<f.rotations.length;k+=4)q.toArray(f.rotations,k)
    for(const k of [base,base+9])pressure.fill(1,k+6,k+9)
    const turned=applyLowerLeg(body,rest,f,digits,[1,1],pressure,{time:0})
    for(const [i,side] of turned.entries()){
      assert.ok(Math.abs(side.medialArm-.023)<1e-7)
      for(const key of ['longus','brevis'])assert.ok(Math.abs(side.drive[key]-inner.calfMotion[i].drive[key])<1e-6)
    }
  }
  for(const i of [0,1]){
    const drive=f=>f.calfMotion[i].drive
    for(const key of ['longus','brevis'])assert.ok(Math.abs(drive(fine)[key]-drive(coarse)[key])<1e-10)
    assert.ok(drive(heel).brevis>drive(heel).longus)
    assert.ok(drive(inner).longus>drive(inner).brevis)
    assert.ok(drive(inner).longus>drive(returning).longus&&drive(returning).longus>drive(outer).longus)
    // Compare the skin, not just the activation or the studio shader.
    const leg=lowerLeg(body,rest,i)
    const point=t=>leg.points.find(p=>Math.abs(t-p.t)<.01&&p.a>.94&&Math.abs(p.b-(t>.5?0:-.26))<.05).k
    const change=(a,b,t)=>(i?-1:1)*(a.positions[point(t)]-b.positions[point(t)])
    assert.ok(change(inner,outer,.65)>.0008)
    assert.ok(change(heel,outer,.40)>.0004)
  }
})

test('transverse inertia follows acceleration, recovers, and neither scrubbing nor a replay accumulates a second step',()=>{
  const {body,rest}=fixture()
  const digits={right:{calfResponse:100}}
  function step(time,offset,previous,options={}){
    const f=structuredClone(rest)
    for(const p of [f.positions,f.joints])for(let k=0;k<p.length;k+=3)p[k]+=offset
    f.calfMotion=applyLowerLeg(body,rest,f,digits,[0,0],null,{time,previous:previous?.calfMotion,...options})
    return f
  }
  const start=step(0,0),still=step(.02,0,start)
  const accel=step(.04,.006,still),s=accel.calfMotion[1]
  assert.ok(s.drive.out>0&&s.drive.out<.005)
  assert.equal(s.force,0)
  assert.equal(step(.04,.006,still,{settings:{inertia:0}}).calfMotion[1].drive.out,0)
  assert.deepEqual(step(.04,.006,accel,{replay:true}),accel)
  assert.deepEqual(step(.8,0,accel),step(.8,0))
  assert.deepEqual(step(0,0,accel),start)
  let f=accel
  for(let i=3;i<=30;i++)f=step(i*.02,.006,f)
  assert.ok(Math.abs(f.calfMotion[1].drive.out)<1e-6)
  const flux=lowerLeg(body,rest,1).points.reduce((s,p)=>s+p.flux*p.lift,0)
  assert.ok(Math.abs(flux)<1e-10)
})

test('tendon extension travels with its own junction, not the heel or a neighbouring branch',()=>{
  const {body,rest,frame}=fixture()
  const shape=shapeCalves(body,rest,[{soleusHeight:-100},null])
  const leg=lowerLeg(body,shape,0)
  const [state]=applyLowerLeg(body,shape,frame,{left:{calfResponse:100}},[1,1],null,{time:0})
  const names=['medialTravel','lateralTravel','soleusTravel']
  const drive={...state.drive,medialTravel:0,lateralTravel:0,soleusTravel:0}
  const neutral=leg.fibres.update(drive).map(f=>f.rows.map(r=>r.shift))
  leg.fibres.push(drive,0)
  const margin=leg.points.map(p=>p.mark)
  for(const [i,key] of names.entries()){
    assert.equal(state.drive[key],Math.min(.04,state.muscle.fibres[i].extension/leg.basis.length))
    const active={...drive,[key]:.016}
    leg.fibres.push(active,0)
    for(const p of leg.points)if(body.anchor[p.k+1]<.153)assert.equal(p.lift,0)
    assert.ok(Math.abs(leg.points.reduce((s,p)=>s+p.flux*p.lift,0))<1e-10)
    // The visible border follows the two superficial heads without
    // supplying volume a second time when the solid calf is enabled.
    assert.ok(Math.abs(leg.points.reduce((s,p)=>s+p.flux*p.mark,0))<1e-10)
    assert.equal(leg.points.some((p,j)=>Math.abs(p.mark-margin[j])>1e-6),i<2)
    for(const [j,f] of leg.fibres.update(active).entries()){
      const delta=f.rows.map((r,k)=>r.shift-neutral[j][k])
      assert.equal(delta[0],0)
      assert.equal(delta.at(-1),0)
      if(i===j)assert.ok(Math.max(...delta)>.015)
      else assert.ok(delta.every(x=>!x))
    }
  }
  leg.fibres.push({...drive,free:0},0)
  assert.ok(leg.points.every(p=>p.mark===0))
})

test('at fixed shin length a slender calf carries a shallower surface margin',()=>{
  function peak(scale){
    const {body,rest}=fixture()
    for(let k=0;k<rest.positions.length;k+=3){
      const x=.09*Math.sign(rest.positions[k])
      rest.positions[k]=x+scale*(rest.positions[k]-x)
      rest.positions[k+2]*=scale
    }
    const leg=lowerLeg(body,rest,0)
    const {drive}=leg.sample(rest,[0,0])
    leg.fibres.push({...drive,anterior:1,lateral:1,longus:1,brevis:1},0)
    return leg.points.reduce((m,p)=>Math.max(m,Math.abs(p.mark)),0)
  }
  const regular=peak(1),slim=peak(.5)
  assert.ok(regular>0&&slim>0&&slim<.9*regular)
})

test('a cached drive is enough to undo the response and clear Studio relief on a held pose',()=>{
  const {body,rest,frame}=fixture()
  const digits={right:{calfResponse:80}},loads=[1,1]
  const f=structuredClone(frame)
  f.calfMotion=applyLowerLeg(body,rest,f,digits,loads,null,{time:0})
  const empty=new Float32Array()
  const head={raw:empty,anchor:empty,teeth:empty,eyeLeft:empty,eyeRight:empty,lashes:empty}
  const {calfMotion}=encodePreview()({...f,head,dynamics:{loads}},[])
  assert.deepEqual(Object.keys(calfMotion[1]).sort(),['drive','fullness','glide'])
  const p=beforeLegIK(body,rest,{...f,calfMotion},digits,new Float32Array(f.positions.length))
  assert.ok(p.every((x,j)=>Math.abs(x-frame.positions[j])<1e-7))
  const d=calfMotion[1].drive
  const vectors=()=>({value:[new Vector4(),new Vector4()]})
  const uniforms={calfForce:vectors(),calfFit:vectors(),calfSurface:vectors(),
    calfTravel:{value:[new Vector3(),new Vector3()]},calfContours:{value:[new Vector3(),new Vector3()]}}
  updateCalfRelief(uniforms,{calfMotion})
  assert.equal(uniforms.calfForce.value[0].length(),0)
  assert.equal(uniforms.calfForce.value[1].x,.8*d.medial)
  assert.deepEqual(uniforms.calfTravel.value[1].toArray(),[.8*d.medialTravel,.8*d.lateralTravel,.8*d.soleusTravel])
  assert.equal(uniforms.calfSurface.value[0].length(),0)
  assert.deepEqual(uniforms.calfSurface.value[1].toArray(),[.8,.8*d.lateral,d.slide,.8*d.reach])
  // Going back to a held pose retains its own shape, not the last load.
  updateCalfRelief(uniforms,{rest:{calfPadding:[0,.5]},digits:{calfDefinition:100,
    left:{calfDefinition:0},right:{shinMuscles:50,achillesTransition:25}}})
  assert.equal(uniforms.calfContours.value[0].length(),0)
  const gain=1-.66*.5
  assert.deepEqual(uniforms.calfContours.value[1].toArray(),[gain,.5*gain,.25*gain])
  assert.equal(uniforms.calfForce.value[1].length()+uniforms.calfSurface.value[1].length(),0)
  updateCalfRelief(uniforms,{})
  assert.equal(uniforms.calfTravel.value[1].length(),0)
  assert.equal(uniforms.calfContours.value[1].length(),0)
  assert.equal(uniforms.calfSurface.value[1].length(),0)
  assert.equal(uniforms.calfForce.value[1].length()+uniforms.calfFit.value[1].length(),0)
})

test('heel and forefoot pressure change the drive without moving the joints',()=>{
  const {body,rest}=fixture()
  // Extend one sole sample past the arch. The mirrored tube has no toes.
  const i=6
  rest.positions[3*i+2]=body.anchor[3*i+2]=.1
  const leg=lowerLeg(body,rest,0),pressure=new Float32Array(body.anchor.length/3)
  const frame={...rest,positions:rest.positions.slice(),footPressure:pressure,footLoads:[1,1]}
  const sample=()=>leg.sample(frame,frame.footLoads)
  pressure[0]=1
  const rear=sample()
  pressure[i]=1
  const flat=sample()
  pressure[0]=0
  const push=sample()
  assert.ok(rear.drive.anterior>flat.drive.anterior)
  assert.ok(push.drive.achilles>flat.drive.achilles)
  assert.deepEqual(leg.sample(frame,[0,1]).drive,leg.sample(rest,[0,1]).drive)
  assert.deepEqual(flat.drive,leg.sample(rest,[1,1]).drive)
  const digits={left:{calfResponse:100}}
  applyLowerLeg(body,rest,frame,digits,frame.footLoads)
  assert.notDeepEqual(frame.positions,rest.positions)
  const raw=beforeLegIK(body,rest,frame,digits,new Float32Array(body.anchor.length))
  assert.ok(raw.every((x,i)=>Math.abs(x-rest.positions[i])<1e-7))
})

test('each resting contour peaks in its own region and honours a zero override',()=>{
  const {body,rest}=fixture()
  const leg=lowerLeg(body,rest,0)
  for(const [id,region] of [
    ['calfDefinition',(t,a,b)=>t>.55&&b<-.4],
    ['shinMuscles',(t,a,b)=>t>.35&&a>0&&b>0],
    ['achillesTransition',(t,a,b)=>t<.36&&b<-.8]
  ]){
    const digits={[id]:100,right:{[id]:0}}
    assert.deepEqual(motionLegInputs(digits),{left:{[id]:100},right:{}})
    const frame=structuredClone(rest)
    applyLowerLeg(body,rest,frame,digits,[1,1])
    let max=0,peak
    for(const {k,a,b} of leg.points){
      const d=Math.hypot(...[k,k+1,k+2].map(i=>frame.positions[i]-rest.positions[i]))
      if(d>max){max=d;peak=[(body.anchor[k+1]-.08)/.4,a,b]}
    }
    assert.ok(max>.001&&region(...peak),id)
    for(let k=0;k<body.anchor.length;k+=3){
      if(body.anchor[k]>0&&body.anchor[k+1]>.145&&body.anchor[k+1]<.46)continue
      for(let j=k;j<k+3;j++)assert.equal(frame.positions[j],rest.positions[j])
    }
  }
})

test('in-place shape edits refresh the local bind without invalidating the other leg',()=>{
  const {body,rest}=fixture()
  const left=lowerLeg(body,rest,0),right=lowerLeg(body,rest,1)
  const model=createLowerLegAnatomy(body,'left',rest)
  assert.ok(model.current(structuredClone(rest)))
  for(let k=0;k<rest.positions.length;k+=3){
    if(body.anchor[k]>0&&body.anchor[k+1]>.2)rest.positions[k+2]*=1.2
  }
  assert.equal(model.current(rest),false)
  const fitted=lowerLeg(body,rest,0)
  assert.ok(fitted.section(.6)[3]>left.section(.6)[3])
  assert.equal(lowerLeg(body,rest,1),right)
  rest.joints[fitted.ids.calf*3+1]+=.01
  assert.notEqual(lowerLeg(body,rest,0),fitted)
})

test('a unilateral raise preserves the rig, foot, knee and opposite leg, without duplicating the IK correction',()=>{
  const {body,rest,frame}=fixture()
  const initial=structuredClone(frame)
  applyLowerLeg(body,rest,frame,{})
  assert.deepEqual(frame,initial)
  const digits={calfResponse:100,right:{calfResponse:0}}
  applyLowerLeg(body,rest,frame,digits,[1,1])
  assert.deepEqual(frame.joints,initial.joints)
  assert.deepEqual(frame.rotations,initial.rotations)
  assert.deepEqual(body.anchor,rest.positions)
  let peak=0
  const a=body.anchor,b=frame.positions
  for(let i=0;i<a.length;i+=3){
    const d=Math.hypot(b[i]-a[i],b[i+1]-a[i+1],b[i+2]-a[i+2])
    if(a[i]<0||a[i+1]<=.145||a[i+1]>=.46)assert.equal(d,0)
    peak=Math.max(peak,d)
  }
  assert.ok(peak>.002&&peak<.009)
  const once=b.slice()
  const raw=beforeLegIK(body,rest,{...frame,footLoads:[1,1]},digits,new Float32Array(b.length))
  assert.ok(raw.every((v,i)=>Math.abs(v-a[i])<1e-7))
  assert.deepEqual(b,once)
  applyLowerLeg(body,rest,{...frame,positions:raw},digits,[1,1])
  assert.ok(raw.every((v,i)=>Math.abs(v-once[i])<1e-7))
  const base={left:{padResponse:50},right:{}}
  assert.equal(motionLegInputs({},base),base)
  assert.deepEqual(motionLegInputs(digits,base),{left:{padResponse:50,calfResponse:100},right:{}})
  assert.equal(base.left.calfResponse,undefined)
})

test('the surface fields conserve first-order volume and rotate with the shin',()=>{
  const {body,rest,frame}=fixture()
  const fit=lowerLeg(body,rest,0)
  const {drive}=fit.sample(frame,[1,1])
  const q=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),1.2),v=new Vector3()
  const turned=structuredClone(frame)
  for(const p of [turned.positions,turned.joints])for(let i=0;i<p.length;i+=3)v.fromArray(p,i).applyQuaternion(q).toArray(p,i)
  for(let i=0;i<turned.rotations.length;i+=4)new Quaternion().fromArray(frame.rotations,i).premultiply(q).toArray(turned.rotations,i)
  const moved=fit.sample(turned,[1,1])
  assert.ok(Math.abs(moved.drive.gastro-drive.gastro)<1e-5)
  assert.ok(Math.abs(moved.drive.slide-drive.slide)<1e-5)
  assert.ok(drive.slide>0)
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),n=new Vector3()
  const tri=body.triangles,p=rest.positions
  const fields=new Map(fit.points.map(pt=>[pt.k,pt]))
  const flux=fit.points[0].weights.map(()=>0)
  for(let i=0;i<tri.length;i+=3){
    const ids=[3*tri[i],3*tri[i+1],3*tri[i+2]]
    a.fromArray(p,ids[0])
    n.crossVectors(b.fromArray(p,ids[1]).sub(a),c.fromArray(p,ids[2]).sub(a))
    for(const k of ids){
      const pt=fields.get(k)
      if(pt)pt.weights.forEach((w,j)=>flux[j]+=w*(pt.a*n.x+pt.b*n.z))
    }
  }
  for(const f of flux)assert.ok(Math.abs(f)<1e-10)
})

test('both inspectors track the same pose without altering it or accumulating strain across seeks',()=>{
  const {body,rest,frame}=fixture()
  const before=structuredClone(frame)
  const models=['left','right'].map(side=>createLowerLegAnatomy(body,side,rest))
  for(const model of models){
    model.update(frame)
    assert.equal(model.parts.filter(p=>p.kind==='muscle').length,10)
    const tendon=model.parts.find(p=>p.label.startsWith('Achilles'))
    const width=t=>{
      const xs=[]
      for(let k=0;k<tendon.positions.length;k+=3){
        if(Math.abs(tendon.positions[k+1]-(.08+.4*t))<.001)xs.push(tendon.positions[k])
      }
      return Math.max(...xs)-Math.min(...xs)
    }
    assert.ok(width(.16)>0&&width(.5)>3*width(.16))
    for(const p of model.parts.filter(p=>p.layer)){
      assert.equal(p.uv.length*3,p.positions.length*2)
      assert.ok(p.uv.every(x=>x>=0&&x<=1))
    }
    const heel=model.parts.find(p=>p.label.startsWith('Calcaneus'))
    assert.ok(tendon.activation>0)
    const end=new Vector3().fromArray(tendon.positions,tendon.positions.length-6)
    let gap=Infinity
    for(let i=0;i<heel.positions.length;i+=3)gap=Math.min(gap,end.distanceTo(new Vector3().fromArray(heel.positions,i)))
    assert.ok(gap<.001)
    const first=tendon.positions.slice()
    model.update(rest)
    assert.notDeepEqual(tendon.positions,first)
    model.update(frame)
    assert.deepEqual(tendon.positions,first)
    for(const part of model.parts)assert.ok(part.positions.every(Number.isFinite))
  }
  for(const [i,a] of models[0].parts.entries()){
    const b=models[1].parts[i]
    assert.equal(a.label,b.label)
    for(let k=0;k<a.positions.length;k++)assert.ok(Math.abs(a.positions[k]-(k%3?1:-1)*b.positions[k])<1e-5)
  }
  assert.deepEqual(frame,before)
})

test('moving internal sections push the native skin, conserve flux and match the inspector',()=>{
  const {body,rest,frame}=fixture()
  const leg=lowerLeg(body,rest,0)
  const drive={gastro:1,soleus:0,slide:0,anterior:0,lateral:0,achilles:0}
  const state={drive,glide:0,fullness:0}
  const digits={left:{calfResponse:100}}
  frame.calfMotion=[state]
  const original=frame.positions.slice()
  applyLowerLeg(body,rest,frame,digits,[1,1],null,{time:0,replay:true,previous:[state]})
  const map=Int32Array.from({length:body.anchor.length/3},(_,i)=>i)
  const values=new Float32Array(map.length)
  const {peak}=leg.skinLift(frame,digits,map,values)
  assert.ok(peak>2&&peak<9)
  let flux=0
  for(const {k,lift,flux:weight} of leg.points){
    const distance=new Vector3().fromArray(original,k).distanceTo(new Vector3().fromArray(frame.positions,k))
    assert.ok(Math.abs(distance-Math.abs(lift))<1e-7)
    assert.ok(Math.abs(values[k/3]*.004-distance)<1e-7)
    flux+=weight*lift
  }
  assert.ok(Math.abs(flux)<1e-10)
  const prior=values.slice()
  frame.calfMotion=[{...state,drive:{...drive,gastro:0,soleus:1}}]
  assert.ok(leg.skinLift(frame,digits,map,values).peak>0)
  assert.notDeepEqual(prior,values)
  assert.equal(leg.skinLift(frame,{},map,values).peak,0)
})

test('Skin response projects recorded calf volume even on a cold or superseded fit',()=>{
  const {body,rest,frame}=fixture()
  const padded=shapeCalves(body,rest,[null,{calfFat:48}])
  const digits={left:{calfResponse:65},right:{calfResponse:80}},loads=[1,.7]
  const motion={time:0,settings:{calfVolume:true}}
  const both=applyLowerLeg(body,padded,structuredClone(frame),digits,loads,null,motion)
  const previous=both.map(({drive})=>({drive:{...drive,out:.003,front:-.002},glide:.004,fullness:.5}))
  const replay=structuredClone(frame)
  replay.calfMotion=applyLowerLeg(body,padded,replay,digits,loads,null,{time:0,replay:true,previous})
  const prior=structuredClone(replay),cold=structuredClone(padded)
  const map=Int32Array.from({length:body.anchor.length/3},(_,i)=>i),values=new Float32Array(map.length)
  const delta=new Vector3(),start=new Vector3()
  for(const index of [0,1]){
    assert.ok(previous[index].drive.solid0!=null)
    const leg=lowerLeg(body,cold,index)
    // The inspector may outlive the most recent binding to these positions.
    if(index)lowerLeg(body,{...cold,joints:cold.joints.slice()},index)
    const {out,front}=leg.sample(replay,loads).space
    const {peak}=leg.skinLift(replay,digits,map,values)
    let max=0
    for(const {k,a,b} of leg.points){
      delta.fromArray(replay.positions,k).sub(start.fromArray(frame.positions,k))
      const mm=1000*Math.abs(a*delta.dot(out)+b*delta.dot(front))
      max=Math.max(max,mm)
      assert.ok(Math.abs(values[k/3]*4-mm)<.0001)
    }
    assert.ok(max>.1&&Math.abs(peak-max)<.0001)
    assert.equal(leg.skinLift(replay,digits,map,values).peak,peak)
  }
  assert.deepEqual(replay,prior)
})

test('a deferred calf fit ignores a late binding and falls back on a worker error',t=>{
  const original=globalThis.Worker,jobs=[]
  t.after(()=>{if(original)globalThis.Worker=original;else delete globalThis.Worker})
  globalThis.Worker=class extends EventTarget{
    postMessage(data){this.input=structuredClone(data);jobs.push(this)}
    terminate(){this.closed=true}
  }
  const {body,rest,frame}=fixture()
  const digits={left:{calfResponse:75}}
  frame.calfMotion=applyLowerLeg(body,rest,frame,digits,[1,0],null,{time:0,settings:{calfVolume:true}})
  const map=Int32Array.from({length:body.anchor.length/3},(_,i)=>i)
  const cold=()=>lowerLeg(body,structuredClone(rest),0)
  function read(leg,start){
    const values=new Float32Array(map.length)
    const stats=leg.skinLift(frame,digits,map,values,start)
    return stats.pending?null:values
  }
  const expected=read(cold()),leg=cold()
  let paints=0
  const fit=replayFit(()=>paints++)
  assert.equal(read(cold(),fit.start),null)
  fit.cancel()
  assert.equal(read(leg,fit.start),null)
  assert.equal(read(leg,fit.start),null)
  assert.equal(jobs.length,2)
  jobs[0].onmessage({data:null})
  assert.equal(paints,0)
  jobs[1].onmessage({data:projectCalf(buildCage(jobs[1].input),true)})
  assert.deepEqual(read(leg,fit.start),expected)
  const fallback=cold()
  assert.equal(read(fallback,fit.start),null)
  jobs[2].dispatchEvent(new Event('messageerror'))
  assert.deepEqual(read(fallback,fit.start),expected)
  assert.equal(paints,2)
  assert.ok(jobs.every(job=>job.closed))
  globalThis.Worker=class{constructor(){throw Error('blocked')}}
  assert.deepEqual(read(cold(),fit.start),expected)
})

function crossings({positions,indices}){
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(positions,3))
  geometry.setIndex(new BufferAttribute(indices.slice(),1))
  const tree=new MeshBVH(geometry),ix=geometry.index.array
  let count=0
  tree.bvhcast(tree,new Matrix4(),{intersectsTriangles(a,b,i,j){
    if(i>=j)return false
    for(let k=0;k<3;k++)for(let l=0;l<3;l++)if(ix[3*i+k]===ix[3*j+l])return false
    if(a.intersectsTriangle(b,null,true))count++
    return false
  }})
  geometry.dispose()
  return count
}

test('a pinched knee rim unfolds without smoothing the opposite leg or baking the correction into IK',()=>{
  const {body,rest,frame}=fixture()
  const digits={left:{calfResponse:100}}
  const surface={positions:frame.positions,indices:body.triangles}
  // Fold back one row at the rear. Its neighbours on either side of
  // the knee are connected by skin, unlike two separate contact patches.
  frame.joints.set([.09,.49,-.39])
  for(let k=0;k<rest.positions.length;k+=3){
    const [x,y,z]=rest.positions.subarray(k,k+3)
    if(x>0&&Math.abs(y-.49)<.001&&z<-.02){
      frame.positions[k+1]-=.014
      frame.positions[k+2]-=.003
    }
  }
  const original=frame.positions.slice()
  assert.ok(crossings(surface)>0)
  frame.footLoads=[1,1]
  applyLowerLeg(body,rest,frame,digits,frame.footLoads)
  frame.kneeFold=finishKnees(body,rest,frame,digits)
  assert.equal(crossings(surface),0)
  assert.deepEqual(frame.positions.subarray(original.length/2),original.subarray(original.length/2))
  const restored=beforeLegIK(body,rest,frame,digits,new Float32Array(original.length))
  assert.ok(restored.every((x,i)=>Math.abs(x-original[i])<1e-7))
})

test('a bent airborne leg separates the calf and thigh without requiring a sole load',()=>{
  const {body,rest}=fixture(68)
  const frame=structuredClone(rest)
  frame.joints.set([.09,.70,-.33, .09,.48,0, .09,.26,-.33])
  // Bring two broad faces across one another, with a continuous turn
  // between them. The facing rows are not one-ring neighbours.
  const p=frame.positions
  for(let i=0;i<p.length;i+=3){
    if(p[i]<0)continue
    const u=p[i+1]-.505,z=p[i+2]
    const w=Math.min(1,Math.max(0,-z/.037))
    p[i+1]+=w*(.505+u*(8*u*u-.08)-p[i+1])
    p[i+2]-=w*.72*Math.abs(u)
  }
  const surface={positions:p,indices:body.triangles}
  const original=p.slice(),joints=frame.joints.slice()
  assert.ok(crossings(surface)>0)
  const digits={left:{calfResponse:100}}
  frame.footLoads=[0,0]
  applyLowerLeg(body,rest,frame,digits,frame.footLoads)
  frame.kneeFold=finishKnees(body,rest,frame,digits)
  assert.equal(crossings(surface),0)
  assert.deepEqual(frame.joints,joints)
  const restored=beforeLegIK(body,rest,frame,digits,new Float32Array(p.length))
  assert.ok(restored.every((x,i)=>Math.abs(x-original[i])<1e-7))
})

test('a folded material strip yields a closed non-crossing boundary on both legs',()=>{
  const p=[],f=[]
  // The third row folds back through the previous row under a closing knee.
  for(const [y,z] of [[.12,0],[.25,.011],[.235,-.008],[.32,.013]]){
    const i=p.length/3
    for(const [x,d] of [[-1,1],[1,1],[1,-1],[-1,-1]])p.push(.02*x,y,z+.004*d)
    if(!i)continue
    for(let j=0;j<4;j++){
      const a=i+j,b=i+(j+1)%4
      f.push(a-4,b-4,a,a,b-4,b)
    }
  }
  f.push(0,1,2,0,2,3,12,14,13,12,15,14)
  const part={positions:Float32Array.from(p),indices:Uint16Array.from(f)}
  assert.ok(crossings(part)>0)
  for(const right of [false,true]){
    const shell=calfSurface(part,right)
    shell.update({ankle:new Vector3(),up:new Vector3(0,1,0),front:new Vector3(0,0,1),out:new Vector3(right?-1:1,0,0)})
    assert.equal(crossings(shell.output),0)
    assert.ok(shell.output.positions.every(Number.isFinite))
    assert.equal(shell.output.volumeRatio,1)
    const {indices}=shell.output,edges=new Set()
    for(let i=0;i<indices.length;i++){
      const a=indices[i],b=indices[i%3===2?i-2:i+1]
      if(!edges.delete(b*65536+a))edges.add(a*65536+b)
    }
    assert.equal(edges.size,0)
  }
})

test('posterior layers separate, slide under compression and recover on a seek',()=>{
  // Closed boxes with deliberately overlapping faces, in the moving shin frame.
  const faces=Uint16Array.of(0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,
    1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7)
  function box(id,l,r,back,front){
    const bind=Float32Array.of(l,.17,back,r,.17,back,r,.28,back,l,.28,back,
      l,.17,front,r,.17,front,r,.28,front,l,.28,front)
    return {bind,part:{id,indices:faces,positions:bind.slice(),activation:0}}
  }
  const links=[box('medial',-.025,.003,-.046,-.023),box('lateral',-.003,.025,-.046,-.023),
    box('soleus',-.026,.026,-.029,-.009),box('tibia',-.01,.01,-.008,.014),
    box('fibula',.022,.027,-.006,.006),box('femur',-.01,.01,.015,.025)]
  assert.ok(Math.abs(enclosedVolume(links[0].bind,faces)-.028*.11*.023)<1e-10)
  const space={ankle:new Vector3(),up:new Vector3(0,1,0),out:new Vector3(1,0,0),front:new Vector3(0,0,1),length:.4}
  const rows=Array.from({length:99},()=>({section:[0,0,.06,.06],cover:new Float32Array(48).fill(.06)}))
  const solve=calfLayers(links,space,rows,()=>.06)
  function pose(radius){
    for(const link of links)link.part.positions.set(link.bind)
    for(const row of rows)row.cover.fill(radius,30,43)
    solve(space,{slide:0,flex:0},0,0)
  }
  pose(.06) // calibration at bind time
  const [a,b,c]=links.map(link=>link.part)
  const fitted=enclosedVolume(a.positions,faces)
  assert.equal(a.volumeRatio,1)
  pose(.06)
  const neutral=a.positions.slice()
  assert.ok(a.positions[3]<b.positions[0])
  assert.ok(a.positions[14]<c.positions[2])
  pose(.042)
  assert.ok(b.slide<c.slide&&c.slide<a.slide&&a.slide<0)
  assert.ok(Math.max(...a.contact)>.001)
  // On this coarse, overfilled fixture the medial head runs out of room.
  // Expose that loss; never report the requested volume instead.
  const ratio=enclosedVolume(a.positions,faces)/fitted
  assert.ok(ratio>0&&ratio<.95)
  assert.equal(a.volumeRatio,ratio)
  assert.ok(Math.abs(b.volumeRatio-1)<.001&&Math.abs(c.volumeRatio-1)<.001)
  for(const link of links.slice(3))assert.deepEqual(link.part.positions,link.bind)
  pose(.06)
  assert.deepEqual(a.positions,neutral)
  assert.ok(a.contact.every(x=>x<1e-7))
})

test('atlas fitting separates the two legs, preserves bone lengths and resets across seeks',()=>{
  const {body,rest,frame}=fixture()
  // A tapered synthetic ladder in atlas millimetres, no packaged geometry.
  const points=[],indices=[]
  for(let y=0;y<=400;y+=10){
    const k=points.length/3
    points.push(65,y,67,81,y,79)
    if(k)indices.push(k-2,k-1,k,k,k-1,k+1)
  }
  const atlas=new Map([['tibia',{points:Float32Array.from(points),indices:Uint16Array.from(indices)}]])
  const original=structuredClone(atlas)
  assert.equal(bindLegAtlas(body,'left',rest,undefined),undefined)
  const left=bindLegAtlas(body,'left',rest,atlas)
  const right=bindLegAtlas(body,'right',rest,atlas)
  left.update(rest);right.update(rest)
  const a=left.parts[0].positions,b=right.parts[0].positions
  const initial=a.slice()
  assert.notEqual(a,b)
  for(let i=0;i<a.length;i+=3)assert.ok(a[i]>0&&Math.abs(a[i]+b[i])<1e-6)
  const span=p=>new Vector3().fromArray(p).distanceTo(new Vector3().fromArray(p,p.length-3))
  new Quaternion().setFromAxisAngle(new Vector3(0,1,0),.42).toArray(frame.rotations,4)
  left.update(frame)
  assert.notDeepEqual(a,initial)
  assert.ok(Math.abs(span(a)-span(initial))<1e-6)
  left.update(rest)
  assert.deepEqual(a,initial)
  assert.deepEqual(atlas,original)
})

test('the atlas preserves knee clearance when the shin shortens between keys',()=>{
  const {body,rest,frame}=fixture()
  // Two flat articular patches in atlas millimetres. Interpolating two
  // positions can shorten a shin while the bone rotations remain rigid.
  const patch=y=>{
    const points=[66,y,66,80,y,66,80,y,80,66,y,80],indices=[0,2,1,0,3,2]
    if(y===380)for(let i=0;i<y;i+=10){
      const k=points.length/3
      points.push(66,i,66,80,i,80)
      if(i)indices.push(k-2,k-1,k,k,k-1,k+1)
    }
    return {points:Float32Array.from(points),indices:Uint16Array.from(indices)}
  }
  const atlas=new Map([['tibia',patch(380)],['femur',patch(383)]])
  const leg=bindLegAtlas(body,'left',rest,atlas)
  const [shin,thigh]=leg.parts.map(p=>p.positions)
  const gap=()=>Math.min(...thigh.filter((_,i)=>i%3===1))-Math.max(...shin.filter((_,i)=>i%3===1))
  leg.update(rest)
  const initial=thigh.slice(),h=gap()
  assert.ok(h>0)
  const y=frame.joints[4]
  for(const depth of [.001,.008]){
    frame.joints[4]=y-h-depth
    leg.update(frame)
    assert.ok(gap()>0&&gap()<h)
  }
  leg.update(rest)
  assert.deepEqual(thigh,initial)
})

test('the exposed Achilles sheet spans heel to soleus even with a folded guide',()=>{
  const space={ankle:new Vector3(),out:new Vector3(1,0,0),up:new Vector3(0,1,0),front:new Vector3(0,0,1),length:.4}
  const faces=Uint16Array.of(0,1,2,0,2,3)
  const sheet=(id,base,top,z)=>{
    const positions=Float32Array.of(-.04,base,z,.04,base,z,.04,top,z,-.04,top,z)
    return {id,positions,indices:faces}
  }
  const bone=sheet('calcaneus',-.04,-.02,-.032)
  const guide=sheet('achilles',.10,-.03,-.03)
  guide.positions[4]=-.025;guide.positions[7]=.12
  const skin=sheet('skin',-.06,.20,-.048)
  const links=[{part:bone,bind:bone.positions.slice()},{part:guide}]
  for(const id of ['medial','lateral','soleus']){
    const part=sheet(id,id==='soleus'?.045:.14,.18,-.03)
    links.push({part,shell:{output:part}})
  }
  const cord=achillesSurface(links,false,space,[0,1,2,3],faces)
  for(const delta of [0,.02,0]){
    for(let i=1;i<bone.positions.length;i+=3)bone.positions[i]=links[0].bind[i]+delta
    cord.update(space,skin.positions)
    const p=cord.output.positions
    assert.equal(crossings(cord.output),0)
    assert.ok(Math.abs(p[1]-bone.positions[1])<1e-6)
    assert.ok(p.every((v,i)=>i%3!==2||v>-.048&&(p[i-1]<.045||v<-.03)))
  }
})

test('the Achilles insertion follows the heel while the free end can slide',()=>{
  const heel={bind:Float32Array.of(-.02,0,-.02,0,0,.02,.02,0,-.02),
    part:{id:'calcaneus',indices:Uint16Array.of(0,1,2)}}
  const positions=Float32Array.of(0,.01,0,0,.04,0)
  const tendon={bind:Float32Array.of(0,.001,0,0,.035,0),part:{id:'achilles',positions}}
  const pin=heelInsertion([heel,tendon])
  const q=new Quaternion().setFromAxisAngle(new Vector3(1,0,0),Math.PI/2)
  const shift=new Vector3(.08,.05,.01)
  pin({q,shift})
  assert.ok(new Vector3().fromArray(positions).distanceTo(new Vector3(.08,.05,.011))<1e-6)
  assert.ok(new Vector3().fromArray(positions,3).distanceTo(new Vector3(0,.04,0))<1e-6)
})

test('the moving solid follows full nonlinear material, transports muscle and exchanges pressure through a mobile plane',()=>{
  const {body,rest}=fixture(),leg=lowerLeg(body,rest,0)
  const quality={sides:12,rows:10,sliding:true}
  const model=calfSolid(leg,quality),full=calfVolume(leg,0,quality)
  const quiet={activation:new Float64Array(8),strain:new Float64Array(8)}
  const fibre={fibres:[.48,.35,.46,.05].map(activation=>({activation,ratio:1.075-.14*activation}))}
  const input=tissueActivity(fibre)
  const restCase=model.solve(quiet)
  assert.ok(restCase.cover.magnitude<1e-9)
  const test=model.solve(input),posed=model.inspect(test.drive)
  const active=full.simulate(rest.positions.slice(),leg.basis,fibre,{iterations:300})
  let delta=0,magnitude=0
  for(let i=0;i<posed.positions.length;i++){
    delta+=(posed.positions[i]-active.positions[i])**2
    magnitude+=active.displacement[i]**2
    if(model.cage.nodes[Math.floor(i/3)].fixed)assert.equal(posed.positions[i],model.rest[i])
  }
  assert.ok(magnitude>1e-5&&Math.sqrt(delta/magnitude)<.12)
  assert.ok(posed.slip>.00004&&posed.minJ>.6&&posed.maxJ<1.45)
  assert.ok(test.cover.decrease>0&&test.cover.scale===1)
  assert.ok(Math.abs(test.cover.volume)<1e-10)
  const press=(state,force)=>model.solve({...state,probe:{force,t:.63}})
  const a=press(quiet,5),b=press(input,5)
  assert.ok(a.cover.contact.travel>b.cover.contact.travel&&b.cover.contact.travel>0)
  assert.ok(a.cover.mean>0&&a.cover.peak>0&&a.cover.slip>0)
  assert.deepEqual(model.solve(input),test)
  const limit=press(input,400)
  assert.ok(limit.cover.minJ>=.36&&limit.cover.scale<1)
})

test('active volume replays on the selected leg, releases, and is removed once before IK',()=>{
  const {body,rest,frame}=fixture()
  const digits={right:{calfResponse:100}},settings={calfVolume:true}
  const make=(y,time,previous,options={})=>{
    const f=structuredClone(frame)
    for(let i=1;i<f.joints.length;i+=3)f.joints[i]+=y
    f.footLoads=[1,1]
    f.calfMotion=applyLowerLeg(body,rest,f,digits,f.footLoads,null,{time,previous,settings,...options})
    return f
  }
  const start=make(0,0)
  const middle=make(.001,.02,start.calfMotion)
  const loaded=make(-.001,.04,middle.calfMotion)
  const quiet=make(-.001,.04,null)
  const state=loaded.calfMotion[1]
  assert.equal(loaded.calfMotion[0],undefined)
  assert.ok(state.volume.cover.minJ>=.36)
  assert.ok(loaded.positions.every(Number.isFinite))
  assert.ok(loaded.positions.some((x,i)=>Math.abs(x-quiet.positions[i])>.00005))
  const raw=beforeLegIK(body,rest,loaded,digits,new Float32Array(rest.positions.length))
  assert.ok(raw.every((x,i)=>Math.abs(x-rest.positions[i])<2e-7))
  const {drive,glide,fullness}=state
  const decoded=[,{drive:structuredClone(drive),glide,fullness}]
  const replay=make(-.001,.04,decoded,{replay:true})
  assert.deepEqual(replay.positions,loaded.positions)
  assert.deepEqual(make(-.001,.04,loaded.calfMotion).positions,quiet.positions)
  assert.equal(make(0,0,null,{settings:{}}).calfMotion[1].volume,undefined)
  // The same bulk field with and without the superficial margin. At zero
  // modal displacement the solid must preserve the margin exactly once.
  const leg=lowerLeg(body,rest,1)
  function relief(free){
    leg.fibres.push({...drive,free},0)
    for(const p of leg.points)p.dx=p.dy=p.dz=0
    leg.volumeField.displace({})
    assert.ok(Math.abs(leg.points.reduce((s,p)=>s+p.flux*p.lift,0))<1e-10)
    return leg.points.map(p=>p.lift)
  }
  const bulk=relief(0),both=relief(1)
  assert.ok(leg.points.some(p=>Math.abs(p.mark)>.0001))
  assert.ok(leg.points.every((p,j)=>Math.abs(both[j]-bulk[j]-p.mark)<1e-10))
})

test('an unavailable calf solid keeps radial sway on replay and on the way into IK',()=>{
  const {body,rest,frame}=fixture(),digits={right:{calfResponse:100}}
  const leg=lowerLeg(body,rest,1)
  const saved=applyLowerLeg(body,rest,structuredClone(frame),digits,[1,1],null,{time:0,settings:{}})[1]
  Object.assign(saved.drive,{out:.003,front:-.002})
  const pose=calfVolume=>{
    const f=structuredClone(frame)
    f.footLoads=[1,1]
    f.calfMotion=applyLowerLeg(body,rest,f,digits,f.footLoads,null,
      {time:0,previous:[,saved],replay:true,settings:{calfVolume}})
    return f
  }
  const plain=pose(false)
  leg.volumeField=null
  assert.equal(movingCalfMask(body,rest,digits),undefined)
  const replay=pose(true)
  assert.ok(replay.positions.every((v,i)=>v===plain.positions[i]))
  const input=beforeLegIK(body,rest,replay,digits,new Float32Array(frame.positions.length))
  assert.ok(input.every((v,i)=>Math.abs(v-frame.positions[i])<2e-7))
})
