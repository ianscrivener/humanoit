import {faceCSV} from './sequences.js'
import {faceMeasures} from './face-performance.js'

export const performanceFps=30,maxPerformanceSeconds=180
export const performanceSlot=key=>/^performance_[0-9a-f]{64}$/.test(key)

export function checkPerformance(slot,item){
  if(slot!=='performance_'+item.id||typeof item.name!=='string'||!item.name.trim()||item.name.length>144||
    !['video','camera','landmarks','depth'].includes(item.source)||!Number.isFinite(item.duration)||
    item.duration<1/performanceFps||item.duration>maxPerformanceSeconds||
    !Array.isArray(item.peaks)||item.peaks.length!==96||item.peaks.some(v=>!Number.isInteger(v)||v<0||v>100))
    throw Error('Invalid face performance.')
}

// Resample the camera clock onto a regular track. Only active named raw
// channels travel with the project, in the editor's existing CSV format.
export function performanceTake(samples,names,source,end=samples.at(-1)?.time){
  if(samples.length<2||!Number.isFinite(end)||end<1/performanceFps||end>maxPerformanceSeconds)
    throw Error('Record a longer performance, up to 3 minutes.')
  const active=new Set()
  let previous=-1
  for(const {time,raw} of samples){
    if(!Number.isFinite(time)||time<=previous||time<0||raw.length!==263)
      throw Error('Invalid face sample.')
    previous=time
    for(let i=0;i<raw.length;i++){
      if(!(raw[i]>=0&&raw[i]<=1))throw Error('Invalid facial control.')
      if(raw[i]&&names[i])active.add(i)
    }
  }
  if(!active.size)throw Error('No expression changes detected. Start with a neutral face and try again.')
  const indices=Array.from(active).sort((a,b)=>a-b)
  const rows=['time,'+indices.map(i=>names[i]).join(',')]
  const peaks=Array(96).fill(0)
  const last=Math.round(end*performanceFps)
  let j=0
  for(let frame=0;frame<=last;frame++){
    const time=frame/performanceFps
    while(j<samples.length-2&&samples[j+1].time<time)j++
    const a=samples[j],b=samples[j+1]
    const f=Math.max(0,Math.min(1,(time-a.time)/(b.time-a.time)))
    const values=indices.map(i=>Math.round((a.raw[i]*(1-f)+b.raw[i]*f)*100000)/100000)
    const bin=Math.floor(frame*peaks.length/(last+1))
    peaks[bin]=Math.max(peaks[bin],Math.round(100*Math.max(...values)))
    rows.push([time,...values].join(','))
  }
  return {bytes:new TextEncoder().encode(rows.join('\r\n')+'\r\n'),meta:{peaks,duration:last/performanceFps,source}}
}

export function readPerformance(bytes,names,item){
  if(!bytes.length||bytes.length>16*1024*1024)throw Error('Invalid face take size.')
  const {face,clip}=faceCSV(new TextDecoder().decode(bytes),names,item.name)
  if(face.length!==item.duration||Math.abs(face.fps-performanceFps)>.0001||
    face.length>maxPerformanceSeconds)throw Error('Face take timing differs from its project entry.')
  return {...clip,...face,fps:performanceFps,id:'Face performance',performance:true}
}

// XYZ arrays in a single unit system. For normalized MediaPipe landmarks,
// include width and height: x and z use image widths, y uses image heights.
export function landmarkSequence(data){
  const {frames,fps,width,height}=data??{}
  if(!Array.isArray(frames)||frames.length<2||!Number.isFinite(fps)||fps<1||fps>120||
      (frames.length-1)/fps>maxPerformanceSeconds)
    throw Error('Use a landmark JSON file with 2 or more frames, 1–120 fps and up to 3 minutes.')
  const normalized=width!=null||height!=null
  if(normalized&&!(Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0))
    throw Error('Specify both width and height for normalized face landmarks.')
  const aspect=normalized?width/height:1
  const length=frames.find(Array.isArray)?.length
  return frames.map((points,i)=>{
    if(points===null)return {time:i/fps,input:null}
    if(!Array.isArray(points)||points.length!==length||![468,478].includes(length)||
        !points.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))
      throw Error('Expected 468 or 478 XYZ triples at frame '+(i+1)+'.')
    const measures=faceMeasures(points,aspect)
    if(!measures)throw Error('Unusable face geometry at frame '+(i+1)+'.')
    return {time:i/fps,input:{measures}}
  })
}
