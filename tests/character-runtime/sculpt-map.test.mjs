import test from 'node:test'
import assert from 'node:assert/strict'
import {quadMirror,mappedPortrait} from '../../src/character/quad-mirror.js'
import {installSculptMap} from '../../scripts/character-runtime/sculpt-map.mjs'

// Three rows of five vertices, numbered independently of winding.
// An extra body quad touches the bottom row and must stay out of the map.
function sheet(){
  const points=[],quads=[],mirror=[]
  for(let y=0;y<3;y++)for(let x=0;x<5;x++){
    const id=5*y+x
    points.push(x-2+.0001,y,(x-2)**2/5)
    mirror.push(5*y+4-x)
    if(x<4&&y<2)quads.push(id+6,id+5,id,id+1)
  }
  points.push(-2,-1,0,-1,-1,0)
  quads.push(0,15,16,1)
  const body={originMesh:Float32Array.from(points),quads:Uint32Array.from(quads)}
  const spec={face:{petiteFrame:{}},body:{headCount:15},portrait:{mirror}}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify(spec))]])
  return {body,assets,mirror}
}

test('mirroring follows connected oriented quads through a rounded centerline',()=>{
  const {body,mirror}=sheet(),prior=structuredClone(body)
  assert.deepEqual([...quadMirror(body,15)],mirror)
  assert.deepEqual(body,prior)
  // Reverse all face windings and traverse from the other end.
  body.quads.reverse()
  assert.deepEqual([...quadMirror(body,15)],mirror)
})

test('generator rejects ambiguous, disconnected or asymmetric surfaces',()=>{
  const {body}=sheet()
  assert.throws(()=>quadMirror(body,0),/dimensions/)
  assert.throws(()=>quadMirror(body,16),/Disconnected/)
  assert.throws(()=>quadMirror({...body,quads:body.quads.slice(0,4)},15),/seam/)
  body.originMesh[0]-=.5
  assert.throws(()=>quadMirror(body,15),/reflected bind/)
  body.quads[0]=body.quads[1]
  assert.throws(()=>quadMirror(body,15),/oriented/)
})

test('the converted profile has no lookup and older profiles load unchanged',()=>{
  const {body,mirror,assets}=sheet()
  const before=JSON.parse(assets.get('model.json')).portrait
  assert.equal(mappedPortrait(before,body,15),before)
  assert.deepEqual(installSculptMap({body,assets}),{vertices:15,center:3,pairs:6})
  const card=JSON.parse(assets.get('model.json')).portrait
  assert.deepEqual(card,{quadMirror:1})
  assert.deepEqual([...mappedPortrait(card,body,15).mirror],mirror)
  assert.ok(!Object.hasOwn(card,'mirror'))
  assert.throws(()=>mappedPortrait({...card,mirror},body,15),/symmetry source/)
  assert.throws(()=>mappedPortrait({quadMirror:2},body,15),/symmetry source/)
  assert.throws(()=>installSculptMap({body,assets}),/generated mirror/)
})

test('incompatible earlier mirror edits abort offline conversion without mutation',()=>{
  const {body,assets}=sheet()
  const source=JSON.parse(assets.get('model.json'))
  source.portrait.mirror=Array.from({length:15},(_,i)=>i)
  const bytes=Buffer.from(JSON.stringify(source))
  assets.set('model.json',bytes)
  assert.throws(()=>installSculptMap({body,assets}),/mirrored sculpt edits/)
  assert.equal(assets.get('model.json'),bytes)
})
