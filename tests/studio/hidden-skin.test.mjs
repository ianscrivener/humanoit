// Which triangles the draw of the body leaves out. Synthetic.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {BufferAttribute,BufferGeometry} from 'three'
import {hiddenSkin} from '../../src/studio/hidden-skin.js'

const record=(count,...vertices)=>{
  const bits=new Uint8Array(Math.ceil(count/8))
  for(const v of vertices)bits[v>>3]|=1<<(v&7)
  return {count,bits:Buffer.from(bits).toString('base64')}
}
function geometry(index,userData={}){
  const out=new BufferGeometry()
  out.setIndex(new BufferAttribute(Uint32Array.from(index),1))
  out.userData=userData
  return out
}
// Draws the mesh and returns the index which the draw would use.
function draw(mesh,material={},shadow=false){
  if(shadow)mesh.onBeforeShadow(null,mesh,null,null,mesh.geometry,material)
  else mesh.onBeforeRender(null,null,null,mesh.geometry,material)
  const used=mesh.geometry.index
  if(shadow)mesh.onAfterShadow()
  else mesh.onAfterRender()
  return used
}
const triangles=used=>Array.from({length:used.count/3},(_,i)=>Array.from(used.array.subarray(3*i,3*i+3)))
  .filter(([a,b,c])=>a!==b&&b!==c)

test('only triangles with all three corners listed are left out, never of the head',()=>{
  const mesh={geometry:geometry([0,1,2, 2,3,4, 4,5,6])},full=mesh.geometry.index
  const skin=hiddenSkin(mesh,2)
  assert.equal(draw(mesh),full)
  skin.set([record(8,0,1,2,3),record(8,4)],8)
  for(const shadow of [false,true]){
    const used=draw(mesh,{},shadow)
    assert.notEqual(used,full)
    // Vertices 0 and 1 are below the head limit.
    assert.deepEqual(triangles(used),[[0,1,2],[4,5,6]])
    assert.equal(mesh.geometry.index,full)
    assert.equal(draw(mesh,{wireframe:true},shadow),full)
  }
  assert.deepEqual(Array.from(full.array),[0,1,2, 2,3,4, 4,5,6])
  skin.set([record(8,4,5,6)],8)
  assert.deepEqual(triangles(draw(mesh)),[[0,1,2],[2,3,4]])
  // A record made for another vertex count hides nothing.
  for(const none of [undefined,[],[record(7,4,5,6)]]){
    skin.set(none,8)
    assert.equal(draw(mesh),full)
  }
})

test('split corners go through the welded numbers and refinement stays visible',()=>{
  const split={geometry:geometry([0,1,2, 3,4,5],{toWelded:Uint32Array.of(2,3,4,4,3,5)})}
  const skin=hiddenSkin(split,0)
  skin.set([record(8,2,3,4)],8)
  assert.deepEqual(triangles(draw(split)),[[3,4,5]])

  // Vertex 3 is a refinement vertex which carries the number of its parent.
  const contact={geometry:geometry([0,1,2, 1,2,3],{toWelded:Uint32Array.of(0,1,2,2),contactLayout:{base:3}})}
  const other=hiddenSkin(contact,0)
  other.set([record(8,0,1,2)],8)
  assert.deepEqual(triangles(draw(contact)),[[1,2,3]])
})

test('a hook chained after it sees the collapsed index',()=>{
  const mesh={geometry:geometry([0,1,2, 3,4,5])},full=mesh.geometry.index
  hiddenSkin(mesh,0).set([record(8,0,1,2)],8)
  const earlier=mesh.onBeforeRender
  let seen
  mesh.onBeforeRender=(...args)=>{
    earlier(...args)
    seen=args[3].index
  }
  assert.equal(draw(mesh),seen)
  assert.deepEqual(triangles(seen),[[3,4,5]])
  assert.equal(mesh.geometry.index,full)
})

// The figure needs a renderer and the character pack, so read its source for the
// order which lets the shadows of fibres chain the hook, and for the two calls.
test('the figure installs it before the fibre shadows, restores and sets it',async()=>{
  const source=await readFile(new URL('../../src/studio/figure.js',import.meta.url),'utf8')
  const at=source.indexOf('hiddenSkin(mesh,')
  assert.ok(at>0&&at<source.indexOf('fiberShadows(mesh,'))
  assert.match(source,/function show\(source\)\{\s*underCloth\.restore\(\)/)
  assert.match(source,/underCloth\.set\(look\.hiddenSkin,m\.positions\.length\/3\)/)
})

test('the copy follows the index, its draw range and a draw which failed',()=>{
  const mesh={geometry:geometry([0,1,2, 3,4,5])},full=mesh.geometry.index
  const skin=hiddenSkin(mesh,0)
  skin.set([record(8,0,1,2)],8)
  const first=draw(mesh),version=first.version
  assert.deepEqual(triangles(first),[[3,4,5]])
  assert.equal(draw(mesh),first)
  assert.equal(first.version,version)
  full.array.set([3,4,5, 0,1,2])
  full.needsUpdate=true
  assert.deepEqual(triangles(draw(mesh)),[[3,4,5]])
  mesh.geometry.setDrawRange(0,3)
  assert.deepEqual(triangles(draw(mesh)),[[3,4,5],[0,1,2]])
  // No "after" hook: the next draw, or show(), puts the index back.
  mesh.onBeforeRender(null,null,null,mesh.geometry,{})
  mesh.onBeforeShadow(null,mesh,null,null,mesh.geometry,{})
  skin.restore()
  assert.equal(mesh.geometry.index,full)
})
