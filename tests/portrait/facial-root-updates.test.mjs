import test from 'node:test'
import assert from 'node:assert/strict'
import {activeFacialRoots,createFacialRootUpdater,plantFacialRoots} from '../../src/portrait/facial-roots.js'
import {groomStrokes,normalizeFaceGroom} from '../../src/portrait/face-groom.js'
import {fidelityDefaults} from '../../src/portrait/fidelity-settings.js'
import {photoGrids} from '../../src/portrait/photo-field.js'

// Two cheeks, two upper lip patches and the vermilion exclusion.
function fixture(){
  const anchor=new Float32Array(24049*3),triangles=[]
  for(const [x,y,z,w,h] of [[40,1522,98,16,15],[-56,1522,98,16,15],
    [3,1546,112,16,9],[-19,1546,112,16,9],[-5,1532,114,10,7]]){
    const i=triangles.length
    anchor.set([x,y,z,x+w,y,z,x,y+h,z].map(v=>v*.001),3*i)
    triangles.push(i,i+1,i+2)
  }
  for(const [i,j,y] of [[12104,21062,1.542],[2878,6130,1.53]]){
    anchor.set([0,y,.11],i*3)
    anchor.set([.028,y,.11],j*3)
  }
  const data={anchor,triangles}
  return {anchor,...plantFacialRoots(data),fuzz:plantFacialRoots(data,true).fuzz}
}

function snapshot({roots,shavedRoots,sites,longest}){
  const capture=r=>({...r,flow:{...r.flow,guide:r.flow.guide&&[0,.1,.5,.9,1].map(r.flow.guide)}})
  return {roots:roots.map(capture),shavedRoots:shavedRoots.map(capture),sites,longest}
}

for(const layer of ['beard','mustache','fuzz'])test(layer+' spatial edits equal fresh evaluation across save, undo and restore',()=>{
  const {anchor,[layer]:candidates}=fixture()
  const look={...fidelityDefaults,faceFidelity:true,beardDensity:94,beardLengthMm:8,fuzzDensity:85,faceGroom:[]}
  if(photoGrids[layer]){
    const {width,height}=photoGrids[layer]
    const side=Array.from({length:width*height*3},(_,i)=>[78,22,-44][i%3])
    look.faceGroomPhoto={[layer]:[side,side]}
  }
  const update=createFacialRootUpdater(anchor,layer)
  function check(key='base',source=candidates){
    const result=update(source,look,key)
    assert.deepEqual(snapshot(result),snapshot(activeFacialRoots(anchor,source,look,layer)))
    return result
  }
  const initial=check()
  assert.ok(initial.roots.length>10)
  assert.equal(initial.changed,null)
  const target=initial.roots[0]
  const origin=candidates.find(c=>c.id===target.id).position.toArray()
  const end=[origin[0]+.003,origin[1]+.001,origin[2]]
  const add=(tool,values={},path=[origin])=>look.faceGroom.push(...groomStrokes([path],{
    tool,region:layer,mirror:true,radius:3,strength:100,...values}))
  add('erase')
  const erased=check()
  assert.ok(erased.changed.includes(target.id))
  assert.ok(erased.changed.length<candidates.length/2)
  assert.ok(erased.roots.length<initial.roots.length)
  assert.equal(erased.sites,initial.sites)
  const far=initial.roots.find(r=>!erased.changed.includes(r.id))
  assert.equal(erased.roots.find(r=>r.id===far.id),far)
  add('restore')
  assert.ok(check().roots.some(r=>r.id===target.id))
  add('length',{length:0})
  assert.ok(check().shavedRoots.some(r=>r.id===target.id))
  add('guide',{},[origin,end,[end[0],end[1]+.004,end[2]]])
  const guided=check()
  assert.ok(guided.roots.some(r=>r.guide&&r.id===target.id))
  assert.ok(guided.changed.length<=2) // one nearest follicle per mirrored path
  add('comb',{reverse:true,strength:42},[origin,end])
  check()
  add('part',{},[origin,end])
  check()
  look.faceGroom=normalizeFaceGroom(JSON.parse(JSON.stringify(look.faceGroom)))
  assert.deepEqual(check().changed,[])
  look.faceGroom.splice(-2)
  check()
  look.faceGroom[0].points[0][0]+=.01
  check()
  look.faceGroom.reverse()
  check()
  look.faceGroom=[]
  assert.deepEqual(snapshot(check()),snapshot(initial))
  look[layer+'LengthMm']=0
  assert.equal(check('trim').changed,null)
  assert.equal(check('trim',candidates.slice().reverse()).changed,null)
})
