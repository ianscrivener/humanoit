// Decode private images with MediaPipe's installed Face landmarks package.
// The synthetic loopback page has no editor, disk catalogue or network route.
import {createHash} from 'node:crypto'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {crc32,deflateSync} from 'node:zlib'
import {chromium} from 'playwright-core'
import {models} from '../../../../services/package-catalog.mjs'
import {read} from '../../normal-study/private.mjs'

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const installed=join(homedir(),'Humanoit/PrivateAssets/Packages/face.task')
export async function readFaces(files,face=installed){
  if(!Array.isArray(files)||!files.length||files.length>5)throw Error('Choose one to five private reference images.')
  const task=await read(face,models.face.bytes)
  if(task.length!==models.face.bytes||hash(task)!==models.face.sha256)
    throw Error('Install Face landmarks in Settings → Integrations → Packages.')
  const pkg='@mediapipe/tasks-vision',origin='http://127.0.0.1'
  const routes=new Map([['/',{body:'<!doctype html>',contentType:'text/html'}],['/face',{body:task,contentType:'application/octet-stream'}]])
  for(const [url,suffix,contentType] of [['/vision.js','','text/javascript'],
    ['/loader.js','/vision_wasm_internal.js','text/javascript'],['/core.wasm','/vision_wasm_internal.wasm','application/wasm']])
    routes.set(url,{path:fileURLToPath(import.meta.resolve(pkg+suffix)),contentType})
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const page=await browser.newPage({serviceWorkers:'block'})
    await page.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url())
      const response=url.origin===origin&&request.method()==='GET'&&routes.get(url.pathname)
      return response?route.fulfill(response):route.abort()
    })
    await page.goto(origin+'/')
    const model=await page.evaluateHandle(async()=>{
      const {FaceLandmarker}=await import('/vision.js')
      return FaceLandmarker.createFromOptions({wasmLoaderPath:'/loader.js',wasmBinaryPath:'/core.wasm'},{
        baseOptions:{modelAssetBuffer:new Uint8Array(await (await fetch('/face')).arrayBuffer()),delegate:'CPU'},
        numFaces:2,minFaceDetectionConfidence:.18,minFacePresenceConfidence:.25,runningMode:'IMAGE'
      })
    })
    const out=[]
    for(const file of files){
      const bytes=await read(file,32e6)
      routes.set('/image',{body:bytes,contentType:'application/octet-stream',headers:{'Cache-Control':'no-store'}})
      const {width,height,points,rgba}=await page.evaluate(async model=>{
        const image=await createImageBitmap(await (await fetch('/image',{cache:'no-store'})).blob())
        const {width,height}=image
        if(Math.min(width,height)<128||width*height>16e6)throw Error('Use a clear face up to 16 megapixels.')
        const canvas=document.createElement('canvas')
        canvas.width=width;canvas.height=height
        const ctx=canvas.getContext('2d',{willReadFrequently:true})
        ctx.drawImage(image,0,0)
        image.close()
        const data=ctx.getImageData(0,0,width,height).data
        let points=[]
        for(const scale of [1,.8,1.18,.64]){
          const x=.5*(1-scale)*width,y=.5*(1-scale)*height
          const tile=document.createElement('canvas')
          tile.width=Math.ceil(width*scale/4)*4;tile.height=Math.round(height*scale)
          tile.getContext('2d').drawImage(canvas,-x,-y)
          const faces=model.detect(tile).faceLandmarks
          if(faces.length>1)throw Error('Use a single face per image.')
          if(faces.length===1){
            points=faces[0].map(p=>[p.x*tile.width+x,p.y*tile.height+y])
            break
          }
        }
        const chunks=[]
        for(let i=0;i<data.length;i+=32768)chunks.push(String.fromCharCode(...data.subarray(i,i+32768)))
        return {width,height,points,rgba:btoa(chunks.join(''))}
      },model)
      out.push({width,height,points,data:Buffer.from(rgba,'base64'),sha256:hash(bytes)})
    }
    await model.evaluate(m=>m.close())
    return out
  }finally{await browser.close()}
}

// No gamma or colour profile. A gray byte is a linear relative amount.
export function png(width,height,data){
  const stride=data.length/height,channels=stride/width
  if(!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||![1,4].includes(channels)||
    ![width,height].every(v=>Number.isInteger(v)&&v>0)||width*height>16e6)throw Error('Invalid pixel grid.')
  const header=Buffer.alloc(13),body=Buffer.alloc(height*(stride+1))
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=channels===1?0:6
  for(let row=0;row<height;row++)body.set(data.subarray(row*stride,(row+1)*stride),1+row*(stride+1))
  function chunk(name,bytes=Buffer.alloc(0)){
    const part=Buffer.alloc(12+bytes.length)
    part.writeUInt32BE(bytes.length);part.write(name,4);part.set(bytes,8)
    part.writeUInt32BE(crc32(part.subarray(4,-4)),part.length-4)
    return part
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(body)),chunk('IEND')])
}
