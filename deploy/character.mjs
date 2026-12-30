import {createHash} from 'node:crypto'

const hash=data=>createHash('sha256').update(data).digest('hex')
const aliases=new Set(['model.json','calibration.bin','pose.student'])
const required=[...aliases,'body.student','face.student','skinning.student','detail.student',
  'layout.bin','lining.bin','studio/epic.ao','studio/epic.skin','foot.gz']

// Only a release manifest supplied by the operator can enable this endpoint.
// No client input is used as an object key.
export function characterHost(manifest,fetchObject,prefix='/character/'){
  const {version,revision,files}=manifest
  if(version!==1||!files||revision!==hash(JSON.stringify(files))||required.some(k=>!Object.hasOwn(files,k)))
    throw Error('Incomplete character release.')
  const routes=new Map()
  for(const [name,pin] of Object.entries(files)){
    if(!required.includes(name)&&!/^makeup-[A-Za-z]+\.gz$/.test(name)||
       !Number.isSafeInteger(pin?.bytes)||pin.bytes<1||pin.bytes>64000000||
       typeof pin.sha256!=='string'||!/^[a-f0-9]{64}$/.test(pin.sha256)||
       Object.keys(pin).length!==2)throw Error('Invalid character release file.')
    routes.set(prefix+pin.sha256,pin)
    if(aliases.has(name))routes.set(prefix+name,pin)
  }
  const index=Buffer.from(JSON.stringify({version,revision,files}))
  return async function serve(req,res,next){
    const path=req.url.split('?')[0],json=path===prefix+'manifest.json'
    const pin=routes.get(path)
    if(!json&&!pin)return next()
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    let data=index
    if(!json){
      try{
        const source=await fetchObject('character/'+pin.sha256,req.method)
        if(source.status!==200||Number(source.headers.get('content-length'))!==pin.bytes){
          await source.body?.cancel()
          throw Error('Unavailable character file.')
        }
        if(req.method==='GET'){
          data=Buffer.from(await source.arrayBuffer())
          if(data.length!==pin.bytes||hash(data)!==pin.sha256)throw Error('Invalid character file.')
        }
      }catch{return res.writeHead(502).end()}
    }
    res.writeHead(200,{'Content-Type':json?'application/json':'application/octet-stream',
      'Content-Length':json?index.length:pin.bytes})
    res.end(req.method==='HEAD'?undefined:data)
  }
}
