import test from 'node:test'
import assert from 'node:assert/strict'
import {seatScanMouth} from '../../../src/conform/custom/dental.js'

// A synthetic lower face, two triangular jaw supports and one crown sample.
// Both halves of the mouth must contribute even if only one side is marked.
const head={
  landmarks:['mouth','chin','jaw','nose'].map((region,i)=>({region,vertex:i*2})),
  mirrorVertex:i=>i+1
}
const base={
  head:Float32Array.of(-2,1,2, 2,1,2, -1,-2,1, 1,-2,1, -4,0,-3, 4,0,-3, 0,5,3, 0,6,2),
  teeth:Float32Array.of(-2,1,-1, 2,1,-1, 0,1,1, -2,0,-1, 2,0,-1, 0,0,1, .1,.5,.5),
  jawPins:[0,1,2,3,4,5],
  jointNames:['FACIAL_C_Jaw','FACIAL_C_TeethUpper','FACIAL_C_TeethLower','FACIAL_C_Tongue1','FACIAL_C_Jawline'],
  joints:Float32Array.of(0,1,-2, 0,1,0, 0,0,0, 0,0,-1, 0,-2,1)
}
function fitted(){
  // A 90 degree rotation, 25 percent larger and translated.
  const move=p=>p.map((x,i)=>i%3===0?3-1.25*p[i+1]:i%3===1?1.25*p[i-1]-4:1.25*x+2)
  const snapshot={head:move(base.head),teeth:move(base.teeth),joints:move(base.joints)}
  snapshot.head[18]+=2 // nose edits must not move the mouth
  snapshot.joints[12]+=3 // Jawline is a skin control
  return snapshot
}
test('a displaced dental block and animation pivots follow the fitted lower face exactly once',()=>{
  const s=fitted()
  for(let i=2;i<s.teeth.length;i+=3)s.teeth[i]+=2
  for(let i=0;i<12;i+=3)s.joints[i]-=3
  assert.equal(seatScanMouth(head,base,s),true)
  const wanted=fitted()
  for(const name of ['head','teeth','joints'])
    assert.ok(s[name].every((x,i)=>Math.abs(x-wanted[name][i])<1e-5))
  assert.equal(seatScanMouth(head,base,s),false)
})
test('a detached animation pivot is repaired independently of asymmetry and local tooth detail',()=>{
  const s=fitted()
  s.head[0]+=.05
  s.teeth[0]+=.2
  s.teeth[18]+=1
  s.joints[3]-=.15
  const ok=structuredClone(s)
  assert.equal(seatScanMouth(head,base,s),false)
  assert.deepEqual(s,ok)
  s.joints[9]+=3
  assert.equal(seatScanMouth(head,base,s),true)
  assert.ok(Math.abs(s.joints[9]-ok.joints[9])<.05)
  assert.deepEqual(s.teeth,ok.teeth)
  assert.deepEqual(s.head,ok.head)
  assert.deepEqual(s.joints.slice(0,9),ok.joints.slice(0,9))
  assert.equal(s.joints[12],ok.joints[12])
})
