import test from 'node:test'
import assert from 'node:assert/strict'
import {project} from '../../src/app/models.js'
import {captureFace} from '../../src/app/face-recipe.js'
import {bundle,readProject,checkedFace} from '../../src/app/storage.js'
import {faceDonor} from '../../src/head/face-donor.js'
import {setFaceBlend,setBlendMode,commitBlend} from '../../src/head/operations.js'
import {identityKey} from '../../src/rig/schema.js'

const card=s=>checkedFace({...captureFace(s),name:'Synthetic',id:crypto.randomUUID(),thumb:'data:image/jpeg;base64,QQ=='})

test('a portable project retains independent blend edits after the source library is removed',async()=>{
  const original=project('neutral'),s=project('neutral')
  original.head.precision={version:1,points:{0:[0,0,.2,14]},strength:.5}
  original.head.values.noseWidth=15
  original.head.regionEdits={nose:[1,0,2,0,0,0,0,1]}
  original.head.expression={smile:.5}
  original.look.hairColor='#eeeeee'
  s.look.faceFidelity=true
  s.faceLibrary=[card(original)]
  const base=identityKey(s)
  setBlendMode(s.head,'global','separate')
  const item=faceDonor(s.faceLibrary[0],.15)
  item.volumeWeight=.86
  setFaceBlend(s.head,structuredClone(s.head),'global',[item])
  commitBlend(s.head,s.head)
  assert.notEqual(identityKey(s),base)
  const second=faceDonor(card(s))
  setFaceBlend(s.head,structuredClone(s.head),'nose',[second])
  commitBlend(s.head,s.head)
  s.head.hfFine=true;s.head.hfVariant=1;s.head.hfStrength=.2
  delete s.faceLibrary
  const result=await readProject(await bundle(s))
  assert.deepEqual(result.head.appliedBlends,s.head.appliedBlends)
  assert.doesNotMatch(JSON.stringify(result.head.appliedBlends),/expression|hairColor|thumb/)
  assert.equal(result.head.hfFine,true)
  assert.equal(result.head.hfStrength,.2)
  assert.equal(result.head.hfVariant,1)
})
