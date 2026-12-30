import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readOBJ} from '../../src/conform/geometry.js'
import {matchTemplate} from '../../src/conform/match.js'
import {nativeChart,surfaceTemplate} from '../../src/conform/surface-template.js'
import {templateOBJ} from '../../src/conform/topology.js'

// A synthetic four-quad sheet. Both halves have a different diagonal on
// their second cell. The last cell crosses a diagonal chart boundary.
function sheet(){
  const triangles=Uint32Array.of(0,1,2,0,2,3,1,4,2,4,5,2,3,2,6,3,6,7,2,5,6,5,8,6)
  const rows=Uint32Array.of(0,1,2,0,2,3,1,4,2,4,5,2,9,10,6,9,6,7,10,11,6,12,8,13)
  const source=Uint32Array.of(0,1,2,3,4,5,6,7,8,3,2,5,5,6)
  const uv=Float32Array.from({length:2*source.length},(_,i)=>i%2?.08+.025*i:.01+.04*i)
  const bytes=Buffer.concat([rows,source,uv].map(a=>Buffer.from(a.buffer)))
  const body={triangles,baseIndex:Uint32Array.from({length:9},(_,i)=>i),layoutBytes:bytes,headEnd:12,vertexCount:9}
  const points=Float32Array.of(0,100,0, 1,100,1, 1,50,2, 0,50,1, 2,100,2, 2,50,1, 1,0,1, 0,0,0, 2,0,3)
  return {body,points}
}
function reverse(mesh){
  const count=mesh.positions.length/3
  return {...mesh,positions:mesh.positions.map((_,i)=>mesh.positions[3*(count-1-Math.floor(i/3))+i%3]),
    triangles:mesh.triangles.map(id=>count-1-id)}
}
const subset=(points,t)=>Float32Array.from({length:3*t.count},(_,i)=>points[3*(t.ids?.[Math.floor(i/3)]??Math.floor(i/3))+i%3])

test('native OBJ sheets preserve both tiles, both diagonals and the split UV corners',()=>{
  const {body,points}=sheet(),chart=nativeChart(body)
  for(const [slot,n,start,end,quads] of [['head',6,0,12,2],['body',6,12,24,1],['combined',9,0,24,3]]){
    const t=surfaceTemplate(chart,slot)
    assert.equal(t.count,n)
    assert.equal(t.triangleCount,(end-start)/3)
    assert.equal(t.faces.length/4,t.triangleCount-quads)
    const positions=subset(points,t),mesh=readOBJ(templateOBJ(t,positions))
    assert.deepEqual(matchTemplate(mesh,t,{byUV:false}).positions,positions)
    assert.deepEqual(matchTemplate(reverse(mesh),t).positions,positions)
    const expected=[],actual=[]
    for(let i=start;i<end;i++){
      const k=chart.indices[i]
      expected.push([body.triangles[i],2*chart.uv[k*2],chart.uv[k*2+1]].join())
    }
    for(const [i,id] of mesh.triangles.entries()){
      const k=mesh.tex[i]
      actual.push([t.ids?.[id]??id,mesh.uv[k*2],mesh.uv[k*2+1]].join())
    }
    assert.deepEqual(actual.sort(),expected.sort())
    const split={...mesh,positions:Float32Array.from({length:3*t.vertex.length},(_,i)=>positions[3*t.vertex[Math.floor(i/3)]+i%3]),
      triangles:mesh.tex,uv:mesh.uv.map((x,i)=>i%2?1-x:x*.5)}
    const fit=matchTemplate(reverse(split),t)
    assert.deepEqual(fit.positions,positions)
    assert.equal(fit.mode,'packed atlas · flipped V')
  }
  assert.equal(body.indices,undefined)
  assert.equal(body.baseIndex.length,9)
  assert.throws(()=>surfaceTemplate({...chart,headEnd:7},'head'),/surface/)
  assert.throws(()=>surfaceTemplate({...chart,indices:chart.indices.with(3,999)},'head'),/corner/)
})

test('body imports retain the historical point mapping only when the new template fails to match',async()=>{
  const {points}=sheet()
  const module=source=>'data:text/javascript,'+encodeURIComponent(source).replaceAll("'",'%27')
  const profile=module(sheet.toString()+';export const readComponent=()=>sheet().body')
  const env=module('export const nativeTemplates=true')
  const memory=module(`
    export const calls=[]
    export function inventory(){calls.push('inventory');return {'layout-body':true}}
    export function converted(key){
      calls.push(key)
      const vertex=Uint32Array.of(0,1,2,3,4,5)
      return {slot:'body',name:'old',count:6,ids:Uint32Array.of(8,6,2,3,7,5),vertex,tex:vertex,
        faces:Int32Array.of(3,2,1,4,2,5,0,1),triangleCount:4,
        uv:Float32Array.of(1.9,.1,1.5,.1,1.5,.7,1.1,.7,1.1,.1,1.9,.7)}
    }
  `)
  const hooks=registerHooks({load(url,ctx,next){
    if(!url.endsWith('/conform/apply.js?sheet')&&!url.endsWith('/conform/topology.js?sheet'))return next(url,ctx)
    const out=next(url,ctx)
    return {...out,source:String(out.source).replace('./topology.js','./topology.js?sheet')
      .replace('import.meta.env?.HUMANOIT_PROFILE_ONLY','true')
      .replace('../character/components.js',env)
      .replace('../character/direct.js',profile)
      .replaceAll('../character/compatibility.js',memory)}
  }})
  try{
    const {preparePart}=await import('../../src/conform/apply.js?sheet')
    const {layout,templatePositions}=await import('../../src/conform/topology.js?sheet')
    const {calls,converted}=await import(memory)
    const old=converted('layout-body')
    calls.length=0
    const current=await layout('body'),p=subset(points,current)
    assert.deepEqual(await templatePositions('body',points.map(v=>v/100)),p)
    const fresh=readOBJ(templateOBJ(current,p))
    assert.deepEqual((await preparePart({},reverse(fresh),'body',{units:'cm'})).positions,p)
    assert.deepEqual(calls,[])
    const previous=readOBJ(templateOBJ(old,subset(points,old)))
    for(const byUV of [true,false]){
      const fit=await preparePart({},byUV?reverse(previous):previous,'body',{units:'cm',byUV})
      assert.deepEqual(fit.ids,old.ids)
      assert.deepEqual(fit.positions,subset(points,old))
    }
    assert.deepEqual(calls,['inventory','layout-body','inventory','layout-body'])
    assert.equal(await layout('body'),current)
    previous.triangles[0]=previous.triangles[1]
    await assert.rejects(preparePart({},previous,'body',{byUV:false}),/connections/)
  }finally{hooks.deregister()}
})
