import test from 'node:test'
import assert from 'node:assert/strict'
import {Matrix4,Vector3} from 'three'
import {gazeAt,gazeFrame,gazeChanged} from '../../src/posing/gaze-target.js'

const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b)

test('a fixed point cancels a posed head turn, including the offset of the eye centre',()=>{
  const face=new Float32Array(3*15955)
  for(const [i,p] of [[9958,[.04,1.5,0]],[15954,[-.04,1.5,0]],[2949,[0,1.6,0]],[2970,[0,1.5,0]]])face.set(p,3*i)
  const head={anchor:face,eyeLeft:[.03,1.6,.08],eyeRight:[-.03,1.6,.08]}
  const point=new Vector3(0,1.6,1)
  const initial=gazeFrame({head,positions:face})
  close(gazeAt(initial,point).x,0)
  const turn=new Matrix4().makeRotationY(Math.PI/9)
  const posed=face.slice()
  for(const i of [9958,15954,2949,2970])new Vector3().fromArray(face,3*i).applyMatrix4(turn).toArray(posed,3*i)
  const eyes=gazeFrame({head,positions:posed})
  const before=eyes.clone(),aim=gazeAt(eyes,point)
  close(aim.x,Math.atan2(Math.sin(Math.PI/9),Math.cos(Math.PI/9)-.08)*180/Math.PI/40)
  close(aim.y,0)
  assert.equal(aim.limited,false)
  assert.ok(before.equals(eyes))
  assert.deepEqual(point.toArray(),[0,1.6,1])
})

test('subject right is positive, vertical travel is asymmetric, invalid targets do not flip gaze',()=>{
  const aim=(x,y,z=1)=>gazeAt(new Matrix4(),new Vector3(x,y,z))
  close(aim(-Math.tan(Math.PI/9),0).x,.5)
  close(aim(0,Math.tan(Math.PI/12)).y,.5)
  close(aim(0,-Math.tan(Math.PI/9)).y,-.5)
  assert.deepEqual(aim(2,-5),{x:-1,y:-1,limited:true})
  assert.equal(aim(0,0,-1),null)
  assert.equal(aim(0,0,0),null)
  assert.equal(aim(NaN,0),null)
  assert.equal(gazeFrame({}),null)
})

test('manual gaze changes release the target without treating a blink as a change',()=>{
  const head={expression:{lookX:.5,lookY:0}}
  assert.equal(gazeChanged(head,{expression:{...head.expression,blink:1},rawExpression:{eyeBlinkL:.4}}),false)
  assert.equal(gazeChanged(head,{expression:{lookX:.5,lookY:.1}}),true)
  assert.equal(gazeChanged(head,{expression:{}}),true)
  for(const key of ['eyeLookUpL','CTRL_expressions.eyeLookRightR']){
    const raw={...head,rawExpression:{[key]:0}}
    assert.equal(gazeChanged(head,raw),true)
    assert.equal(gazeChanged(raw,head),true)
  }
})

test('binocular targets use separate centers and restore a shared gaze without losing unrelated channels',async()=>{
  const {binocularGaze,writeGaze}=await import('../../src/posing/gaze-target.js')
  const face=new Float32Array(3*15955)
  for(const [i,p] of [[9958,[.04,1.5,0]],[15954,[-.04,1.5,0]],[2949,[0,1.6,0]],[2970,[0,1.5,0]]])face.set(p,3*i)
  const head={anchor:face,eyeLeft:[.03,1.6,.08],eyeRight:[-.03,1.6,.08]}
  const model={head,positions:face}
  const point=new Vector3(0,1.6,.38)
  const aim=binocularGaze(model,point)
  close(aim.x,0)
  close(aim.left.x,Math.atan(.1)*180/Math.PI/40)
  close(aim.right.x,-aim.left.x)
  assert.ok(binocularGaze(model,new Vector3(0,1.6,3)).left.x<aim.left.x)
  assert.equal(binocularGaze(model,new Vector3(0,1.6,.085)).limited,true)
  assert.equal(binocularGaze(model,new Vector3(0,1.6,0)),null)
  const rawExpression={'CTRL_expressions.eyeLookLeftL':.4,eyeBlinkL:.23}
  const settings={expression:{smile:.3},rawExpression}
  writeGaze(settings,aim)
  close(rawExpression.eyeLookRightL,aim.left.x)
  close(rawExpression.eyeLookLeftR,-aim.right.x)
  close(rawExpression.eyeLookRightR,0)
  assert.equal(settings.expression.smile,.3)
  writeGaze(settings,{x:-.2,y:.41})
  assert.deepEqual(rawExpression,{eyeBlinkL:.23})
  assert.deepEqual(settings.expression,{smile:.3,lookX:-.2,lookY:.41})
})
