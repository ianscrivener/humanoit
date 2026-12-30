import {displayFootFrame} from '../motion/foot-material.js'
import {clips as builtins,loadClip,labelOfClip,clipGroups} from '../motion/clip.js'
import {footsie,loadFootsie} from '../motion/footsie.js'
import {footTests} from '../motion/foot-tests.js'
import {footContactSupport} from '../extremities/foot-contact.js'
import {setupSitting,sittingView} from '../motion/sitting-setup.js'
import {sitting,seatedTrack} from '../motion/sitting.js'
import {animateIdentity} from '../motion/frame.js'
import {routines} from '../motion/routines.js'
import {previewBake} from './preview-bake.js'
import {dynamicPose} from '../motion/preview-cache.js'
import {pref,setPref,preference as readPreference} from './preferences.js'
import {sequenceControls,wantsSequences,motionWorkflow} from './sequence-panel.js'
import {readMotion} from '../motion/external.js'
import {promptPanel} from './prompt-panel.js'
import {bakeMotion,solveContacts} from '../dynamics/bake.js'
import {characterNotice} from '../character/export-source.js'
import {openBake} from '../dynamics/cache.js'
import {download,slug,readFile,row,div,span,tool,button,select,choose,toggle,attr,pressed,h,info,clamp,icon} from './ui.js'
import {voiceLibrary} from './voice-panel.js'
import {performanceFps,maxPerformanceSeconds} from '../motion/performance-take.js'
import './motion.css'

export function motionPlayback(ctx){
  const sequences=sequenceControls(ctx),paired='creator-sequence'
  const voice=voiceLibrary(ctx)
  const voicePage=()=>ctx.tab==='Animation'&&ctx.sub==='Voice'
  const clips={...builtins,Footsie:footsie,...footTests}
  // A preview-only effort switch, never stored in the shared clip or identity.
  clips.FootKneel={...footTests.FootKneel,braced:false}
  const demos=typeof __HUMANOIT_MOTION_DEMOS__==='undefined'?[]:__HUMANOIT_MOTION_DEMOS__
  if(demos.includes('Sitting.bin'))clips.Sitting=sitting
  if(demos.includes('Dance.glb')){
    clips.SunDance={label:'Dance · toe contact',length:41.43333,fps:30,frames:1244,planted:true,rightToe:true}
    clips.Dance={label:'Dance',length:41.43333,fps:30,frames:1244,planted:true}
  }
  const label=id=>clips[id].label||labelOfClip(id)
  let serial=0,analysis,paintStrip=()=>{}
  function tag(){
    return JSON.stringify([selected,ready?.planted,ctx.dynamics.settings(),ctx.dynamics.tools()])
  }
  function analyzed(){
    return analysis&&analysis.model===ctx.model&&analysis.key===tag()&&ctx.dynamics.enabled&&bodyTrack()
  }
  async function load(id){
    if(id==='Footsie')return loadFootsie()
    if(id==='Voice')return voice.load()
    if(id===paired)return sequences.load()
    if(id==='Sitting'&&!clips[id].sampler){
      const [response,idle]=await Promise.all([fetch('./motion/Sitting.bin'),loadClip('Idle')])
      if(!response.ok)throw Error('Sitting capture could not be loaded.')
      clips[id]=seatedTrack(await response.arrayBuffer(),idle)
    }
    if((id==='Dance'||id==='SunDance')&&!clips[id].bind){
      const response=await fetch('./motion/Dance.glb')
      if(!response.ok)throw Error('Dance motion could not be loaded.')
      Object.assign(clips[id],await readMotion(await response.arrayBuffer()))
    }
    return builtins[id]?loadClip(id):clips[id]
  }
  let selected='Idle',beforeVoice='Idle',speed=1,direction=0,repeat=true,mode='both'
  const savedRoutine=pref('routine','standard')
  let template=Object.hasOwn(routines,savedRoutine)?savedRoutine:'standard',dynamic=false,clothing=false,restoredRoutine=false
  if(!Object.hasOwn(routines,template))template='standard'
  let review
  let player,enabled=false,ready,loading=false,time=0,rendered=-1,task=0,raf=0,last=null
  // The Feet test strip and full transport share a single playhead.
  let footStrip
  const sync=()=>{
    if(footStrip&&!footStrip.panel.isConnected)footStrip=null
    footStrip?.refresh()
    syncPanel()
  }
  let syncPanel=()=>{},priorEyes='off',suspended=0
  function bodyTrack(){return selected==='Voice'?false:selected===paired?!!ready?.body:!selected.endsWith('Pose')&&mode!=='face'}
  let takePlayer,waiting=0,fullTake=readPreference('sitting.fullBake')
  let meterStart,framesDrawn=0,measuredRate
  function countFrame(){
    if(!direction)return
    const now=performance.now()
    if(!meterStart){meterStart=now;return}
    framesDrawn++
    if(now-meterStart>=1500){
      measuredRate=Math.round(framesDrawn*1000/(now-meterStart))
      meterStart=now;framesDrawn=0
    }
  }
  function showTake(result){
    if(!enabled||!ready){result.dispose();return}
    takePlayer?.dispose()
    player=takePlayer=result
    loading=false;rendered=-1;last=null;meterStart=measuredRate=null;framesDrawn=0
    try{
      begin()
      if(selected==='Voice'&&ctx.crop==='head')ctx.focus('head',false)
    }catch(e){fail(e)}
  }
  function clearPreview(cancel=false){
    cancelAnimationFrame(waiting);waiting=0
    baker.stop(cancel)
    player?.dispose?.()
    takePlayer=null
  }
  function begin(){
    draw();sync()
    if(selected==='Voice'&&ready.audio){
      const audio=ready.audio,token=task
      audio.currentTime=time
      if(direction)audio.play().catch(e=>{
        if(task===token&&direction&&ready?.audio===audio)fail(e)
      })
    }
    if(direction&&!raf)raf=requestAnimationFrame(tick)
  }
  function prepareTake(){
    const speech=selected==='Voice',seated=ready.seated&&bodyTrack()
    const take=seated?undefined:{clip:ready,voice:speech,
      id:speech?voice.item.id:selected===paired?sequences.key:selected,label:speech?'voice':selected===paired?'sequence':label(selected),
      body:bodyTrack(),face:speech||(selected===paired?!!ready.face:mode!=='body')}
    loading=true
    baker.request(seated?'Sitting':ready.footsie?'Footsie':'Take',{immediate:true,bodyOnly:mode==='body',direction,fullTake:seated?fullTake:true,take})
    loading=baker.pending
    if(loading)ready.audio?.pause()
    sync()
  }
  function showPendingFootsie(fit=false){
    // A slider can invalidate an in-flight bake. Display the new fit at the
    // same instant, without exposing the unposed body or the stale player.
    if(!ready?.footsie||!loading||suspended)return
    const actor=animateIdentity(ctx.runtime.root,ctx.model,ctx.s,ready,{ground:false,faceTrack:false})
    present(actor.pose(Math.round(time*ready.fps)/ready.fps,true),fit)
  }
  function create(){
    if(ready.baked){
      const cache=openBake(ready.bytes,ctx.model,ctx.runtime.root)
      player={pose:t=>({...cache.sample(t),baked:true})};rendered=-1;return
    }
    player=animateIdentity(ctx.runtime.root,ctx.model,ctx.s,ready,{
      ground:!ctx.dynamics.active()&&!ready.external,bodyTrack:bodyTrack(),faceTrack:selected==='Voice'||(selected===paired?!!ready.face:mode!=='body'||selected.endsWith('Pose'))
    })
    rendered=-1
  }
  function present(frame,fit=false){
    // A moving body can leave the isolated hand crop completely. Fit the
    // first usable frame, preserving the camera during loading and speech.
    if(ctx.isolatedHands&&(dynamic||bodyTrack())){
      ctx.view.stop()
      ctx.crop='full'
      fit=true
    }
    ctx.stage.update(frame,ctx.s.look,fit)
  }
  function draw(fit=false){
    if(!enabled||!player||suspended||time===rendered)return
    if(takePlayer){
      const frame=player.pose(time,!direction,direction)
      if(!frame){
        if(!direction&&!waiting&&player.index!==Math.round(time*player.fps)){
          waiting=requestAnimationFrame(()=>{
            waiting=0
            try{draw(fit)}catch(e){fail(e)}
          })
        }
        if(player.buffering)sync()
        return
      }
      present(displayFootFrame(frame,ctx.s.digits),fit)
      rendered=time
      countFrame()
      paintStrip();sync()
      return
    }
    if(dynamic){
      const frame=player.provisional?player.pose(time,rendered<0||!direction):dynamicPose(player,time,direction,rendered<0)
      if(!frame){
        // The grip spring and pointer run at display rate between decoded poses.
        if(clothing&&direction)ctx.clothing.animateGrip()
        if(!direction&&player.buffering&&!waiting)waiting=requestAnimationFrame(()=>{
          waiting=0
          try{draw(fit)}catch(e){fail(e)}
        })
        return
      }
      present(frame,fit)
      rendered=time
      return
    }
    const solved=ctx.dynamics.active()&&analyzed()
    const index=solved?clamp(Math.round(time*analysis.fps),0,analysis.samples.length-1):0
    const at=solved?index/analysis.fps:ready.footsie?Math.round(time*ready.fps)/ready.fps:time
    const checkpoint=solved?analysis.before[index]:null
    if(checkpoint)player.physics?.restore(checkpoint.cages)
    const m=player.pose(at,!checkpoint&&!direction)
    const result=ctx.dynamics.active()||ctx.dynamics.hasGarments()?ctx.dynamics.update(m,at,!direction||rendered<0||time<rendered,checkpoint?.contact):m
    present(direction?{...result,hairPlayback:true}:result,fit)
    rendered=time
    paintStrip()
    sync()
  }
  function pause(){
    if(selected==='Voice')ready?.audio?.pause()
    meterStart=measuredRate=null;framesDrawn=0
    const settle=direction&&takePlayer&&enabled&&!loading
    direction=0
    cancelAnimationFrame(raf);raf=0;last=null
    cancelAnimationFrame(waiting);waiting=0
    if(settle){
      rendered=-1
      waiting=requestAnimationFrame(()=>{
        waiting=0
        try{draw()}catch(e){fail(e)}
      })
    }
    sync()
  }
  // Live samples use the same fitted-face path as saved takes. The
  // capture signal owns the camera and decoder, including pending opens.
  let capture
  function beginCapture(){
    stop()
    const controller=capture=new AbortController()
    const sample={raw:new Float32Array(263)}
    beforeVoice=selected;selected='Voice'
    priorEyes=ctx.eyes.mode
    ctx.eyes.set('off')
    ready={performance:true,fps:performanceFps,length:maxPerformanceSeconds,sampler:()=>()=>sample}
    enabled=true
    return {signal:controller.signal,async detector(){
      const {faceDetector}=await import('./performance-detector.js')
      return faceDetector(controller.signal)
    },show(raw,seconds){
      controller.signal.throwIfAborted()
      if(!player)create()
      sample.raw=raw;time=seconds;rendered=-1
      draw()
    }}
  }
  function stop(redraw=true,cancel=false){
    capture?.abort()
    capture=null
    pause()
    ++task
    const restoreHead=selected==='Voice'&&ctx.crop==='head'&&!!takePlayer
    if(selected==='Footsie')ready=null
    if(selected==='Voice'){
      if(ready?.audio){
        const audio=ready.audio
        audio.onended=audio.onerror=null
        URL.revokeObjectURL(audio.src)
        audio.removeAttribute('src')
        audio.load()
      }
      ready=null;selected=beforeVoice
    }
    clearPreview(cancel)
    const changed=enabled,wasClothing=clothing
    const updateBody=changed||dynamic
    if(dynamic){
      ready=null;dynamic=false;clothing=false
      // setup stops playback without redrawing when replacing a project.
      // A regular stop (including Esc or switching tools) turns it off.
      if(redraw&&!wasClothing&&!review)rememberRoutine()
      review=null
    }
    player=null;enabled=false;time=0;loading=false;rendered=-1
    if(changed&&redraw&&!suspended&&ctx.model)ctx.stage.update(ctx.dynamics.update(ctx.model,0,true),ctx.s.look)
    if(restoreHead&&redraw&&ctx.model)ctx.focus('head',false)
    if(priorEyes!=='off'&&ctx.s.engine==='epic')ctx.eyes.set(priorEyes)
    priorEyes='off'
    if(updateBody&&redraw&&ctx.tab==='Body'){ctx.refresh();ctx.updateView()}
    if(wasClothing&&redraw){ctx.clothing.sync();ctx.refresh();ctx.updateView()}
    paintStrip();sync()
  }
  function cancelPreview(){stop(true,true)}
  function fail(err){
    stop();ctx.error(err)
  }
  function tick(now){
    raf=0
    if(!direction||!enabled||loading)return
    if(!suspended&&!ctx.loading&&!document.hidden&&!baker.handoff){
      const dt=last==null||takePlayer?.buffering?0:Math.min(.25,(now-last)*.001)
      const n=ready.length
      if(selected==='Voice'&&ready.audio)time=Math.min(n,ready.audio.currentTime)
      else if(ready.performance)time+=direction*dt*voice.rate
      else time+=direction*dt*(dynamic?1:selected===paired?sequences.rate:speed)
      if(time>n||time<0){
        if(ready.performance?voice.loop:dynamic||selected===paired||repeat)time=(time%n+n)%n
        else{time=clamp(time,0,n);pause()}
      }
      try{draw()}catch(e){fail(e);return}
      last=now
    }else last=null
    if(direction)raf=requestAnimationFrame(tick)
  }
  const footMotion=clip=>clip?.footTest||clip?.footsie||clip?.seated
  function canPlay(clip){
    if(!footMotion(clip))return true
    const support=footContactSupport(ctx.runtime.root,ctx.s.engine,{motion:true})
    if(support.status==='available')return true
    ctx.error(Error(support.reason))
    return false
  }
  async function start(id=selected,dir=1,seconds=null){
    if(capture||!canPlay(clips[id]))return
    if((id==='Voice'?!voicePage()||!voice.item:id===paired?!sequences.available():!Object.hasOwn(clips,id))||ctx.loading)return
    if(!footMotion(clips[id])&&ctx.s.engine!=='epic')return
    if(dynamic||selected==='Voice'&&id!==selected)stop()
    if(clips[id]?.footsie||clips[id]?.footTest)ctx.footLift?.cancel()
    const same=selected===id
    pause()
    cancelAnimationFrame(waiting);waiting=0
    const token=++task
    if(id==='Voice'){
      if(!same)beforeVoice=selected
    }
    else if(id===paired||id==='Sitting'&&!same)mode='both'
    else if(!builtins[id]&&id!=='Sitting')mode='body'
    else if(!builtins[selected]&&!same)mode='both'
    if(!same){clearPreview();selected=id;time=0;ready=null;player=null}
    if(!ready){
      loading=true;sync()
      try{
        const clip=await load(id)
        if(task!==token)return
        ready=clip
        if(id==='Footsie')clips[id]={...footsie,frames:clip.frames,length:clip.length}
        if(id==='Voice'&&!clip.performance){
          const audio=ready.audio=new Audio()
          audio.onended=()=>{
            if(ready?.audio!==audio)return
            time=ready.length
            pause()
            try{draw()}catch(e){fail(e)}
          }
          audio.onerror=()=>fail(Error('This recording cannot be played in your browser. Try WAV or MP3.'))
          audio.src=URL.createObjectURL(new Blob([clip.audioBytes],{type:voice.item.mime}))
          voice.configure(audio)
        }
      }catch(e){if(task===token)fail(e);return}
    }
    if(task!==token)return
    loading=false
    if(!enabled){
      priorEyes=ctx.eyes.mode
      ctx.eyes.set('off')
      enabled=true
    }
    try{
      const still=id.endsWith('Pose')
      if(seconds!=null)time=clamp(seconds,0,ready.length)
      else if(dir===1&&time>=ready.length)time=0
      else if(dir===-1&&time<=0)time=ready.length
      direction=still?0:dir
      // The small authoring tests are live. For an exact paused Footsie
      // frame also solve locally, so an edit needn't bake the full loop.
      if(!still&&!ready.performance&&!ready.footTest&&(!ready.footsie||direction)&&(!player||baker.pending||ready.footsie&&!takePlayer)){
        prepareTake()
        if(loading){showPendingFootsie();return}
      }
      if(!player)create()
      begin()
    }catch(e){fail(e)}
  }
  function play(){
    if(direction)return pause()
    if(!dynamic)return start(voicePage()?'Voice':wantsSequences(ctx)?paired:selected)
    if(enabled){direction=1;begin()}
  }
  function seek(seconds){
    if(capture||!canPlay(clips[selected]))return
    pause()
    if(ready?.footsie&&baker.pending){
      clearPreview(true)
      loading=false
      create()
    }
    if(!enabled||!player){start(selected,0,seconds);return}
    cancelAnimationFrame(waiting);waiting=0
    time=clamp(seconds,0,ready.length)
    try{draw()}catch(e){fail(e)}
  }
  function step(delta){
    if(dynamic){
      if(enabled)seek((Math.round(time*player.fps)+delta)/player.fps)
      return
    }
    if(voicePage()){
      const fps=voice.fps
      return start('Voice',0,(Math.round(time*fps)+delta)/fps)
    }
    const clip=selected===paired?sequences.timing():clips[selected]
    if(!clip)return
    const {fps}=clip
    seek((Math.round(time*fps)+delta)/fps)
  }
  function selectClip(id,play=true){
    if(!Object.hasOwn(clips,id)||!canPlay(clips[id]))return
    const changedGroup=bodyTrack()!==(mode!=='face'&&!id.endsWith('Pose'))
    start(id,play?1:0,0)
    if(id==='Footsie'){ctx.side='both';ctx.focus('feet')}
    else if(id==='Sitting'){if(ctx.s.pose!=='sitting')ctx.focus('full')}
    else if(!builtins[id])ctx.focus('far')
    else if(changedGroup)ctx.focus('full')
  }
  function keep(){
    if(capture||!enabled||!player||loading||ready.baked)return
    const body=bodyTrack(),frame=takePlayer?player.index:Math.round(time*ready.fps)
    let active=player
    if(takePlayer){
      // Decode only the chosen key back into editable local channels.
      active=animateIdentity(ctx.runtime.root,ctx.model,ctx.s,ready,{bodyTrack:body,faceTrack:selected==='Voice'||mode!=='body'})
      active.pose(Math.min(ready.length,frame/player.fps),true)
    }
    stop(false)
    ctx.edit(s=>active.apply(s),'commit',{panel:true})
    ctx.notify(body?'Kept frame '+frame+' as editable joint values':'Expression applied to the face')
  }
  // GLB and project export use authored state. PNG captures the live frame.
  async function still(fn){
    // A pending bake may deliver its first frame during an async export.
    const forceStill=!suspended&&(enabled||ctx.dynamics.active()||ctx.footLift?.active)
    suspended++
    try{
      if(forceStill)ctx.dynamics.hide()
      return await ctx.clothing.committed(fn,forceStill)
    }finally{
      suspended--
      if(!suspended&&enabled){rendered=-1;last=null;draw()}
      else if(!suspended&&forceStill&&!ctx.footLift?.active)ctx.dynamics.enter()
    }
  }
  async function addFile(){
    const file=await readFile('.glb,.fbx,.uhmotion')
    if(!file)return
    pause()
    try{
      const bytes=await file.arrayBuffer()
      const item=/\.uhmotion$/i.test(file.name)?{...openBake(new Uint8Array(bytes),ctx.model,ctx.runtime.root),baked:true,bytes:new Uint8Array(bytes)}:await readMotion(bytes,file.name)
      const id=addClip(item,file.name)
      ctx.panel(true)
      await start(id,1,0)
    }catch(e){ctx.error(e)}
  }
  function addClip(item,label){
    const id='Local'+(++serial)
    clips[id]={...item,label}
    return id
  }
  // Playback also runs without a panel. Build the controls once, on first use.
  let renderPrompts
  function prompts(){
    renderPrompts??=promptPanel(ctx,{add:addClip,play:id=>start(id,1,0),get task(){return task}})
    return renderPrompts()
  }
  function contacts(){
    const area=div('pad stack dyn-tools',h('h3','','Contact timeline'))
    const solve=button('Solve full clip',async()=>{
      if(!ready?.body||!enabled||!bodyTrack()||!ctx.dynamics.enabled)return ctx.notify('Play a body clip with Dynamics enabled first.')
      pause()
      await ctx.task('Solving contacts…',async()=>{
        const track=await solveContacts(ctx.runtime.root,ctx.model,ctx.s,ready,ctx.dynamics.settings(),ctx.dynamics.committedTools(),(i,n)=>{
          ctx.dom.busy.textContent='Solving contacts '+i+' / '+n
          return new Promise(resolve=>setTimeout(resolve,0))
        })
        analysis={...track,key:tag(),model:ctx.model}
      })
      rendered=-1;draw()
    },'Activity','primary fill')
    const strip=h('canvas','dyn-strip'),note=info('')
    strip.width=900;strip.height=96
    const g=strip.getContext('2d')
    strip.onclick=e=>seek(ready.length*e.offsetX/strip.clientWidth)
    let lastSolve
    paintStrip=()=>{
      const valid=enabled&&analyzed()
      strip.hidden=!valid
      if(!valid){
        lastSolve=null
        note.textContent='Live detection runs as you play. Solve the clip to inspect left and right support and replay contact history when scrubbing.'
        return
      }
      const {samples}=analysis
      if(lastSolve!==analysis){
        lastSolve=analysis
        note.textContent='Left above, right below. Click a contact to inspect it. Brighter means more load.'
        g.clearRect(0,0,900,96)
        for(let i=0;i<samples.length;i++)for(let s=0;s<2;s++){
          g.globalAlpha=clamp(samples[i].loads[s]*.5,.06,1)
          g.fillStyle=s?'#75cbbb':'#ec956b'
          g.fillRect(i*900/samples.length,s*50,Math.ceil(900/samples.length),44)
        }
        g.globalAlpha=1
      }
      strip.style.setProperty('--at',(100*time/ready.length)+'%')
    }
    paintStrip()
    area.append(solve,strip,note,h('h3','','Contact overrides'),ctx.dynamics.shot(),
      button('Edit physical response',()=>ctx.switchTab('Dynamics',true,'Material'),'Activity','secondary fill'))
    return area
  }
  function bakePanel(){
    const area=div('pad stack dyn-tools dyn-bake',h('h3','','Body motion cache'))
    if(!enabled||!ready?.body||!bodyTrack()){
      area.append(info('Open a body animation in Library first.'))
      return area
    }
    const field=(name,value)=>attr(h('input'),{type:'number','aria-label':name,min:0,max:ready.length,step:'any',value})
    const from=field('Start (s)',0),end=field('End (s)',ready.length),summary=info('')
    let fps=ready.footsie?ready.fps:30
    const rate=select('Bake rate',['15','24','30','60'],fps,x=>fps=+x)
    const go=button('Bake and download',async()=>{
      pause()
      const item=ready,key=selected
      let baked
      await ctx.task('Baking motion…',async()=>{
        const config=ctx.dynamics.enabled?ctx.dynamics.settings():null
        const tools=ctx.dynamics.committedTools()
        tools.impulse=null
        const bytes=await bakeMotion(ctx.runtime.root,ctx.model,ctx.s,item,{
          fps,start:+from.value,end:+end.value,settings:config,tools,
          progress:async(i,n)=>{
            ctx.dom.busy.textContent='Baking frame '+i+' / '+n
            await new Promise(resolve=>setTimeout(resolve,0))
          }
        })
        const decoded=openBake(bytes,ctx.model,ctx.runtime.root)
        decoded.sample(0);decoded.sample(decoded.length)
        baked='Local'+(++serial)
        clips[baked]={...decoded,baked:true,bytes,label:label(key)+' · baked'}
        const notice=characterNotice(ctx.runtime.root,ctx.s,'motion')
        await download(bytes,slug(ctx.s.name+' '+label(key))+'.uhmotion','application/octet-stream',{covered:!!notice,kind:notice})
      })
      if(baked){
        ctx.switchSub('Library')
        await start(baked,0,0)
        ctx.notify('Opened the baked surface · '+(clips[baked].bytes.length/1048576).toFixed(1)+' MiB')
      }
    },'Download','primary fill')
    function estimate(){
      const n=Math.max(0,Math.floor((+end.value- +from.value)*fps)+1)
      summary.textContent=n.toLocaleString()+' samples · '+(n*ctx.model.positions.byteLength/2097152).toFixed(1)+' MiB before compression'
    }
    area.oninput=area.onchange=estimate;estimate()
    area.append(row('Start (s)',from),row('End (s)',end),row('Frame rate',rate),summary,go,
      info('Includes solved body vertices and world joints. Reopen .uhmotion on this same character. Face tracks, hair and garments are separate.'))
    return area
  }
  function panel(){
    if(capture)stop()
    const area=div('param-body motion-panel')
    if(voicePage()){
      if(selected!=='Voice'&&(enabled||loading))stop()
      paintStrip=()=>{}
      syncPanel=voice.panel(area,{
        state:()=>({active:enabled,playing:!!direction,loading,time,audio:ready?.audio,measuredRate,cached:!!takePlayer,buffering:!!takePlayer?.buffering}),
        start:(dir,at)=>start('Voice',dir,at),play,pause,stop:()=>stop(),keep,beginCapture
      })
      sync()
      return area
    }
    if(selected==='Voice')stop()
    if(clips[selected]?.footTest){
      stop();selected='Idle';mode='both';ready=null
    }
    if(clips.Sitting&&ctx.s.pose==='sitting'&&!enabled&&!loading&&selected==='Idle'){
      selected='Sitting';ready=null;player=null;time=0
    }
    const creator=wantsSequences(ctx)
    if(ctx.tab==='Pose')area.append(motionWorkflow(ctx,on=>{
      stop();ctx.creatorSequence=on;ctx.panel();ctx.repaint()
    }))
    if(creator!==(selected===paired)){
      if(enabled||loading)stop()
      selected=creator?paired:'Idle';time=0;ready=null;player=null;mode='both'
    }
    if(creator){
      syncPanel=sequences.panel(area,{
        change(){
          const continuing=enabled||loading,at=time,dir=direction
          stop();ready=null;ctx.panel(true);ctx.repaint()
          if(continuing&&sequences.available())start(paired,dir,at)
        },
        state:()=>({direction,t:time,loading,active:enabled}),
        pause,seek,keep,stop:()=>stop(),
        resume:(dir,at)=>start(paired,dir,at),
        transport:dir=>direction===dir?pause():start(paired,dir)
      })
      sync()
      return area
    }
    const headline=span('motion-heading'),sub=span('motion-sub')
    const timeline=attr(h('input','motion-time'),{type:'range',min:0,max:1,step:'any','aria-label':'Animation time'})
    let resume=0
    timeline.onpointerdown=()=>{resume=direction;pause()}
    timeline.oninput=()=>seek(+timeline.value)
    timeline.onchange=()=>{if(resume){start(selected,resume,+timeline.value);resume=0}}
    timeline.onpointercancel=()=>{resume=0}
    const previous=tool('ChevronLeft','Previous frame',()=>step(-1))
    const next=tool('ChevronRight','Next frame',()=>step(1))
    const reverse=tool('Play','Play in reverse',()=>direction===-1?pause():start(selected,-1),'reverse')
    const forward=tool('Play','Play animation',()=>direction===1?pause():start(selected,1),'forward')
    const end=tool('X','Stop animation',cancelPreview)
    const clock=span('motion-clock'),count=span('motion-frames')
    const rate=select('Playback speed',[[.25,'0.25×'],[.5,'0.5×'],[1,'1×'],[1.5,'1.5×'],[2,'2×']],speed,x=>speed=+x,'slim')
    const loop=toggle('Loop',repeat,x=>repeat=x)
    const transport=div('motion-transport',div('split',clock,count),timeline,
      div('motion-buttons',previous,reverse,forward,next,end,rate))
    const tracks=choose('Preview tracks',[['both','Both'],['body','Body'],['face','Face']],mode,v=>{
      mode=v
      if(enabled&&ready){clearPreview();player=null;prepareTake()}
      sync()
    })
    const planting=toggle('Keep one foot grounded',!!clips[selected].planted,value=>{
      if(ready?.external){ready.planted=value;clearPreview();player=null;prepareTake()}
    })
    const trackSettings=div('motion-tracks',tracks,planting,loop)
    const apply=button('Keep this frame',keep,'Check','secondary fill')
    const feetFocus=button('Feet',()=>{ctx.side='both';ctx.focus('feet')},'Footprints','secondary')
    const focus=button('Face',()=>ctx.focus('head'),'ScanFace','secondary')
    const full=button('Body',()=>ctx.focus(selected==='Sitting'||selected==='Footsie'?'full':'far'),'PersonStanding','secondary')
    const hero=div('pad stack motion-main',div('motion-title',div('',headline,sub),div('motion-look',full,feetFocus,focus)),transport,trackSettings,apply)
    const stockings=ctx.s.wardrobe?.items.filter(item=>item.type==='stocking')??[]
    const feet=button('Feet',()=>{ctx.side='both';ctx.focus('feet')},'Footprints','secondary')
    const wear=toggle('Stockings',stockings.some(item=>item.visible),visible=>ctx.edit(s=>{
      for(const item of s.wardrobe.items)if(item.type==='stocking')item.visible=visible
    }))
    const setup=button('Apply Sitting pose and foot detail',()=>{
      stop(false)
      ctx.edit(setupSitting,'commit',{panel:true})
      ctx.crop='full';ctx.side='both'
      ctx.view.restore(sittingView(ctx.s.camera,ctx.stage.figure.geometry.boundingBox.max.y/1.295))
      ctx.updateView()
    },'PersonStanding','secondary fill','Replace pose offsets and apply the captured skin and pink toenails')
    const bakeAll=button('Playback settings',()=>ctx.preferences('playback'),'Settings','link')
    const seatedTools=div('stack',bakeAll,div('split',feet,wear),setup)
    hero.insertBefore(seatedTools,apply)
    area.append(hero)
    paintStrip=()=>{}
    const library=ctx.tab==='Animation',buttons=[]
    if(library){
      if(ctx.sub==='Bake')area.append(bakePanel())
      else{
        area.append(div('pad stack',ctx.dynamics.compare()))
        if(ctx.sub==='Contacts')area.append(contacts())
        else area.append(prompts(),div('pad',button('Import GLB, FBX or bake',addFile,'FileUp','secondary fill')))
      }
    }
    let footsieSeconds
    const captures=Object.keys(clips).filter(k=>!builtins[k]&&!clips[k].footTest&&(library||clips[k].seated||clips[k].footsie))
    const groups=library&&ctx.sub!=='Library'?[]:[['Motion capture',captures],...clipGroups]
    for(const [group,list] of groups){
      if(!list.length)continue
      const grid=div('motion-list'+(list.length===3||group==='Motion capture'?' technical':''))
      for(const id of list){
        const name=label(id),animated=!id.endsWith('Pose')
        const key=attr(button(name,()=>selectClip(id,!matchMedia('(prefers-reduced-motion: reduce)').matches),animated?'Play':'Smile','motion-item'),{
          'aria-label':name+(animated?' preview':' pose'),'data-clip':id
        })
        if(id==='Footsie'){
          footsieSeconds=span('motion-seconds')
          key.append(footsieSeconds)
        }else if(animated)key.append(span('motion-seconds',clips[id].length.toFixed(1)+'s'))
        buttons.push([key,id]);grid.append(key)
      }
      const section=div('motion-group',h('h3','',group),grid)
      if(group==='Motion capture')hero.after(section)
      else area.append(section)
    }
    if(!library||ctx.sub==='Library')area.append(div('pad',info('Preview only. Keep a frame to save the pose with the project. Space plays or pauses. Esc restores your pose.')))
    syncPanel=()=>{
      const item=clips[selected],isPose=selected.endsWith('Pose')
      const running=!!direction&&enabled
      seatedTools.hidden=!item.seated
      feetFocus.hidden=!item.footsie
      focus.hidden=!!item.footsie
      wear.hidden=!stockings.length
      setup.hidden=ctx.s.pose==='sitting'&&!!ctx.s.look.footDetail?.left&&!!ctx.s.digits.left?.toePlates
      headline.textContent=label(selected)
      sub.textContent=loading?'Loading tracks…':isPose?'Facial pose':(enabled?running?'Playing':'Paused':'Ready')+' · '+item.fps+' fps'
      if(loading&&ready)sub.textContent='Preparing animation…'
      else if(takePlayer)sub.textContent=takePlayer.buffering?'Buffering motion…':(running?'Playing':'Paused')+' · Baked'+(measuredRate?' · '+measuredRate+' fps':'')
      if(footsieSeconds&&clips.Footsie.length&&!footsieSeconds.textContent)
        footsieSeconds.textContent=clips.Footsie.length.toFixed(1)+'s'
      timeline.max=item.length;timeline.value=time
      timeline.style.setProperty('--progress',(item.length?100*time/item.length:0)+'%')
      timeline.setAttribute('aria-valuetext',time.toFixed(2)+' seconds')
      clock.textContent=time.toFixed(2)+' / '+item.length.toFixed(2)+' s'
      count.textContent='Frame '+(Math.min(item.frames,Math.round(time*item.fps)+1))+' / '+item.frames
      transport.hidden=isPose
      trackSettings.hidden=isPose
      tracks.hidden=!!item.external||!!item.baked||!!item.footsie
      planting.hidden=!item.external
      planting.querySelector('input').checked=!!item.planted
      apply.hidden=!!item.baked
      if(item.baked)sub.textContent='Baked surface · '+item.fps+' fps'
      for(const [btn,id] of buttons)pressed(btn,id===selected)
      for(const b of tracks.children)pressed(b,b.dataset.id===mode)
      apply.disabled=!enabled||loading||!!takePlayer?.buffering;end.disabled=!enabled&&!loading
      apply.lastChild.textContent=isPose?(enabled?'Keep expression':'Preview expression'):'Keep this frame'
      if(isPose&&!enabled&&!loading){
        apply.disabled=false;apply.onclick=()=>selectClip(selected)
      }else apply.onclick=keep
      for(const [btn,dir,text] of [[forward,1,'Play animation'],[reverse,-1,'Play in reverse']]){
        const iconName=direction===dir?'Pause':'Play'
        if(btn.dataset.symbol!==iconName){
          btn.replaceChildren(icon(iconName))
          btn.dataset.symbol=iconName
          btn.setAttribute('aria-label',btn.title=direction===dir?'Pause animation':text)
        }
      }
      pressed(reverse,direction===-1)
      pressed(forward,direction===1)
    }
    sync()
    return area
  }
  function refresh(fit=false){
    if(dynamic){
      // Apply the checkbox on this frame, even if the decoder is waiting.
      if(enabled&&!suspended){
        if(player.provisional){
          rendered=-1
          draw(fit)
        }else if(player.model.preview.group.visible!==(ctx.s.look.clothing!==false)){
          ctx.stage.update(displayFootFrame(player.model,ctx.s.digits),ctx.s.look,fit)
        }
      }
      baker.request(template,{automatic:restoredRoutine})
      return
    }
    if(!enabled||!ready)return
    if(ready.footsie&&!direction){
      if(takePlayer||baker.pending)clearPreview(true)
      loading=false
      create();draw(fit)
      return
    }
    if(takePlayer||baker.pending){
      prepareTake()
      showPendingFootsie(fit)
      if(!loading&&!suspended&&takePlayer)ctx.stage.update(displayFootFrame(player.model,ctx.s.digits),ctx.s.look,fit)
      return
    }
    create();draw(fit)
  }
  document.addEventListener('visibilitychange',()=>{
    last=null
    if(document.hidden&&capture)stop()
    else if(document.hidden&&selected==='Voice')pause()
  })
  function previewBody(){
    if(mode==='face'){mode='both';clearPreview();player=null}
    return start('Idle',1,0)
  }
  const baker=previewBake(ctx,result=>{
    if(!dynamic)return showTake(result)
    const previous=player,first=!enabled
    // Keep a running clock on replacement. A first bake starts at rest.
    if(first){
      priorEyes=ctx.eyes.mode
      ctx.eyes.set('off')
    }
    const frame=review?result.reviewFrame(time):result.pose(time)
    if(!suspended)present(frame)
    previous?.dispose?.()
    player=ready=result
    enabled=true;loading=false;rendered=suspended?-1:time
    if(first&&!review){direction=1;last=null;raf=requestAnimationFrame(tick)}
    if(clothing)ctx.clothing.sync()
    ctx.refresh();ctx.updateView()
  },error=>{
    if(!dynamic||!enabled||player?.provisional)stop()
    if(error.name!=='AbortError')ctx.error(error)
  })
  const preference=()=> 'dynamic.'+(ctx.origin?.file||ctx.saveId||'preset.'+ctx.s.preset)
  function rememberRoutine(){
    if(clothing||review)return
    setPref(preference(),dynamic?template:false)
  }
  function restoreRoutine(){
    const routine=pref(preference(),false)
    if(!Object.hasOwn(routines,routine))return
    template=routine
    startRoutine(0,{automatic:true})
  }
  function startRoutine(at=0,{rebuild=false,garmentTest=false,automatic=false}={}){
    if(ctx.s.engine!=='epic'||ctx.tab!==(garmentTest?'Clothing':'Body')||ctx.comparing||ctx.dom.references.active)return
    if(!dynamic){
      if(enabled||loading)stop()
      clothing=garmentTest
      dynamic=true;loading=true;time=at
      syncPanel=paintStrip=()=>{}
    }
    rememberRoutine()
    restoredRoutine=automatic
    baker.request(template,{immediate:true,rebuild,automatic})
    ctx.updateView()
  }
  // An assistant review borrows the standing decoder only while idle.
  // No clock, provisional pose, preference change or user playback to stop.
  async function reviewGarments(times,guard,visit){
    if(dynamic||enabled||loading||suspended||!['Body','Clothing'].includes(ctx.tab))return
    const token=review={},routine=template,deadline=performance.now()+600000
    try{
      clothing=ctx.tab==='Clothing'
      dynamic=loading=true
      time=direction=0
      syncPanel=paintStrip=()=>{}
      baker.request(routine,{immediate:true,automatic:true,direction:0})
      ctx.updateView()
      for(const [i,seconds] of times.entries()){
        while(true){
          guard()
          if(review!==token||template!==routine||direction||performance.now()>deadline)return
          if(!loading&&!baker.pending&&!suspended){
            const frame=player.reviewFrame(seconds)
            if(frame){
              time=rendered=seconds
              present(frame)
              visit(i)
              break
            }
          }
          await new Promise(resolve=>setTimeout(resolve,40))
        }
      }
      return {routine,backend:baker.stats?.backend,cached:!!baker.stats?.cached}
    }finally{
      if(review===token)stop(true,true)
    }
  }
  function setFullTake(value){
    if(fullTake===value)return
    fullTake=value
    if(enabled&&ready?.seated&&bodyTrack())prepareTake()
  }
  function setRoutine(id,persist=true){
    if(!Object.hasOwn(routines,id)||id===template)return
    template=id
    if(persist)setPref('routine',id)
    if(dynamic)return startRoutine(time)
  }
  function projectClip(id){
    if(!id&&selected!=='SunDance'&&selected!=='Footsie'&&!clips[selected]?.footTest)return
    selected=(id==='SunDance'||id==='Footsie')&&clips[id]?id:'Idle'
    mode=selected==='Idle'?'both':'body'
    ready=null;player=null;time=0
  }
  return {panel,projectClip,keep,bindFootStrip(panel,refresh){footStrip={panel,refresh}},redraw(){rendered=-1;draw()},selectClip,play,seek,step,stop,cancelPreview,pause,still,start,refresh,previewBody,startRoutine,reviewGarments,setRoutine,setFullTake,get fullTake(){return fullTake},rememberRoutine,restoreRoutine,
    gameHairClip:baker.gameHairClip,
    hasClip:id=>Object.hasOwn(clips,id),
    get footClip(){return clips[selected]?.footsie||clips[selected]?.footTest?clips[selected]:null},
    get feet(){return !!this.footClip},
    get suspended(){return suspended>0},get provisional(){return !!player?.provisional},get clothing(){return clothing},
    get clothStats(){return baker.stats},get dynamic(){return dynamic},get baking(){return baker.pending},get template(){return template},
    get model(){return dynamic||takePlayer||selected==='Voice'?player?.model:ctx.dynamics.active()||ctx.dynamics.hasGarments()?ctx.dynamics.frame:player?.model},get active(){return enabled},get playing(){return !!direction&&!loading},
    get time(){return time},get id(){return dynamic?template:selected},get loading(){return loading||(!direction&&!!takePlayer?.buffering)}}
}
