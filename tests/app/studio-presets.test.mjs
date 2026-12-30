import {test} from 'node:test'
import assert from 'node:assert/strict'
import {presets as momentum} from '../../src/body/parameters.js'
import {stateFor} from '../../src/app/runtime.js'
import {defaultKeys} from '../../src/app/dual-blend.js'
import {designControls} from '../../src/epic/design.js'
import {poses,presets} from '../../src/epic/index.js'
import {order,poseChoices,presetsFor,project} from '../../src/app/models.js'
import {catalog} from '../../src/app/project-catalog.js'
import {donorsFor} from '../../src/app/studio-presets.js'
import {labelOf,normalizeProject} from '../../src/app/storage.js'

test('Studio offers Petite, Anime and Evan, defaults to Petite, and uses base designs for blending',async()=>{
  const cards=await catalog('templates')
  assert.deepEqual(cards.map(row=>row.name),['Petite','Anime','Evan'])
  assert.equal(cards[0].thumb,'./thumbs/bodies/petite.webp')
  assert.equal(cards[1].thumb,'./thumbs/bodies/anime.webp')
  assert.equal(project().name,'Petite 01')
  assert.equal(labelOf('asian'),'Petite')
  assert.deepEqual(order,['asian','anime','evan'])
  assert.equal(presets.anime,presets.asian)
  assert.equal(designControls.anime,designControls.asian)
  assert.deepEqual(Object.keys(presets),order)
  assert.deepEqual(Object.keys(designControls),order)
  assert.deepEqual(Object.keys(momentum),[])
  assert.deepEqual(presetsFor('momentum'),[])
  assert.deepEqual(defaultKeys({blendChoices:()=>donorsFor('epic').map(id=>[id,labelOf(id)])}),['asian','evan'])
  assert.equal(stateFor(undefined,'epic').pose,'asianFitted')
  assert.deepEqual(presetsFor('epic'),order)
  assert.equal(project().preset,'asian')
  assert.equal(project(undefined,'momentum').preset,'neutral')
})

test('Evan carries editable tape inputs, face proportions and procedural hair without pinned targets',()=>{
  const state=stateFor('evan','epic')
  assert.equal(presets.evan[0],181)
  assert.ok(presets.evan[28]<-1.6)
  assert.deepEqual(state.targets,{})
  assert.equal(state.look.groom.cut,'sidePart')
  assert.equal(state.attachments.groom,undefined)
  assert.equal(state.head.values.jawWidth,52)
  state.head.values.jawWidth=14
  const reopened=normalizeProject(state)
  assert.equal(reopened.preset,'evan')
  assert.equal(reopened.head.values.jawWidth,14)
  assert.equal(stateFor('evan','epic').head.values.jawWidth,52)
})

test('Petite starts with 0.70 teeth whiteness and preserves saved edits',()=>{
  const state=stateFor('asian','epic')
  assert.equal(state.look.creatorDental.Whiteness,.70)
  state.look.creatorDental.Whiteness=0
  assert.equal(normalizeProject(state).look.creatorDental.Whiteness,0)
  assert.equal(stateFor('neutral','epic').look.creatorDental,undefined)
})

test('pose pickers omit only Sitting while saved seated projects still load',()=>{
  const {sitting,...remaining}=poses
  assert.equal(sitting,'Sitting')
  assert.deepEqual(poseChoices(poses),Object.entries(remaining))
  assert.equal(normalizeProject({...project(),pose:'sitting'}).pose,'sitting')
})

test('retired bodies cannot be opened as templates, saves or blend sources',()=>{
  const legacy=['petite','muse','dancer','athlete','balanced','power','statuesque','soft','compact','classic']
  for(const preset of legacy){
    assert.equal(stateFor(preset,'epic').preset,'asian')
    for(const engine of ['epic','momentum'])
      assert.throws(()=>normalizeProject({engine,preset}),/unavailable preset/)
    assert.throws(()=>normalizeProject({...project(),layers:[{sources:[{key:preset,weight:1}]}]}),/unavailable preset/)
  }
  const old={...project(),blend:{key:'athlete',amount:0,region:'Whole'}}
  assert.deepEqual(normalizeProject(old).blend,project().blend)
  old.blend.amount=50
  assert.throws(()=>normalizeProject(old),/unavailable preset/)
  assert.throws(()=>normalizeProject({preset:'unknown'}),/unavailable preset/)
})

test('a fitted profile with its own station grid survives repeated saves without legacy shaping',()=>{
  const sections={units:1000,armOffset:0,rows:[[0,0,0,0],[460,-3,1,0],[673,-4,-1,0],[1000,0,0,0]]}
  const input={preset:'asian',custom:true,clean:false,detail:{sections}}
  const state=normalizeProject(normalizeProject(input))
  assert.deepEqual(state.detail,{sections})
  assert.equal(state.custom,true)
  assert.equal(state.clean,false)
  assert.notEqual(state.detail.sections.rows,sections.rows)
  for(const broken of [{units:0},{armOffset:100},{rows:[[0,0,0,0],[0,0,0,0]]}]){
    assert.throws(()=>normalizeProject({...input,detail:{sections:{...sections,...broken}}}),/Invalid/)
  }
})

test('the version 3 Petite project ID migrates once and retains the saved edits',()=>{
  const state=normalizeProject({...project(),version:3,engine:'epic',preset:'petite',amount:62})
  assert.equal(state.preset,'asian')
  assert.equal(state.amount,62)
  assert.equal(normalizeProject(state).preset,'asian')
  assert.throws(()=>normalizeProject({version:3,engine:'momentum',preset:'petite'}),/unavailable preset/)
})
