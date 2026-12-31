import * as T from 'three'
import test from 'node:test'
import assert from 'node:assert/strict'
import { archetypes, fixtures, makeKit } from '../../src/accessories/catalog.mjs'
import { validateAccessory } from '../../src/accessories/contract.mjs'

const delta = (a, b) => a.map((v,i)=>v-b[i])
const cross = ([x,y,z], [a,b,c]) => [y*c-z*b, z*a-x*c, x*b-y*a]

function checkGeometry(item) {
  validateAccessory(item)
  const used = new Set()
  for (const p of item.parts) {
    const n = p.positions.length/3
    assert.equal(new Set(p.indices).size, n, 'unreferenced vertex in '+p.name)
    const point = i => p.positions.slice(i*3,i*3+3)
    for (let k=0; k<p.indices.length; k+=3) {
      const [a,b,c] = p.indices.slice(k,k+3).map(point)
      assert.ok(Math.hypot(...cross(delta(b,a),delta(c,a)))>1e-12, 'collapsed triangle in '+p.name)
    }
    assert.ok(p.uv.every(x=>x>=0 && x<=1))
    for (let i=0; i<n; i++) {
      const s=4*i
      for (let k=s; k<s+4; k++) if (p.weights[k]>0) used.add(p.joints[k])
      assert.ok(Math.abs(p.weights.slice(s,s+4).reduce((x,y)=>x+y)-1)<1e-7)
      if (p.normals) assert.ok(Math.abs(Math.hypot(...p.normals.slice(3*i,3*i+3))-1)<1e-6)
    }
  }
  assert.equal(used.size, item.joints.length, 'unweighted joint in '+item.id)
}

test('three editable smoke fixtures round-trip with exactly one root each', () => {
  const original=fixtures()
  const examples=JSON.parse(JSON.stringify(original))
  assert.deepEqual(examples,original)
  assert.deepEqual(examples.map(a=>a.kind),['rigid','chain','branch'])
  for (const a of examples) {
    checkGeometry(a)
    assert.equal(a.joints.filter(j=>j.parent<0).length,1)
    assert.equal(a.parts.length,1)
    assert.ok(a.parts[0].positions.length/3<40)
  }
  assert.deepEqual(examples[1].joints.map(j=>j.parent),[-1,0,1])
  assert.deepEqual(examples[2].joints.map(j=>j.parent),[-1,0,0])
})

test('all ten kits have independent palettes, valid UVs, nonzero faces and unique names', () => {
  assert.deepEqual(archetypes,['cat','fox','dog','wolf','bunny','elf','oni','succubus','dragon','merfolk'])
  const all=archetypes.flatMap(key=>makeKit(key))
  for (const a of all) checkGeometry(a)
  for (const names of [all.map(a=>a.id),all.flatMap(a=>a.joints.map(j=>j.name)),
    all.flatMap(a=>a.parts.map(p=>p.name))]) {
    assert.equal(new Set(names).size,names.length)
  }
})

test('symmetry mirrors the bind mesh, normals and winding without negative scale', () => {
  const [l,r]=makeKit('oni')
  assert.equal(l.offset[0],-r.offset[0])
  assert.deepEqual(l.scale,[1,1,1])
  assert.deepEqual(l.scale,r.scale)
  for (const k of ['positions','normals']) {
    assert.deepEqual(r.parts[0][k],l.parts[0][k].map((v,i)=>i%3 || v===0 ? v : -v))
  }
  const [a,b,c]=l.parts[0].indices
  assert.deepEqual(r.parts[0].indices.slice(0,3),[a,c,b])
  assert.deepEqual(r.parts[0].weights,l.parts[0].weights)
})

test('independent lop and shape controls do not mutate the opposite side or earlier kits', () => {
  const basic=makeKit('bunny')
  const edited=makeKit('bunny',{left:{lop:true,length:1.1,bend:12,thickness:.8,lateral:.015}})
  assert.deepEqual(edited[2],basic[2])
  assert.deepEqual(edited[0],basic[0])
  assert.notDeepEqual(edited[1].parts[0].positions,basic[1].parts[0].positions)
  assert.ok(Math.abs(edited[1].offset[0]-basic[1].offset[0]-.015)<1e-12)
  edited[1].joints[0].position[1]=1
  assert.equal(basic[1].joints[0].position[1],0)
  for (const key of ['dog','bunny']) for (const a of makeKit(key,{lop:true})) checkGeometry(a)
})

test('fox fan uses one shared anchored root and up to nine independently posed chains', () => {
  const [fox]=makeKit('fox',{tails:9,segments:24})
  checkGeometry(fox)
  assert.equal(fox.kind,'branch')
  assert.equal(fox.anchor,'pelvis')
  assert.equal(fox.joints.length,217)
  assert.equal(fox.joints.filter(j=>j.parent===0).length,9)
  assert.equal(fox.joints.filter(j=>j.role==='tip').length,9)
  const roots=fox.joints.filter(j=>j.parent===0)
  assert.ok(roots[0].position[0]<0 && roots.at(-1).position[0]>0)
  assert.deepEqual(fox.parts.map(p=>p.material.name),['Undercoat','Guard_hair'])
})

test('wing membrane is pinned to the shoulder, wrist and every rib with no fifth weight', () => {
  for (const a of makeKit('succubus').filter(a=>a.kind==='branch')) {
    assert.equal(a.anchor,'spine_05')
    assert.ok(a.motion.link>0)
    const membrane=a.parts.find(p=>p.material.name==='Flight_membrane')
    assert.ok(membrane.material.opacity<1)
    const bound=new Set(), sizes=new Set()
    for (let i=0; i<membrane.weights.length; i+=4) {
      const weights=membrane.weights.slice(i,i+4)
      sizes.add(weights.filter(w=>w>0).length)
      if (weights[0]===1) bound.add(membrane.joints[i])
    }
    assert.equal(bound.size,a.joints.length)
    assert.equal(Math.max(...sizes),4)
    assert.equal(a.joints.filter(j=>j.role==='rib').length,5)
  }
})

test('ornaments, single horns, jaw tusks and distal digits use explicit native anchors', () => {
  const [horn,...tusks]=makeKit('oni',{horns:1,tusks:true})
  assert.equal(horn.side,'center')
  assert.equal(horn.anchor,'head')
  assert.equal(tusks.length,2)
  for (const a of tusks) {
    checkGeometry(a)
    assert.equal(a.anchor,'FACIAL_C_Jaw')
  }
  assert.equal(makeKit('elf',{jewelry:false}).length,2)
  const claws=makeKit('dragon').filter(a=>a.anchor.includes('_03_'))
  assert.equal(new Set(claws.map(a=>a.anchor)).size,10)
  assert.ok(claws.every(a=>a.kind==='rigid' && /^(thumb|index|middle|ring|pinky)_03_[lr]$/.test(a.anchor)))
})

test('merfolk fins are distinct from the unsupported leg replacement', () => {
  const fins=makeKit('merfolk')
  assert.deepEqual(fins.map(a=>a.anchor),['head','lowerarm_l','head','lowerarm_r'])
  assert.throws(()=>makeKit('merfolk',{lowerBody:true}),/locomotion rig/)
})

test('invalid parameters fail before constructing an unbounded or corrupt palette', () => {
  assert.throws(()=>makeKit('unknown'),/Unknown accessory/)
  for (const input of [{tails:10},{tails:1.5},{segments:2},{segments:25},{length:0},
    {bend:NaN},{left:{lateral:Infinity}},{right:{thickness:-1}},{horns:0},{lop:1}]) {
    assert.throws(()=>makeKit('fox',input))
  }
})

// Exercise the actual host Three.js skinning implementation. These synthetic
// landmarks test deformation, not anatomical fit or contact on a real wearer.
test('default poses and asymmetric hand lifts preserve all ten kits’ triangles',
  async () => {
    const {mountAccessory}=await import('../../src/accessories/runtime.mjs')
    const kits=archetypes.flatMap(key=>makeKit(key))
    kits.push(...makeKit('fox',{tails:5}),...makeKit('bunny',{lop:true}),...makeKit('oni',{tusks:true}))
    const names=[...new Set([...kits.map(a=>a.anchor),'clavicle_l','clavicle_r','hand_l','hand_r'])]
    const frame={
      names, rotations:names.flatMap(()=>[0,0,0,1]),
      joints:names.flatMap(n=>n.startsWith('hand') ? [n==='hand_l' ? .4 : -.4,0,.1] : [0,0,0])
    }
    const parent=new T.Group()
    const x=new T.Vector3(), y=x.clone(), z=x.clone()
    const area=(a,b,c)=>y.subVectors(b,a).cross(z.subVectors(c,a)).length()
    for (const item of kits) {
      const scene=mountAccessory(T,item,parent,frame)
      try {
        await scene.ready
        const first=[]
        let travel=0, minimum=Infinity, maximum=0
        for (const t of [0,.25,.5,.75,1,2,3]) {
          frame.joints[3*names.indexOf('hand_l')+1]=-.5+.34*t
          frame.joints[3*names.indexOf('hand_r')+1]=.5-.34*t
          scene.update(frame,t)
          for (const [index,mesh] of scene.meshes.entries()) {
            const g=mesh.geometry
            const skin=Array.from({length:g.attributes.position.count},(_,i)=>
              mesh.getVertexPosition(i,new T.Vector3()).applyMatrix4(mesh.matrixWorld))
            if (t===0) first[index]=skin
            for (let i=0; i<skin.length; i++) travel=Math.max(travel,skin[i].distanceTo(first[index][i]))
            const ids=g.index.array
            for (let i=0; i<ids.length; i+=3) {
              const a=ids[i], b=ids[i+1], c=ids[i+2]
              x.fromBufferAttribute(g.attributes.position,a)
              y.fromBufferAttribute(g.attributes.position,b).sub(x)
              z.fromBufferAttribute(g.attributes.position,c).sub(x)
              const rest=y.cross(z).length()
              const ratio=area(skin[a],skin[b],skin[c])/rest
              minimum=Math.min(minimum,ratio)
              maximum=Math.max(maximum,ratio)
            }
          }
        }
        assert.ok(minimum>.5 && maximum<2, item.id+' area range '+minimum+'–'+maximum)
        if (item.motion.sway) assert.ok(travel>1e-6, item.id+' did not move')
        if (item.kind==='rigid') assert.ok(travel<1e-8, item.id+' drifted')
      } finally {
        scene.dispose()
      }
      assert.equal(parent.children.length,0)
    }
  })

test('ear lining edges follow complete quads and hoops stay on the generated lobe',()=>{
  for(const key of ['cat','dog','wolf','bunny','fox']){
    for(const ear of makeKit(key).filter(a=>a.id.includes('_ear_'))){
      const lining=ear.parts.find(p=>p.material.name==='Inner_ear')
      const quads=new Map()
      for(let i=0;i<lining.indices.length;i+=3){
        const ids=lining.indices.slice(i,i+3)
        const cell=[0,1].map(axis=>Math.min(...ids.map(id=>lining.uv[id*2+axis]))).join('/')
        quads.set(cell,(quads.get(cell)??0)+1)
      }
      assert.ok(quads.size>0)
      for(const count of quads.values())assert.equal(count,2)
    }
  }
  for(const thickness of [.5,1,1.5]){
    const kit=makeKit('elf',{thickness})
    for(const side of ['left','right']){
      const ear=kit.find(a=>a.id==='elf_ear_'+side)
      const hoop=kit.find(a=>a.id==='elf_hoop_'+side)
      const rim=ear.parts[0].positions.slice(0,3)
      assert.deepEqual(hoop.offset,ear.offset.map((v,k)=>v+rim[k]))
    }
  }
})
