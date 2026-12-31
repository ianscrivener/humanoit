import {ensureCompanion,localFetch} from '../platform/companion.js'
import {attr,button,div,download,h,icon,info,pressed,readFile,select,slug,span,titleRow,toggle,tool} from './ui.js'
import {getAsset,saveAsset} from './storage.js'
import {readVoice,voiceSlot,voiceRate,voiceFps,maxVoiceBytes,maxVoiceSeconds,waveform} from '../motion/voice.js'
import {performanceFps,performanceSlot,readPerformance} from '../motion/performance-take.js'
import {faceCapture} from './face-capture.js'
import {characterNotice} from '../character/export-source.js'
import {skinExportBlock} from '../clothing/own-skin.js'
import './voice.css'

const accept='audio/*,.wav,.mp3,.m4a,.ogg,.flac,.aac,.webm'
function timecode(t){
  const cs=Math.round(t*100)
  return Math.floor(cs/6000)+':'+(cs%6000/100).toFixed(2).padStart(5,'0')
}
const basename=name=>name.replace(/\.[^.]+$/,'')||name

async function bake(ctx,file){
  if(!file.size||file.size>maxVoiceBytes)throw Error('Choose a nonempty audio file up to 64 MiB.')
  if(!await ensureCompanion('voice'))return
  const bytes=await file.arrayBuffer()
  const decoder=new OfflineAudioContext(1,1,voiceRate)
  const recording=await decoder.decodeAudioData(bytes.slice(0)).catch(()=>{throw Error('Cannot read this audio. Try WAV or MP3.')})
  if(recording.duration<.02||recording.duration>maxVoiceSeconds)throw Error('Choose a recording between 0.02 seconds and 10 minutes.')
  const mono=new Float32Array(recording.length)
  for(let c=0;c<recording.numberOfChannels;c++){
    const input=recording.getChannelData(c)
    for(let i=0;i<input.length;i++)mono[i]+=input[i]/recording.numberOfChannels
  }
  const peaks=waveform(mono)
  ctx.dom.busy.textContent='Baking facial animation with MetaHuman…'
  const response=await localFetch('voice','/api/voice/bake',{
    method:'POST',headers:{'Content-Type':'application/octet-stream'},body:mono
  },{interactive:false})
  if(!response.ok||response.headers.get('Content-Type')!=='application/octet-stream'){
    const reason=response.headers.get('Content-Type')==='text/plain'&&await response.text()
    throw Error(reason||'Check that the local voice service is running and try again.')
  }
  const pack=new Uint8Array(await response.arrayBuffer())
  const {length}=readVoice(pack,ctx.body.head.rawControls)
  if(length!==mono.length/voiceRate)throw Error('The baked animation does not match the recording.')
  const data=new Uint8Array(pack.length+bytes.byteLength)
  data.set(pack);data.set(new Uint8Array(bytes),pack.length)
  const mime=/^audio\/[a-z0-9.+_-]{1,64}$/i.test(file.type)?file.type:'audio/wav'
  return saveAsset(data,file.name.trim()||'Voice',{duration:length,peaks,mime})
}

export function voiceLibrary(ctx){
  let key,rate=1,loop=false
  const settings={smoothing:.045,gain:1,calibration:.25}
  const current=()=>ctx.s.attachments[key]
  const configure=audio=>{audio.loop=loop;audio.playbackRate=rate}
  async function load(){
    const item=current(),read=performanceSlot(key)?readPerformance:readVoice
    const data=new Uint8Array(await getAsset(item.id))
    return read(data,ctx.body.head.rawControls,item)
  }
  async function exportCurves(){
    const item=current()
    await ctx.task('Reading face curves…',async()=>{
      const bytes=new Uint8Array(await getAsset(item.id))
      readPerformance(bytes,ctx.body.head.rawControls,item)
      download(bytes,slug(basename(item.name))+'.csv','text/csv')
    })
  }
  async function exportTake(){
    const blocked=skinExportBlock(ctx.s.wardrobe?.items,'voice')
    if(blocked)return ctx.error(Error(blocked))
    const studio=ctx.stage.figure.studio
    const {confirmHairExport,exportGroom,includeHairNotice}=await import('../hair-studio/export-terms.js')
    const groom=exportGroom(ctx.s.look,studio,'voice')
    if(!await confirmHairExport(groom,studio?.asset,studio?.assetId).catch(e=>{ctx.error(e);return false}))return
    const item=current()
    ctx.motion.stop()
    const face=performanceSlot(key)
    await ctx.task(face?'Exporting face animation…':'Exporting voice animation…',async()=>{
      const clip=await load()
      const {zipSync}=await import('fflate')
      const {exportVoice,exportPerformance}=await import('../rig/local.js')
      const name=slug(basename(item.name))
      const glb=await ctx.eyes.still(()=>(face?exportPerformance:exportVoice)(ctx,name,clip))
      const ext=item.name.match(/\.(wav|mp3|m4a|ogg|flac|aac|webm|opus|aif|aiff)$/i)?.[0]||'.audio'
      const files={[name+'.glb']:glb}
      if(!face)files[name+ext]=clip.audioBytes
      includeHairNotice(files,groom,studio?.asset,studio?.assetId)
      const notice=characterNotice(ctx.runtime.root,ctx.s,face?'animation':'voice')
      await download(zipSync(files,{level:1}),name+(face?'-face.zip':'-voice.zip'),'application/zip',{covered:!!notice,kind:notice})
    })
  }
  function panel(area,api){
    const items=Object.entries(ctx.s.attachments).filter(([slot])=>voiceSlot(slot)||performanceSlot(slot)).reverse()
    if(!current())key=items[0]?.[0]
    const item=current()
    const face=performanceSlot(key)
    const kind=face?'face performance':'voice'
    async function save({name,bytes,meta,missed}){
      const entry=await ctx.task('Keeping face performance…',()=>saveAsset(bytes,name,meta))
      if(!entry||!area.isConnected)return
      key='performance_'+entry.id
      if(current())ctx.panel(true)
      else ctx.edit(s=>{s.attachments[key]=entry},'commit',{scene:false,panel:true})
      ctx.focus('head')
      api.start(0,0)
      ctx.notify((missed?missed+' untracked frames. ':'')+'Save the project to keep this face performance.')
    }
    const capture=api.beginCapture&&faceCapture(ctx,area,api,save,settings)
    async function add(file){
      if(!file||ctx.loading||!area.isConnected||area.classList.contains('capturing'))return
      api.stop()
      const entry=await ctx.task('Reading recording…',()=>bake(ctx,file))
      if(!entry)return
      key='voice_'+entry.id
      ctx.edit(s=>{s.attachments[key]=entry},'commit',{scene:false,panel:true})
      ctx.focus('head')
      api.start(0,0)
      ctx.notify('Preparing full animation. Save the project to keep this recording.')
    }
    const upload=button('Upload and bake voice',async()=>add(await readFile(accept)),'Upload','primary fill')
    const intro=div('pad stack voice-import',titleRow('MetaHuman Animator'),upload,
      info('Drop an audio file here or choose a recording. Bakes face, body, clothes and hair locally. Up to 10 minutes and 64 MiB.'))
    area.append(intro)
    area.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();intro.classList.add('dragging')}}
    area.ondragleave=e=>{if(!area.contains(e.relatedTarget))intro.classList.remove('dragging')}
    area.ondrop=e=>{
      e.stopPropagation();e.preventDefault();intro.classList.remove('dragging')
      const file=e.dataTransfer.files[0]
      if(capture&&file&&(file.type.startsWith('video/')||/\.(mp4|mov|m4v|json|zip)$/i.test(file.name)))capture(file)
      else add(file)
    }
    if(!item)return ()=>{}
    const clock=span('motion-clock')
    const play=tool('Play','Play '+kind,api.play,'forward')
    const stop=tool('Square','Stop '+kind,api.stop)
    const focus=tool('ScanFace','Focus face',()=>ctx.focus('head'))
    const speed=select(face?'Face speed':'Voice speed',[[.5,'0.5×'],[.75,'0.75×'],[1,'1×'],[1.25,'1.25×'],[1.5,'1.5×']],rate,v=>{
      rate=+v
      const {audio}=api.state()
      if(audio)configure(audio)
    },'slim')
    const repeat=toggle('Loop',loop,on=>{
      loop=on
      const {audio}=api.state()
      if(audio)configure(audio)
    })
    const range=attr(h('input','motion-time'),{type:'range',min:0,max:item.duration,step:'any','aria-label':face?'Face time':'Voice time'})
    const bars=div('voice-bars',item.peaks.map(p=>{
      const bar=h('i')
      bar.style.height=Math.max(4,p)+'%'
      return bar
    }))
    const wave=div('voice-wave',bars,range)
    let resume=false
    range.onpointerdown=()=>{resume=api.state().playing;api.pause()}
    range.oninput=()=>api.start(0,+range.value)
    range.onchange=()=>{if(resume)api.start(1,+range.value);resume=false}
    range.onpointercancel=()=>{resume=false}
    const track=span('motion-heading',basename(item.name))
    track.title=item.name
    const label=span('motion-sub')
    const keep=button('Keep this frame',api.keep,'Check','secondary fill')
    const controls=div('motion-buttons',play,stop,repeat,speed)
    const meter=span('motion-frames')
    const transport=div('motion-transport voice-player',div('split',clock,meter),wave,controls)
    const main=div('pad stack motion-main',div('motion-title',div('voice-title',track,label),focus),transport,keep)
    area.append(main)
    const list=div('stack')
    for(const [slot,take] of items){
      const pick=button(basename(take.name),()=>{
        if(slot===key)return api.play()
        api.stop();key=slot;ctx.panel(true);api.start(1,0)
      },'Play','motion-item',take.name)
      pick.append(span('motion-seconds',timecode(take.duration)))
      pressed(pick,slot===key)
      const remove=tool('Trash2','Remove '+take.name,()=>{
        api.stop()
        ctx.edit(s=>{delete s.attachments[slot]},'commit',{scene:false,panel:true})
        ctx.notify(performanceSlot(slot)?'Removed face performance. Undo to restore.':'Removed recording and animation. Undo to restore.')
      })
      list.append(div('voice-take',pick,remove))
    }
    area.append(div('motion-group voice-takes',h('h3','','Project recordings'),list,
      info(items.some(([slot])=>performanceSlot(slot))?'Save the project to keep face curves and voice recordings.':'Save the project to keep the original sound and baked animation together.')))
    const exportButton=button(face?'Export animated GLB':'Export GLB and audio',exportTake,'Download','secondary fill')
    exportButton.disabled=item.duration>180
    area.append(div('pad stack',exportButton,
      face&&button('Download face CSV',exportCurves,'Download','secondary fill'),
      info(face?'The GLB animates the fitted face. Pair the CSV with a body clip in Creator sequences.':exportButton.disabled?'GLB export supports up to 3 minutes. The full take stays in your project.':'ZIP includes the animated rig and original recording as separate files. Simulated garments are omitted.')))
    let filled=0
    return ()=>{
      const {active,playing,loading,time,measuredRate,cached,buffering}=api.state()
      const text=(playing?'Pause ':'Play ')+kind
      if(play.title!==text){
        play.replaceChildren(icon(playing?'Pause':'Play'))
        play.setAttribute('aria-label',play.title=text)
      }
      const status=loading?'Preparing motion…':buffering?'Seeking…':playing?'Playing':cached?'Baked · Cached':face?'Face · '+item.source:'Voice take'
      if(label.textContent!==status)label.textContent=status
      const fps=playing?(measuredRate?measuredRate+' fps live':''):(face?performanceFps:voiceFps)+' fps face'
      if(meter.textContent!==fps)meter.textContent=fps
      stop.disabled=!active&&!loading;keep.disabled=!active||loading||buffering;play.disabled=loading
      clock.textContent=timecode(time)+' / '+timecode(item.duration)
      range.value=time
      range.setAttribute('aria-valuetext',time.toFixed(2)+' seconds')
      const next=Math.round(item.peaks.length*Math.min(1,time/item.duration))
      while(filled<next)bars.children[filled++].classList.add('played')
      while(filled>next)bars.children[--filled].classList.remove('played')
    }
  }
  return {panel,load,configure,get item(){return current()},get rate(){return rate},get loop(){return loop},
    get fps(){return performanceSlot(key)?performanceFps:voiceFps}}
}
