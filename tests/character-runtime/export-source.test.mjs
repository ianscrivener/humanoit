import test from 'node:test'
import assert from 'node:assert/strict'
import {characterNotice,usesCharacterPackage} from '../../src/character/export-source.js'

const rebuilt={fittedControls:true},state={engine:'epic'}
const kinds=['obj','glb','game','animation','motion','maps','faceMaps','faceCurves','faceState','bodyState','project','templates','assembly']

test('only a rebuilt runtime can retire the character prompt on native exports',()=>{
  for(const kind of kinds){
    assert.equal(usesCharacterPackage(rebuilt,state,kind),false,kind)
    assert.equal(usesCharacterPackage({},state,kind),true,kind)
    assert.equal(usesCharacterPackage(undefined,{...state,fittedControls:true},kind),true,kind)
    assert.equal(usesCharacterPackage(undefined,{engine:'momentum'},kind),false,kind)
  }
  assert.equal(usesCharacterPackage(undefined,state,'csv'),false)
})

test('attached package records and old rigs retain their check after upgrading the profile',()=>{
  for(const key of ['body','face','rigBody','rigFace']){
    const source={...state,attachments:{[key]:{format:'dna'}}}
    assert.equal(usesCharacterPackage(rebuilt,source,'glb'),true,key)
    assert.equal(usesCharacterPackage(rebuilt,source,'csv'),false,key)
  }
  assert.equal(usesCharacterPackage(rebuilt,{...state,rig:{version:1}},'animation'),true)
  const native={...state,rig:{version:2},attachments:{face:{format:'humanoit-face-fit'}}}
  assert.equal(usesCharacterPackage(rebuilt,native,'glb'),false)
  const reopened={...state,attachments:{body:{format:'creator-body'},face:{format:'creator-face'}}}
  assert.equal(characterNotice(rebuilt,reopened,'assembly'),null)
  assert.equal(characterNotice(rebuilt,{...state,rig:{version:1}},'glb'),'attachedIdentity')
})

test('speech models are relevant to a speech export and archives containing the take',()=>{
  const take={...state,attachments:{['voice_'+'1'.repeat(64)]:{}}}
  assert.equal(usesCharacterPackage(rebuilt,take,'voice'),true)
  assert.equal(characterNotice(rebuilt,take,'project'),'speechTake')
  for(const kind of kinds)assert.equal(usesCharacterPackage(rebuilt,take,kind),['project','assembly'].includes(kind),kind)
  const face={...state,attachments:{['performance_'+'2'.repeat(64)]:{}}}
  assert.equal(usesCharacterPackage(rebuilt,face,'project'),false)
})

test('the optional installed record is relevant only when writing binary face data',()=>{
  const old=name=>name==='normals'?{sha256:'a'.repeat(64)}:undefined
  const fitted=name=>name==='normals'?{sha256:'b'.repeat(64),version:3}:undefined
  for(const kind of kinds){
    assert.equal(usesCharacterPackage(rebuilt,state,kind,old),['faceState','assembly'].includes(kind),kind)
    assert.equal(usesCharacterPackage(rebuilt,state,kind,fitted),false,kind)
  }
})

test('a retired relief map matters only for exports that include the active body material',()=>{
  const legacy={sha256:'72aeeac27f5539be323fef786e2dbf7e002e8c8afa451335557402d3904cd9ca'}
  const lookup=key=>key==='native-relief-2'?legacy:{sha256:'c'.repeat(64),version:3}
  const covered=(kind,look)=>usesCharacterPackage(rebuilt,{...state,look},kind,lookup)
  assert.equal(covered('glb'),true)
  assert.equal(covered('maps',{skinBodyTexture:2}),true)
  assert.equal(covered('glb',{skinBodyTexture:3}),false)
  assert.equal(covered('glb',{skinBodyDefinition:0}),false)
  for(const kind of ['obj','faceMaps','templates','bodyState','faceState','faceCurves'])
    assert.equal(covered(kind),false,kind)
})
