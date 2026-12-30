import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {gzipSync} from 'node:zlib'
import {zipSync} from 'fflate'
import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {measurementRows} from '../../src/app/measurement-report.js'

// A single triangle, joint and accessory. No character package or texture bake.
const tables={'posing/solver-data.js':{drivers:[],twists:[],count:0,packed:gzipSync(Buffer.alloc(0)).toString('base64')}}
const hooks=registerHooks({load(url,ctx,next){
  if(url.endsWith('/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default '+JSON.stringify(tables)}
  return next(url,ctx)
}})
const {glb,obj}=await import('../../src/studio/rig-export.js')
const {normalizeProject,projectFiles,readProject}=await import('../../src/app/storage.js')
const {restoreTab}=await import('../../src/app/reset.js')
hooks.deregister()
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,a+' != '+b)

test('global size survives a project round trip and resets to the unscaled original',async()=>{
  const base=normalizeProject({engine:'epic',preset:'neutral'})
  for(const [input,expected] of [[2,2],[.01,.1],[20,10],['bad',1]]){
    const files=await projectFiles({...base,globalScale:input})
    const state=await readProject(zipSync(files))
    assert.equal(state.globalScale,expected)
    restoreTab(state,base,'Body','Params')
    assert.equal(state.globalScale,base.globalScale)
  }
})

function stage(){
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,.42,0,0,0,1.68,0],3))
  geometry.setAttribute('uv',new T.Float32BufferAttribute([0,0,1,0,0,1],2))
  geometry.setIndex([0,1,2])
  geometry.computeVertexNormals()
  const group=new T.Group(),mesh=new T.Mesh(geometry),pin=new T.Mesh(geometry.clone())
  pin.name='Pin'
  pin.position.set(.1,.2,.3)
  group.add(mesh,pin)
  const body={indices:geometry.index.array,baseIndex:Uint32Array.of(0,1,2),uv:geometry.attributes.uv.array,
    jointNames:['head'],parents:[-1],skinIndices:new Uint16Array(12),
    skinWeights:Float32Array.of(1,0,0,0,1,0,0,0,1,0,0,0)}
  const figure={group,mesh,geometry,body,surface:{library:{ready:async()=>{}}},exportNormals:()=>geometry.attributes.normal}
  return {figure,look:{},model:{joints:[0,1,0],rotations:[0,0,0,1]}}
}

test('global size scales the exported skin, joint and accessory together, once per export',async t=>{
  const reader=globalThis.FileReader
  globalThis.FileReader=class {async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend()}}
  t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader})
  const source=stage()
  for(const [state,scale] of [[{},1],[{globalScale:2},2],[{globalScale:.1},.1],[{globalScale:10},10],[{},1]]){
    const bytes=await glb(source,'Test',512,null,{state,textures:false})
    const {scene}=await new GLTFLoader().parseAsync(bytes.buffer,'')
    scene.updateMatrixWorld(true)
    const body=scene.getObjectByName('Fitted_body')
    const size=new T.Box3().setFromObject(body,true).getSize(new T.Vector3())
    close(size.x,.42*scale)
    close(size.y,1.68*scale)
    close(body.skeleton.bones[0].getWorldPosition(new T.Vector3()).y,scale)
    const pin=scene.getObjectByName('Pin')
    close(pin.localToWorld(new T.Vector3().fromBufferAttribute(pin.geometry.attributes.position,0)).y,.2*scale)
    const vertices=(await obj(source,'Test',state)).split('\n').filter(l=>l.startsWith('v ')).map(l=>l.split(' ').slice(1).map(Number))
    close(vertices[1][0],.42*scale)
    close(vertices[2][1],1.68*scale)
    close(vertices[3][1],.2*scale)
    close(source.figure.geometry.attributes.position.getY(2),1.68)
    assert.equal(source.figure.group.scale.y,1)
  }
})

test('the fitted height and its target stay independent of global size',()=>{
  const body={controls:[{id:0,measure:'height',label:'Height',metric:true}]},model={values:[168]}
  const ctx={body,model,s:{targets:{0:170}},bounds:{}}
  const original=measurementRows(ctx)
  assert.equal(original.length,1)
  ctx.s.globalScale=2
  const [height,scaled]=measurementRows(ctx)
  assert.deepEqual(height,original[0])
  assert.equal(scaled.value,336)
  assert.equal(scaled.unit,'cm')
  assert.equal(scaled.readOnly,true)
})
