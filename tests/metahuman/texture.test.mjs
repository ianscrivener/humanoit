import test from 'node:test'
import assert from 'node:assert/strict'
import {deltaTiles,decodeTexture,decodeSource,textureInfo,checkTexture,checkSource,readSharedTexture}
  from '../../src/metahuman/texture.js'
import {textureAsset,decompress,asset,container,struct,int,enumValue} from './fixture.mjs'

const info=(width,height,changes={})=>({width,height,slices:1,mips:1,blocks:0,format:'TSF_BGRA8',compression:'TSCF_UEDELTA',...changes})

// Tile layouts worked out by hand from the rule.
const layouts={
  'small, one tile':[64,64,[[0,64,64]]],
  'largest single tile':[136,136,[[0,136,136]]],
  'narrow':[256,256,[[0,256,128]]],
  'narrow and tall':[16,4096,[[0,16,2048]]],
  'wide, split in columns':[2048,64,[[0,1024,32],[1024,2048,32]]],
  'not square, narrower last column':[1100,128,[[0,560,64],[560,1100,64]]],
  'uneven rows':[1024,100,[[0,1024,34]]],
  // 1156 x 16 has exactly as many pixels as 136 x 136.
  'last size that is one tile':[1156,16,[[0,1156,16]]],
  'first size cut in columns':[1157,16,[[0,592,16],[592,1157,16]]],
  'column width rounded to the nearest byte':[4161,16,[[0,848,16],[848,1696,16],[1696,2544,16],[2544,3392,16],[3392,4161,16]]]
}
for(const [label,[width,height,tiles]] of Object.entries(layouts))test('delta tiles: '+label,()=>{
  assert.deepEqual(deltaTiles(width,height),tiles.map(([from,to,rows])=>({from,to,rows})))
  const pixels=new Uint8Array(width*height*4)
  for(let i=0;i<pixels.length;i++)pixels[i]=(i*31+(i>>7)*17)&255
  const stored=pixels.slice()
  for(const [from,to,rows] of tiles)for(let y=0;y<height;y++){
    if(y%rows===0)continue
    for(let i=(y*width+from)*4;i<(y*width+to)*4;i++)stored[i]=pixels[i]-pixels[i-width*4]
  }
  const rgba=decodeTexture(info(width,height),stored)
  for(let i=0;i<pixels.length;i+=4){
    if(rgba[i]!==pixels[i+2]||rgba[i+1]!==pixels[i+1]||rgba[i+2]!==pixels[i]||rgba[i+3]!==pixels[i+3])
      assert.fail('pixel '+i/4)
  }
})

test('the usual large sizes restart every 32 rows in 1024 pixel columns',()=>{
  for(const side of [4096,8192]){
    const tiles=deltaTiles(side,side)
    assert.equal(tiles.length,side/1024)
    assert(tiles.every(t=>t.rows===32&&t.to-t.from===1024))
  }
})

test('plain source only swaps blue and red',()=>{
  const out=decodeTexture(info(1,2,{compression:'TSCF_None'}),new Uint8Array([1,2,3,4,5,6,7,8]))
  assert.deepEqual(Array.from(out),[3,2,1,4,7,6,5,8])
})

test('anything else is refused',()=>{
  for(const format of ['TSF_G8','TSF_RGBA16'])assert.throws(()=>checkTexture(info(4,4,{format})),/source format/)
  assert.throws(()=>checkTexture(info(4,4,{compression:'TSCF_PNG'})),/source compression/)
  for(const changes of [{slices:6},{mips:3},{blocks:2}])assert.throws(()=>checkTexture(info(4,4,changes)),/layers/)
  for(const [width,height] of [[0,4],[8193,4],[4,undefined]])assert.throws(()=>checkTexture(info(width,height)),/size/)
  assert.throws(()=>decodeTexture(info(4,4),new Uint8Array(63)),/data size/)
})

test('defaults of omitted properties and changed picture settings',()=>{
  const out=textureInfo({Source:{SizeX:2,SizeY:2,Format:'TSF_BGRA8'}})
  assert.deepEqual([out.settings,out.srgb,out.compression,out.mips,out.slices],['TC_Default',true,'TSCF_None',1,1])
  assert.deepEqual(out.changed,[])
  assert.equal(textureInfo({SRGB:false}).srgb,false)
  assert.deepEqual(textureInfo({AdjustHue:1,AdjustBrightness:1,bFlipGreenChannel:true}).changed,['bFlipGreenChannel','AdjustHue'])
})

// The difference rule written out for the other formats: G8 adds bytes, RGBA16
// adds 16 bit values with 0x8080 stored as no difference.
const others={
  'G8 narrow':['TSF_G8',256,256,[[0,256,128]]],
  'G8 narrow up to 4096 bytes':['TSF_G8',4096,16,[[0,4096,8]]],
  'G8 wide':['TSF_G8',8192,8,[[0,4096,8],[4096,8192,8]]],
  'RGBA16 narrow':['TSF_RGBA16',256,256,[[0,256,128]]],
  'RGBA16 wide':['TSF_RGBA16',1024,64,[[0,512,64],[512,1024,64]]]
}
for(const [label,[format,width,height,tiles]] of Object.entries(others))test('delta tiles: '+label,()=>{
  const wide=format==='TSF_RGBA16',values=wide?4:1,bias=wide?0x8080:0
  assert.deepEqual(deltaTiles(width,height,wide?8:1),tiles.map(([from,to,rows])=>({from,to,rows})))
  const line=width*values,pixels=new (wide?Uint16Array:Uint8Array)(line*height)
  for(let i=0;i<pixels.length;i++)pixels[i]=i*31+(i>>7)*1031
  const stored=pixels.slice()
  for(const [from,to,rows] of tiles)for(let y=0;y<height;y++){
    if(y%rows===0)continue
    for(let i=y*line+from*values;i<y*line+to*values;i++)stored[i]=pixels[i]-pixels[i-line]+bias
  }
  // The bytes may start at an odd address.
  const bytes=new Uint8Array(stored.byteLength+1).subarray(1)
  bytes.set(new Uint8Array(stored.buffer))
  const out=decodeSource(info(width,height,{format}),bytes)
  assert.deepEqual([out.channels,out.depth],wide?[4,16]:[1,8])
  assert.equal(Buffer.compare(Buffer.from(out.data.buffer,out.data.byteOffset,out.data.byteLength),Buffer.from(pixels.buffer)),0)
})

test('the other formats are not accepted as a skin texture',()=>{
  for(const format of ['TSF_G8','TSF_RGBA16'])assert.doesNotThrow(()=>checkSource(info(4,4,{format})))
  assert.throws(()=>checkSource(info(4,4,{format:'TSF_RGBA16F'})),/source format/)
  assert.throws(()=>decodeSource(info(4,4,{format:'TSF_RGBA16'}),new Uint8Array(64)),/data size/)
})

const stored=Uint8Array.from({length:4*4*4},(_,i)=>i)
const read=(bytes,options={})=>readSharedTexture(bytes,{name:'map',decompress,...options})

test('a texture asset of its own is read with every check',async()=>{
  const out=await read(textureAsset({stored}))
  assert.deepEqual([out.width,out.height,out.channels,out.depth,out.data[0],out.data[2]],[4,4,4,8,2,0])
  await assert.rejects(read(textureAsset({stored}),{name:'Other'}),/no texture Other/)
  await assert.rejects(read(textureAsset({stored,format:'TSF_BC7'})),/source format/)
  // The size is checked before anything is unpacked.
  await assert.rejects(read(textureAsset({stored,width:8}),{decompress:()=>assert.fail('unpacked')}),/Unsupported texture · data size/)
  await assert.rejects(read(textureAsset({stored,spare:[new Uint8Array(8)]})),/not stored in the file/)
  await assert.rejects(read(asset({exports:[{cls:'Texture2D',name:'Map',props:{}}]})),/size/)
})

// A texture whose listed payload is not that of its pixels.
const listed=(side,format,id,size)=>asset({exports:[{cls:'Texture2D',name:'Map',props:{Source:struct('TextureSource',
  {SizeX:int(side),SizeY:int(side),Format:enumValue('ETextureSourceFormat',format)})}}],
  extraPayloads:[{id,data:container(stored),size}]})

test('an unread description, a wrong payload id and too many bytes are refused',async()=>{
  // The default of the number of mips would pass without a word.
  await assert.rejects(read(textureAsset({stored,source:{NumMips:[['TextProperty'],0,()=>{}]}})),
    /source description was not read/)
  await assert.rejects(read(listed(4,'TSF_BGRA8',new Uint8Array(20),64)),/payload id/)
  // The listed size is that of the picture, and above what may be unpacked.
  await assert.rejects(read(listed(8192,'TSF_RGBA16',new Uint8Array(20),2**29),
    {decompress:()=>assert.fail('unpacked')}),/Unsupported texture · data size/)
})

test('damaged texture data is refused',async()=>{
  await assert.rejects(read(textureAsset({stored}),{hash:()=>new Uint8Array(32)}),/does not match its checksum/)
  await assert.rejects(read(textureAsset({stored,payload:{method:0}}),{hash:()=>new Uint8Array(32)}),/checksum/)
  await assert.rejects(read(textureAsset({stored}),{decompress:({rawSize})=>new Uint8Array(rawSize)}),/checksum/)
  await assert.rejects(read(textureAsset({stored}),{decompress:()=>new Uint8Array(3)}),/wrong size/)
  await assert.rejects(read(textureAsset({stored}).slice(0,-40)),/Unsupported|not stored/)
})
