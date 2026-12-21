import {sign} from '../../src/automation/protocol.js'

export async function pairedTab(t,editorSession,ctx){
  t.mock.timers.enable({apis:['setTimeout']})
  let socket
  class TabSocket{
    static OPEN=1
    readyState=1
    constructor(){socket=this}
    send(data){this.last=JSON.parse(data)}
  }
  const prefs=new Map()
  const localStorage={getItem:key=>prefs.get(key),setItem:(key,value)=>prefs.set(key,value)}
  const location={origin:'http://127.0.0.1:5850'},document={querySelector:()=>null}
  for(const [key,value] of Object.entries({WebSocket:TabSocket,window:new EventTarget(),location,document,localStorage})){
    const original=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key])
  }
  const assistant=editorSession(ctx)
  assistant.enable(true,null,{capture:true,files:true})
  const first=await assistant.pairingLine()
  const code=first.match(/with code ([a-f0-9-]+)/)[1]
  t.mock.timers.tick(2000)
  socket.onopen()
  const signature=await sign(code,socket.last.nonce,'bridge')
  await socket.onmessage({data:JSON.stringify({signature})})
  return {assistant,socket,code}
}
