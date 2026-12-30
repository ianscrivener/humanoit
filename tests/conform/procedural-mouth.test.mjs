import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readOBJ} from '../../src/conform/geometry.js'
import {matchTemplate} from '../../src/conform/match.js'
import {dentalTemplate,templateOBJ} from '../../src/conform/topology.js'

// One gum triangle, one detached edge point and three soft points with
// identical wetness. The mask alone cannot identify a reordered triangle.
function fixture(){
  return {
    proceduralMouth:true,
    attachments:Float32Array.of(0,0,0, 2,0,0, 0,2,0, 1,-1,0, 0,0,1, 1,0,1, 0,1,1),
    toothUV:Float32Array.of(0,.85, 1,.85, 0,.91, .5,.83, .5,.4, .5,.4, .5,.4),
    teethFaces:Uint16Array.of(0,1,2, 4,5,6)
  }
}
test('dental OBJ keeps every slot and round-trips reordered points without changing the tissue mask',()=>{
  const db=fixture(),t=dentalTemplate(db)
  assert.deepEqual(db,fixture())
  assert.deepEqual([...t.faces],[0,1,2,-1, 4,5,6,-1, 1,0,3,-1])
  assert.deepEqual(t.uv.slice(0,8),db.toothUV.slice(0,8))
  const m=readOBJ(templateOBJ(t,db.attachments))
  assert.deepEqual(matchTemplate(m,t,{byUV:false}).positions,db.attachments)
  const flipped={...m,positions:m.positions.map((_,i)=>m.positions[3*(t.count-1-Math.floor(i/3))+i%3]),
    triangles:m.triangles.map(i=>t.count-1-i)}
  assert.deepEqual(matchTemplate(flipped,t).positions,db.attachments)
  assert.throws(()=>matchTemplate(flipped,t,{byUV:false}),/connections/)
})
test('isolated points cannot bridge arches or connect a gum to the lining',()=>{
  const db=fixture()
  db.toothUV[7]=.75
  assert.throws(()=>dentalTemplate(db),/Unconnected/)
  db.teethFaces[2]=4
  assert.throws(()=>dentalTemplate(db),/Invalid dental/)
})
test('export and new imports skip legacy records even after an old template import',async()=>{
  const hooks=registerHooks({load(url,context,next){
    if(!url.endsWith('/conform/topology.js?mouth'))return next(url,context)
    const module=source=>'data:text/javascript,'+encodeURIComponent(source).replaceAll("'",'%27')
    const profile=module('export const readComponent='+fixture.toString())
    const memory=module(`
      let n=0
      export const inventory=()=>({'layout-teeth':true,'layout-teeth-8050':true})
      export function converted(key){
        const triangleCount=key==='layout-teeth'?8350:8050
        return {slot:'teeth',count:7,triangleCount,key,n:++n}
      }
    `)
    const source=String(next(url,context).source)
      .replace('import.meta.env?.HUMANOIT_PROFILE_ONLY','true')
      .replace('../character/direct.js',profile)
      .replaceAll('../character/compatibility.js',memory)
    return {format:'module',source,shortCircuit:true}
  }})
  try{
    const {layout}=await import('../../src/conform/topology.js?mouth')
    const t=await layout('teeth')
    assert.equal(t.triangleCount,3)
    assert.equal(await layout('teeth',3),t)
    assert.equal(await layout('teeth',4),t)
    assert.deepEqual(await layout('teeth',8050),{
      slot:'teeth',count:7,triangleCount:8050,key:'layout-teeth-8050',n:1,legacyDental:true
    })
    assert.deepEqual(await layout('teeth',8350),{
      slot:'teeth',count:7,triangleCount:8350,key:'layout-teeth',n:2,legacyDental:true
    })
    assert.equal(await layout('teeth'),t)
    assert.equal(await layout('teeth',3),t)
  }finally{hooks.deregister()}
})

test('only a matching older dental template is converted, after unit and polygon checks',async()=>{
  const hooks=registerHooks({resolve(specifier,context,next){
    if(!context.parentURL?.endsWith('/conform/apply.js?dental')||specifier!=='./topology.js')
      return next(specifier,context)
    const topology=new URL(specifier,context.parentURL).href
    const source=`export * from '${topology}'
      import {dentalTemplate} from '${topology}'
      const fixture=${fixture.toString()}
      export const layout=slot=>({...dentalTemplate(fixture()),slot,legacyDental:slot==='teeth'})`
    return {url:'data:text/javascript,'+encodeURIComponent(source),shortCircuit:true}
  }})
  try{
    const {preparePart}=await import('../../src/conform/apply.js?dental')
    const db=fixture(),t=dentalTemplate(db)
    const mesh=readOBJ(templateOBJ(t,db.attachments.map(x=>x*10)))
    const original=mesh.positions.slice(),options={units:'mm'}
    let calls=0
    const head={async migrateDental(points){
      assert.deepEqual(points,db.attachments)
      calls++
      return points.map(x=>x+1)
    }}
    assert.deepEqual((await preparePart({head},mesh,'teeth',options)).positions,db.attachments.map(x=>x+1))
    assert.deepEqual(mesh.positions,original)
    assert.deepEqual((await preparePart({head:{}},mesh,'teeth',options)).positions,db.attachments)
    assert.deepEqual((await preparePart({head},mesh,'eyeLeft',options)).positions,db.attachments)
    const invalid={...mesh,triangles:mesh.triangles.slice()}
    invalid.triangles[0]=invalid.triangles[1]
    await assert.rejects(preparePart({head},invalid,'teeth',{...options,byUV:false}),/connections/)
    assert.equal(calls,1)
  }finally{hooks.deregister()}
})
