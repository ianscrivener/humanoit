import {attachPack} from '../../platform/pack-reader.js'
import './panel.css'
import {h,button,div,span,attr,download,readFile} from '../../app/ui.js'
import {anchors} from './surface.js'
import {readMarks,markHistory} from './marks.js'

export function fitDialog(file,doc,direct,apply){
  if(!file.size||file.size>320e6)throw Error('Choose a head mesh under 320 MB.')
  const worker=attachPack(new Worker(new URL('./worker.js',import.meta.url),{type:'module',name:'Fit facial sliders'}))
  const dialog=h('dialog','shape-fit')
  const close=()=>dialog.close()
  dialog.onclose=()=>{worker.terminate();dialog.remove()}
  const status=attr(div('fit-status','Opening mesh…'),{'aria-live':'polite'})
  const body=div('fit-body'),actions=div('actions'),cancel=button('Cancel',close)
  const footer=(...buttons)=>actions.replaceChildren(cancel,...buttons)
  footer()
  dialog.append(h('strong','','Fit to 3D surface'),status,body,actions)
  document.body.append(dialog);dialog.showModal()
  const canvas=attr(h('canvas'),{width:900,height:900,'aria-label':'Mark facial landmarks on the mesh'})
  const ctx=canvas.getContext('2d')
  const lens=h('canvas','fit-lens')
  lens.width=lens.height=132
  lens.hidden=true
  const view=div('fit-view',canvas,lens)
  const views=new Map()
  let history,sha256,turn=0,drag
  const load=button('Load marks',async()=>{
    const input=await readFile('.json')
    if(!input||!dialog.open)return
    try{
      if(input.size>2e6)throw Error('Choose a marks file or a face fit report under 2 MB.')
      const data=JSON.parse(await input.text())
      if(!view.isConnected)return
      history.replace(readMarks(data,{turn,sha256}))
      mark()
      if(!data.sha256)status.textContent='Unverified mesh · Check all seven marks before fitting'
    }catch(error){status.textContent=error.message}
  },'FileUp','link','Load seven marks from an earlier report or marks file')
  const bite=attr(h('input'),{type:'checkbox'})
  const option=h('label','fit-option',bite,'Allow jaw and dental changes')
  function mark(){
    const marks=history.value,k=Object.keys(marks).length
    status.textContent=k<anchors.length?'Mark '+(k+1)+' of 7 · '+anchors[k][1]:'Seven marks ready · Check their positions'
    draw()
    const back=button('Undo mark',()=>{history.undo();mark()})
    back.disabled=!history.canUndo
    const rotate=button('Turn 90°',()=>{
      turn=(turn+90)%360
      body.replaceChildren();footer();worker.postMessage({turn:90})
    })
    const solve=button('Fit sliders',()=>{
      body.replaceChildren(div('hint','Fitting the current expression. Only shape controls will change.'))
      footer()
      worker.postMessage({points:marks,doc,direct,fitBite:bite.checked})
    },'ScanFace','primary')
    solve.disabled=k!==7
    footer(rotate,back,solve)
  }
  function draw(marks=history.value){
    ctx.drawImage(source,0,0)
    for(const [x,y] of Object.values(marks)){
      ctx.fillStyle='#ffce58';ctx.strokeStyle='#35200d';ctx.lineWidth=2
      ctx.beginPath();ctx.arc(x,y,6,0,Math.PI*2);ctx.fill();ctx.stroke()
    }
  }
  function pixel(e){
    const rect=canvas.getBoundingClientRect()
    const at=t=>Math.max(0,Math.min(899,Math.floor(t*900)))
    return [at((e.clientX-rect.left)/rect.width),at((e.clientY-rect.top)/rect.height)]
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return
    const [x,y]=pixel(e)
    const marks=history.value
    const existing=Object.keys(marks).find(id=>Math.hypot(marks[id][0]-x,marks[id][1]-y)<12)
    const id=existing??anchors[Object.keys(marks).length]?.[0]
    if(id==null)return
    drag={id,pointer:e.pointerId}
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove=e=>{
    if(!e.isPrimary)return
    const [x,y]=pixel(e)
    if(drag?.pointer===e.pointerId)draw({...history.value,[drag.id]:[x,y]})
    // Keep the reticle off the mark and show the unpainted source pixels.
    lens.hidden=false
    lens.style.left=x<450?'auto':'4px'
    const c=lens.getContext('2d')
    c.fillStyle='#17191f';c.fillRect(0,0,132,132)
    c.drawImage(source,x-16,y-16,33,33,0,0,132,132)
    c.strokeStyle='#ffce58';c.lineWidth=2
    c.beginPath();c.arc(66,66,6,0,2*Math.PI);c.stroke()
  }
  canvas.onpointerup=e=>{
    if(!e.isPrimary||e.button!==0)return
    if(drag?.pointer!==e.pointerId)return
    const {id}=drag
    drag=null
    try{history.place(id,pixel(e));mark()}
    catch(error){draw();status.textContent=error.message}
  }
  canvas.onpointercancel=()=>{drag=null;lens.hidden=true;draw()}
  canvas.onpointerleave=()=>{lens.hidden=true}
  const source=attr(h('canvas'),{width:900,height:900})
  function showMarks(){
    drag=null;lens.hidden=true
    body.replaceChildren(view,div('hint','Use a front-facing head. Mark the eye corners from screen left to right. Drag a mark to correct it.'),
      div('fit-tools',option,load),
      div('hint',doc.look?.faceFidelity&&doc.head.hfVariant?'Fitting turns off surface relief. Your point edits stay in place.':'Only sliders change. Point edits stay unchanged. Check the bite and smile after fitting.'))
    mark()
  }
  function fail(message){
    status.textContent=message;footer();body.replaceChildren()
    worker.terminate()
  }
  worker.onerror=e=>fail(e.message||'Could not open the fitting worker.')
  worker.onmessage=({data})=>{
    if(data.error)return fail(data.error)
    if(data.message)status.textContent=data.message
    if(data.rgba){
      if(!views.has(turn))views.set(turn,markHistory())
      history=views.get(turn);sha256=data.sha256
      source.getContext('2d').putImageData(new ImageData(data.rgba,900,900),0,0)
      showMarks()
    }
    if(data.markError){
      showMarks()
      status.textContent=data.markError+' · Adjust marks and retry.'
    }
    if(data.entry){
      const {iteration,validation}=data.entry
      status.textContent='Step '+iteration+' of 12 · '+validation.All.mean.toFixed(2)+' mm on reserved points'
    }
    if(data.fit){
      worker.terminate()
      const {head,report}=data.fit,a=report.history[0].validation,b=report.history.at(-1).validation
      status.textContent=a.All.mean.toFixed(2)+' → '+b.All.mean.toFixed(2)+' mm · '+b.All.n+' reserved points'
      body.replaceChildren(
        div('hint','Mean distance to the nearest surface on reserved skin points. Check the silhouette and expression separately.'),
        div('metric','Within 1 mm',span('',a.All.withinMm[1]+' → '+b.All.withinMm[1]+' of '+b.All.n)))
      const worst=report.regressions[0]
      if(worst&&worst.increaseMm>=.005){
        const metric=worst.metric==='mean'?'mean':'90th percentile'
        body.append(div('fit-regression','Check '+worst.region+' · '+metric+' increased by '+worst.increaseMm.toFixed(2)+' mm'))
      }
      for(const [name,{mean,n}] of Object.entries(b))if(name!=='All'){
        body.append(div('metric',name+' ('+n+')',span('',a[name].mean.toFixed(2)+' → '+mean.toFixed(2)+' mm')))
      }
      body.append(div('hint','Alignment RMS at seven marks '+data.rms.toFixed(2)+' mm · '+report.excludedSamples+' samples excluded before fitting.'),
        div('hint',report.controls+' variables · '+report.history.at(-1).normalWarnings+' of '+report.samples+' samples have uncertain surface direction.'))
      if(report.limits.length)body.append(div('hint','At limit · '+report.limits.join(', ')))
      const accept=button('Apply fit',()=>{apply(head);close()},'Check','primary')
      accept.disabled=report.history.length===1
      footer(button('Report',()=>{
        download(JSON.stringify({alignmentRms:data.rms,marks:history.value,sha256,turn,...report},null,2),'surface-fit.json','application/json')
      }),accept)
    }
  }
  worker.postMessage({file,base:new URL(import.meta.env.BASE_URL,document.baseURI).href})
}
