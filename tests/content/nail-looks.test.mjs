import test from 'node:test'
import assert from 'node:assert/strict'
import {naturalHandNails,naturalFootNails} from '../../src/content/nail-looks.js'
import {digitControls} from '../../src/extremities/controls.js'
import {captureHands,validateHands} from '../../src/extremities/hand-presets.js'
import {captureFeet,validateFeet} from '../../src/extremities/foot-presets.js'

const looks=[
  {look:naturalHandNails,area:'Hands',flag:'fingerPlate',capture:captureHands,validate:validateHands},
  {look:naturalFootNails,area:'Feet',flag:'plate',capture:captureFeet,validate:validateFeet}
]

// Project loading reads the installed character tables. Keep the checks above
// it runnable without them, and report the reload check as skipped.
let reload,unavailable=false
try{
  const [{normalizeProject},{project}]=await Promise.all([
    import('../../src/app/storage.js'),import('../../src/app/models.js')])
  reload=values=>{
    const s=project('asian')
    Object.assign(s.digits,values)
    return normalizeProject(JSON.parse(JSON.stringify(s)))
  }
}catch(error){
  if(error.code!=='ENOENT'||!String(error.path).includes('PrivateAssets'))throw error
  unavailable='Character packages are not installed'
}

function stored(state,{look,capture,validate}){
  const identity=validate(JSON.parse(JSON.stringify(capture(state))))
  for(const side of ['left','right'])for(const [id,value] of Object.entries(look.values))
    assert.equal(identity[side].digits[id],value,side+' '+id)
}

for(const entry of looks){
  const {look,area,flag}=entry
  // The flag is carried by nail controls only, so it also keeps shape,
  // pose and skin controls out of the look.
  test(area+' nail look lists only nail controls within range',()=>{
    assert.equal(look.name,'Natural short')
    for(const [id,value] of Object.entries(look.values)){
      const control=digitControls.find(c=>c.id===id)
      assert.ok(control,id)
      assert.equal(control.area,area,id)
      assert.equal(control.kind,'shape',id)
      assert.equal(control[flag],true,id)
      assert.ok(value>=control.min&&value<=control.max,id+' '+value)
    }
  })
  test(area+' nail look survives a stored identity',()=>{
    stored({digits:{left:{},right:{},...look.values},look:{}},entry)
  })
  test(area+' nail look survives a project reload',{skip:unavailable},()=>{
    stored(reload(look.values),entry)
  })
}

test('the hand look ends the nail short of the fingertip',()=>{
  assert.equal(naturalHandNails.values.fingerPlateEdge,-3)
})
