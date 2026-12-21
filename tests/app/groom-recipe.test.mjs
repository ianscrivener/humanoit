import test from 'node:test'
import assert from 'node:assert/strict'
import {project} from '../../src/app/models.js'
import {normalizeProject,bundle,readProject,checkedRecipe} from '../../src/app/storage.js'
import {captureFace,useFace} from '../../src/app/face-recipe.js'
import {restoreTab} from '../../src/app/reset.js'
import {faceDocument,parseFace,applyFace} from '../../src/precision/document.js'
import {startGroomInspection} from '../../src/app/groom-inspection.js'
import {groomVisibility} from '../../src/portrait/fiber-visibility.js'
import {bindGroom,groomForSurface,groomMismatch,groomTopology,recordGroomEdit} from '../../src/portrait/fiber-recipe.js'
import {setControls} from '../../src/automation/controls-catalog.js'
import {faceFidelityStudy} from '../../src/content/face-fidelity.js'

const surface={triangles:new Uint32Array([1,2,3,1,3,4])}
const other={triangles:[1,3,4,1,2,3]}
const head={neutral(){},hasIdentity:()=>true}
function painted(){
  const s=project('neutral')
  Object.assign(s.look,{faceFidelity:true,faceGroom:[{region:'beard',tool:'density',radius:2,strength:1,value:0,
    points:[[.03,1.52,.09]]}],faceGroomPhoto:{mustache:[Array(165).fill(20),null]}})
  return s
}

test('the fingerprint follows ordered welded face triangles across buffers and poses',()=>{
  const original=groomTopology(surface)
  assert.equal(groomTopology({triangles:[...surface.triangles],anchor:[1,2,3]}),original)
  assert.notEqual(groomTopology(other),original)
  assert.notEqual(groomTopology({triangles:[1,3,2,1,3,4]}),original)
  assert.notEqual(groomTopology({triangles:[30000,30001,30002,...surface.triangles]}),original)
  assert.equal(groomTopology({triangles:[...surface.triangles,30000,30001,30002]}),original)
  assert.equal(faceFidelityStudy(project('neutral'),surface).look.fiberRecipe.topology,original)
})

test('sparse saves stay sparse on passive load, inspection and unrelated edits',async()=>{
  const old=painted()
  const legacy=await readProject(await bundle(old))
  const state=structuredClone(legacy)
  Object.assign(state.look,{fiberDebug:'roots',skin:'#ffccee',skinMotionColor:155})
  recordGroomEdit(state,legacy,surface)
  for(const {look} of [state,legacy,await readProject(await bundle(state)),captureFace(state),faceDocument(state.head,state.look)]){
    assert.equal(Object.hasOwn(look,'fiberSeed'),false)
    assert.equal(Object.hasOwn(look,'fiberRecipe'),false)
    assert.equal(groomForSurface(look,surface),look)
  }
  state.look.faceGroom[0].points[0][0]=.04
  recordGroomEdit(state,legacy,surface)
  assert.deepEqual(state.look.fiberRecipe,{version:1,topology:groomTopology(surface)})
  assert.equal(state.look.fiberSeed,0)
  restoreTab(state,legacy,'Hair','Brows & lashes')
  assert.equal(state.look.fiberRecipe,undefined)
  assert.equal(state.look.fiberSeed,undefined)
  state.head.anatomy={left:{hairGauge:20}}
  recordGroomEdit(state,legacy,surface)
  assert.equal(state.look.fiberRecipe.topology,groomTopology(surface))
})

test('seed, recipe and strokes survive project, preset and precision transfer and rebind',async()=>{
  const s=painted()
  const ctx={s,edit:fn=>{const before=structuredClone(s);fn(s);recordGroomEdit(s,before,surface)},
    body:{controls:[],head:{controls:[],expressions:[],rawControls:[],teethControls:[]}}}
  setControls(ctx,[{id:'appearance.fiberSeed',value:65535}])
  assert.throws(()=>setControls(ctx,[{id:'appearance.fiberSeed',value:7.8}]))
  for(const region of ['Neck','Sideburn','Jaw'])
    assert.throws(()=>setControls(ctx,[{id:'appearance.beard'+region+'LengthMm',value:-.5}]))
  const original=structuredClone(s.look)
  const archive=await readProject(await bundle(s))
  const portable=project('neutral'),preset=project('neutral')
  applyFace(portable,parseFace(faceDocument(s.head,s.look),head))
  useFace(preset,checkedRecipe(captureFace(s)))
  for(const {look} of [archive,portable,preset]){
    assert.equal(look.fiberSeed,65535)
    assert.deepEqual(look.fiberRecipe,original.fiberRecipe)
    assert.equal(groomMismatch(look,surface),'')
    assert.match(groomMismatch(look,other),/different face mesh/)
    const incompatible=groomForSurface(look,other)
    assert.equal(incompatible.faceGroom,undefined)
    assert.equal(incompatible.faceGroomPhoto,undefined)
    assert.equal(incompatible.fiberSeed,65535)
    assert.deepEqual(look.faceGroom,original.faceGroom)
    assert.deepEqual(look.faceGroomPhoto,original.faceGroomPhoto)
    bindGroom(look,other)
    assert.equal(groomMismatch(look,other),'')
    assert.deepEqual(groomForSurface(look,other).faceGroom,original.faceGroom)
    assert.equal(look.fiberSeed,65535)
  }
  assert.deepEqual(s.look,original)
})

test('an unknown version can be recovered without dropping edits, malformed metadata is rejected',async()=>{
  const s=painted()
  bindGroom(s.look,surface)
  s.look.fiberRecipe.version=2
  const restored=await readProject(await bundle(s))
  assert.match(groomMismatch(restored.look,surface),/version/)
  assert.equal(groomForSurface(restored.look,surface).faceGroom,undefined)
  assert.deepEqual(restored.look.faceGroom,s.look.faceGroom)
  restored.look.faceFidelity=false
  assert.equal(groomMismatch(restored.look,other),'')
  for(const value of [null,{},[],{version:1,topology:5},{version:0,topology:'ok'},{version:1,topology:'!'}]){
    s.look.fiberRecipe=value
    assert.throws(()=>normalizeProject(s),/recipe/)
  }
  delete s.look.fiberRecipe
  for(const v of [-1,65536,.5,'1',null]){
    s.look.fiberSeed=v
    assert.throws(()=>normalizeProject(s),/fiberSeed/)
  }
})

test('residual five o’clock shadow solo is independent of follicles and fiber shadows',()=>{
  const s=painted()
  s.look.fiberDebug='roots'
  const stage={model:{},onUpdate:new Set(),update(model,look){
    for(const fn of this.onUpdate)look=fn(model,look)??look
    this.look=look
  }}
  const ctx={s,stage,origin:{},tab:'Hair',sub:'Brows & lashes'}
  const view=startGroomInspection(ctx)
  view.solo('stubble')
  const flags=stage.look[groomVisibility]
  assert.equal(flags.stubbleOnly,true)
  assert.equal(flags.follicles,false)
  assert.equal(flags.shadow,false)
  assert.equal(flags.beard,false)
  assert.equal(flags.mustache,false)
  assert.equal(stage.look.fiberDebug,'off')
  assert.equal(s.look.fiberDebug,'roots')
  const resume=view.suspend()
  assert.equal(stage.look,s.look)
  resume()
  assert.deepEqual(stage.look[groomVisibility],flags)
  view.solo('follicles')
  assert.equal(stage.look[groomVisibility].stubble,false)
  view.dispose()
  assert.equal(stage.look,s.look)
})
