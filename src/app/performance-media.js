import {performanceFps,maxPerformanceSeconds} from '../motion/performance-take.js'

function waitFor(video,event,signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const clean=()=>{
      clearTimeout(timeout)
      video.removeEventListener(event,done)
      video.removeEventListener('error',failed)
      signal.removeEventListener('abort',cancel)
    }
    const done=()=>{clean();resolve()}
    const failed=()=>{clean();reject(Error('Cannot decode the video. Try a local MP4 or WebM file.'))}
    const cancel=()=>{clean();reject(signal.reason)}
    const timeout=setTimeout(failed,12000)
    video.addEventListener(event,done)
    video.addEventListener('error',failed)
    signal.addEventListener('abort',cancel)
  })
}

// Seek while paused. Inference and viewport updates can take longer than
// one frame on a CPU, but every sample still belongs to its source time.
export async function trackVideo(file,video,detect,signal,update){
  signal.throwIfAborted()
  const url=URL.createObjectURL(file)
  try{
    const loaded=waitFor(video,'loadeddata',signal)
    video.src=url
    await loaded
    const {duration}=video
    if(!Number.isFinite(duration)||duration<.1||duration>maxPerformanceSeconds)
      throw Error('Choose a video between 0.1 seconds and 3 minutes with a known duration.')
    for(let i=0;i/performanceFps<duration;i++){
      const time=i/performanceFps
      if(i){
        const seeked=waitFor(video,'seeked',signal)
        video.currentTime=time
        await seeked
      }
      update(time,detect(video,time),duration)
    }
  }finally{
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

// Called only after the explicit camera button. No microphone, recording
// stream or network transfer. A late permission grant is released too.
export async function trackCamera(devices,video,detect,signal,update){
  signal.throwIfAborted()
  if(!devices?.getUserMedia)throw Error('Camera access requires HTTPS or localhost and a supported browser.')
  const stream=await devices.getUserMedia({audio:false,
    video:{facingMode:'user',width:{ideal:960},height:{ideal:720}}})
  let released=false
  const release=()=>{
    if(released)return
    released=true
    for(const track of stream.getTracks())track.stop()
    video.srcObject=null
  }
  try{
    signal.throwIfAborted()
    signal.addEventListener('abort',release,{once:true})
    video.srcObject=stream
    await video.play()
    signal.throwIfAborted()
    await new Promise((resolve,reject)=>{
      let raf,last=-1,start
      function frame(now){
        try{
          signal.throwIfAborted()
          if(!stream.active)throw Error('Camera disconnected.')
          const t=(now-(start??=now))*.001
          if(t-last>=1/performanceFps-.002){
            last=t
            if(update(t,detect(video,t)))return resolve()
          }
          raf=requestAnimationFrame(frame)
        }catch(e){reject(e)}
      }
      signal.addEventListener('abort',()=>{cancelAnimationFrame(raf);reject(signal.reason)},{once:true})
      raf=requestAnimationFrame(frame)
    })
  }finally{
    signal.removeEventListener('abort',release)
    release()
  }
}
