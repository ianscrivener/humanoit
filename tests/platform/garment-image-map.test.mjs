import assert from 'node:assert/strict'
import test from 'node:test'
import {chromium} from 'playwright-core'
import {readFile} from 'node:fs/promises'
import {crc32} from 'node:zlib'
import {pngTexture} from '../clothing/texture-fixture.mjs'
const metadata='private-location-marker'
function withMetadata(uri){
 const source=Buffer.from(uri.split(',')[1],'base64')
 const payload=Buffer.from('Comment\0'+metadata),name=Buffer.from('tEXt'),n=Buffer.alloc(4),check=Buffer.alloc(4)
 n.writeUInt32BE(payload.length);check.writeUInt32BE(crc32(Buffer.concat([name,payload])))
 return Buffer.concat([source.subarray(0,33),n,name,payload,check,source.subarray(33)]).toString('base64')
}
test('pixel-only browser import strips original metadata and preserves 4K dimensions',{skip:!process.env.CLOTH_WEBGL},async()=>{
 const browser=await chromium.launch({channel:process.env.HUMANOIT_TEST_BROWSER||'chrome',headless:true})
 try{
  const page=await browser.newPage()
  const script=await readFile(new URL('../../src/clothing/image-map.js',import.meta.url),'utf8')
  const header=await readFile(new URL('../../src/platform/image-header.js',import.meta.url),'utf8')
  await page.route('https://garment.test/**',route=>{
   const path=new URL(route.request().url()).pathname
   return route.fulfill({contentType:path.endsWith('.js')?'text/javascript':'text/html',body:path==='/platform/image-header.js'?header:path.endsWith('.js')?script:'<html></html>'})
  })
  await page.goto('https://garment.test/')
  const payload=withMetadata(pngTexture(4096,4096,20))
  const result=await page.evaluate(async binary=>{
   const {imageMap}=await import('/image-map.js')
   const file=new Blob([Uint8Array.from(atob(binary),c=>c.charCodeAt(0))],{type:'image/png'})
   const uri=await imageMap(file),b=await createImageBitmap(await (await fetch(uri)).blob())
   const dimensions=[b.width,b.height];b.close()
   const alpha=document.createElement('canvas');alpha.width=alpha.height=1
   const ctx=alpha.getContext('2d'),data=ctx.createImageData(1,1)
   data.data.set([40,80,120,128]);ctx.putImageData(data,0,0)
   const input=await new Promise(r=>alpha.toBlob(r,'image/png'))
   const sanitized=await imageMap(input)
   const decoded=await createImageBitmap(await (await fetch(sanitized)).blob())
   ctx.clearRect(0,0,1,1);ctx.drawImage(decoded,0,0);decoded.close()
   const opacity=ctx.getImageData(0,0,1,1).data[3]
   // Synthetic EXIF GPS IFD in a real JPEG. No real location is used.
   const jpeg=await new Promise(r=>alpha.toBlob(r,'image/jpeg'))
   const source=new Uint8Array(await jpeg.arrayBuffer()),tiff=new Uint8Array(128),v=new DataView(tiff.buffer)
   tiff.set([73,73,42,0,8,0,0,0])
   v.setUint16(8,1,true);v.setUint16(10,0x8825,true);v.setUint16(12,4,true);v.setUint32(14,1,true);v.setUint32(18,26,true)
   v.setUint16(26,4,true)
   const tag=(p,id,type,count,value)=>{v.setUint16(p,id,true);v.setUint16(p+2,type,true);v.setUint32(p+4,count,true);v.setUint32(p+8,value,true)}
   tag(28,1,2,2,78);tag(40,2,5,3,80);tag(52,3,2,2,87);tag(64,4,5,3,104)
   for(const [offset,values] of [[80,[12,34,56]],[104,[78,9,10]]])for(let i=0;i<3;i++){v.setUint32(offset+i*8,values[i],true);v.setUint32(offset+i*8+4,1,true)}
   const payload=new Uint8Array(6+tiff.length);payload.set([69,120,105,102,0,0]);payload.set(tiff,6)
   const marker=new Uint8Array(4+payload.length);marker.set([255,225,(payload.length+2)>>8,(payload.length+2)&255]);marker.set(payload,4)
   const originalJpeg=new Blob([source.subarray(0,2),marker,source.subarray(2)],{type:'image/jpeg'})
   const jpegSanitized=await imageMap(originalJpeg)
   const exifPresent=atob(jpegSanitized.split(',')[1]).includes('Exif\0\0')
   const oversized=Uint8Array.from(atob(binary),c=>c.charCodeAt(0))
   const headerView=new DataView(oversized.buffer)
   headerView.setUint32(16,100000);headerView.setUint32(20,100000)
   const originalDecoder=window.createImageBitmap
   let decodeCalls=0,oversizedRejected=false
   window.createImageBitmap=(...args)=>{decodeCalls++;return originalDecoder(...args)}
   try{await imageMap(new Blob([oversized],{type:'image/png'}))}catch{oversizedRejected=true}
   finally{window.createImageBitmap=originalDecoder}
   return {uri,dimensions,opacity,exifPresent,decodeCalls,oversizedRejected}
  },payload)
  assert.deepEqual(result.dimensions,[4096,4096])
  assert.ok(!Buffer.from(result.uri.split(',')[1],'base64').includes(metadata))
  assert.notEqual(result.uri.split(',')[1],payload)
  assert.equal(result.opacity,128)
  assert.equal(result.exifPresent,false)
  assert.equal(result.oversizedRejected,true);assert.equal(result.decodeCalls,0)
 }finally{await browser.close()}
})
