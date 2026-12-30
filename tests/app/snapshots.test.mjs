import assert from 'node:assert/strict'
import test from 'node:test'
import {freeze,sameValue} from '../../src/app/snapshots.js'

const character=()=>({
  name:'Synthetic',engine:'epic',targets:{0:170},
  look:{faceMap:'f'.repeat(4096),lipMap:'l'.repeat(4096),hairColor:'#322105'},
  wardrobe:{maps:{knit:'k'.repeat(4096)},items:[
    {id:'a',regions:{whole:{fit:1}},drape:{key:'x',positions:[1,2,3]},
      geometry:{version:1,anchor:'spine_03',parts:[{region:'pin',positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2],uv:[0,0,1,0,0,1]}]}},
    {id:'b',regions:{whole:{fit:2}}}
  ]},
  faceLibrary:[{id:'f1',identity:{weights:[.1,.2]}}],
  head:{pins:[1,2],raw:new Float32Array([1,2,3])},
  solved:null
})

test('unchanged branches are shared and changed paths are copied',()=>{
  const live=character()
  const first=freeze(live)
  assert.notEqual(first,live)
  assert.notEqual(first.wardrobe,live.wardrobe)
  assert.notEqual(first.head.raw,live.head.raw)
  assert.deepEqual(first,structuredClone(live))
  assert.equal(freeze(live,first),first)
  live.wardrobe.items[1].regions.whole.fit=3
  const second=freeze(live,first)
  assert.notEqual(second,first)
  assert.notEqual(second.wardrobe.items[1],first.wardrobe.items[1])
  assert.equal(second.wardrobe.items[0],first.wardrobe.items[0])
  assert.equal(second.wardrobe.items[0].geometry.parts[0].positions,first.wardrobe.items[0].geometry.parts[0].positions)
  assert.equal(second.wardrobe.maps,first.wardrobe.maps)
  assert.equal(second.look,first.look)
  assert.equal(second.faceLibrary,first.faceLibrary)
  assert.equal(second.head.raw,first.head.raw)
  assert.equal(first.wardrobe.items[1].regions.whole.fit,2)
  assert.deepEqual(second,structuredClone(live))
})

test('90 edits retain one shared copy of unchanged mesh and map buffers',()=>{
  const live=character()
  let prev
  const stack=Array.from({length:90},(_,i)=>{
    live.wardrobe.items[1].regions.whole.fit=i
    prev=freeze(live,prev)
    return prev
  })
  assert.equal(new Set(stack.map(s=>s.wardrobe.items[0].geometry.parts[0].positions)).size,1)
  assert.equal(new Set(stack.map(s=>s.look)).size,1)
  assert.equal(new Set(stack.map(s=>s.head.raw)).size,1)
  assert.equal(stack[0].wardrobe.items[1].regions.whole.fit,0)
  assert.equal(stack.at(-1).wardrobe.items[1].regions.whole.fit,89)
  const restored=structuredClone(stack[0])
  restored.wardrobe.items[0].geometry.parts[0].positions[0]=99
  assert.equal(stack[0].wardrobe.items[0].geometry.parts[0].positions[0],0)
})

test('later edits to the live state never reach a snapshot',()=>{
  const live=character()
  const first=freeze(live)
  const copy=structuredClone(first)
  live.head.raw[0]=9
  live.head.pins.push(3)
  live.look.faceMap+='!'
  delete live.look.hairColor
  live.wardrobe.items.pop()
  live.extra={a:1}
  assert.deepEqual(first,copy)
  const second=freeze(live,first)
  assert.deepEqual(second,structuredClone(live))
  assert.deepEqual(Object.keys(second),Object.keys(live))
  assert.deepEqual(first,copy)
})

test('key order, removals and typed array changes break sharing',()=>{
  const prev=freeze({a:1,b:2,c:new Uint8Array([1,2,3])})
  const reordered=freeze({b:2,a:1,c:new Uint8Array([1,2,3])},prev)
  assert.notEqual(reordered,prev)
  assert.deepEqual(Object.keys(reordered),['b','a','c'])
  assert.equal(reordered.c,prev.c)
  const changed=freeze({a:1,b:2,c:new Uint8Array([1,2,4])},prev)
  assert.notEqual(changed.c,prev.c)
  assert.deepEqual([...changed.c],[1,2,4])
  assert.notEqual(freeze({a:1,b:2},prev),prev)
  assert.ok(Object.is(freeze({z:-0},freeze({z:0})).z,-0))
  const own=freeze(JSON.parse('{"__proto__":{"x":1}}'))
  assert.deepEqual(Object.keys(own),['__proto__'])
  assert.equal(Object.getPrototypeOf(own),Object.prototype)
})

test('structural equality matches JSON serialization',()=>{
  const cases=[
    [{a:1,b:[1,2]},{a:1,b:[1,2]}],
    [{a:1,b:2},{b:2,a:1}],
    [{a:undefined,b:1},{b:1}],
    [{a:()=>1},{}],
    [[undefined],[null]],
    [[()=>1],[null]],
    [{n:NaN},{n:null}],
    [{n:Infinity},{n:-Infinity}],
    [{n:0},{n:-0}],
    [{n:1},{n:'1'}],
    [{t:new Float32Array([1,2])},{t:{0:1,1:2}}],
    [{t:new Float32Array([1,2])},{t:new Float32Array([1,3])}],
    [{m:new Map([[1,2]])},{m:{}}],
    [{d:new Date(0)},{d:'1970-01-01T00:00:00.000Z'}],
    [{a:[1,2]},{a:[1,2,3]}],
    [{a:{b:{c:'x'}}},{a:{b:{c:'y'}}}],
    [{a:null},{a:{}}],
    [{a:[]},{a:{}}],
    [{a:true},{a:1}],
    [{a:1,s:[1]},{a:1,s:[2]}],
    [character(),character()]
  ]
  for(const [a,b] of cases)assert.equal(sameValue(a,b),JSON.stringify(a)===JSON.stringify(b),JSON.stringify([a,b]))
  const live=character(),snap=freeze(live)
  live.look.hairColor='#000000'
  assert.equal(sameValue(snap,freeze(live,snap)),false)
})

test('only the root key is skipped',()=>{
  assert.equal(sameValue({solved:[1],a:1},{a:1,solved:[2]},'solved'),true)
  assert.equal(sameValue({solved:[1],a:1},{a:2},'solved'),false)
  assert.equal(sameValue({a:{solved:1}},{a:{solved:2}},'solved'),false)
})

test('typed arrays compare like their JSON form',()=>{
  const pairs=[
    [new Float32Array([1,NaN]),new Float64Array([1,Infinity])],
    [new Float32Array([.1]),new Float64Array([.1])],
    [new Uint8Array([1,2]),new Int16Array([1,2])],
    [new Uint8Array([1,2]),new Uint8Array([1,3])],
    [new Uint8Array([]),new Float32Array([])]
  ]
  for(const [a,b] of pairs)assert.equal(sameValue({a},{a:b}),JSON.stringify({a})===JSON.stringify({a:b}))
})

test('restoring a copied branch keeps later edits out of history',()=>{
  // Cancelling a face drag puts the press state back into the live character.
  const live=character(),press=freeze(live)
  live.head.pins.push(3)
  live.head=structuredClone(press.head)
  live.head.pins.push(4)
  live.head.raw[0]=8
  assert.deepEqual(press.head,character().head)
  assert.deepEqual(freeze(live,press).head.pins,[1,2,4])
})

test('live state never takes a snapshot branch by reference',async()=>{
  const {readdir,readFile}=await import('node:fs/promises')
  const root=new URL('../../src/',import.meta.url)
  const found=[]
  for(const file of await readdir(root,{recursive:true}))if(file.endsWith('.js')){
    const text=await readFile(new URL(file,root),'utf8')
    for(const line of text.split('\n'))
      if(/\b(ctx\.)?s(\.[\w.]+)?=ctx\.pending\.s\b/.test(line)&&!/(const|let) /.test(line))found.push(file+': '+line.trim())
  }
  assert.deepEqual(found,[])
})
