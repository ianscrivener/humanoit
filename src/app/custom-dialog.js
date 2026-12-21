import {assembledHead,assemblyReport} from '../conform/assembled-check.js'
import {hasHeadMatches,reviewContours} from '../conform/scan-constraints.js'
import {isRigged,lockMessage} from '../rig/schema.js'
import {cameraEditor,cameraDefaults,viewOptions,cameraReport} from './custom-views.js'
import {cameraSummary,curveLabel} from '../conform/viewpoints.js'
import {pointLabel} from '../conform/head-target.js'
import {Matrix4} from 'three'
import './custom-mesh.css'
import {commitConform,commitCustomBody} from '../conform/apply.js'
import {readScan,measureScan} from '../conform/read-scan.js'
import {availablePins,readPins} from '../conform/scan-pins.js'
import {buildTarget,registrationDefaults,demoScan,movePins} from '../conform/custom-target.js'
import {fitCustom,alignCustomHead,refineCustom,releaseCustomFit,customKeypoints,customFaceCurves,customDefaults,refinementDefaults,faceDefaults} from '../conform/custom/index.js'
import {customPreview} from './custom-preview.js'
import {line,range,numeric,fold,manualFields,faceFields,refinementFields,pointFields,viewFields} from './custom-fields.js'
import {attr,div,span,h,button,tool,select,choose,info,toggle,fmt,readFile,download,slug,icon,pressed} from './ui.js'

const count=n=>n.toLocaleString('en-US')
const nextPaint=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
const pinList=s=>Array.from(s.pins,([index,position])=>({index,position}))
const modes=[['scan','Scan'],['aligned','Aligned'],['overlay','Overlay'],['result','Fit'],['neutral','Neutral'],['error','Distance']]
const steps=[['Input','Input'],['Points','Points'],['Solve','Solve'],['Review','Review']]
const upAxes=[['y','Y up'],['z','Z up'],['negative','Y down']]
const heading=[['0','0°'],['90','90°'],['180','180°'],['270','270°']]
const sizes=[['m','Metres'],['cm','Centimetres'],['mm','Millimetres']]
const defaults=()=>({
  ...cameraDefaults(),align:registrationDefaults(),file:null,head:null,target:null,fit:null,distances:null,step:'Input',mode:'overlay',
  pins:new Map(),points:false,lines:true,selected:24088,showAll:false,pointSize:1,pinColor:'#61dfec',markerColor:'#ffffff',
  scanColor:'#729ebd',guideColor:'#e4976d',opacity:.62,guideOpacity:1,wire:false,style:'depth',
  auto:true,fitFace:true,manualPass:'body',faceSettings:{...faceDefaults},fitPose:true,estimateJoints:false,useRotations:false,refine:true,delta:1,alignFirst:true,lockScale:false,
  lockTranslation:false,fitRotation:true,weld:true,settings:{...customDefaults},refinement:{...refinementDefaults},
  partialHead:false,pending:false,busy:false
})
export async function customDialog(ctx,modal,first,example=false,variant='combined'){
  if(ctx.s.engine!=='epic')return ctx.notify('Custom mesh fitting requires the MetaHuman body model.')
  if(isRigged(ctx.s))return ctx.notify(lockMessage)
  if(ctx.motion?.active)ctx.motion.stop()
  const {main,dialog,close}=modal('Custom mesh',{cls:'custom-window'})
  const b=ctx.runtime.root,s=defaults(),fidelity=ctx.s.look?.faceFidelity===true
  s.neckInfluence=ctx.s.head.neckInfluence??1;s.headScale=1
  if(variant==='head'||['head','camera'].includes(example))s.align.variant='head'
  const onlyHead=()=>s.align.variant==='head'
  const hasHead=()=>s.target&&(s.target.variant!=='body'||s.target.head)
  const facePass=()=>onlyHead()||fidelity&&!s.auto&&hasHead()&&s.manualPass==='face'
  const needsPoints=()=>onlyHead()&&!s.align.aligned&&(fidelity?!hasHeadMatches(s.pins,s.viewports,customFaceCurves)
    :s.pins.size<3&&cameraSummary(s.viewports).unique<3)
  let operation=null,closed=false,measurement=null,tab='Input'
  // Preserve the coordinate frame across invalid intermediate inputs.
  let registration=null
  const message=attr(div('scan-status'),{role:'status','aria-live':'polite'})
  const bar=h('progress','scan-progress')
  const area=div('scan-canvas')
  const blank=div('scan-empty',icon('ScanLine',42),h('h3','','Fit a scan or character'),
    info('Drop an upright body here. A matching polygon layout isn’t required.'),
    button('Choose OBJ or GLB',()=>open('file'),'FolderOpen','primary'),button('Try a sample',()=>open('file',null,true),'Box','link'))
  const views=choose('Inspect surface',modes,s.mode,changeMode,'scan-modes')
  const viewport=div('scan-viewport',area,blank,views)
  const nav=choose('Custom mesh workflow',steps,s.step,step,'scan-nav')
  const panel=div('scan-panel')
  const sidebar=div('scan-side',nav,panel)
  const cancel=button('Cancel',close,'','secondary')
  const stop=button('Stop',()=>operation?.abort(),'X','secondary')
  const fit=button('Run fit',()=>run(false),'Play','primary')
  const refine=button('Refine vertices',()=>run(true),'Waypoints','secondary')
  const apply=button('Apply fit',commit,'Check','primary')
  const actions=div('scan-actions',cancel,stop,refine,fit,apply)
  const busyBox=div('scan-message',message,bar)
  const footer=div('scan-footer',busyBox,actions)
  main.append(viewport,sidebar,footer)
  const preview=customPreview(b,area,s,{select:selectPoint,pin:setPin,select2d:(...args)=>cameras.set(...args),put2d:(...args)=>cameras.put(...args),curve:(...args)=>cameras.curve(...args)})
  const cameras=cameraEditor(ctx,b,s,preview,{redraw,changed,say,onlyHead,alignPreview,needsPoints,listPoints})
  const x=dialog.querySelector('.modal-top button')
  const invalidate=preview.invalidate
  dialog.oncancel=e=>{if(s.busy){e.preventDefault();operation?.abort()}}
  dialog.addEventListener('close',()=>{
    closed=true;operation?.abort();measurement?.abort()
    preview.dispose();releaseCustomFit(b).catch(()=>{})
    s.file=s.head=s.target=s.fit=s.distances=null
  })
  dialog.ondragover=e=>{e.preventDefault();e.stopPropagation();if(!s.busy)viewport.classList.add('over')}
  dialog.ondragleave=e=>{if(!dialog.contains(e.relatedTarget))viewport.classList.remove('over')}
  dialog.ondrop=e=>{
    e.preventDefault();e.stopPropagation();viewport.classList.remove('over')
    if(!s.busy&&e.dataTransfer.files.length)open(e.target.closest('[data-scan-slot="head"]')?'head':'file',e.dataTransfer.files[0])
  }
  function say(text,issue=false){
    message.textContent=text;message.title=text;message.classList.toggle('issue',issue)
  }
  function update(){
    if(closed)return
    sidebar.inert=s.busy
    x.disabled=s.busy
    dialog.setAttribute('aria-busy',String(s.busy))
    stop.hidden=!operation;bar.hidden=!s.busy
    fit.disabled=!s.target||s.busy||needsPoints();cancel.hidden=s.busy
    fit.hidden=s.busy
    fit.className=s.fit&&!s.pending?'secondary':'primary'
    refine.hidden=!s.fit||s.busy||s.step==='Input'
    refine.disabled=!!s.pending&&s.pending!=='refine'
    apply.hidden=!s.fit||s.busy;apply.disabled=!!s.pending
    views.hidden=!s.target
    blank.hidden=!!s.file||s.busy
    blank.querySelector('h3').textContent=onlyHead()?'Fit a head scan':'Fit a scan or character'
    blank.querySelector('.hint').textContent=onlyHead()?'Drop a separate head here. Use matched points to align it.':'Drop an upright body here. A matching polygon layout isn’t required.'
    for(const el of views.querySelectorAll('button')){
      const id=el.dataset.id
      pressed(el,(s.mode==='coverage'?'overlay':s.mode)===id)
      el.disabled=(!s.fit&&['neutral','error','result'].includes(id))||(id==='error'&&!s.distances&&!(s.showAssembly&&s.assembly))
    }
    for(const el of nav.querySelectorAll('button')){
      const id=el.dataset.id
      pressed(el,s.step===id)
      el.disabled=(id==='Review'&&!s.fit)||(id!=='Input'&&!s.target)
    }
    invalidate()
  }
  function changeMode(mode){
    s.mode=mode
    if(s.step==='Points'&&!['scan','overlay','aligned'].includes(mode))return step('Review')
    update()
  }
  function step(id){
    if(s.busy)return
    s.step=id;s.points=id==='Points'
    if(s.points&&!['scan','overlay','aligned'].includes(s.mode))s.mode='overlay'
    redraw()
  }
  function clearFit(){
    s.pending=false;s.fit=null;s.distances=null;s.delta=1;s.assembly=null;s.showAssembly=false
    measurement?.abort();measurement=null
    if(!['scan','overlay','aligned'].includes(s.mode))s.mode='overlay'
  }
  function changed(scope='solve'){
    if(s.fit){
      s.assembly=null;s.showAssembly=false
      s.pending=s.pending==='solve'?'solve':scope
      say(s.pending==='refine'?'Refine vertices to see the new settings.':'Settings changed. Run the fit again before applying.')
    }
    update()
  }
  async function task(label,fn,cancellable=true){
    if(s.busy||closed)return
    s.busy=true;bar.removeAttribute('value')
    operation=cancellable?new AbortController():null
    say(label);update()
    try{
      await nextPaint()
      operation?.signal.throwIfAborted()
      await fn(operation?.signal)
    }catch(e){
      if(!closed)say(e.name==='AbortError'?'Stopped. Your character is unchanged.':e.message||'Could not complete the fit.',e.name!=='AbortError')
    }finally{
      s.busy=false;operation=null;preview.live(null)
      if(!closed)redraw()
    }
  }
  function resetPins(){
    registration=null;s.pins.clear();cameras.reset()
  }
  function rebuild(preserve=true){
    clearFit()
    s.target=null
    try{
      if(s.file){
        const value=buildTarget(b,s.file,s.align.variant==='body'?s.head:null,s.align)
        if(registration&&preserve){
          cameras.rebase(registration,value.matrix)
          const pins=movePins(pinList(s),registration,value.matrix)
          s.pins=new Map(pins.map(p=>[p.index,p.position]))
        }
        registration=value.matrix;s.target=value
        if(!listPoints().some(k=>k.index===s.selected))s.selected=listPoints()[0].index
        say(needsPoints()?'Open Points and pair three or more landmarks to align the head.':'Inspect alignment, add optional point pairs, then run the fit.')
      }else say('Local processing. Your original file stays on this device.')
    }catch(e){say(e.message,true)}
    preview.setTarget(s.target)
    if(!s.target){s.step='Input';s.points=false}
    redraw()
  }
  async function open(slot,file,sample=false){
    if(s.busy||closed)return
    if(!sample&&!file)file=await readFile('.glb,.obj')
    if(!sample&&!file)return
    await task(sample?'Preparing the sample…':'Reading '+file.name+'…',async signal=>{
      const mesh=sample?await demoScan(b,s.align.variant):await readScan(file,{signal,onProgress:say})
      signal.throwIfAborted()
      if(!sample)mesh.fileName=file.name
      if(slot==='file'){
        const variant=sample&&!onlyHead()?'combined':s.align.variant
        s.align={...registrationDefaults(),variant}
        if(sample)s.head=null
      }
      resetPins();s[slot]=mesh;s.mode='overlay';s.step='Input';s.points=false
      rebuild(false)
      if(sample&&onlyHead()&&s.target&&mesh.known){
        if(example==='camera'){
          s.step='Points';s.space='2d';s.points=true
          await nextPaint();cameras.capture();cameras.sample()
        }else if(example==='head'){
          assignSample()
          s.target.alignment=await alignCustomHead(b,pinList(s),{signal})
          s.step='Points';s.points=true
          say('Known sample points are aligned. Add more points or run the face fit.')
        }else say('Open Points to load the known sample pairs or place your own.')
      }
    })
  }
  function reset(){
    s.align=registrationDefaults();s.file=s.head=null;resetPins();rebuild(false)
  }
  function setA(key,value,keep=true){
    s.align[key]=value
    if(!keep)resetPins()
    rebuild(keep)
  }
  function assignSample(){
    const sample=listPoints().filter(k=>['P1','P4','P5','P33','P43','P52','P59'].includes(k.name))
    const known=s.file.known
    const pins=sample.map(({index})=>({index,position:Array.from(known.slice(index*3,index*3+3))}))
    s.pins=new Map(movePins(pins,new Matrix4(),s.target.matrix).map(p=>[p.index,p.position]))
  }
  function alignPreview(){
    return task('Aligning head landmarks…',async signal=>{
      const {positionsCm,triangles}=s.target
      const alignment=await alignCustomHead(b,pinList(s),{signal,positionsCm,triangles,...viewOptions(s),lockScale:s.lockScale,fitRotation:s.fitRotation})
      signal.throwIfAborted()
      s.target.alignment=alignment;s.mode='aligned'
      say('Head aligned. Scale ×'+fmt(alignment.scale,4)+'.')
    })
  }
  function listPoints(){
    return availablePins(customKeypoints,s.align.variant,!!s.target?.head)
  }
  function selectPoint(id){
    s.selected=id;redraw()
  }
  function changePins(fn){cameras.editPins(fn)}
  function setPin(id,position){
    if(!s.points||s.busy)return
    if(s.pins.get(id)?.every((x,k)=>x===position[k]))return
    changePins(()=>s.pins.set(id,Array.from(position)))
    if(!s.fit)say(pointLabel(listPoints().find(k=>k.index===id))+' paired. '+(needsPoints()?'Pair at least three points.':'Drag the blue point to adjust it.'))
  }
  function fileCard(slot,label){
    const f=s[slot],name=f?.fileName||f?.name
    const fileButton=button(name||'Choose '+label.toLowerCase(),()=>open(slot),f?'FileBox':'Plus','scan-file')
    fileButton.title=name||label
    fileButton.setAttribute('aria-label','Choose '+label.toLowerCase())
    const remove=()=>{if(slot==='file')reset();else{s.head=null;resetPins();rebuild(false)}}
    const subtitle=f?count(f.positions.length/3)+' points  ·  '+count(f.triangles.length/3)+' triangles':'OBJ or binary glTF'
    return attr(div('scan-card',div('scan-files',fileButton,f&&tool('X','Clear '+label.toLowerCase(),remove)),
      span('scan-meta',subtitle),f&&f.originalPoints>f.positions.length/3&&span('scan-meta','Working copy from '+count(f.originalPoints)+' points'),
      f?.primitiveCount>1&&span('scan-meta','Using '+f.name+' · 1 of '+f.primitiveCount+' surfaces')) ,{'data-scan-slot':slot})
  }
  function inputPanel(){
    const a=s.align,t=s.target
    const variant=choose('Input layout',[['combined','Full character'],['body','Mesh parts'],['head','Head only']],a.variant,v=>{
      if(v===a.variant)return
      if(v==='head'||a.variant==='head'){s.align.height=0;s.align.aligned=false}
      setA('variant',v,false)
    })
    const parts=a.variant==='body'
    const fields=[variant,fileCard('file',onlyHead()?'Head scan':parts?'Body mesh':'Character mesh'),parts&&fileCard('head','Head mesh')]
    if(!s.file)return fields.concat(info(onlyHead()?'A head scan updates the facial identity while retaining the active body, outfit and pose.':parts?'Load a body and optionally a separate head. The two meshes must be in the same coordinate frame.':'Load a single joined surface. A relaxed A-pose gives the clearest starting point.'),
      info('Dense GLBs use a simplified working copy. Separate clothing and hair can affect the fit.'),
      button('Use a Creator template instead',()=>{close();ctx.conformMesh()},'Scan','link'))
    const unit=s.file.format==='OBJ'||parts&&s.head?.format==='OBJ'
    const autoUnits=t&&a.units==='auto'?'Auto · '+({1:'cm',100:'m',0.1:'mm'})[t.objUnit]:'Automatic'
    const autoAxis=t&&a.up==='auto'?'Auto · '+t.up.toUpperCase()+' up':'Automatic'
    const axes=['X','Y','Z'].map((k,i)=>h('label','scan-axis',span('',k),numeric(k+' offset in cm',a.offset[i],v=>{
      a.offset[i]=v;rebuild()
    },{min:-5000,max:5000})))
    const height=numeric('Target height in cm',+(a.height||t?.cm||0).toFixed(3),v=>setA('height',v),{min:0,max:380})
    return fields.concat(
      onlyHead()&&toggle('Already aligned to the rig',a.aligned,v=>setA('aligned',v)),
      onlyHead()&&fidelity&&!a.aligned&&div('scan-stack',
        toggle('Match scan scale',!s.lockScale,v=>{s.lockScale=!v;rebuild()}),
        toggle('Fit head rotation',s.fitRotation,v=>{s.fitRotation=v;rebuild()}),
        info('Scale matching fits the template to the scan for alignment. Review sets the head size on your character.')),
      onlyHead()&&!a.aligned&&button(s.pins.size+' paired · Edit head points',()=>step('Points'),'Pin','link'),
      !onlyHead()&&(!parts||s.head)&&toggle('Fit the face',s.fitFace,v=>{s.fitFace=v;changed();redraw()}),
      reviewCameraPoints(),
      h('h3','','Registration'),
      unit&&line('OBJ units',select('OBJ units',[['auto',autoUnits],...sizes],a.units,v=>setA('units',v),'slim')),
      line('Up axis',select('Up axis',[['auto',autoAxis],...upAxes],a.up,v=>setA('up',v),'slim')),
      line('Turn',select('Turn scan',heading,a.turn,v=>setA('turn',v),'slim')),
      line(parts&&!s.head?'Body height · cm':'Height · cm',div('scan-height',height,tool('RotateCcw','Use file height',()=>setA('height',0)))),
      t&&a.height>0&&span('scan-meta','File height '+fmt(t.nativeHeight,2)+' cm · ×'+fmt(t.cm/t.nativeHeight,4)),
      fold('Position and normals',span('scan-meta','Offset in centimetres'),div('scan-coordinates',axes),
        toggle('Reverse triangle winding',a.flipWinding,v=>setA('flipWinding',v))),
      viewFields(s,invalidate),
      info('Click and drag to orbit. Right-drag to pan and scroll to zoom.'),
      button('Use a Creator template instead',()=>{close();ctx.conformMesh()},'Scan','link'))
  }
  function pointPanel(){return cameras.pane(pairPanel)}
  function pairPanel(){
    const points=listPoints()
    if(!points.some(p=>p.index===s.selected))s.selected=points[0].index
    const i=points.findIndex(p=>p.index===s.selected),p=points[i],pos=s.pins.get(p.index)
    const move=n=>selectPoint(points[(i+n+points.length)%points.length].index)
    const pick=select('Template landmark',points.map(k=>[String(k.index),(s.pins.has(k.index)?'✓ ':'')+k.name+' · '+pointLabel(k)]),s.selected,v=>selectPoint(+v),'slim')
    const undo=cameras.undoButton('Undo point',true)
    const clear=button('Clear all',()=>changePins(()=>s.pins.clear()),'Trash2','link')
    clear.disabled=!s.pins.size
    const coordinates=pos&&div('scan-coordinates',['X','Y','Z'].map((label,k)=>h('label','scan-axis',span('',label),
      numeric(label+' point in cm',+pos[k].toFixed(4),v=>{const next=pos.slice();next[k]=v;setPin(p.index,next)},{min:-100000,max:100000}))))
    const save=button('Save points',()=>download(JSON.stringify({unit:'cm',keypoints:pinList(s)},null,2),slug(ctx.s.name)+'-points.json','application/json'),'Download','link')
    save.disabled=!s.pins.size
    const load=button('Load points',async()=>{
      const file=await readFile('.json')
      if(!file)return
      try{
        if(file.size>1e6)throw Error('Choose a key point JSON file.')
        const keys=readPins(await file.text(),points)
        changePins(()=>s.pins=new Map(keys.map(p=>[p.index,p.position])))
      }catch(e){say(e.message,true)}
    },'Upload','link')
    const align=button('Preview alignment',alignPreview,'ScanFace','secondary')
    align.disabled=needsPoints()
    const sample=s.file?.known&&onlyHead()?button('Load sample pairs',()=>changePins(assignSample),'Pin','link'):null
    return [line('Paired landmarks',span('scan-meta',s.pins.size+' / '+points.length)),
      div('scan-stepper',tool('ChevronLeft','Previous landmark',()=>move(-1)),pick,tool('ChevronRight','Next landmark',()=>move(1))),
      div('scan-even',button('Frame point',()=>preview.focusIndex(p.index),'Focus','link'),
        pos?button('Unpair',()=>changePins(()=>s.pins.delete(p.index)),'PinOff','link'):span('scan-meta','Unpaired')),
      coordinates,info('The ring marks the template. Click its match on the scan. Drag a blue point to adjust it, or type coordinates in cm.'),
      sample,onlyHead()&&!s.align.aligned&&align,
      onlyHead()&&info('Use points far apart, such as the nose tip, chin and both outer eye corners. Avoid three points in a line.'),
      div('scan-even',undo,clear),div('scan-even',load,save),
      pointFields(s,invalidate),viewFields(s,invalidate)]
  }
  function reviewCameraPoints(){
    if(!hasHead()||(!onlyHead()&&!s.fitFace&&s.auto))return false
    const found=cameraSummary(s.viewports)
    if(found.faces||found.curves)return button('Review '+found.faces+' points · '+found.curves+' contours',()=>{
      s.space='2d';s.cameraIndex=s.viewports.findIndex(v=>v.landmarks.length||v.curves?.length)
      step('Points')
    },'ScanFace','link')
  }
  function solvePanel(){
    if(onlyHead())return [choose('Solve mode',[['auto','Automatic'],['manual','Manual']],s.auto?'auto':'manual',id=>{
      s.auto=id==='auto';changed();redraw()
    }),cameras.solver(),info('Only the face is fitted. Your active body stays unchanged.'),
    fidelity&&div('scan-stack',toggle('Protect missing surfaces',s.partialHead,on=>{s.partialHead=on;changed()}),
      info('For cropped scans. Skip pulls toward cut edges and surfaces facing away. Manual landmarks still apply.')),
    reviewCameraPoints(),toggle('Refine vertices during fit',s.refine,v=>{s.refine=v;changed()}),
    !s.auto&&faceFields(s,changed,redraw),
    (!s.auto||s.fit)&&refinementFields(s,()=>changed('refine'),redraw),viewFields(s,invalidate)]
    const check=(label,key,draw=false)=>toggle(label,s[key],v=>{s[key]=v;changed();if(draw)redraw()})
    return [choose('Solve mode',[['auto','Automatic'],['manual','Manual']],s.auto?'auto':'manual',id=>{
      s.auto=id==='auto';s.refine=s.auto
      if(s.auto){s.fitFace=true;s.estimateJoints=false}
      changed();redraw()
    }),
    hasHead()&&s.auto&&check('Fit the face','fitFace',true),reviewCameraPoints(),
    !s.auto&&hasHead()&&choose('Manual pass',[['body','Body'],['face','Face'],['both','Both']],s.manualPass,id=>{
      s.manualPass=id;changed();redraw()
    }),
    cameras.solver(),facePass()?info('Apply changes only the face. The current body and pose stay in place.'):check('Fit the target pose','fitPose',true),
    !facePass()&&s.fitPose&&s.target.jointRotations&&check('Use GLB joint rotations','useRotations'),
    !s.auto&&!facePass()&&check('Estimate hand and foot joints','estimateJoints'),
    check('Refine vertices during fit','refine'),
    info(s.auto?'Use the Creator schedule for this mesh layout. The pose is removed before the body is saved.':'Tune each solver term, with a start and end value per pass. A fixed weight uses only its start value.'),
    !s.auto&&(!hasHead()||s.manualPass!=='face')&&manualFields(s,changed,redraw),
    !s.auto&&s.manualPass!=='body'&&hasHead()&&faceFields(s,changed,redraw),
    !facePass()&&fold('Alignment and constraints',!s.auto&&check('Align before fitting','alignFirst'),check('Lock scale','lockScale'),check('Lock translation','lockTranslation'),
      check('Fit rotation','fitRotation'),check('Weld duplicated vertices','weld')),
    (!s.auto||s.fit)&&refinementFields(s,()=>changed('refine'),redraw),viewFields(s,invalidate)]
  }
  function assemblyPanel(){
    const result=s.assembly?.report
    const row=(label,m)=>line(label,span('scan-measure',fmt(m,2)+' mm'))
    const details=result&&div('scan-stats',
      toggle('Show assembled head',s.showAssembly,v=>{s.showAssembly=v;changeMode('overlay');redraw()}),
      row('Head → scan · p95',result.forward.p95Mm),
      result.reverse&&row('Scan → head · p95',result.reverse.p95Mm),
      Object.entries(result.local).map(([name,m])=>row(name+' · RMS',m.rmsMm)),
      info('Rigid alignment at actual head size. Local gaps sample skin within 7 mm of the named landmarks.'))
    const scale=s.fit.scale*100
    function resize(v){
      if(v===s.headScale*100)return
      s.headScale=v/100;s.assembly=null;s.showAssembly=false
      say('Head scale changed. Check the assembled head again.')
      redraw()
    }
    const registration=scale>=80&&scale<=130
      ?button('Use fitted scale · '+fmt(scale,2)+'%',()=>resize(scale),'Move3D','link')
      :info('Fitted scale '+fmt(scale,2)+'% is outside the character range of 80–130%. Check the units and landmarks.')
    function checkAssembly(match){
      return task('Checking the assembled neutral head…',async signal=>{
        const frame=assembledHead(ctx,s.fit,s.neckInfluence,s.headScale,match)
        const distances=await measureScan(frame.positionsCm,s.target,signal,b.triangles)
        signal.throwIfAborted()
        const report=assemblyReport(frame,distances,listPoints())
        s.headScale=frame.scale
        s.assembly={...frame,distances,report};s.showAssembly=true
        changeMode('overlay')
        say(match?'Previewing the head size matched to this body.':'Assembled head checked. The current body and pose are unchanged.')
      })
    }
    return div('scan-stack',line('Head scale · %',numeric('Head scale in percent',+(s.headScale*100).toFixed(3),resize,{min:80,max:130})),
      !s.align.aligned&&!s.lockScale&&registration,
      !s.lockScale&&button('Match size on current body',()=>checkAssembly(true),'Move3D','secondary'),
      button('Check on current body',()=>checkAssembly(false),'ScanFace','secondary'),details)
  }
  function reviewPanel(){
    const result=s.fit,d=result.diagnostics,assembled=s.showAssembly&&s.assembly
    const q=assembled?assembled.distances:s.distances
    const heldOut=s.pending?[]:reviewContours(s.viewports,customFaceCurves,assembled?assembled.positionsCm:result.reconstructedPositionsCm)
    const report=button('Download fit report',()=>{
      const {mm,...errors}=q||{}
      const data={file:s.file.fileName||s.file.name,alignment:s.align,
        keypoints:pinList(s),...viewOptions(s),inputPoints:s.file.originalPoints,workingPoints:s.file.positions.length/3,
        ...(facePass()?{}:{bodyDelta:s.delta}),
        ...(fidelity?{faceOnly:!!facePass(),lockScale:s.lockScale,fitRotation:s.fitRotation,fittedScale:result.scale,neckInfluence:s.neckInfluence,headScale:s.headScale,partialHead:s.partialHead,assembly:s.assembly?.report}:{}),
        ...(heldOut.length?{reviewContours:{assembled:!!assembled,measurements:heldOut,views:s.viewports}}:{}),
        diagnostics:d,distances:q?{...errors,...(assembled?{assembled:true}:{}),worstMm:mm[errors.worst],...(facePass()?{}:{bodyDelta:1})}:null}
      download(JSON.stringify(data,null,2),slug(ctx.s.name)+'-custom-fit.json','application/json')
    },'Download','link')
    report.disabled=!!s.pending
    if(s.pending)report.title='Update the fit before downloading a report.'
    const row=(name,value)=>line(name,span('scan-measure',fmt(value,2)+' mm'))
    const showErrors=()=>{changeMode('error');preview.focusGap(assembled?assembled.positionsCm:result.reconstructedPositionsCm,q.worst)}
    const showCoverage=()=>{changeMode('coverage');preview.focusGap(s.target.positionsCm,q.worstScanIndex)}
    const stats=div('scan-stats',row('Initial RMS',d.initial.rmsMm),row('Fitted RMS',d.fit.rmsMm),
      row('Final RMS',d.reconstructed.rmsMm),d.keypoints?row('Landmark RMS',d.reconstructed.pinRmsMm):null)
    const reverse=q?.reverseGaps
    const pointSection=q?div('scan-stack',h('h3','',assembled?'Assembled head distances':'Independent distance check'),
      div('scan-stats',row('95th percentile',q.p95),row('Maximum',q.mm[q.worst]),
        line('Over 5 mm',span('scan-measure',count(q.above5)+' / '+count(q.count)))),
      button('Frame largest fit → scan gap',showErrors,'Focus','link'),
      info(assembled?'Neutral head on this body, aligned without rescaling.':'Unsigned gaps from the reconstructed fit to the nearest scan triangle. Internal surfaces can be far away even when the outline fits.'),
      reverse&&div('scan-stats',row('Scan → fit · 95th percentile',reverse.p95Mm),row('Sample maximum',reverse.maxMm),
        line('Over 5 mm',span('scan-measure',count(reverse.over5mm)+' / '+count(reverse.samples)))),
      reverse&&button('Frame largest scan → fit gap',showCoverage,'Focus','link'),
      reverse&&info(onlyHead()?'Sampled scan vertices are measured against the displayed head. Missing regions and internal geometry can inflate the gaps.':'Sampled scan vertices can reveal missed limbs. Dense regions weigh more. Both gap checks use 100% Body delta. Apply keeps your slider value.')):null
    const field=range('Body delta',s.delta,v=>{
      s.delta=v
      if(s.mode==='coverage')changeMode('overlay')
      else if(!['overlay','result','neutral'].includes(s.mode))changeMode('result')
      else invalidate()
    })
    const neck=fidelity&&result.face&&range('Fit to neck',1-s.neckInfluence,v=>{
      s.neckInfluence=1-v
      if(s.assembly){
        s.assembly=null;s.showAssembly=false;invalidate()
        say('Neck fit changed. Check the assembled head again.')
      }
    })
    if(neck)neck.querySelector('input').onchange=redraw
    return [line(facePass()?'Head fit':'Body fit',span('scan-meta',d.iterations+' iterations · '+fmt(d.elapsedMs/1000,2)+' s')),
      stats,cameraReport(d),
      !!heldOut.length&&div('scan-stack',h('h3','',assembled?'Assembled contour check':'Fitted contour check'),
        div('scan-stats',heldOut.map(r=>line(r.view+' · '+curveLabel(r.name),span('scan-measure',r.rmsPixels==null?'Out of view':fmt(r.rmsPixels,2)+' px')))),
        info('RMS gaps in each locked view, measured both ways. These contours did not influence the fit.')),
      (d.camera||heldOut.length)&&button('Edit camera points',()=>{s.space='2d';s.cameraIndex=Math.max(0,s.cameraIndex);step('Points')},'ScanFace','link'),d.faceSolved&&div('scan-stack',h('h3','','Face · '+d.face.regions+' regions'),
        div('scan-stats',row('Initial RMS',d.face.initialMm),row('Fitted RMS',d.face.fitMm))),
      neck&&div('scan-stack',neck,
        info('At 100% the lower neck follows the body. Adjust later with Face influence on neck.'),
        onlyHead()&&!s.pending&&assemblyPanel()),
      facePass()?info('Applies the face to the current body. Pose and wardrobe stay in place.'):field,!facePass()&&info('Delta blends fitted and refined positions. '+(d.faceSolved?'Applies body and face.':'Keeps your existing face. Only the body is applied.')+' Pose and wardrobe stay in place.'),pointSection,
      fold('Solver passes',d.passes.map(p=>line(p.stage,span('scan-meta',p.iterations+' steps')))),viewFields(s,invalidate),report]
  }
  function redraw(){
    if(closed)return
    const scroll=tab===s.step?panel.scrollTop:0
    tab=s.step
    const next={Input:inputPanel,Points:pointPanel,Solve:solvePanel,Review:reviewPanel}[tab]()
    panel.replaceChildren(...next.filter(Boolean));panel.scrollTop=scroll
    update()
  }
  async function measure(){
    measurement?.abort()
    const task=measurement=new AbortController(),result=s.fit
    let q=null
    try{q=await measureScan(result.reconstructedPositionsCm,s.target,task.signal,b.triangles)}catch{}
    if(measurement!==task||closed||result!==s.fit)return
    measurement=null;s.distances=q
    if(!q)say('The fit is ready. The independent distance check could not run.',true)
    else if(!s.pending&&!s.busy)say('Ready for review. '+count(q.above5)+' points are over 5 mm from the scan.')
    if(tab==='Review')redraw()
    else update()
  }
  async function run(onlyRefine){
    if(!s.target||onlyRefine&&!s.fit)return
    await task(onlyRefine?'Refining vertices…':'Starting fit…',async signal=>{
      const t=s.target,initial=s.fit
      const fitFace=!!hasHead()&&(onlyHead()||(s.auto?s.fitFace:s.manualPass!=='body'))
      const faceOnly=!onlyHead()&&!s.auto&&hasHead()&&s.manualPass==='face'
      const options={variant:t.variant,head:t.head,fitFace,faceSettings:s.auto?undefined:s.faceSettings,autoSolve:s.auto,align:s.alignFirst,fitPose:s.fitPose,estimateJoints:s.estimateJoints,
        keypoints:pinList(s),...viewOptions(s),jointRotations:s.fitPose&&s.useRotations?t.jointRotations:null,
        lockScale:s.lockScale,lockTranslation:s.lockTranslation,fitRotation:s.fitRotation,
        flipWinding:t.flipWinding,weld:s.weld,settings:s.settings,refine:s.refine,refinement:s.auto&&!onlyRefine?undefined:s.refinement,
        preview:true,signal,onProgress(e){
          if(signal.aborted)return
          bar.max=Math.max(1,e.total);bar.value=e.iteration
          say(e.stage+'  ·  '+e.iteration+' / '+e.total+(e.count?'  ·  '+count(e.count)+' matches':''))
          if(e.positionsCm)preview.live(e.positionsCm)
        }}
      if(onlyHead()){
        options.aligned=s.align.aligned;options.partialHead=s.partialHead
        options.fitFace=true
        options.settings={iterations:0,applyNeckSeamSmoothing:false}
        options.align=true;options.estimateJoints=false;options.jointRotations=null
      }else if(!s.auto&&(!s.alignFirst||faceOnly)&&initial){
        options.initial=fitFace?initial:{gui:initial.gui,scale:initial.scale}
        options.align=false
      }
      if(faceOnly){
        options.settings={...s.settings,iterations:0}
        if(fidelity){
          options.estimateJoints=false;options.jointRotations=null
          options.align=!initial
        }
      }
      s.mode='overlay';update()
      const result=onlyRefine?await refineCustom(b,t.positionsCm,t.triangles,initial,options):await fitCustom(b,t.positionsCm,t.triangles,options)
      signal.throwIfAborted()
      if(!result.reconstructedPositionsCm.every(Number.isFinite)||!result.positions.every(Number.isFinite))throw Error('Invalid fit. Check the input coordinates and pose.')
      if(facePass()&&!result.face)throw Error('Enable at least one face iteration before applying a head fit.')
      clearFit();s.fit=result;s.points=false;s.step='Review';s.mode='result'
      say('Fit complete. Measuring closest surface distances…')
      measure()
    })
  }
  async function commit(){
    if(s.busy||!s.fit||s.pending)return
    await task('Saving a reversible fitted identity…',async()=>{
      const guard=()=>{if(closed)throw new DOMException('Fit cancelled.','AbortError')}
      if(facePass()){
        if(!s.fit.face)throw Error('The face pass did not produce an identity.')
        await commitConform(ctx,{head:{customFace:s.fit.face}},{isolate:true,neckInfluence:s.neckInfluence,headScale:onlyHead()?s.headScale:1},say,guard)
        close();return
      }
      await commitCustomBody(ctx,s.fit,s.delta,say,guard,s.neckInfluence)
      close()
    },false)
  }
  say('Local processing. Your original file stays on this device.')
  redraw()
  if(first||example)await open('file',first,example)
}
