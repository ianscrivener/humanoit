import test from 'node:test'
import assert from 'node:assert/strict'
import {createReader,canvasMap} from '../../src/metahuman/worker.js'
import {character,characterAsset,archive,manifest,body5,face,png,path} from './fixture.mjs'

const states={body:body5(),face:face(1)}
const solid=(size=32)=>({payload:{method:0},width:size,height:size,stored:new Uint8Array(4*size*size).fill(255)})
const plain=records=>records.forEach(record=>{if(record)record.method=0})
const file=bytes=>({name:'Hero.mhpkg',arrayBuffer:async()=>bytes.slice().buffer})

async function run(bytes,{options,garments}={}){
  const messages=[]
  let handle
  const done=new Promise(resolve=>{
    handle=createReader((message,transfer)=>{
      // Fails like a real postMessage when the message cannot be sent.
      const sent=structuredClone(message,{transfer:transfer??[]})
      messages.push(sent)
      if(sent.result||sent.garments||sent.error!==undefined)resolve({...sent,transferred:transfer??[]})
    },options)
  })
  handle({file:file(bytes),garments})
  return {final:await done,messages}
}

test('a package without compressed data opens without a decompressor',async()=>{
  const {final,messages}=await run(character({states,records:plain,overrides:{face:{Basecolor:path('T_D')}},
    textures:{T_D:{...solid(),payload:{method:0}}}}))
  assert.equal(final.result.states.face.version,1)
  assert.equal(Object.keys(final.images).length,1)
  assert.ok(messages.every(message=>message.id===undefined))
  assert.deepEqual(messages[0],{progress:0})
})

test('the worker checks package size before allocating the archive',async()=>{
  let response
  const read=createReader(message=>{response=message})
  await read({file:{size:256e6+1,arrayBuffer:()=>assert.fail('oversized file read')}})
  assert.match(response.error,/256 MB/)
  const prior=Object.getOwnPropertyDescriptor(navigator,'deviceMemory')
  Object.defineProperty(navigator,'deviceMemory',{configurable:true,value:8})
  try{
    await read({file:{size:1024**3+1,arrayBuffer:()=>assert.fail('oversized file read')}})
    assert.match(response.error,/1 GiB/)
  }finally{
    if(prior)Object.defineProperty(navigator,'deviceMemory',prior)
    else delete navigator.deviceMemory
  }
})

test('compressed states and maps stop the import with the same explanation',async()=>{
  const texture={...solid(),payload:{method:3}}
  for(const bytes of [character({states}),character({states,records:plain,
    overrides:{face:{Basecolor:path('T_D')}},textures:{T_D:texture}})]){
    const {final,messages}=await run(bytes)
    assert.equal(final.code,'compressed')
    assert.match(final.error,/uncompressed character data/)
    assert.equal(final.result,undefined)
    assert.ok(messages.every(message=>message.id===undefined))
  }
})

test('only the maps of the project are sent',async()=>{
  const {final}=await run(character({states,records:plain,
    synthesized:{Normal:png(32,32),Cavity:png(32,32),Body_Basecolor:png(32,32),Chest_Basecolor:png(32,32)},
    overrides:{face:{Basecolor:path('T_D'),Basecolor_Animated_CM1:path('T_N')}},
    textures:{T_D:solid(),T_N:solid()}}))
  assert.deepEqual(Object.keys(final.images),[final.result.slots.Basecolor.texture])
  assert.deepEqual(Object.keys(final.result.synthesized),['Normal'])
  const off=await run(character({states,records:plain,enabled:false,overrides:{face:{Basecolor:path('T_D')}},textures:{T_D:solid()}}))
  assert.deepEqual(off.final.images,{})
})

test('the rows and warnings which go back are capped',async()=>{
  const long='x'.repeat(5000)
  const read=async()=>({result:{report:Array(500).fill({part:long}),warnings:Array(500).fill(long),
    cannotAssemble:long,slots:{}},images:{}})
  const {final}=await run(new Uint8Array(1),{options:{read}})
  const {report,warnings,cannotAssemble}=final.result
  assert.deepEqual([report.length,warnings.length],[200,200])
  assert.deepEqual([report[0].part.length,warnings[0].length,cannotAssemble.length],[300,300,300])
})

test('a package of another kind keeps the words of the reader',async()=>{
  const {final}=await run(character({info:{assetType:'Groom',details:{}}}))
  assert.equal(final.error,'Unsupported or damaged MetaHuman package · hair packages are not supported')
  const outfit=archive({'Hero.uasset':characterAsset()},manifest({assetType:'OutfitClothing'}))
  assert.equal((await run(outfit)).final.error,
    'Unsupported or damaged MetaHuman package · clothing packages are not supported')
})

test('the given encoder gets every map and the progress is counted',async()=>{
  const read=async(bytes,{encode})=>{
    const images={}
    for(const entry of ['a','b'])images[entry]=await encode({entry})
    return {result:{report:[],warnings:[],cannotAssemble:null,slots:{Basecolor:{texture:'b'}}},images}
  }
  const {final,messages}=await run(new Uint8Array(1),{options:{read,encode:async({entry})=>({bytes:new Uint8Array([entry.length])})}})
  assert.deepEqual(messages.filter(m=>m.progress!==undefined).map(m=>m.progress),[0,1,2])
  assert.deepEqual(Object.keys(final.images),['b'])
})

test('running out of memory asks to close other projects',async()=>{
  const read=async()=>{throw new RangeError('Array buffer allocation failed')}
  const {final}=await run(new Uint8Array(1),{options:{read}})
  assert.equal(final.error,'Could not read this package. Close other projects and try again.')
})

// A canvas whose PNG size is bytesPerPixel for every pixel.
function fakeCanvas(bytesPerPixel){
  const made=[]
  class Canvas{
    constructor(width,height){this.width=width;this.height=height;made.push(this)}
    getContext(){return {putImageData:image=>{this.put=image;this.drawn=true},
      drawImage:(source,x,y,w,h)=>{this.drawn=source.drawn&&w===this.width&&h===this.height}}}
    async convertToBlob(){
      // An empty canvas would give a valid PNG of nothing.
      assert.ok(this.drawn,'the canvas is empty')
      const size=this.width*this.height*bytesPerPixel
      return {size,arrayBuffer:async()=>new ArrayBuffer(4)}
    }
  }
  class Pixels{constructor(data,width,height){Object.assign(this,{data,width,height})}}
  return {Canvas,Pixels,made}
}
const image=(width,height,alpha=255)=>{
  const data=new Uint8Array(4*width*height).fill(255)
  data[3]=alpha
  return {data,width,height}
}

test('a map is stored opaque and at most 4K',async()=>{
  const canvas=fakeCanvas(1),input=image(8192,32,128)
  const out=await canvasMap(input,canvas)
  assert.deepEqual([out.width,out.height,out.alpha],[4096,16,true])
  assert.equal(out.deviation,'reduced from 8192×32 to 4096×16')
  assert.equal(input.data[3],255)
  assert.ok(canvas.made.every(c=>c.width===1&&c.height===1))
  const same=await canvasMap(image(32,32),fakeCanvas(1))
  assert.deepEqual([same.width,same.alpha,same.deviation],[32,false,undefined])
})

test('a PNG above 40 MB is made at half the size',async()=>{
  const out=await canvasMap(image(64,64),fakeCanvas(20000))
  assert.deepEqual([out.width,out.height],[32,32])
  assert.match(out.deviation,/^reduced from 64×64 to 32×32 to keep the file under 40 MB$/)
})

const garments=[{slot:'Outfits',item:'/Game/Clothing/WI_Shirt.WI_Shirt'}]
const encode=async()=>({bytes:new Uint8Array(2),width:1,height:1})
const noCharacter=()=>assert.fail('The character is not read again.')

test('the clothing is read on its own request and its arrays are moved to the page',async()=>{
  const wide=new Float32Array([9,1,2,9]),whole=new Uint8Array([1,2])
  let asked
  const clothes=async(pkg,items,tools)=>{
    asked={pkg,items,tools}
    await tools.encode({})
    return [{...items[0],used:[],clothing:{positions:wide.subarray(1,3),maps:{orm:{bytes:whole}}}}]
  }
  const {final,messages}=await run(character({states}),{garments,
    options:{read:noCharacter,clothes,encode}})
  assert.deepEqual(asked.items,garments)
  assert.ok(asked.pkg.read&&asked.tools.hash&&asked.tools.decompress)
  assert.deepEqual(messages.filter(message=>message.progress!==undefined).map(message=>message.progress),[0,1])
  const [{clothing}]=final.garments
  assert.deepEqual([...clothing.positions],[1,2])
  // A view of a larger buffer is sent as its own copy.
  assert.equal(clothing.positions.buffer.byteLength,8)
  assert.equal(final.transferred.length,2)
  assert.equal(wide.buffer.byteLength,16)
})

test('a clothing request which fails says why, including unsupported compressed data',async()=>{
  const failing=async(clothes,options={encode})=>
    (await run(character({states}),{garments,options:{read:noCharacter,clothes,...options}})).final
  assert.equal((await failing(async()=>[],{encode:undefined})).error,'This browser cannot prepare the garment maps.')
  const memory=async()=>{throw new RangeError('Array buffer allocation failed')}
  assert.equal((await failing(memory)).error,'Could not read this package. Close other projects and try again.')
  const asks=async(pkg,items,{decompress})=>decompress({})
  assert.match((await failing(asks)).error,/Compressed MetaHuman data/)
})

test('the first request lists the clothing and reads none of it',async()=>{
  const read=async()=>({result:{report:[],warnings:[],cannotAssemble:null,slots:{},garmentItems:garments},images:{}})
  const {final}=await run(new Uint8Array(1),{options:{read,clothes:()=>assert.fail('Read with the character.')}})
  assert.deepEqual(final.result.garmentItems,garments)
})
