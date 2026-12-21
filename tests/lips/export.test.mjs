import test from 'node:test'
import assert from 'node:assert/strict'
import {crc32,inflateSync} from 'node:zlib'
import {unzipSync,strFromU8} from 'fflate'
import {packLipMap} from '../../src/lips/map.js'
import {exportLipMaps} from '../../src/lips/export.js'

function pixels(png,channels){
  const bytes=Buffer.from(png)
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
  let p=8,data
  for(const type of ['IHDR','IDAT','IEND']){
    const n=bytes.readUInt32BE(p),end=p+8+n
    assert.equal(bytes.toString('ascii',p+4,p+8),type)
    assert.equal(crc32(bytes.subarray(p+4,end)),bytes.readUInt32BE(end))
    const chunk=bytes.subarray(p+8,end)
    if(type==='IHDR'){
      assert.equal(chunk.readUInt32BE(),512)
      assert.equal(chunk.readUInt32BE(4),256)
      assert.deepEqual([...chunk.subarray(8)],[8,channels===1?0:2,0,0,0])
    }
    if(type==='IDAT')data=inflateSync(chunk)
    p=end+4
  }
  assert.equal(p,bytes.length)
  const stride=512*channels+1
  assert.equal(data.length,stride*256)
  for(let y=0;y<256;y++)assert.equal(data[y*stride],0)
  return (x,y)=>[...data.subarray(y*stride+x*channels+1,y*stride+(x+1)*channels+1)]
}

test('Lip ZIP preserves linear channels, source, tint settings and independent top/bottom normals',async()=>{
  const map=new Uint8Array(512*256*4)
  for(let i=0;i<512*256;i++){
    const y=Math.floor(i/512)
    map.set([y<128?64:192,i%251,y,255-y],4*i)
  }
  // Single high texel tests normal signs on both tangent axes.
  map[4*(512*70+120)]=255
  const look={lipMap:packLipMap(map,'generated'),lipColor:'#d87796',lipLowerColor:'#f7d9d0',
    lipMapStrength:32,lipFine:0,faceMap:'private',reference:'private'}
  const blob=await exportLipMaps(look)
  assert.equal(blob.type,'application/zip')
  const files=unzipSync(new Uint8Array(await blob.arrayBuffer()))
  const settings=strFromU8(files['material.json']),manifest=JSON.parse(settings)
  assert.equal(manifest.source,'generated')
  assert.equal(manifest.controls.lipColor,look.lipColor)
  assert.equal(manifest.controls.lipLowerColor,look.lipLowerColor)
  assert.equal(manifest.controls.lipMapStrength,32)
  assert(!settings.includes('private')&&!settings.includes('lip1:'))
  const names=['height','pigment-variation','roughness','wetness'].map(n=>n+'.png')
  assert.deepEqual(Object.keys(files).sort(),[...names,'normal.png','material.json'].sort())
  for(const [channel,name] of names.entries()){
    const at=pixels(files[name],1)
    for(const [x,y] of [[0,0],[120,70],[256,127],[256,128],[511,255]]){
      assert.equal(at(x,y)[0],map[4*(512*y+x)+channel])
    }
  }
  const normal=pixels(files['normal.png'],3)
  for(const y of [0,127,128,255])assert.deepEqual(normal(0,y),[128,128,255])
  assert(normal(119,70)[0]<128&&normal(121,70)[0]>128)
  assert(normal(120,69)[1]>128&&normal(120,71)[1]<128)
})

test('Reject absent or corrupt lip detail and invalid color metadata',async()=>{
  await assert.rejects(exportLipMaps({}),/Invalid lip map/)
  await assert.rejects(exportLipMaps({lipMap:'lip1:generated:AAAA'}),/Invalid lip map/)
  const lipMap=packLipMap(new Uint8Array(512*256*4),'photo')
  await assert.rejects(exportLipMaps({lipMap,lipColor:'private'}),/Invalid lip appearance/)
})

test('built-in lip detail exports the live chart with deterministic raw wetness and separate controls',async()=>{
  const {lipTextures}=await import('../../src/portrait/vermilion.js')
  const sampler=lipTextures()
  sampler.update(undefined,true)
  const chart=sampler.uniform.value.image.data
  const bytes=async lipWetness=>new Uint8Array(await (await exportLipMaps({faceFidelity:true,lipWetness})).arrayBuffer())
  const wet=await bytes(100),dry=unzipSync(await bytes(0))
  assert.deepEqual(wet,await bytes(100))
  const maps=unzipSync(wet),manifest=JSON.parse(strFromU8(maps['material.json']))
  assert.equal(manifest.source,'procedural')
  assert.equal(manifest.controls.lipWetness,100)
  assert.deepEqual(maps['wetness.png'],dry['wetness.png'])
  const at=pixels(maps['wetness.png'],1)
  let peak=0
  for(let y=0;y<256;y+=7)for(let x=0;x<512;x+=5){
    const alpha=at(x,y)[0]
    assert.equal(alpha,chart[4*(y*512+x)+3])
    peak=Math.max(peak,alpha)
  }
  assert.ok(peak>195)
  sampler.dispose()
})
