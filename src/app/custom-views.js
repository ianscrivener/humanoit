import {viewPins} from '../conform/scan-constraints.js'
import {customFaceCurves} from '../conform/custom/presets.js'
import {cameraSummary,exampleMarkers,saveViews,loadViews,markKey,viewMarks,viewCount,cameraTypes,
  curveNames,viewPoints,indexedMarks,placeMark,targetPixel,moveViews,curveLabel} from '../conform/viewpoints.js'
import {line,numeric,fold,pointFields,viewFields} from './custom-fields.js'
import {h,span,button,div,tool,info,icon,choose,select,toggle,fmt,readFile,download,slug} from './ui.js'

export const cameraDefaults=()=>({space:'3d',viewports:[],cameraIndex:-1,cameraPoint:'face',cameraMark:0,cameraWeight:1,cameraCurve:null})
export const lockedView=s=>s.points&&s.space==='2d'&&s.viewports[s.cameraIndex]||null
export const viewOptions=s=>{
  const c=cameraSummary(s.viewports)
  if(!c.all)return {}
  return {viewports:s.viewports.map(v=>v.curves?{...v,curves:v.curves.filter(c=>!c.reviewOnly&&c.confidence>0)}:v),...(c.joints||c.surfaces?{cameraSettings:{joint2D:s.cameraWeight}}:{})}
}
export function cameraEditor(ctx,b,s,preview,{redraw,changed,say,onlyHead,alignPreview,needsPoints,listPoints}){
  const fidelity=ctx.s.look?.faceFidelity===true
  // A combined import restores 3D and camera data atomically. Keep the
  // legacy stacks independent when the combined workflow is disabled.
  const undo=[],pairs=fidelity?undo:[]
  const counts=()=>cameraSummary(s.viewports)
  function reset(){
    Object.assign(s,cameraDefaults())
    undo.length=pairs.length=0
  }
  function rebase(from,to){
    s.viewports=moveViews(s.viewports,from,to);undo.length=pairs.length=0
  }
  const isFace=()=>s.target.variant!=='body'||!!s.target.head
  const points=()=>viewPoints(b,s.cameraPoint,s.target.variant,isFace())
  const active=()=>s.viewports[s.cameraIndex]
  function mutate(fn,hasChange=true,pointsOnly=false){
    const history=pointsOnly?pairs:undo
    // Pin coordinates are replaced, never mutated in place.
    const restore=pointsOnly?{pins:new Map(s.pins)}:structuredClone({
      viewports:s.viewports,cameraIndex:s.cameraIndex,cameraPoint:s.cameraPoint,cameraMark:s.cameraMark,cameraCurve:s.cameraCurve
    })
    history.push({restore,hasChange})
    if(history.length>(pointsOnly?72:32))history.shift()
    fn()
    if(hasChange)changed()
    redraw()
    return restore
  }
  function undoButton(label,pointsOnly=false){
    const history=pointsOnly?pairs:undo
    const back=button(fidelity?'Undo edit':label,()=>{
      if(!history.length)return
      const {restore,hasChange}=history.pop()
      Object.assign(s,restore)
      if(hasChange)changed()
      redraw()
    },'Undo2','link')
    back.disabled=!history.length
    return back
  }
  function set(type,index){
    s.cameraPoint=type;s.cameraMark=index;s.cameraCurve=null;redraw()
  }
  function put(type,index,xy,opts){
    const v=active()
    if(!v||s.busy||s.space!=='2d')return
    mutate(()=>{s.cameraPoint=type;s.cameraMark=index;placeMark(v,type,index,xy,opts)})
    if(!s.fit&&xy)say('Point saved. '+(needsPoints()?'Mark at least three distinct features on the face.':'Drag the blue point to refine its position.'))
  }
  function capture(){
    const snap=preview.capture()
    if(!snap)return
    mutate(()=>{s.cameraCurve=null;s.cameraIndex=s.viewports.push(snap)-1;s.mode='scan'},false)
    say('Camera locked. Click a matching point on the scan.')
  }
  function sample(){
    const v=active()
    const marks=exampleMarkers(v,s.target,s.file.known)
    mutate(()=>{for(const m of marks)placeMark(v,'face',m.index,m.position)
      s.cameraPoint='face';s.cameraMark=marks[0]?.index??0})
    say(marks.length+' known sample points projected into this view.')
  }
  function chooseView(i){s.cameraIndex=i;s.cameraCurve=null;redraw()}
  function curve(index,replacement){
    if(s.busy||!active()?.curves?.[index])return
    s.cameraCurve=index
    const current=active().curves[index]
    if(!replacement||JSON.stringify(current)===JSON.stringify(replacement))return redraw()
    const [[x,y]]=replacement.points
    if(replacement.points.every(p=>p[0]===x&&p[1]===y)){
      say('Keep at least two distinct points on a contour.',true)
      return preview.invalidate()
    }
    mutate(()=>{active().curves[index]=replacement},!!(replacement.confidence||current.confidence))
    if(!s.fit)say(!replacement.confidence?'Guide saved. Enable it when the contour matches the scan.':
      replacement.reviewOnly?'Contour saved for review. It will not influence the fit.':'Contour saved for fitting.')
  }
  function addContour(v){
    const paths=customFaceCurves.filter(p=>curveNames.includes(p.name)&&!v.curves?.some(c=>c.name===p.name))
    if(!paths.length)return null
    return line('Add contour',select('Add face contour',[['','Select feature…'],...paths.map(p=>[p.name,curveLabel(p.name)])],'',name=>{
      if(!name)return
      try{
        const guide=preview.contour(v,paths.find(p=>p.name===name))
        mutate(()=>{s.cameraCurve=(v.curves??=[]).push(guide)-1},false)
        say('Guide added. Match it to the scan and set its influence above zero.')
      }catch(e){say(e.message,true);redraw()}
    },'slim'))
  }
  function contourPanel(v){
    const curves=v.curves,c=curves[s.cameraCurve]
    const pick=select('Active contour',[['','Select contour…'],...curves.map((q,i)=>[i,(!q.confidence?'Off · ':q.reviewOnly?'Review · ':'')+curveLabel(q.name)])],s.cameraCurve??'',id=>{
      s.cameraCurve=id===''?null:+id;redraw()
    },'slim')
    return div('scan-stack',line('Contours · '+curves.length,pick),
      fold('Contour settings',
        onlyHead()&&toggle('Use curves for alignment',v.alignCurves!==false,val=>mutate(()=>{v.alignCurves=val})),
        line('Resampling factor',numeric('Resampling factor',v.curveResampling??5,val=>mutate(()=>{v.curveResampling=val}),{min:1,max:10,step:1,integer:true})),
        button('Remove contours',()=>mutate(()=>{delete v.curves;s.cameraCurve=null}),'Trash2','link')),
      c&&div('scan-card',line('Influence',numeric('Contour influence',c.confidence,v=>curve(s.cameraCurve,{...c,confidence:v}),{max:1})),
        (fidelity||c.reviewOnly)&&toggle('Review only',!!c.reviewOnly,reviewOnly=>curve(s.cameraCurve,{...c,reviewOnly})),
        c.reviewOnly&&info('When enabled, this contour measures the result in pixels. It never steers alignment or fitting.'),
        fidelity&&div('scan-even',button(c.confidence?'Disable':'Enable',()=>curve(s.cameraCurve,{...c,confidence:c.confidence?0:1}),'Check','link'),
          button('Remove contour',()=>mutate(()=>{curves.splice(s.cameraCurve,1);s.cameraCurve=null}),'Trash2','link')),
        info('Drag a contour point to reshape the line. Hold Shift to move one point. Set influence to zero to ignore this contour.')))
  }
  function keyFields(){
    const v=active(),type=s.cameraPoint,list=points()
    const i=list.findIndex(p=>p.index===s.cameraMark),p=list[i]
    const marked=indexedMarks(v),mark=marked.get(markKey(type,p.index))
    const pos=mark?targetPixel(v,mark):null
    const pick=select('Camera landmark',list.map(k=>[k.index,(marked.has(markKey(type,k.index))?'✓ ':'')+k.label]),p.index,n=>set(type,+n),'slim')
    const step=k=>set(type,list[(i+k+list.length)%list.length].index)
    const labels=Object.entries(cameraTypes).filter(([key])=>key!=='face'||isFace())
    const coord=pos&&div('scan-view-readings',['X','Y'].map((label,k)=>h('label','scan-axis',span('',label),
      numeric(label+' target in pixels',+pos[k].toFixed(3),val=>{const next=pos.slice();next[k]=val;put(type,p.index,next)},{max:k?v.height:v.width}))))
    const categories={};const jumps=viewMarks(v).map(m=>[markKey(m.position?'face':m.isJoint?'joint':'surface',m.index),m])
    const jump=select('Marked points',[['','Jump to point…'],...jumps.map(([key,m])=>{
      const family=key.split('/')[0]
      return [key,cameraTypes[family]+' · '+(categories[family]??=viewPoints(b,family,s.target.variant,isFace())).find(k=>k.index===m.index)?.label]
    })],'',id=>{const [t,j]=id.split('/');if(j)set(t,+j)},'slim')
    return [!onlyHead()&&choose('Camera target type',labels,type,id=>set(id,0)),
      div('scan-stepper',tool('ChevronLeft','Previous camera landmark',()=>step(-1)),pick,tool('ChevronRight','Next camera landmark',()=>step(1))),
      pos?div('scan-card',line('Target · px',button('Remove point',()=>put(type,p.index,null),'PinOff','link')),coord,
        type==='face'?line('Confidence',numeric('Confidence',Number(mark.confidence.toFixed(4)),v=>put(type,p.index,pos,{confidence:v}),{max:1})):
        line('Point weight',numeric('Point weight',mark.weight,v=>put(type,p.index,pos,{weight:v}),{max:1e4})))
        :info('Match the white ring to the scan with a click. Drag a blue point to move it.'),
      jumps.length>0&&line('Placed · '+jumps.length,jump),
      type==='joint'&&info('Targets use the joint centre. Place the marker inside the outline.'),
      s.file.known&&onlyHead()&&button('Project sample points',sample,'ScanFace','link')]
  }
  async function load(){
    const file=await readFile('.json')
    if(!file)return
    try{
      if(file.size>2e6)throw Error('Choose a camera views JSON file.')
      const payload=JSON.parse(await file.text())
      const data=loadViews(payload,s.target)
      const pins=fidelity?viewPins(payload,s.target,listPoints()):null
      const weight=payload.cameraWeight??s.cameraWeight
      if(pins&&!(Number.isFinite(weight)&&weight>=0&&weight<=1e4))throw Error('Invalid camera weight.')
      const original={pins:s.pins,cameraWeight:s.cameraWeight}
      const restore=mutate(()=>{
        s.viewports=data;s.cameraIndex=0;s.cameraCurve=null
        if(pins){s.pins=pins;s.cameraWeight=weight}
      })
      if(pins)Object.assign(restore,original)
      say(data.length+' calibrated views loaded.'+(pins?' Restored '+pins.size+' paired points.':''))
    }catch(e){say(e.message,true)}
  }
  function controls(){
    const view=active(),stats=counts(),total=s.viewports.length
    const targets=stats.all===1?'1 fit target':stats.all+' fit targets'
    if(!isFace()&&s.cameraPoint==='face')s.cameraPoint='surface'
    if(onlyHead())s.cameraPoint='face'
    if(!points().find(p=>p.index===s.cameraMark))s.cameraMark=points()[0].index
    const cameras=select('Captured view',[[-1,'Free orbit'],...s.viewports.map((v,i)=>[i,'View '+(i+1)+'  ·  '+viewCount(v)+' points'])],s.cameraIndex,v=>chooseView(+v),'slim')
    const record=button('Lock this view',capture,'Camera','secondary')
    record.disabled=total>=32
    const back=undoButton('Undo marker edit')
    const save=button(fidelity?'Save views + pairs':'Save views',()=>download(JSON.stringify(saveViews(s,fidelity)),slug(ctx.s.name)+'-views.json','application/json'),'Download','link')
    save.disabled=!total
    const align=button('Preview alignment',alignPreview,'ScanFace','secondary')
    align.disabled=needsPoints()
    return [
      div('scan-stack scan-view-data',
        total>0&&div('scan-stepper',cameras,view&&tool('Trash2','Delete this view',()=>mutate(()=>{s.viewports.splice(s.cameraIndex,1);s.cameraIndex=-1},!!viewCount(view)||!!view.curves?.length))),
        view?div('scan-even',div('scan-lock-summary',icon('LockKeyhole'),view.width+' × '+view.height),button('Free orbit',()=>chooseView(-1),'Orbit','link')):record,
        !view&&info('Orbit, pan or zoom, then lock a view. Each view keeps its own points. For a face, frame it straight on with both eyes visible.'),
        !onlyHead()&&isFace()&&!view&&button('Frame face',()=>preview.focusIndex(2925,6),'Focus','link')),
      view&&isFace()&&fidelity&&addContour(view),
      !!view?.curves?.length&&isFace()&&contourPanel(view),
      ...(view?keyFields():[]),
      onlyHead()&&!s.align.aligned&&align,
      onlyHead()&&needsPoints()&&info('Use at least three different features on the scan, such as both outer eye corners and a corner of the mouth.'),
      div('scan-even',back,span('scan-meta',total+(total===1?' view · ':' views · ')+(fidelity?targets:stats.all+' active'))),
      div('scan-even',button('Load views',load,'Upload','link'),save),
      view&&pointFields(s,preview.invalidate),viewFields(s,preview.invalidate)]
  }
  function pane(pairs){
    const switcher=choose('Point placement',[['3d','3D pairs'],['2d','Camera views']],s.space,id=>{
      if(s.space===id)return
      s.space=id;redraw()
    })
    return [switcher,...(s.space==='2d'?controls():pairs())]
  }
  function solver(){
    const c=counts()
    if(!c.all)return null
    const body=c.joints+c.surfaces
    return div('scan-card',line('Camera views',span('scan-meta',s.viewports.length+' · '+c.all+' targets')),
      c.curves>0&&line('Active contours',span('scan-meta',String(c.curves))),
      c.faces>0&&line('Face landmarks',span('scan-meta',String(c.faces))),
      !!body&&line('Body 2D weight',numeric('Body 2D weight',s.cameraWeight,v=>{s.cameraWeight=v;changed()},{max:10000})),
      !!body&&choose('Body target emphasis',[[0,'Off'],[1,'Light'],[100,'Medium'],[1000,'Strong']],s.cameraWeight,id=>{s.cameraWeight=id;changed();redraw()}),
      !!body&&info('Creator starts at zero. Placing a body point here enables a light weight. Stronger weights can pull the body away from the scan.'))
  }
  return {pane,set,put,curve,reset,rebase,solver,capture,sample,editPins:fn=>mutate(fn,true,true),undoButton}
}
export function cameraReport(d){
  const v=d.camera
  if(!v)return null
  const row=(name,k,digits,unit)=>v.initial[k]==null?null:line(name,span('scan-measure',fmt(v.initial[k],digits)+' → '+fmt(v.reconstructed[k],digits)+unit))
  return div('scan-stack',h('h3','','Camera targets'),div('scan-stats',
    v.rayHits>0&&line('Ray hits',span('scan-measure',String(v.rayHits))),
    row('Point RMS','rmsPixels',2,' px'),row('Curve RMS','curveRmsPixels',2,' px'),row('Body RMS','rmsNdc',5,' NDC')))
}
