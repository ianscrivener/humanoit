import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readOBJ} from '../../src/conform/geometry.js'
import {eyeTemplate,templateOBJ} from '../../src/conform/topology.js'
import {matchTemplate} from '../../src/conform/match.js'

// Two synthetic globes with identical counts, different polygon partitions
// and deliberately scrambled vertex slots.
function globe(slot,old=false){
  const n=old?64:32,rows=768/n,count=770
  const order=Uint16Array.from({length:count},(_,i)=>(13*i+(slot==='eyeLeft'?7:12))%count)
  const point=(r,s)=>r===0?order[0]:r>rows?order[count-1]:order[1+(r-1)*n+s%n]
  const faces=[],triangles=[],positions=new Float32Array(3*count)
  for(let r=0;r<=rows+1;r++)for(let s=0;s<n;s++){
    const t=Math.PI*r/(rows+1),a=2*Math.PI*s/n
    const id=point(r,s)
    positions.set([Math.sin(t)*Math.cos(a)||0,Math.sin(t)*Math.sin(a)||0,Math.cos(t)],id*3)
    if(r>rows)continue
    const b=point(r+1,s),c=point(r+1,s+1),d=point(r,s+1)
    if(r<rows)triangles.push(id,b,c)
    if(r)triangles.push(id,c,d)
    if(!r)faces.push(id,b,c,-1)
    else if(r===rows)faces.push(id,c,d,-1)
    else faces.push(id,b,c,d)
  }
  const vertex=Uint32Array.from({length:count},(_,i)=>i)
  const uv=Float32Array.from({length:count*2},(_,i)=>((i%2?Math.floor(i/56):Math.floor(i/2)%28)+.25)/28)
  return {order,triangles:Uint16Array.from(triangles),positions,
    layout:{slot,name:slot+'_old',count,uv,vertex,tex:vertex,faces:Int32Array.from(faces),triangleCount:1536}}
}
function fixture(){
  const a=globe('eyeLeft'),b=globe('eyeRight')
  return {eyeRings:[a.order,b.order],eyeLeftFaces:a.triangles,eyeRightFaces:b.triangles}
}
function reverse(mesh){
  const n=mesh.positions.length/3
  return {...mesh,triangles:mesh.triangles.map(i=>n-1-i),
    positions:mesh.positions.map((_,i)=>mesh.positions[3*(n-1-Math.floor(i/3))+i%3])}
}

for(const slot of ['eyeLeft','eyeRight'])test(slot+' keeps globe positions welded and supports split, reordered, flipped charts',()=>{
  const db=fixture(),t=eyeTemplate(db,slot),p=globe(slot).positions
  assert.deepEqual(db,fixture())
  assert.equal(t.count,770)
  assert.equal(t.triangleCount,1536)
  const mesh=readOBJ(templateOBJ(t,p))
  assert.deepEqual(mesh.positions,p)
  assert.deepEqual([...mesh.triangles],[...db[slot+'Faces']])
  assert.deepEqual(matchTemplate(mesh,t,{byUV:false}).positions,p)
  assert.deepEqual(matchTemplate(reverse(mesh),t).positions,p)
  const split={...mesh,positions:Float32Array.from({length:t.vertex.length*3},(_,i)=>p[3*t.vertex[Math.floor(i/3)]+i%3]),
    triangles:mesh.tex,uv:mesh.uv.map((x,i)=>i%2?1-x:x*.5)}
  const result=matchTemplate(reverse(split),t)
  assert.deepEqual(result.positions,p)
  assert.equal(result.mode,'packed atlas · flipped V')
  assert.equal(result.split,32)
  split.positions[p.length]+=.1
  assert.throws(()=>matchTemplate(split,t),/seam/)
})

test('invalid ring ordering and triangles crossing the equator are rejected',()=>{
  const db=fixture()
  db.eyeRings[0][0]=db.eyeRings[0][1]
  assert.throws(()=>eyeTemplate(db,'eyeLeft'),/layout/)
  db.eyeRightFaces[0]=db.eyeRings[1].at(-1)
  assert.throws(()=>eyeTemplate(db,'eyeRight'),/face/)
})

test('eye import reads only a matching legacy chart after a failed current match',async()=>{
  const module=source=>'data:text/javascript,'+encodeURIComponent(source).replaceAll("'",'%27')
  const profile=module(globe.toString()+'; export const readComponent='+fixture.toString())
  const memory=module(globe.toString()+`
    export const calls=[]
    export function inventory(){calls.push('inventory');return {'layout-eyeLeft':1,'layout-eyeRight':1}}
    export function converted(key){calls.push(key);return globe(key.slice(7),true).layout}
  `)
  const hooks=registerHooks({load(url,context,next){
    if(!url.endsWith('/conform/apply.js?eye')&&!url.endsWith('/conform/topology.js?eye'))return next(url,context)
    const source=String(next(url,context).source)
      .replace('./topology.js','./topology.js?eye')
      .replace('import.meta.env?.HUMANOIT_PROFILE_ONLY','true')
      .replace('../character/direct.js',profile)
      .replaceAll('../character/compatibility.js',memory)
    return {format:'module',source,shortCircuit:true}
  }})
  try{
    const {preparePart,inferSlot}=await import('../../src/conform/apply.js?eye')
    const {layout}=await import('../../src/conform/topology.js?eye')
    const {calls}=await import(memory)
    for(const side of ['eyeLeft','eyeRight']){
      calls.length=0
      const current=await layout(side),points=globe(side).positions
      const mesh=readOBJ(templateOBJ(current,points))
      let migrated=0
      const old=globe(side,true),mm=old.positions.map(x=>x*10)
      const head={async migrateEye(slot,p){
        assert.equal(slot,side)
        assert.deepEqual(p,mm.map(x=>x*.1))
        migrated++
        return p.map(x=>x+.01)
      }}
      assert.equal(await inferSlot(mesh),side)
      assert.deepEqual((await preparePart({head},mesh,side)).positions,points)
      assert.deepEqual(calls,[])
      const legacy=readOBJ(templateOBJ(old.layout,mm))
      const result=await preparePart({head},reverse(legacy),side,{units:'mm'})
      assert.deepEqual(result.positions,mm.map(x=>x*.1).map(x=>x+.01))
      assert.deepEqual(calls,['inventory','layout-'+side])
      assert.equal(migrated,1)
      assert.deepEqual((await preparePart({head},legacy,side,{units:'mm',byUV:false})).positions,result.positions)
      assert.equal(migrated,2)
      legacy.triangles[0]=legacy.triangles[1]
      await assert.rejects(preparePart({head},legacy,side,{byUV:false}),/connections/)
      assert.equal(migrated,2)
      calls.length=0
      assert.equal(await layout(side),current)
      assert.deepEqual((await preparePart({head},mesh,side)).positions,points)
      assert.deepEqual(calls,[])
    }
  }finally{hooks.deregister()}
})
