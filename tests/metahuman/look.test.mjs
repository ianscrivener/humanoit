import test from 'node:test'
import assert from 'node:assert/strict'
import {readEyes} from '../../src/metahuman/look.js'
import {eyeLimits,eyeReset,eyeGroups,checkedPair} from '../../src/portrait/creator-eyes.js'

const colour=(R,G,B,A=1)=>({R,G,B,A})
// Invented numbers, all inside the ranges and unlike the stand-in values.
const eye=(shift=0)=>({
  Iris:{IrisRotation:.2+shift,PrimaryColorU:.3,PrimaryColorV:.4,SecondaryColorU:.5,SecondaryColorV:.6,
    ColorBlend:.25,ColorBlendSoftness:.35,ShadowDetails:.45,LimbalRingSize:.65,LimbalRingSoftness:.05,
    GlobalSaturation:2.5,LimbalRingColor:colour(.1,.2,.3),GlobalTint:colour(.9,.8,.7),
    IrisPattern:'EAnyEnum::Iris007',BlendMethod:'EAnyEnum::Structural'},
  Pupil:{Dilation:1.1,Feather:.6},
  Cornea:{Size:.17,LimbusSoftness:.09,LimbusColor:colour(.4,.5,.6)},
  Sclera:{Rotation:.7,TransmissionSpread:.15,VascularityIntensity:1.5,VascularityCoverage:.3,
    Tint:colour(.6,.7,.8),TransmissionColor:colour(.2,.3,.4),bUseCustomTint:true}
})
const pair=(left=eye(),right=eye(.1))=>({EyeLeft:left,EyeRight:right})
const nothing={missing:[],limited:[],invalid:[],unknown:[]}
const lists=({eyes,...rest})=>rest

test('every given field of each eye is carried over',()=>{
  const out=readEyes(pair())
  assert.deepEqual(lists(out),nothing)
  for(const [side,given] of [['EyeLeft',eye()],['EyeRight',eye(.1)]])for(const group of eyeGroups)
    for(const [key,value] of Object.entries(given[group])){
      const expected=typeof value==='object'?[value.R,value.G,value.B,value.A]
        :typeof value==='string'?value.split('::')[1]:value
      assert.deepEqual(out.eyes[side][group][key],expected,side+'.'+group+'.'+key)
    }
  assert.equal(out.eyes.EyeLeft.Iris.Relief,eyeReset.Iris.Relief)
  assert.notEqual(out.eyes.EyeLeft.Iris.IrisRotation,out.eyes.EyeRight.Iris.IrisRotation)
  assert.deepEqual(checkedPair(out.eyes),out.eyes)
})

test('the input is not changed and the result is a copy',()=>{
  const input=pair(),before=structuredClone(input)
  const {eyes}=readEyes(input)
  eyes.EyeLeft.Iris.GlobalTint[0]=5
  assert.deepEqual(input,before)
  assert.equal(eyeReset.Iris.GlobalTint[0],1)
})

test('a missing field, group and eye take the values of Humanoit and are named',()=>{
  const left=eye(),right=eye()
  delete left.Pupil.Feather
  delete right.Pupil.Feather
  delete left.Iris.IrisPattern
  delete right.Cornea
  const out=readEyes(pair(left,right))
  assert.equal(out.eyes.EyeLeft.Pupil.Feather,eyeReset.Pupil.Feather)
  assert.equal(out.eyes.EyeLeft.Iris.IrisPattern,eyeReset.Iris.IrisPattern)
  assert.deepEqual(out.eyes.EyeRight.Cornea,eyeReset.Cornea)
  // A name of both eyes has no eye in front.
  assert.deepEqual(out.missing,['EyeLeft.Iris.IrisPattern','Pupil.Feather','EyeRight.Cornea'])
  const one=readEyes({EyeLeft:eye()})
  assert.deepEqual(one.eyes.EyeRight,eyeReset)
  assert.deepEqual(lists(one),{...nothing,missing:['EyeRight']})
})

test('values are limited at both ends of every range',()=>{
  for(const [group,limits] of Object.entries(eyeLimits))for(const [key,[low,high]] of Object.entries(limits)){
    for(const [given,kept] of [[low-1,low],[high+1,high]]){
      const left=eye()
      left[group][key]=given
      const out=readEyes(pair(left,eye()))
      assert.equal(out.eyes.EyeLeft[group][key],kept,key)
      assert.deepEqual(out.limited,['EyeLeft.'+group+'.'+key+' from '+ +given.toPrecision(6)+' to '+kept])
    }
    // The editor's own tolerance leaves the value as it is.
    for(const given of [low-5e-7,high+5e-7]){
      const left=eye()
      left[group][key]=given
      const out=readEyes(pair(left,eye()))
      assert.equal(out.eyes.EyeLeft[group][key],given,key)
      assert.deepEqual(out.limited,[])
    }
  }
})

test('values which the editor does not take are named and replaced',()=>{
  const bad=[['Iris','ColorBlend',NaN],['Iris','ColorBlend','0.5'],['Pupil','Feather',Infinity],
    ['Iris','IrisPattern','EAnyEnum::Iris099'],['Iris','BlendMethod','EAnyEnum::Other'],['Iris','BlendMethod',1],
    ['Iris','GlobalTint',[1,1,1,1]],['Iris','GlobalTint',{R:1,G:1,B:1}],['Cornea','LimbusColor',colour(-1,0,0)],
    ['Sclera','TransmissionColor',colour(NaN,0,0)],['Sclera','bUseCustomTint',1]]
  for(const [group,key,value] of bad){
    const left=eye()
    left[group][key]=value
    const out=readEyes(pair(left,eye()))
    assert.deepEqual(out.eyes.EyeLeft[group][key],eyeReset[group][key],key)
    assert.deepEqual(lists(out),{...nothing,invalid:['EyeLeft.'+group+'.'+key]})
    assert.equal(out.eyes.EyeLeft.Pupil.Dilation,1.1)
  }
})

test('a stored tint only implies an override when the switch is missing',()=>{
  const off=eye(),none=eye()
  off.Sclera.bUseCustomTint=false
  delete none.Sclera.bUseCustomTint
  const out=readEyes(pair(off,none))
  assert.ok(!out.eyes.EyeLeft.Sclera.bUseCustomTint&&out.eyes.EyeRight.Sclera.bUseCustomTint)
  assert.deepEqual(lists(out),nothing)
})

test('without a valid tint the switch stays as it is',()=>{
  const off=eye(),none=eye()
  off.Sclera.Tint=colour(99,0,0)
  off.Sclera.bUseCustomTint=false
  delete none.Sclera.Tint
  delete none.Sclera.bUseCustomTint
  const out=readEyes(pair(off,none))
  assert.ok(!out.eyes.EyeLeft.Sclera.bUseCustomTint&&!out.eyes.EyeRight.Sclera.bUseCustomTint)
  assert.deepEqual(out.missing,['EyeRight.Sclera.Tint','EyeRight.Sclera.bUseCustomTint'])
  assert.deepEqual(out.invalid,['EyeLeft.Sclera.Tint'])
})

test('unknown names and values of another kind are named',()=>{
  const left=eye()
  left.Iris.Sparkle=1
  left.Lens={}
  left.Pupil=3
  const out=readEyes({EyeLeft:left,EyeRight:null,EyeThird:{}})
  assert.deepEqual(out.eyes.EyeLeft.Pupil,eyeReset.Pupil)
  assert.deepEqual(out.eyes.EyeRight,eyeReset)
  assert.deepEqual(out.unknown,['EyeThird','EyeLeft.Lens','EyeLeft.Iris.Sparkle'])
  assert.deepEqual(out.invalid,['EyeLeft.Pupil','EyeRight'])
  assert.deepEqual(out.missing,[])
})

test('without a valid value there are no eyes',()=>{
  assert.deepEqual(readEyes(undefined),{eyes:undefined,...nothing})
  for(const value of [null,3,[]])
    assert.deepEqual(readEyes(value),{eyes:undefined,...nothing,invalid:['EyesSettings']})
  assert.deepEqual(readEyes({}),{eyes:undefined,...nothing,missing:['EyeLeft','EyeRight']})
  const out=readEyes({EyeLeft:{Pupil:{Dilation:'x'}},EyeRight:{Cornea:3}})
  assert.equal(out.eyes,undefined)
  assert.deepEqual(out.invalid,['EyeLeft.Pupil.Dilation','EyeRight.Cornea'])
})
