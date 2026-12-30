import test from 'node:test'
import assert from 'node:assert/strict'
import {headScaleRange,fittedHeadScale} from '../../src/head/scale.js'
import {preference,setPref} from '../../src/app/preferences.js'

test('head scale is limited by default and unlocking is a local preference',t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const store=new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value)
  }})
  t.after(()=>{if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage})
  const range=()=>headScaleRange(preference('limitHeadScale'))
  assert.deepEqual(range(),{min:.8,max:1.3})
  setPref('limitHeadScale',false)
  assert.deepEqual(range(),{min:.5,max:2.5})
  setPref('limitHeadScale',true)
  assert.deepEqual(range(),{min:.8,max:1.3})
  assert.equal(fittedHeadScale(2),2)
})

test('head evaluation uses the same extended limits for all saved characters',()=>{
  assert.equal(fittedHeadScale(),1)
  assert.equal(fittedHeadScale(NaN),1)
  assert.equal(fittedHeadScale(.1),.5)
  assert.equal(fittedHeadScale(4),2.5)
  for(const v of [.5,.75,.8,1,1.3,2,2.5])assert.equal(fittedHeadScale(v),v)
})
