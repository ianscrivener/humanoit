import {button,div,h,info,readFile,row,section,select,span,titleRow,toggle} from './ui.js'
import {fidelitySwitch} from './fidelity-panel.js'
import {trackCamera,trackVideo} from './performance-media.js'
import {bindFacePerformance,performanceTracker} from '../motion/face-performance.js'
import {landmarkSequence,maxPerformanceSeconds,performanceTake} from '../motion/performance-take.js'

const videoTypes='video/*,.mp4,.webm,.mov,.m4v'
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
const seconds=t=>t.toFixed(1)+' s'

export function faceCapture(ctx,area,api,save,settings){
  const controls=div('pad stack',titleRow('Face performance'),fidelitySwitch(ctx))
  const host=div('face-capture',controls)
  area.append(host)
  if(ctx.s.look.faceFidelity!==true){
    controls.append(info('Enable Face fidelity to capture video, camera, depth or 3D landmarks.'))
    return
  }
  const openVideo=async()=>add(await readFile(videoTypes))
  const openPoints=async()=>add(await readFile('.json'))
  const openDepth=async()=>{
    const file=await readFile('.zip,.json')
    if(file)return run('depth',file)
  }
  const camera=button('Use camera',event=>{
    if(event.isTrusted)run('camera')
  },'Camera','secondary')
  controls.append(
    div('sequence-focus',button('Import video',openVideo,'Upload','secondary'),camera),
    info('Start neutral with one face in view. Up to 3 minutes. Only expression curves are saved. Camera access is optional and uses no microphone.'))
  host.append(section(ctx,'Depth frames',[
    button('Import depth sequence',openDepth,'ScanFace','secondary fill'),
    info('Use a ZIP with depth.json and depth.raw, or a JSON file of depth maps. Include width, height, fps, intrinsics (fx, fy, cx, cy) and mmPerUnit. Raw data is row-major 16-bit little-endian Z.'),
    info('Start level and neutral. Record separate examples of a blink, open jaw, smile or raised brows. You can select their frames and trim the lead-in before tracking.')
  ]))
  host.append(section(ctx,'Tracking and 3D landmarks',[
    row('Smoothing',select('Capture smoothing',[[0,'Off'],[.025,'Light'],[.045,'Medium'],[.085,'Strong']],
      settings.smoothing,v=>settings.smoothing=+v)),
    row('Expression gain',select('Expression gain',[[.75,'75%'],[1,'100%'],[1.25,'125%'],[1.5,'150%']],
      settings.gain,v=>settings.gain=+v)),
    toggle('Calibrate from neutral start',settings.calibration>0,on=>settings.calibration=on?.25:0),
    info('Hold a neutral face for the first quarter second. Turn calibration off for video that starts mid-expression. Landmark files always use the first pose as their reference.'),
    button('Import 3D landmarks',openPoints,'FileJson2','secondary fill'),
    info('JSON with fps and frames. Each frame contains 468 or 478 XYZ triples in MediaPipe order, with X right, Y down and Z away. Use equal units or include width and height for normalized coordinates. Use null for a missing frame.')
  ]))
  function add(file){
    if(!file)return
    if(/\.(zip|depth\.json)$/i.test(file.name))return run('depth',file)
    return run(/\.json$/i.test(file.name)?'landmarks':'video',file)
  }
  async function run(source,file){
    if(ctx.loading||!area.isConnected||area.classList.contains('capturing'))return
    if(!ctx.body.head?.previewPose||!ctx.model?.head)return ctx.notify('Load a fitted face with animation data first.',true)
    if(file&&source!=='depth'&&(!file.size||file.size>(source==='landmarks'?64:512)*1024*1024))
      return ctx.notify('Choose a nonempty video up to 512 MiB or a JSON file up to 64 MiB.',true)
    const live=source==='camera',points=source==='landmarks',depth=source==='depth'
    const status=span('motion-heading',depth?'Reading depth…':points?'Reading landmarks…':'Opening face tracker…')
    const progress=span('motion-sub')
    const video=h('video',live?'mirrored':'')
    video.muted=true;video.playsInline=true;video.preload='auto'
    const cancel=button('Cancel',api.stop,'X','secondary fill')
    const recording=div('pad stack capture-status',titleRow(live?'Camera preview':'Tracking performance'),
      !points&&!depth&&video,status,progress,cancel)
    const {signal,show,detector}=api.beginCapture()
    area.classList.add('capturing')
    host.append(recording)
    window.addEventListener('pagehide',api.stop,{signal})
    if(live){
      // Hiding the tool (e.g. browsing presets) must not leave a camera
      // active with its only stop control inaccessible.
      const visibility=new ResizeObserver(()=>{
        if(!signal.aborted&&!recording.getClientRects().length)api.stop()
      })
      visibility.observe(recording)
      signal.addEventListener('abort',()=>visibility.disconnect(),{once:true})
    }
    signal.addEventListener('abort',()=>{
      recording.remove()
      area.classList.remove('capturing')
    },{once:true})
    let result
    try{
      const {mappedPoses}=await import('../rig/morphs.js')
      signal.throwIfAborted()
      const head=ctx.body.head
      const bind=bindFacePerformance(head.rawControls,mappedPoses(head))
      let tracker=performanceTracker(bind,settings)
      const samples=[]
      let started,recordingRequested=false,finish=false,tracked=0,missed=0,lastPreview=-1,duration
      const record=button('Record take',()=>{
        record.disabled=true
        recalibrate.disabled=true
        recordingRequested=true
      },'CircleDot','primary fill')
      const end=button('Finish take',()=>{finish=true},'Square','primary fill')
      const recalibrate=button('Reset neutral',()=>{
        tracker=performanceTracker(bind,{...settings,calibration:.35})
        record.disabled=true
      },'RefreshCw','secondary fill')
      if(live){
        record.disabled=recalibrate.disabled=true
        cancel.before(record,recalibrate)
      }
      function update(time,input,total){
        signal.throwIfAborted()
        if(total)duration=total
        const raw=tracker.sample(time,input)
        // Decoding can be faster than real time. Update the viewport at
        // most 10 times a second for files, while retaining every key.
        const now=performance.now()
        if(live||lastPreview<0||now-lastPreview>=100){
          show(raw,time)
          lastPreview=now
        }
        if(live&&!recordingRequested){
          record.disabled=!input||!tracker.calibrated
          recalibrate.disabled=!input
          status.textContent=!input?'Keep one face in view':tracker.calibrated?'Ready to record':'Hold a neutral expression…'
          progress.textContent='Live preview · Camera only'
          return
        }
        if(live&&started==null){
          started=time
          record.replaceWith(end)
          recalibrate.remove()
        }
        const elapsed=live?Math.min(maxPerformanceSeconds,time-started):time
        samples.push({time:elapsed,raw})
        if(input)tracked++
        else missed++
        status.textContent=!input?'Tracking lost · Keep one face in view':live?'Recording expression curves':'Tracking face'
        progress.textContent=seconds(elapsed)+' / '+seconds(total??maxPerformanceSeconds)+' · '+missed+' missed'
        return finish||elapsed>=maxPerformanceSeconds
      }
      if(depth){
        const {trackDepth}=await import('./depth-capture.js')
        signal.throwIfAborted()
        await trackDepth(file,status,cancel,signal,update,bind.hasLipClosure)
      }else if(points){
        const frames=landmarkSequence(JSON.parse(await file.text()))
        for(const [i,{time,input}] of frames.entries()){
          update(time,input,frames.at(-1).time)
          if(i%90===0)await nextFrame()
        }
      }else{
        const detect=await detector()
        status.textContent=live?'Waiting for camera…':'Opening video…'
        if(live)await trackCamera(navigator.mediaDevices,video,detect,signal,update)
        else await trackVideo(file,video,detect,signal,update)
      }
      signal.throwIfAborted()
      if(tracked<2)throw Error('No usable face track. Keep a single face clearly in view.')
      const name=live?'Camera '+new Date().toLocaleTimeString():file.name.replace(/\.[^.]+$/,'').trim()||'Performance'
      result={...performanceTake(samples,head.rawControls,source,duration),name:name.slice(0,138)+'.csv',missed}
    }catch(e){
      if(!signal.aborted&&e.name!=='AbortError'){
        if(e.name==='NotAllowedError'&&live)ctx.notify('Camera access denied. Allow camera access or import a local video.',true)
        else ctx.error(e)
      }
    }finally{
      if(!signal.aborted)api.stop()
    }
    if(result&&area.isConnected&&!ctx.loading)await save(result)
  }
  return add
}
