import {calfStudy} from '../dynamics/calf-study.js'
import {calfView} from './calf-view.js'
import './calf-lab.css'

export function mountCalfLab(host,data,translate=x=>x){
  const t=translate
  const settings={mode:'press',view:'slice',close:true,outline:true,force:12,height:63,brace:0,
    mass:70,resistance:100,fine:false}
  const lab=host
  lab.classList.add('calf-lab')
  let study=calfStudy(data),frame,playing=false,tick=0,request=0,disposed=false
  const add=(parent,tag,cls,text)=>{
    const el=document.createElement(tag)
    if(cls)el.className='cl-'+cls
    if(text)el.textContent=t(text)
    parent.append(el)
    return el
  }
  const box=(parent,cls)=>add(parent,'div',cls)
  function button(parent,label,fn){
    const b=add(parent,'button','',label)
    b.type='button'
    b.onclick=fn
    return b
  }
  const wrap=box(lab,'wrap'),top=box(wrap,'top'),title=box(top,'title')
  add(title,'small','','Humanoit   /   Lower limb')
  add(title,'h1','','Calf mechanics')
  const refreshers=[]
  function choices(parent,key,options){
    const path=box(parent,'choices')
    for(const [id,label] of Object.entries(options)){
      const b=button(path,label,()=>{
        if(settings[key]===id)return
        settings[key]=id
        if(key==='mode'){
          stop()
          tick=id==='press'?0:60
          settings.close=id==='press'
          // Start each motion with the view that shows the main effect.
          if(settings.view==='slice'&&id!=='press')settings.view='skin'
          view.reset(id)
          update()
        }else paint()
      })
      b.dataset[key]=id
      refreshers.push(()=>b.setAttribute('aria-pressed',settings[key]===id))
    }
  }
  choices(top,'mode',{press:'Pressure',lift:'Heel raise',drive:'Muscle drive'})
  if(data.exit)button(top,'Close',data.exit)
  const main=box(wrap,'main'),left=box(main,'compare'),tools=box(left,'tools')
  choices(tools,'view',{skin:'Surface',anatomy:'Muscles',delta:'Difference',slice:'Section'})
  const zoom=button(tools,'',()=>{settings.close=!settings.close;view.reset(settings.mode);paint()})
  const pair=box(left,'pair'),canvas=add(pair,'canvas','scene'),guide=add(pair,'canvas','guide')
  const labels=box(pair,'labels')
  for(const s of ['Before','After'])add(labels,'span','',s)
  const view=calfView(canvas,guide,data,study.fit.leg,paint)
  const legend=box(left,'legend')
  const outline=button(legend,'Previous outline',()=>{settings.outline=!settings.outline;paint()})
  const cue=add(legend,'span','')
  const timeline=box(left,'time')
  const run=button(timeline,'Play',()=>playing?stop():play())
  const scrub=add(timeline,'input','')
  scrub.type='range';scrub.min='0';scrub.max='120';scrub.value='0'
  scrub.setAttribute('aria-label',t('Test frame'))
  const clock=add(timeline,'output','')
  scrub.oninput=()=>{stop();tick=+scrub.value;update()}
  const right=box(main,'settings'),intro=add(right,'p','intro')
  const ranges=box(right,'ranges')
  function slider(key,label,unit,min,max){
    const row=add(ranges,'label','range')
    add(row,'span','',label)
    const out=add(row,'output',''),input=add(row,'input','')
    input.type='range';input.min=min;input.max=max;input.value=settings[key]
    input.setAttribute('aria-label',t(label));input.dataset.control=key
    input.oninput=()=>{
      stop();settings[key]=+input.value
      if(key==='force')tick=0
      schedule()
    }
    refreshers.push(()=>{
      row.hidden=key==='mass'?settings.mode==='drive':key==='resistance'?settings.mode!=='drive':settings.mode!=='press'
      out.textContent=settings[key]+' '+t(unit)
    })
  }
  slider('force','Probe force','N',0,16)
  slider('height','Height above ankle','%',37,77)
  slider('brace','Antagonist activity','%',0,60)
  slider('mass','Body mass','kg',45,110)
  slider('resistance','Resisting moment','N·m',30,170)
  const fine=button(right,'Finer mesh',()=>{
    stop()
    settings.fine=!settings.fine
    study=calfStudy(data,settings.fine)
    update()
  })
  const muscles=box(right,'muscles')
  add(muscles,'strong','','Achilles force by muscle')
  const branches=['Medial gastroc.','Lateral gastroc.','Soleus'].map(name=>{
    const row=box(muscles,'branch')
    add(row,'span','',name)
    const bar=add(box(row,'track'),'div','bar')
    const value=add(row,'output','')
    return (force,total)=>{
      bar.style.width=(total>0?100*force/total:0)+'%'
      value.textContent=Math.round(force)+' '+t('N')
    }
  })
  const result=box(right,'numbers')
  const stats=Array.from({length:4},()=>{
    const tile=box(result,'tile')
    const label=add(tile,'span',''),value=add(tile,'b','')
    return (title,n,unit,digits=1)=>{
      label.textContent=t(title)
      value.textContent=n.toFixed(digits)+' '+t(unit)
    }
  })
  const status=add(right,'p','status')
  const footer=box(wrap,'foot')
  add(footer,'strong','','Model limits')
  const note=add(footer,'span','')
  const mesh=add(footer,'span','mesh')
  function paint(){
    if(!frame||disposed)return
    for(const f of refreshers)f()
    const {mode}=settings,press=mode==='press',drive=mode==='drive'
    const {ankle,tissue}=frame
    branches.forEach((show,i)=>show(ankle.fibres[i].force,ankle.achilles))
    zoom.textContent=t(settings.close?'Whole leg':'Close up')
    zoom.disabled=settings.view==='slice'
    outline.setAttribute('aria-pressed',settings.outline)
    fine.setAttribute('aria-pressed',settings.fine)
    cue.textContent=t(settings.view==='slice'?'Bone, muscle and cover · schematic cross section':settings.view==='delta'?
      'Blue 0 · green 5 · amber 10+ mm':press?'Same probe position · drag to rotate':'Same camera and scale · drag to rotate')
    intro.textContent=t(press?'A round probe presses the calf. The old response has no probe contact. Compare the dent on the right.':
      drive?'Muscle excitation drives the ankle against a rotary load. Both sides display the resulting angle.':
      'A prescribed heel raise. The new solver estimates muscle forces from foot support and joint motion.')
    if(press){
      stats[0]('Skin indentation',frame.indent*1000,'mm')
      stats[1]('Reaction',tissue.contact.force??0,'N')
    }else{
      stats[0](drive?'Excitation':'Ankle moment',drive?100*ankle.input:ankle.moment,drive?'%':'N·m')
      stats[1]('Ankle angle',ankle.angle*180/Math.PI,'°')
    }
    stats[2]('Achilles',ankle.achilles,'N',0)
    stats[3](press?'Volume change':'Elastic energy',press?100*(tissue.volume-1):ankle.energy,press?'%':'J',2)
    const error=drive?Math.abs(ankle.net+ankle.stop):Math.abs(ankle.residual)
    const warning=error>.1||tissue.residual>.25||tissue.minJ<=0
    status.classList.toggle('cl-warning',warning)
    status.textContent=(warning?t('Check residuals')+' · ':'')+t('Unbalanced torque')+' '+error.toFixed(2)+' '+t('N·m')+
      '  ·  '+t('Force residual')+' '+tissue.residual.toFixed(2)+' '+t('N')
    note.textContent=t(press?'Dent is relative to the same solve without the probe. The dashed line is the legacy surface. Material properties are approximate.':
      drive?'One rotary coordinate and mechanical stops. The rest of the pose follows the heel-raise rig. No balance controller.':
      'Estimated sole pressure and load sharing, not a force plate. Each leg carries half of the selected weight.')
    mesh.textContent=study.fit.volume.mesh.cellCount+' '+t('tetrahedra')+' · '+t('simulation, not a measurement')
    scrub.value=tick
    clock.textContent=(tick/30).toFixed(2)+' '+t('s')
    view.paint(frame,settings)
  }
  function update(){
    if(disposed)return
    // Smooth four-second load / unload cycle. Never multiply force with
    // frame rate. On manual seek the pose is solved without history.
    const force=settings.force*(.5+.5*Math.cos(tick*Math.PI/60))
    try{frame=study.at({...settings,force},tick,playing)}
    catch(error){
      stop()
      status.classList.add('cl-warning')
      status.textContent=t(error.message)
      return
    }
    paint()
  }
  function stop(){
    cancelAnimationFrame(request);playing=false
    run.textContent=t('Play')
  }
  function schedule(){
    cancelAnimationFrame(request)
    request=requestAnimationFrame(update)
  }
  function play(){
    cancelAnimationFrame(request)
    playing=true;run.textContent=t('Pause')
    let last=0
    const draw=now=>{
      if(!playing)return
      if(now-last>=1000/30-.5){
        tick=(tick+1)%121
        update();last=now
      }
      request=requestAnimationFrame(draw)
    }
    request=requestAnimationFrame(draw)
  }
  const observer=new ResizeObserver(paint)
  observer.observe(pair)
  update()
  return {dispose(){disposed=true;stop();observer.disconnect();view.dispose()}}
}
