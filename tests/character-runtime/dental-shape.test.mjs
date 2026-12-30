import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3} from 'three'
import {generateDental} from '../../scripts/character-runtime/dental-shape.mjs'
import {buildDentition} from '../../src/head/dentition.js'
import {editedCrowns} from '../../src/head/dental-identity.js'
import {dentalTemplate,templateOBJ} from '../../src/conform/topology.js'
import {readOBJ} from '../../src/conform/geometry.js'
import {matchTemplate} from '../../src/conform/match.js'

const data=generateDental()
const {positions,triangles,uv,pins}=data
const count=positions.length/3
const point=i=>new Vector3().fromArray(positions,3*i)
const key=(p,i)=>p.subarray(3*i,3*i+3).join(',')

test('the control mesh samples every crown and both gum cuffs from the rendered arches',()=>{
  assert.deepEqual(generateDental(),data)
  assert.equal(count,3287)
  assert.equal(uv.length,2*count)
  assert.equal(new Set(triangles).size,count)
  assert.equal(new Set(Array.from({length:count},(_,i)=>key(positions,i))).size,count)
  const visible=buildDentition(),groups=new Map()
  for(const {start,end} of visible.crowns)for(let i=start;i<end;i++)groups.set(key(visible.positions,i),start)
  for(const {gums,wall} of visible.arches)for(let i=gums;i<wall;i++)groups.set(key(visible.positions,i),gums)
  const parts=Array.from({length:count},(_,i)=>groups.get(key(positions,i)))
  assert.equal(new Set(parts).size,30)
  assert.ok(!parts.includes(undefined))
  const edges=new Set(),volumes=new Map()
  for(let i=0;i<triangles.length;i+=3){
    const [a,b,c]=triangles.subarray(i,i+3),id=parts[a]
    assert.equal(id,parts[b])
    assert.equal(id,parts[c])
    for(const [x,y] of [[a,b],[b,c],[c,a]]){
      const edge=x*count+y
      assert.ok(!edges.has(edge))
      edges.add(edge)
    }
    const p=point(a),n=point(b).sub(p).cross(point(c).sub(p))
    assert.ok(n.length()>1e-10)
    volumes.set(id,(volumes.get(id)??0)+p.dot(n)/6)
  }
  // Every edge has exactly one opposite and every shell winds outward.
  for(const k of edges)assert.ok(edges.has((k%count)*count+Math.floor(k/count)))
  for(const volume of volumes.values())assert.ok(volume>0)
  for(const [jaw,arch] of visible.arches.entries()){
    for(const id of pins[jaw])assert.equal(parts[id],arch.gums)
  }
})

test('jaw pins span each arch and remain clear of the crown editing mask',()=>{
  const db={native:positions.map(v=>100*v),toothUV:uv,fit:[1,0,0,0,0,1,0,0,0,0,1,0]}
  const edited=editedCrowns(db,0,count)
  assert.ok(edited.size>0)
  for(const [jaw,ids] of pins.entries()){
    const [a,b,c]=ids.map(point)
    assert.ok(a.x<-.020&&b.x>.020&&Math.abs(c.x)<.001)
    assert.ok(Math.abs(a.z-b.z)<.001&&c.z-a.z>.030)
    for(const id of ids){
      assert.ok(!edited.has(id))
      assert.ok(Math.abs(point(id).y-(jaw?1.526:1.550))<.003)
      assert.equal(uv[2*id+1]>.801,!jaw)
    }
  }
})

test('stable arch UVs recover every control after a point-reordered OBJ round trip',()=>{
  for(let i=0;i<count;i++){
    const u=uv[2*i],v=uv[2*i+1]
    assert.ok(u>0&&u<1)
    assert.ok(i<1646?v>.83&&v<.99:v>.62&&v<.79)
  }
  const attachments=positions.map(v=>100*v)
  const layout=dentalTemplate({attachments,toothUV:uv,teethFaces:triangles})
  const obj=readOBJ(templateOBJ(layout,attachments))
  assert.deepEqual(matchTemplate(obj,layout,{byUV:false}).positions,attachments)
  const flipped={...obj,positions:obj.positions.map((_,i)=>obj.positions[3*(count-1-Math.floor(i/3))+i%3]),
    triangles:obj.triangles.map(i=>count-1-i)}
  assert.deepEqual(matchTemplate(flipped,layout).positions,attachments)
})
