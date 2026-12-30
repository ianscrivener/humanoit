import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks} from 'node:module'
import {commands,permission} from '../../src/automation/protocol.js'
import {run} from '../../src/automation/controls.js'
import {projectStore} from '../../src/app/project-catalog.js'
import {mannequin} from '../fixtures/mannequin.mjs'

const tool='humanoit_set_pose'
const {inputSchema}=commands[tool]
const options={progress(){},signal:new AbortController().signal}
function editor(){
  const {body,rest,skin}=mannequin()
  body.controls=[]
  const model={rest,skin,positions:rest.positions.slice(),head:rest.head}
  const s={engine:'epic',pose:'relaxed',look:{},detail:{},angles:{hand_l:[2,3,4]},translations:{},
    correctives:false,digits:{left:{},right:{}},dynamics:{},head:{},layers:[]}
  const ctx={body,model,s,undo:[],edit(write,phase){
    assert.equal(phase,'commit')
    this.undo.push(structuredClone(s))
    write(s)
  }}
  const call=(input,opts={})=>run(ctx,tool,inputSchema.parse(input),{...options,...opts})
  return {ctx,call}
}

test('pose arguments distinguish project access, offsets and local rotations',()=>{
  assert.equal(permission(tool,{rotations:{pelvis:[1,2,3]}}),'control')
  assert.equal(permission(tool,{source:'walk.glb'}),'files')
  for(const input of [{},{rotations:{}},{rotations:{pelvis:[0,0,181]}},{rotations:{pelvis:[0,0]}},
    {rotations:{pelvis:[0,0,0]},space:'world'},{frame:1},{source:'clip.glb',frame:-1},
    {source:'a.glb',rotations:{pelvis:[0,0,0]}},{rootOffsetMm:[10,-4001,4]},
    ...['../outside.glb','/tmp/a.glb','sub/file.glb','x.obj','x.fbx','a.glb?a'].map(source=>({source}))])
    assert.equal(inputSchema.safeParse(input).success,false)
})

test('set pose writes one undoable seated pose, partial edits preserve all other joints',()=>{
  const {ctx,call}=editor(),before=structuredClone(ctx.s)
  const rotations={pelvis:[0,0,-4],spine_03:[0,0,-10],index_02_l:[0,0,20],thigh_l:[0,0,95],calf_l:[0,0,-100]}
  assert.deepEqual(call({rotations,space:'local',rootOffsetMm:[0,15,-20]}),{applied:true,joints:5})
  assert.deepEqual(ctx.undo,[before])
  assert.deepEqual(ctx.s.angles,{...before.angles,...rotations})
  assert.deepEqual(ctx.s.translations.root,[0,.015,-.02])
  const ids=['pose.pelvis.z','pose.spine_03.z','pose.index_02_l.z','pose.thigh_l.z','pose.calf_l.z']
  const {controls}=run(ctx,'humanoit_list_controls',{ids,offset:0,limit:5},options)
  assert.deepEqual(controls.map(c=>c.value),[-4,-10,20,95,-100])
  run(ctx,'humanoit_set_controls',{changes:[{id:'pose.calf_l.z',value:-140,expected:-100}]},options)
  assert.equal(ctx.s.angles.calf_l[2],-140)
  call({rotations:{pelvis:[0,0,0]},rootOffsetMm:[0,0,0]})
  assert.deepEqual(ctx.s.translations,{})
  assert.equal(ctx.s.angles.pelvis,undefined)
  assert.equal(ctx.s.angles.index_02_l[2],20)
})

test('invalid joints and active constraints reject the entire edit',()=>{
  const {ctx,call}=editor(),saved=structuredClone(ctx.s)
  const valid={rotations:{pelvis:[0,0,5]}}
  for(const id of ['pelvis_typo','constructor','upperarm_twist_01_r','index_metacarpal_l'])
    assert.throws(()=>call({rotations:{...valid.rotations,[id]:[0,0,10]}}),/Unknown pose joint/)
  for(const lock of [{motion:{loading:true}},{motion:{active:true}},{supports:new Map([['l',1]])},{clothing:{pattern:true}}]){
    Object.assign(ctx,lock)
    assert.throws(()=>call(valid),/Stop motion/)
    for(const k of Object.keys(lock))delete ctx[k]
  }
  assert.deepEqual(ctx.s,saved)
  ctx.s.rig={version:2,mode:'joints'}
  assert.throws(()=>call(valid),/unrigged/)
  assert.equal(ctx.undo.length,0)
})

// A skeletal GLB with two quaternion keys turning the pelvis through 60°.
function animated(){
  const data=new Float32Array([0,1,0,0,0,1,0,0,.5,Math.sqrt(.75)])
  const nodes=[{name:'pelvis',translation:[0,1,0],children:[1,2,5]},{name:'head',translation:[0,.6,0]}]
  for(const side of ['l','r']){
    const i=nodes.length
    nodes.push({name:'thigh_'+side,translation:[side==='l'?.1:-.1,-.05,0],children:[i+1]},
      {name:'calf_'+side,translation:[0,-.4,0],children:[i+2]},{name:'foot_'+side,translation:[0,-.4,0]})
  }
  let doc=JSON.stringify({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes,
    animations:[{samplers:[{input:0,output:1}],channels:[{sampler:0,target:{node:0,path:'rotation'}}]}],
    buffers:[{byteLength:40}],bufferViews:[{buffer:0,byteLength:8},{buffer:0,byteOffset:8,byteLength:32}],
    accessors:[{bufferView:0,componentType:5126,count:2,type:'SCALAR',min:[0],max:[1]},
      {bufferView:1,componentType:5126,count:2,type:'VEC4'}]})
  doc=doc.padEnd(Math.ceil(doc.length/4)*4)
  return new File([new Uint32Array([0x46546c67,2,28+doc.length+40,doc.length,0x4e4f534a]),doc,
    new Uint32Array([40,0x004e4942]),data],'seated.glb')
}

test('GLB keeps the selected editable frame only after permission and character checks',async t=>{
  // Replace private corrective tables for the synthetic mannequin.
  const hooks=registerHooks({load(url,context,next){
    if(url.endsWith('/src/posing/solver-data.js'))return {format:'module',shortCircuit:true,
      source:'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null'}
    if(url.endsWith('/src/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default {}'}
    return next(url,context)
  }})
  t.after(()=>hooks.deregister())
  const {ctx,call}=editor(),before=structuredClone(ctx.s)
  const args={source:'seated.glb',frame:15}
  const read=t.mock.method(projectStore,'readMesh',async()=>animated())
  await assert.rejects(call(args),/project files/)
  assert.equal(read.mock.callCount(),0)
  read.mock.mockImplementationOnce(async()=>{ctx.model={...ctx.model};return animated()})
  await assert.rejects(call(args,{files:true}),/character or folder/)
  await assert.rejects(call({...args,frame:31},{files:true}),/0 to 30/)
  assert.deepEqual(ctx.s,before)
  const result=commands[tool].outputSchema.parse(await call(args,{files:true}))
  assert.equal(result.frame,15)
  assert.equal(result.seconds,.5)
  assert.deepEqual(ctx.undo,[before])
  assert.equal(ctx.s.pose,'a')
  assert.ok(Math.abs(ctx.s.angles.pelvis[2]-30)<1e-4)
  assert.deepEqual(ctx.s.poseOffsets,{})
  call({rotations:{spine_01:[0,0,9]}})
  assert.ok(Math.abs(ctx.s.angles.pelvis[2]-30)<1e-4)
  assert.deepEqual(ctx.s.angles.spine_01,[0,0,9])
})
