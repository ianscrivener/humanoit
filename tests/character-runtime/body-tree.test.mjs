import test from 'node:test'
import assert from 'node:assert/strict'
import {readArray} from '../../src/character/arrays.js'
import {checkRig} from '../../src/character/bind.js'
import {buildBodyParents,controlFrame,visitBodyAnatomy} from '../../src/character/body-tree.js'
import {twistJoints} from '../../src/character/anatomy.js'
import {installBodyTree,installSegmentTree} from '../../scripts/character-runtime/body-tree.mjs'
import {repack} from '../../scripts/character-runtime/procedural-mouth.mjs'

// Use a synthetic breadth-first layout, deliberately unrelated to the
// visitor's construction order. The parent handles here are objects.
function fixture({duplicate=false}={}){
  const nodes=[]
  visitBodyAnatomy((name,parent)=>{
    const node={name,parent,depth:parent===-1?0:parent.depth+1}
    nodes.push(node)
    return node
  })
  nodes.sort((a,b)=>a.depth-b.depth||(a.name<b.name?1:-1))
  const jointNames=nodes.map(node=>node.name)
  const parents=Int16Array.from(nodes,node=>nodes.indexOf(node.parent))
  const body={
    vertexCount:3,jointNames,parents,
    offsets:Uint32Array.of(0,1,2,3),jointIds:Uint16Array.of(1,1,2),weights:Float32Array.of(1,1,1),
    jointRotation:Float64Array.from({length:4*nodes.length},(_,k)=>k%4===3?1:0)
  }
  const layers=duplicate?Buffer.from(parents.buffer):Buffer.alloc(12,57)
  const parameters={offsets:['u4'],jointIds:['u2'],weights:['f4'],parents:['i2'],jointRotation:['f8']}
  const shape={layerBytes:layers.length,bodySupport:1,bodyFrames:{version:1},parameters,jointNames,vertexCount:3}
  const packed=repack(shape,Buffer.alloc(0),layers,body)
  const assets=new Map([['model.json',Buffer.from(JSON.stringify({body:shape}))],['body.student',packed]])
  return {body,assets}
}

test('body anatomy resolves bilateral joints in arbitrary parent-first channel order',()=>{
  const {jointNames,parents}=fixture().body
  const actual=buildBodyParents(jointNames)
  assert.deepEqual(actual,parents)
  const parent=name=>jointNames[actual[jointNames.indexOf(name)]]
  assert.equal(actual[0],-1)
  assert.equal(parent('pelvis'),'root')
  assert.equal(parent('head'),'neck_02')
  for(const side of ['_l','_r']){
    assert.equal(parent('hand'+side),'lowerarm'+side)
    assert.equal(parent('upperarm_bicep'+side),'upperarm_twist_02'+side)
    assert.equal(parent('thumb_01'+side),'hand'+side)
    assert.equal(parent('thumb_02_mcp'+side),'thumb_02_half'+side)
    assert.equal(parent('index_01'+side),'index_metacarpal'+side)
    assert.equal(parent('index_02_dip'+side),'index_03_half'+side)
    assert.equal(parent('thigh'+side),'pelvis')
    assert.equal(parent('calf_knee'+side),'calf_correctiveRoot'+side)
    assert.equal(parent('bigtoe_02'+side),'bigtoe_01'+side)
  }
})

test('missing, duplicate, unsupported or wrongly ordered anatomy is rejected',()=>{
  const {jointNames}=fixture().body
  const swapped=jointNames.slice()
  const a=swapped.indexOf('lowerarm_l'),b=swapped.indexOf('hand_l')
  ;[swapped[a],swapped[b]]=[swapped[b],swapped[a]]
  for(const invalid of [
    null,[],jointNames.slice(1),jointNames.slice(0,-1),[...jointNames,'extra'],swapped,
    jointNames.with(2,jointNames[1]),jointNames.with(5,'unrecognized')
  ])assert.throws(()=>buildBodyParents(invalid),/body joint/)
})

test('the same rig can be loaded with either stored or generated parents, never both',()=>{
  const model=fixture(),{body,assets}=model
  const info=()=>({id:'body',student:[{position:true}],...JSON.parse(assets.get('model.json')).body})
  const packed=info()
  checkRig(packed,structuredClone(body))
  const {parents,...input}=body
  assert.throws(()=>checkRig({...packed,parameters:{}},{...input}),/Missing learned rig field/)
  installBodyTree(model)
  const fitted=info()
  assert.throws(()=>checkRig({...fitted,bodyTree:3},{...input}),/procedural body hierarchy/)
  assert.throws(()=>checkRig({...fitted,id:'face'},{...input}),/procedural body hierarchy/)
  assert.throws(()=>checkRig({...packed,bodyTree:1},{...input}),/procedural body hierarchy/)
  assert.throws(()=>checkRig(fitted,{...body}),/procedural body hierarchy/)
  assert.throws(()=>checkRig({...fitted,bodyTree:undefined},{...input}),/Missing learned rig field parents/)
  checkRig(fitted,input)
  assert.deepEqual(input.parents,parents)
})

test('conversion removes the raw hierarchy and preserves every other body field',()=>{
  const model=fixture(),{body,assets}=model
  const input=assets.get('body.student'),prior=structuredClone(body)
  const summary=installBodyTree(model)
  assert.deepEqual(body,prior)
  assert.deepEqual(summary,{generated:body.jointNames.length,removed:body.parents.byteLength})
  const shape=JSON.parse(assets.get('model.json')).body
  const output=assets.get('body.student'),pattern=Buffer.from(body.parents.buffer)
  assert.equal(shape.bodyTree,1)
  assert(!Object.hasOwn(shape.parameters,'parents'))
  assert(input.includes(pattern))
  assert(!output.includes(pattern))
  assert.equal(output.length,input.length-pattern.length)
  assert.deepEqual(output.subarray(0,shape.layerBytes),input.subarray(0,shape.layerBytes))
  for(const [key,span] of Object.entries(shape.parameters))assert.deepEqual(readArray(output,span),body[key])
  assert.deepEqual(buildBodyParents(shape.jointNames),body.parents)
  assert.throws(()=>installBodyTree(model),/fitted body/)
})

test('stale source, incompatible links and hidden parent copies fail without modifying either asset',()=>{
  const edit=(m,change)=>{
    const data=JSON.parse(m.assets.get('model.json'))
    change(data.body)
    m.assets.set('model.json',Buffer.from(JSON.stringify(data)))
  }
  for(const mutate of [
    m=>m.body.jointNames.reverse(),
    m=>m.body.weights.fill(0),
    m=>m.body.parents.fill(0),
    m=>edit(m,s=>s.bodySupport=2),
    m=>edit(m,s=>s.parameters.parents[1]++),
    m=>edit(m,s=>s.parameters.extra=['i2',0,1]),
    m=>m.assets.set('body.student',Buffer.concat([m.assets.get('body.student'),Buffer.alloc(4)])),
    m=>{
      const shape=JSON.parse(m.assets.get('model.json')).body
      const stored=readArray(m.assets.get('body.student'),shape.parameters.parents)
      const id=m.body.jointNames.indexOf('hand_l')
      stored[id]=m.body.parents[id]=0
    },
    m=>Object.assign(m,fixture({duplicate:true}))
  ]){
    const model=fixture()
    mutate(model)
    const prior=Array.from(model.assets,([key,value])=>[key,Buffer.from(value)])
    assert.throws(()=>installBodyTree(model),/body/)
    for(const [key,value] of prior)assert.deepEqual(model.assets.get(key),value)
  }
})

function anatomicalFixture(){
  const model=fixture()
  installBodyTree(model)
  model.pose={twists:twistJoints(model.body.jointNames),rows:new Uint16Array()}
  return model
}

test('segment attachments change the physical parent and preserve every authored frame',()=>{
  const model=anatomicalFixture(),{body,assets}=model
  const student=assets.get('body.student')
  const {parents,...input}=body
  const summary=installSegmentTree(model)
  const shape=JSON.parse(assets.get('model.json')).body
  assert.equal(shape.bodyTree,2)
  assert.equal(assets.get('body.student'),student)
  assert.deepEqual(summary,{changed:46,pivots:18,total:body.jointNames.length})
  assert.equal(shape.parameters.parents,undefined)
  assert.equal(shape.parameters.segmentDrivers,undefined)
  const info={id:'body',student:[{position:true}],...shape}
  assert.throws(()=>checkRig(info,{...input,segmentDrivers:{}}),/procedural body hierarchy/)
  checkRig(info,input)
  const names=input.jointNames
  assert.equal(input.parents.filter((p,i)=>parents[i]!==p).length,46)
  for(const [i,p] of input.parents.entries()){
    assert.equal(controlFrame(input,i),parents[i])
    if(parents[i]===p)continue
    assert.equal(parents[parents[i]],p)
    assert(!parents.includes(i))
    assert.match(names[p],/^(upperarm|lowerarm|thigh|calf)_[lr]$/)
    assert.equal(names[p].slice(-2),names[i].slice(-2))
  }
  assert.throws(()=>installSegmentTree(model),/anatomical body/)
})

test('segment conversion rejects stale data and controls with predicted scale atomically',()=>{
  for(const mutate of [
    ({body})=>body.parents.fill(0),
    ({body})=>body.jointNames.reverse(),
    ({pose})=>pose.twists={},
    ({body,pose})=>pose.rows=Uint16Array.of(9*body.jointNames.indexOf('thigh_twist_01_l')+7)
  ]){
    const model=anatomicalFixture(),before=[...model.assets]
    mutate(model)
    assert.throws(()=>installSegmentTree(model),/anatomical body|segment control/)
    assert.deepEqual([...model.assets],before)
  }
})
