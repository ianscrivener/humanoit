import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readOBJ} from '../../src/conform/geometry.js'
import {surfaceTemplate} from '../../src/conform/surface-template.js'
import {templateOBJ} from '../../src/conform/topology.js'
import {migrateTextureMaps,paintTransferPlan} from '../../src/character/migrate-paint.js'

// Two synthetic hexagons, one per material tile. Three different interior
// edges partition each hexagon into quads without moving a point or a UV.
function hexagons(revision){
  const xy=[[0,1],[.8,.5],[.8,-.5],[0,-1],[-.8,-.5],[-.8,.5]]
  const base=[],uv=[],quads=[],triangles=[]
  for(const tile of [0,1]){
    for(const [x,y] of xy){
      base.push(x*30,y*35+80*(1-tile),x*y||0)
      uv.push(.25+.5*tile+.2*x,.5+.4*y)
    }
    for(const start of [0,3]){
      const ids=[0,1,2,3].map(i=>6*tile+(i+start+revision)%6)
      quads.push(...ids)
      triangles.push(ids[0],ids[1],ids[2],ids[0],ids[2],ids[3])
    }
  }
  const indices=Uint32Array.from(triangles),baseIndex=Uint32Array.from({length:12},(_,i)=>i)
  return {indices,triangles:indices,quads:Uint32Array.from(quads),baseIndex,vertexCount:12,headEnd:12,
    base:Float32Array.from(base),uv:Float32Array.from(uv)}
}
function reverse(mesh){
  const n=mesh.positions.length/3
  return {...mesh,triangles:mesh.triangles.map(i=>n-1-i),
    positions:mesh.positions.map((_,i)=>mesh.positions[3*(n-1-Math.floor(i/3))+i%3])}
}

test('old native templates recover both earlier partitions before consulting the DNA archive',async t=>{
  const module=source=>'data:text/javascript,'+encodeURIComponent(source).replaceAll("'",'%27')
  const runtime=module(hexagons.toString()+`
    export const flows=[],requests=[]
    export function readComponent(){
      const body=hexagons(0)
      const layoutBytes=Buffer.concat([body.indices,body.baseIndex,body.uv].map(a=>Buffer.from(a.buffer)))
      return {...body,layoutBytes,surfaceFlow:2,contours:[],keypoints:[],surface:[],scanSupports:{}}
    }
    export function surfaceFlow(input){
      if(!input.contours||!input.keypoints||!input.surface||!input.scanSupports)throw Error('Lost support constraints')
      const {surfaceFlow:v,quads,triangles,indices}=input
      if(!quads.every((id,i)=>id===hexagons(0).quads[i]))throw Error('Expected original subdivision')
      flows.push(v)
      const next=hexagons(v)
      return {indices:next.indices,triangles:next.triangles,quads:next.quads,chartSource:{quads,triangles,indices}}
    }
    export function inventory(){requests.push('archive');return {}}
  `)
  const hooks=registerHooks({load(url,ctx,next){
    if(!url.endsWith('?revisions'))return next(url,ctx)
    const out=next(url,ctx)
    return {...out,source:String(out.source)
      .replace('./topology.js','./topology.js?revisions')
      .replace('./surface-template.js','./surface-template.js?revisions')
      .replace('import.meta.env?.HUMANOIT_PROFILE_ONLY','true')
      .replace('../character/components.js',module('export const nativeTemplates=true'))
      .replace('../character/direct.js',runtime)
      .replace('../character/surface-flow.js',runtime)
      .replaceAll('../character/compatibility.js',runtime)}
  }})
  t.after(()=>hooks.deregister())
  const {preparePart}=await import('../../src/conform/apply.js?revisions')
  const {layout}=await import('../../src/conform/topology.js?revisions')
  const {flows,requests}=await import(runtime)
  const {base}=hexagons(0)
  const slots=['combined','head','body']
  await Promise.all(slots.map(slot=>layout(slot)))
  assert.deepEqual(flows,[2])
  for(const slot of slots){
    const current=await layout(slot)
    assert.deepEqual(current,surfaceTemplate(hexagons(2),slot))
    const positions=slot==='combined'?base:slot==='head'?base.slice(0,18):base.slice(18)
    for(const revision of [2,1,0]){
      const template=surfaceTemplate(hexagons(revision),slot)
      const mesh=readOBJ(templateOBJ(template,positions))
      for(const byUV of [true,false]){
        const fit=await preparePart({},byUV?reverse(mesh):mesh,slot,{units:'cm',byUV})
        assert.deepEqual(fit.positions,positions)
        assert.deepEqual(fit.ids,current.ids)
      }
      if(slot==='combined'&&revision===2)assert.deepEqual(flows,[2])
      assert.equal(await layout(slot),current)
    }
  }
  assert.deepEqual(flows,[2,1])
  assert.deepEqual(requests,[])
  // Mixing two valid charts in a single file is not a valid revision.
  const mixed=hexagons(1)
  mixed.indices.set(hexagons(0).indices.slice(0,12))
  const mesh=readOBJ(templateOBJ(surfaceTemplate(mixed,'combined'),base))
  await assert.rejects(preparePart({},mesh,'combined',{byUV:false}),/connections/)
  assert.deepEqual(requests,['archive'])
})

test('legacy color and tangent paint use subdivision corners for both fitted revisions',async()=>{
  const original=hexagons(0),template=surfaceTemplate(original,'combined')
  // Mirror each source tile so a normal transfer must change the tangent.
  template.uv=template.uv.map((x,i)=>i%2?x:2*Math.floor(x)+1-x)
  const pixels=Uint8Array.from({length:32*32*4},(_,i)=>(i*7+Math.floor(i/31))%256)
  for(const tile of [0,1]){
    const baseline=paintTransferPlan(original,template,tile,32)
    for(const revision of [1,2]){
      const next=hexagons(revision)
      assert.throws(()=>paintTransferPlan(next,template,tile,32),/corner/)
      const plan=paintTransferPlan({...next,chartSource:original},template,tile,32)
      for(const opts of [{},{normal:true},{normal:true,directX:true},{collar:true}]){
        const input={data:pixels,size:32,channels:4,...opts}
        assert.deepEqual(plan(input),baseline(input))
      }
    }
  }
  const state={attachments:{mapBodyBaseColor:{chart:'petite-v1'},mapFaceNormal:{chart:'petite-v1'}}}
  const fail=()=>assert.fail('A native tile should pass through untouched')
  await migrateTextureMaps({},state,fail,fail)
})
