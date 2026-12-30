// Pass prompts to a text-to-motion provider on this computer. The local editor
// and Companion mount the same two calls, because a provider does not answer
// web pages itself. See docs/prompted-motion.md.
import {request} from 'node:http'

// Not under /api, which the website's own worker answers.
const route='/motion-prompt'
const loopback=['127.0.0.1','::1','::ffff:127.0.0.1']
const longest=8192
function providerPort(){
  const port=Number(process.env.HUMANOIT_MOTION_PORT||5880)
  if(!Number.isInteger(port)||port<1024||port>65535)throw Error('HUMANOIT_MOTION_PORT must be a port from 1024 to 65535.')
  return port
}

// Servers strip the route before they call this.
export function promptedMotion(port=providerPort(),wait={status:5000,motions:180000}){
  return async function prompted(req,res){
    const fail=(code,error)=>{
      if(res.headersSent)return res.destroy()
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error}))
    }
    const {host,origin}=req.headers,site=req.headers['sec-fetch-site'],post=req.method==='POST'
    if(!loopback.includes(req.socket.remoteAddress)||!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)||
      origin&&origin!=='http://'+host||site&&site!=='same-origin'||
      post&&!/^application\/json\b/.test(req.headers['content-type']))return fail(403,'Use the local editor or Companion.')
    const path=req.url.slice(1)
    if(req.method+' '+path!=='GET status'&&req.method+' '+path!=='POST motions')return fail(404,'Not found.')
    const headers={Host:'127.0.0.1:'+port}
    let prompt
    if(post){
      // Companion drops the length header, so count. Reading to the end lets
      // the answer through to a page that is still sending.
      const chunks=[]
      let size=0
      try{for await(const chunk of req)if((size+=chunk.length)<=longest)chunks.push(chunk)}
      catch{return res.destroy()}
      if(res.destroyed)return
      if(size>longest)return fail(413,'Use a shorter prompt.')
      prompt=Buffer.concat(chunks)
      headers['Content-Length']=size
      headers['Content-Type']='application/json'
    }
    const upstream=request({host:'127.0.0.1',port,path:'/'+path,method:req.method,headers},reply=>{
      // Relay an answer or an error to a prompt. Anything else is a fault in
      // the provider, or another program on its port.
      const {statusCode}=reply,known=statusCode===200||post&&statusCode>=400&&statusCode<600
      res.writeHead(known?statusCode:502,{'Content-Type':post&&statusCode===200?'model/gltf-binary':'application/json',
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        ...(reply.headers['content-length']?{'Content-Length':reply.headers['content-length']}:{})})
      reply.pipe(res)
      reply.on('error',()=>res.destroy())
    })
    const late=setTimeout(()=>upstream.destroy(Object.assign(Error(),{code:'ETIMEDOUT'})),wait[path])
    upstream.on('error',({code})=>code==='ECONNREFUSED'?fail(503,'The motion provider is not running.'):
      code==='ETIMEDOUT'?fail(504,'The motion provider took too long.'):fail(502,'The motion provider stopped before it finished.'))
    res.on('close',()=>{clearTimeout(late);upstream.destroy()})
    upstream.end(prompt)
  }
}

// Companion and the development profiles mount every service this way.
export const motionPrompt={name:'humanoit-motion-prompt',configureServer(server){
  server.middlewares.use(route,promptedMotion())
}}
