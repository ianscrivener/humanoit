import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {gzipSync} from 'node:zlib'
import * as T from 'three'
import {gameRigProfiles} from '../../src/rig/game.js'
import {expressionNames} from '../../src/character/expressions.js'
import {rigSupport as fittedRigSupport} from '../../src/epic/exports.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {textureSupport} from '../../src/studio/face-capabilities.js'

const tables={'rig/mapping.json':[],'posing/solver-data.js':{drivers:[],twists:[],count:0,packed:gzipSync(Buffer.alloc(0)).toString('base64')}}
const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default '+JSON.stringify(tables)}
  return next(url,ctx)
}})
const {glb,obj}=await import('../../src/studio/rig-export.js')
const {rigSupport,animationOptions}=await import('../../src/rig/schema.js')
const {exportAnimation}=await import('../../src/rig/local.js')
const {textureBundle}=await import('../../src/studio/material-export.js')
hooks.deregister()

function surface(){
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3))
  geometry.setIndex([0,1,2])
  geometry.computeVertexNormals()
  const body={indices:geometry.index.array,baseIndex:Uint32Array.of(0,1,2),uv:Float32Array.of(0,0,1,0,0,1)}
  const figure={body,geometry,group:new T.Group(),exportNormals:()=>geometry.attributes.normal,surface:{library:{async ready(){}}}}
  return {figure,model:{},look:{}}
}

function skinned(){
  const stage=surface(),{body}=stage.figure
  body.jointNames=['root']
  body.parents=[-1]
  body.skinIndices=new Uint16Array(12)
  body.skinWeights=Float32Array.of(1,0,0,0,1,0,0,0,1,0,0,0)
  stage.model={joints:[0,0,0],rotations:[0,0,0,1]}
  return stage
}

test('a character can assemble its own animation rig without a facial skeleton',async t=>{
  const reader=globalThis.FileReader
  globalThis.FileReader=class {async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}}
  t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader})
  const stage=skinned(),{body}=stage.figure
  body.assemble=rig=>{
    rig.bones[0].name='Assembled'
    return {...rig,skin(){},stats:{joints:1}}
  }
  assert.equal(rigSupport(body,stage.model,'animation').status,'available')
  assert.equal(rigSupport(body,stage.model,'game').status,'unsupported')
  const s={head:{},look:{},attachments:{}}
  stage.update=()=>{}
  const ctx={s,stage,model:stage.model,runtime:{root:body},dom:{busy:{}},snapshot:()=>s,
    fitIdentity:()=>stage.model,draw(){},repaint(){}}
  const bytes=await exportAnimation(ctx,'Triangle',null,null,{textures:false})
  const {scene}=await new GLTFLoader().parseAsync(bytes.buffer,'')
  assert.equal(scene.getObjectByName('Fitted_body').skeleton.bones[0].name,'Assembled')
})

test('two UV tiles need not contain a face',async()=>{
  const stage=skinned(),{body}=stage.figure
  body.uvTiles=['Front','Back']
  assert.equal(rigSupport(body,stage.model,'glb').status,'available')
  for(const faceOnly of [false,true]){
    const support=textureSupport(body,faceOnly)
    assert.equal(support.status,'unsupported')
    assert.match(support.reason,/face tile/i)
    await assert.rejects(textureBundle(stage,32,{faceOnly}),{message:support.reason})
  }
  assert.match(await obj(stage,'Triangle',{}),/^f /m)
  body.uvTiles=['Face','Back']
  assert.equal(textureSupport(body,true).status,'available')
  assert.equal(textureSupport(body).status,'unsupported')
})

test('a static surface exports OBJ without constructing a skeleton',async()=>{
  const stage=surface()
  const text=await obj(stage,'Triangle',{})
  assert.match(text,/^v 1 0 0$/m)
  assert.match(text,/^f 1\/1\/1 2\/2\/2 3\/3\/3$/m)
  for(const kind of ['glb','animation','game']){
    const support=rigSupport(stage.figure.body,stage.model,kind)
    assert.equal(support.status,'unsupported')
    assert.match(support.reason,/joint/i)
    const rig=kind==='glb'?null:{game:kind==='game'}
    await assert.rejects(glb(stage,'Triangle',256,rig),{message:support.reason})
  }
})

test('a posed skin, an animation binding and a game skeleton have separate requirements',()=>{
  const {figure:{body},model}=skinned()
  body.rigSupport=fittedRigSupport
  const support=kind=>rigSupport(body,model,kind)
  assert.match(rigSupport({...body,skinWeights:null},model,'glb').reason,/skin/i)
  assert.equal(support('glb').status,'available')
  assert.match(support('animation').reason,/face/i)
  body.head={binding(){}}
  assert.match(support('animation').reason,/face/i)
  assert.match(support('game').reason,/face/i)
  model.head={raw:Float32Array.of(.5)}
  assert.equal(support('joints').status,'available')
  assert.match(support('shapes').reason,/expression/i)
  const options={multi:true,poseMix:{jawOpen:1}}
  const state={look:{faceFidelity:true},rig:{options}}
  const animation=()=>rigSupport(body,model,'animation',animationOptions(state))
  assert.equal(animation().status,'available')
  options.mixExport=true
  assert.match(animation().reason,/expression/i)
  options.mixExport=false
  options.poseSamples=['jawOpen']
  assert.match(animation().reason,/expression/i)
  delete options.poseSamples
  state.attachments={rigShapes:{faceFidelity:false}}
  assert.match(animation().reason,/expression/i)
  assert.match(support('animation').reason,/expression/i)
  assert.match(support('game').reason,/expression/i)
  body.head.previewPose=()=>{}
  body.head.rawControls=['other']
  assert.match(support('game').reason,/expression/i)
  body.head.mappedExpressions=expressionNames.map(name=>({name,channels:{blink:1}}))
  assert.match(support('game').reason,/expression/i)
  body.head.rawControls=['blink']
  const first=body.head.mappedExpressions[0]
  body.head.mappedExpressions[0]={name:first.name}
  assert.match(support('game').reason,/expression/i)
  body.head.mappedExpressions[0]=body.head.mappedExpressions[1]
  assert.match(support('game').reason,/expression/i)
  body.head.mappedExpressions[0]=first
  assert.match(support('game').reason,/joint/i)
  body.jointNames=Object.keys(gameRigProfiles.mixamo.names).reverse()
  const n=body.jointNames.length
  body.parents=new Int32Array(n).fill(-1)
  model.joints=new Float32Array(3*n)
  model.rotations=new Float32Array(4*n)
  assert.equal(support('game').status,'available')
  body.jointNames.push('pelvis')
  body.parents=[...body.parents,0]
  model.joints=new Float32Array(3*(n+1))
  model.rotations=new Float32Array(4*(n+1))
  assert.equal(support('game').status,'incompatible')
  assert.equal(support('animation').status,'available')
})
