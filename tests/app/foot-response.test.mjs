import test from 'node:test'
import assert from 'node:assert/strict'
import {project} from '../../src/app/models.js'
import {normalizeProject} from '../../src/app/storage.js'
import {identityKey} from '../../src/rig/schema.js'
import {applyFeet,captureFeet,sameFeet} from '../../src/extremities/foot-presets.js'
import {usesFootProfile} from '../../src/app/footsie-profile.js'
import {restoreTab,copyDigitValue} from '../../src/app/reset.js'

test('foot response follows an identity even when keeping the authored toe pose',()=>{
  const src=project('neutral')
  Object.assign(src.digits.left,{toeSpring:90,restCurl:42,indextoeRestCurl:0,springDamping:110,
    heelSoftness:168,padResponse:80,calfResponse:65,calfDefinition:46,shinMuscles:29,achillesTransition:82,
    toeGapScale:-30,footFat:36,footResidual:79,calfMass:71,calfFat:24,calfMedialLength:-74,calfLateralLength:58,soleusHeight:83,calfStiffness:43})
  src.look.footDetail={left:{studySkin:93}}
  const item=captureFeet(src,'left'),s=project('asian')
  const other=structuredClone(s.digits.left)
  Object.assign(s.digits.right,{middletoeIp:0,bigtoeIp:15})
  applyFeet(s,item,'right',{pose:false})
  const copy=normalizeProject(JSON.parse(JSON.stringify(s)))
  assert.equal(sameFeet(copy,item,'right',{pose:false}),true)
  assert.deepEqual(copy.digits.left,other)
  assert.equal(copy.digits.right.middletoeIp,0)
  assert.equal(copy.digits.right.bigtoeIp,15)
  assert.equal(copy.digits.right.indextoeRestCurl,0)
  assert.equal(copy.digits.right.heelSoftness,168)
  assert.equal(copy.digits.right.calfResponse,65)
  assert.equal(copy.digits.right.calfDefinition,46)
  assert.equal(copy.digits.right.shinMuscles,29)
  assert.equal(copy.digits.right.achillesTransition,82)
  assert.equal(copy.digits.right.calfMass,71)
  assert.equal(copy.digits.right.calfFat,24)
  assert.equal(copy.digits.right.calfMedialLength,-74)
  assert.equal(copy.digits.right.calfLateralLength,58)
  assert.equal(copy.digits.right.soleusHeight,83)
  assert.equal(copy.digits.right.calfStiffness,43)
  assert.equal(copy.look.footDetail.right.studySkin,93)
  assert.ok(usesFootProfile(copy))
})
test('old profiles preserve neutral stiffness even with inherited controls and zero overrides',()=>{
  const s=project('neutral'),item=captureFeet(s)
  assert.equal(usesFootProfile(s),false)
  s.digits.springStiffness=165
  s.digits.restCurl=25
  applyFeet(s,item,'left')
  assert.equal(s.digits.left.springStiffness,100)
  assert.equal(s.digits.left.restCurl,40)
  assert.ok(sameFeet(s,item,'left'))
  const original=project('neutral')
  copyDigitValue(s.digits,'left',original.digits,'left','springStiffness')
  assert.equal(s.digits.left.springStiffness,100)
  s.digits.right.springStiffness=0
  copyDigitValue(s.digits,'left',s.digits,'right','springStiffness')
  assert.equal(s.digits.left.springStiffness,0)
})
test('soft response can change after rigging while the registered surface stays part of the bind',()=>{
  const base=project('neutral'),s=structuredClone(base)
  Object.assign(s.digits.left,{toeSpring:100,padResponse:100,calfResponse:82,calfDefinition:33,calfStiffness:74,
    shinMuscles:47,achillesTransition:64,springStiffness:156})
  assert.equal(identityKey(s),identityKey(base))
  for(const id of ['calfMass','calfFat','calfMedialLength','calfLateralLength','soleusHeight']){
    s.digits.left[id]=60
    assert.notEqual(identityKey(s),identityKey(base))
    delete s.digits.left[id]
  }
  s.digits.left.footResidual=12
  assert.notEqual(identityKey(s),identityKey(base))
  restoreTab(s,base,'Feet','Shape')
  assert.equal(identityKey(s),identityKey(base))
  assert.equal(s.digits.left.padResponse,undefined)
  assert.equal(s.digits.left.calfResponse,undefined)
  assert.equal(s.digits.left.calfStiffness,undefined)
  assert.equal(s.digits.left.calfDefinition,undefined)
  assert.equal(s.digits.left.shinMuscles,undefined)
  assert.equal(s.digits.left.achillesTransition,undefined)
})
