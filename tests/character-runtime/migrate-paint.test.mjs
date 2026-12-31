import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {surfaceTemplate} from '../../src/conform/surface-template.js'

// The stored template comes from private packages, so the module under test
// gets a synthetic one instead.
const hooks=registerHooks({load(url,ctx,next){
  if(!url.endsWith('migrate-paint.js?gutters'))return next(url,ctx)
  const out=next(url,ctx)
  const stub='data:text/javascript,export const layout=async()=>globalThis.gutterTemplate'
  return {...out,source:String(out.source).replace('../conform/topology.js',stub)}
}})
const {fillGutters,migrateTextureMaps,paintTransferPlan}=await import('../../src/character/migrate-paint.js?gutters')
hooks.deregister()

function image(size,texels){
  const data=new Uint8Array(size*size*4)
  for(const [x,y,...rgba] of texels)data.set(rgba,4*(y*size+x))
  return data
}
const texel=(data,size,x,y)=>[...data.subarray(4*(y*size+x),4*(y*size+x)+4)]

test('gutters take the colour of a nearest painted texel and painted texels stay',()=>{
  const size=23
  const sources=[[0,0,10,1,2,255],[22,0,20,3,4,255],[4,9,30,5,6,1],[5,9,40,7,8,128],[17,13,50,9,10,254],[0,22,60,11,12,255]]
  const input=image(size,sources),data=input.slice()
  assert.equal(fillGutters(data,size),data)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const own=texel(input,size,x,y),got=texel(data,size,x,y)
    if(own[3]){
      assert.deepEqual(got,own)
      continue
    }
    const distance=s=>Math.abs(s[0]-x)+Math.abs(s[1]-y)
    const best=Math.min(...sources.map(distance))
    const nearest=sources.filter(s=>distance(s)===best).map(s=>String([...s.slice(2,5),255]))
    assert.ok(nearest.includes(String(got)),x+','+y+' took '+got)
  }
})

test('a fill never wraps over the end of a row',()=>{
  // Next to each other in memory, on opposite sides of the image.
  const right=image(8,[[7,3,200,0,0,255],[0,7,0,200,0,255]])
  assert.deepEqual(texel(fillGutters(right,8),8,0,4),[0,200,0,255])
  const left=image(8,[[0,4,200,0,0,255],[7,0,0,200,0,255]])
  assert.deepEqual(texel(fillGutters(left,8),8,7,3),[0,200,0,255])
})

test('an empty map stays empty',()=>{
  const data=image(8,[])
  data.fill(7,0,3)
  assert.deepEqual(fillGutters(data.slice(),8),data)
})

// Two synthetic hexagons, one per material tile.
function hexagons(){
  const xy=[[0,1],[.8,.5],[.8,-.5],[0,-1],[-.8,-.5],[-.8,.5]]
  const base=[],uv=[],quads=[],triangles=[]
  for(const tile of [0,1]){
    for(const [x,y] of xy){
      base.push(x*30,y*35+80*(1-tile),x*y||0)
      uv.push(.25+.5*tile+.2*x,.5+.4*y)
    }
    for(const start of [0,3]){
      const ids=[0,1,2,3].map(i=>6*tile+(i+start)%6)
      quads.push(...ids)
      triangles.push(ids[0],ids[1],ids[2],ids[0],ids[2],ids[3])
    }
  }
  const indices=Uint32Array.from(triangles),baseIndex=Uint32Array.from({length:12},(_,i)=>i)
  return {indices,triangles:indices,quads:Uint32Array.from(quads),baseIndex,vertexCount:12,headEnd:12,
    base:Float32Array.from(base),uv:Float32Array.from(uv)}
}

// Just enough of the browser: an "image file" is a PNG signature, and a saved
// "PNG" is the raw pixels the canvas was given.
function browser(t,pixels){
  const signature=Uint8Array.of(137,80,78,71,13,10,26,10)
  const canvas=()=>{
    let held
    return {
      getContext:()=>({
        drawImage(source){held=source.pixels},
        getImageData:()=>({data:held.slice()}),
        putImageData(source){held=new Uint8Array(source.data)}
      }),
      // Raw pixels of the largest size pass the file limit, which a PNG of
      // them would not, so only their start is kept.
      toBlob:done=>done(new Blob([held.length>40e6?held.subarray(0,1):held]))
    }
  }
  const stubs={
    document:{createElement:canvas},
    createImageBitmap:async()=>({width:32,height:32,pixels,close(){}}),
    ImageData:class{constructor(data){this.data=data}}
  }
  for(const [name,value] of Object.entries(stubs)){
    const before=Object.getOwnPropertyDescriptor(globalThis,name)
    globalThis[name]=value
    t.after(()=>before?Object.defineProperty(globalThis,name,before):delete globalThis[name])
  }
  return async()=>signature
}

test('a moved map is not smaller than asked, not larger than 4096, and by default 512',async t=>{
  const body=hexagons(),template=surfaceTemplate(body,'combined')
  globalThis.gutterTemplate=template
  t.after(()=>delete globalThis.gutterTemplate)
  const pixels=Uint8Array.from({length:32*32*4},(_,i)=>(i*11+Math.floor(i/17))%256)
  const read=browser(t,pixels)
  const move=async options=>{
    const state={attachments:{mapFaceNormal:{id:'a'}},look:{textureDirectX:true}}
    await migrateTextureMaps(body,state,read,async(bytes,name,meta)=>({bytes,...meta}),options)
    return state.attachments.mapFaceNormal
  }
  for(const [options,size] of [[undefined,512],[{least:1024},1024],[{least:8192},4096]]){
    const moved=await move(options)
    assert.deepEqual([moved.width,moved.height],[size,size])
    if(size===4096)continue
    const expected=paintTransferPlan(body,template,0,size)({data:pixels,size:32,height:32,channels:4,
      collar:false,normal:true,directX:true}).data
    assert.ok(Buffer.from(moved.bytes).equals(expected),String(size))
  }
})

test('only the skin colour maps are filled, and only when asked',async t=>{
  const body=hexagons(),template=surfaceTemplate(body,'combined')
  globalThis.gutterTemplate=template
  t.after(()=>delete globalThis.gutterTemplate)
  // Partly transparent paint, never fully.
  const pixels=Uint8Array.from({length:32*32*4},(_,i)=>i%4===3?1+i%255:(i*7+Math.floor(i/31))%256)
  const read=browser(t,pixels)
  const slots=['mapFaceBaseColor','mapFaceNormal','mapBodyBaseColor','mapBodyNormal','mapChestBaseColor',
    'mapChestNormal','mapBodyUnderwearBaseColor','mapChestUnderwearBaseColor']
  const migrate=async options=>{
    const state={attachments:Object.fromEntries(slots.map(k=>[k,{id:k,name:k+'.png'}])),look:{textureDirectX:false}}
    await migrateTextureMaps(body,state,read,async bytes=>({bytes}),options)
    return state.attachments
  }
  const plain=await migrate(),filled=await migrate({fill:true})
  for(const slot of slots){
    const tile=Number(slot.startsWith('mapBody'))
    const expected=paintTransferPlan(body,template,tile,512)({data:pixels,size:32,height:32,channels:4,
      collar:slot.startsWith('mapChest'),normal:slot.endsWith('Normal'),directX:false}).data
    assert.ok(Buffer.from(plain[slot].bytes).equals(expected),slot+' changed without the option')
    const after=filled[slot].bytes
    if(slot!=='mapFaceBaseColor'&&slot!=='mapBodyBaseColor'){
      assert.ok(Buffer.from(after).equals(expected),slot+' was filled')
      continue
    }
    let empty=0,painted=0
    for(let p=0;p<expected.length;p+=4){
      if(!expected[p+3]){
        empty++
        assert.equal(after[p+3],255,slot+' kept an empty texel')
      }else if(expected[p]!==after[p]||expected[p+1]!==after[p+1]||expected[p+2]!==after[p+2]||expected[p+3]!==after[p+3])painted++
    }
    assert.ok(empty>0,slot+' had no gutter to fill')
    assert.equal(painted,0,slot+' repainted texels')
  }
})

test('a face chroma map and an imported skin map move in one call',async t=>{
  const body=hexagons(),template=surfaceTemplate(body,'combined')
  globalThis.gutterTemplate=template
  t.after(()=>delete globalThis.gutterTemplate)
  // Chroma must be opaque.
  const pixels=Uint8Array.from({length:32*32*4},(_,i)=>i%4===3?255:(i*7+Math.floor(i/31))%256)
  browser(t,pixels)
  // The start of an 8-bit RGBA PNG of 32 by 32, which the chroma check reads.
  const png=Uint8Array.of(137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,32,0,0,0,32,8,6)
  const file=id=>({id,name:id+'.png',width:32,height:32})
  const state={attachments:{mapFaceBaseColor:{...file('color'),origin:'mhpkg'},mapFaceChroma:file('chroma')},look:{textureDirectX:true}}
  await migrateTextureMaps(body,state,async()=>png,async(bytes,name,meta)=>({bytes,...meta}),{fill:true})
  const {mapFaceBaseColor:color,mapFaceChroma:chroma}=state.attachments
  assert.equal(color.origin,'mhpkg')
  assert.equal(chroma.origin,undefined)
  for(const moved of [color,chroma])assert.deepEqual([moved.width,moved.height,moved.chart],[512,512,'petite-v1'])
  const plan=paintTransferPlan(body,template,0,512),source={data:pixels,size:32,height:32,channels:4}
  const painted=plan(source).data
  assert.ok(Buffer.from(chroma.bytes).equals(plan({...source,chroma:true}).data))
  let gutters=0
  for(let p=0;p<painted.length;p+=4)if(!painted[p+3]){
    gutters++
    assert.equal(color.bytes[p+3],255)
    assert.deepEqual([...chroma.bytes.subarray(p,p+4)],[128,128,0,255])
  }
  assert.ok(gutters>0)
})
