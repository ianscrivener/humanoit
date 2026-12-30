import test from 'node:test'
import assert from 'node:assert/strict'
import {bindKneel} from '../../src/dynamics/kneel-contact.js'
import {seatedLimit} from '../../src/motion/heel-sit.js'
import {ankleBridge} from '../../src/extremities/ankle-bridge.js'
import {Vector3} from 'three'

// Two opposed rectangular strips. Keep the upper strip fixed and change
// the posterior calf height, without any character or motion package.
function fold(height,step=1,rear=false,slope=0){
  const anchor=[],posed=[],triangles=[]
  const z=rear?-.39:-.16
  // Give sloped strips a back face so lateral spread has finite volume.
  for(const lower of [true,false])for(const depth of slope?[0,.04]:[0]){
    const y=lower?height-depth:.09+depth
    for(let i=0;i<=step;i++)for(let j=0;j<=step;j++){
      const x=.06+.09*i/step
      anchor.push(x,lower?.24:.68,0)
      posed.push(x,y+slope*(x-.06),z-.06*j/step)
      const k=posed.length/3-1
      if(i&&j)triangles.push(k,k-1,k-step-1,k-1,k-step-2,k-step-1)
    }
  }
  const body={anchor,triangles,jointNames:['thigh_l','calf_l','foot_l']}
  const rest={positions:anchor,joints:[.1,.9,0,.1,.48,0,.1,.08,0]}
  const frame={positions:posed,joints:[.1,.2,-.38,.1,.05,0,.1,.05,-.4]}
  return {contact:bindKneel(body,rest,'l'),rest,frame}
}

test('grazing tilted strips do not jump sideways on first contact',()=>{
  function spread(overlap,step){
    const {contact,frame}=fold(.09+overlap,step,false,.25)
    const before=frame.positions.slice()
    const force=contact(frame).calf
    assert.ok(force>0)
    assert.equal(contact(frame,1,true).calf,force)
    return Math.max(...frame.positions.map((x,i)=>i%3?0:Math.abs(x-before[i])))
  }
  for(const step of [1,8]){
    assert.ok(spread(1e-6,step)<.00001)
    assert.ok(spread(.01,step)>.001)
  }
})

test('contact starts at the opposing surface, not at a prescribed bend or weight fraction',()=>{
  const gap=fold(.08),touch=fold(.09)
  for(const {contact,frame} of [gap,touch]){
    const before=frame.positions.slice()
    const {calf,heel}=contact(frame,1,true)
    assert.equal(calf+heel,0)
    assert.deepEqual(frame.positions,before)
  }
  const a=fold(.11),b=fold(.11,8),c=fold(.11,8,true)
  const fine=b.contact(b.frame)
  assert.ok(fine.calf>0)
  assert.equal(fine.heel,0)
  assert.ok(Math.abs(fine.calf-a.contact(a.frame).calf)<1e-4)
  const rear=c.contact(c.frame)
  assert.ok(rear.heel>0)
  assert.equal(rear.calf,0)
  assert.equal(rear.heel,c.contact(c.frame,1,false,true).heel)
  assert.equal(rear.heel,c.contact(c.frame,1,false,false,.5).heel)
  const give=b.contact(structuredClone(b.frame),1,true,false,.5)
  const stiff=b.contact(structuredClone(b.frame),1,true,false,1.8)
  assert.ok(give.calf<fine.calf&&stiff.calf>fine.calf)
  assert.ok(give.lowerPeak>stiff.lowerPeak&&give.upperPeak<stiff.upperPeak)
})

test('both layers yield, bracing transfers deformation, and the rest fit stays untouched',()=>{
  const {contact,frame,rest}=fold(.115,12)
  const copy=structuredClone(rest),braced=structuredClone(frame)
  const relaxed=contact(frame,1,true)
  const firm=contact(braced,1,true,true)
  assert.ok(relaxed.lowerPeak>0&&relaxed.upperPeak>0)
  assert.ok(firm.calf>relaxed.calf)
  assert.ok(firm.upperPeak>relaxed.upperPeak&&firm.lowerPeak<relaxed.lowerPeak)
  assert.equal(contact(frame).depth,0)
  assert.equal(contact(braced).depth,0)
  assert.deepEqual(rest,copy)
})

test('settling responds to load and cannot go past the stop to fake contact',()=>{
  const spring=angle=>Math.max(0,(angle-130)*25)
  assert.ok(Math.abs(seatedLimit(375,spring)-145)<.005)
  assert.ok(seatedLimit(600,spring)>seatedLimit(375,spring))
  assert.equal(seatedLimit(1000,spring),164)
  assert.equal(seatedLimit(500,()=>0),164)
})

test('the ankle bridge follows a pointed ankle, leaving the heel, forefoot and neutral fit fixed',()=>{
  const space={up:new Vector3(0,1,0),front:new Vector3(0,0,1),out:new Vector3(1,0,0),pitch:0}
  const basis={...space,length:.4,ankle:new Vector3()}
  const leg={map:[0,1,2,3],basis,heel:{depth:.05},sample:()=>({space})}
  const rest={positions:[0,.096,-.048,0,.015,-.046,0,-.08,-.05,0,-.05,.135]}
  const bridge=ankleBridge(leg,rest)
  const posed=[0,.096,-.048,0,.024,-.031,0,.004,-.084,0,-.125,-.01]
  const frame={positions:posed.slice()}
  bridge(frame)
  assert.deepEqual(frame.positions,posed)
  space.pitch=1.1
  bridge(frame)
  assert.ok(frame.positions[5]<posed[5])
  assert.deepEqual(frame.positions.slice(0,3),posed.slice(0,3))
  assert.deepEqual(frame.positions.slice(6),posed.slice(6))
})

test('first heel load does not switch off relief masking downhill',()=>{
  function downhill(gap){
    const {contact,frame}=fold(.09,2,true)
    frame.seatMask=new Float32Array(18)
    for(let i=0;i<18;i++){
      // Nine rows; the middle vertex is 12 mm downhill from first touch.
      const d=(i%3)*.013-.001
      frame.positions[3*i+1]=.09-.25*d+(i<9?0:d/12+gap)
      frame.positions[3*i+2]=-.4125-d
    }
    const {heel}=contact(frame,1,true)
    assert.equal(heel>0,gap<0)
    return frame.seatMask[4]
  }
  const before=downhill(.000001),after=downhill(-.000001)
  assert.ok(before>.5&&Math.abs(after-before)<.002)
})
