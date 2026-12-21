import {zipSync} from 'fflate'

self.onmessage=({data})=>{
  const bytes=zipSync(data,{level:1})
  self.postMessage(bytes,[bytes.buffer])
}
