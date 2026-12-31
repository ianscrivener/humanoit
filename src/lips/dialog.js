import {attr,button,div,h,info,pressed,span,toggle} from '../app/ui.js'
import {getAsset} from '../app/storage.js'
import {inheritSource} from '../studio/material-slots.js'
import {isRigged} from '../rig/schema.js'
import {createTraceEditor} from './trace-editor.js'
import {detectLips} from './detect.js'
import {decodeLipPhoto,fitTracedLips} from './portrait.js'
import {blendGenerated} from './surface.js'
import {modelPicker} from '../app/provider-models.js'
import {lipServiceStatus,generateLipHeight} from './nano.js'
import {web} from '../platform/host.js'
import {companionEnabled,ensureCompanion} from '../platform/companion.js'
import {createLipPreview} from './preview.js'
import './dialog.css'

export function openLipDialog(ctx,fromFront=false){
  if(ctx.loading||ctx.pending||ctx.motion.active||ctx.comparing)return ctx.notify('Finish editing, stop playback and close Compare before fitting lips.')
  if(ctx.s.engine!=='epic'||!ctx.body.head)return ctx.notify('Choose a Creator face to fit lips.')
  const original=ctx.s,base=ctx.snapshot(),locked=isRigged(base)
  const front=base.attachments.faceReferenceFront,materials=inheritSource(base.look)
  if(locked&&!materials)return ctx.notify('This rig is locked. Enable material inheritance to fit the surface.')
  const {dialog,main,close}=ctx.modal('Fit lips from photo',{cls:'lip-dialog'})
  let ref,editor,active,preview,previewTask,output,service,mode='fit',useAI=false
  const input=attr(h('input'),{type:'file',accept:'image/jpeg,image/png,image/webp','aria-label':'Lip reference photo'})
  input.hidden=true
  const upload=button('Choose photo',()=>input.click(),'Upload','secondary')
  const board=button('Use Front',()=>load(null,true),'ScanFace','secondary')
  board.hidden=!front?.id
  const empty=button('Drop a portrait or mouth crop here',()=>input.click(),'Image','lip-drop')
  const photo=div('lip-photo',empty)
  const source=span('lip-caption','Processed locally')
  const shape=toggle('Shape',!locked,reset)
  const jaw=toggle('Jaw and lip pose',!locked,reset)
  const asym=toggle('Allow asymmetry',false,reset)
  const surface=toggle('Surface',materials,reset)
  const checked=el=>el.querySelector('input').checked
  const choices=div('lip-options',shape,jaw,asym,surface)
  const canvas=attr(h('canvas'),{width:640,height:396,'aria-label':'Rendered lip fit'})
  const placeholder=info('Your character will appear here after fitting.')
  const modes=div('lip-actions')
  for(const [key,label] of Object.entries({fit:'Fitted',before:'Original',side:'Turn',light:'Relight',smile:'Smile'})){
    const b=button(label,()=>run(async signal=>{
      const pixels=key==='fit'?chosen().pixels:await render(key,signal)
      signal.throwIfAborted()
      show(pixels,key)
    }),'','secondary small')
    b.dataset.key=key;modes.append(b)
  }
  const result=div('lip-render',canvas,placeholder)
  const metrics=info('For scale and placement, use a portrait with both eyes visible.')
  const fit=button('Fit lips',()=>run(fitCurrent),'Scan','primary')
  const stop=button('Stop',()=>active?.abort(),'','secondary')
  const apply=button('Apply lips',commit,'Check','primary')
  const cancel=button('Cancel',close,'','secondary')
  const status=attr(info('Choose a photo or paste an image. The source stays out of your project.'),{role:'status'})
  const chart=attr(h('img'),{alt:'Upper and lower lip chart sent for generation'})
  const connect=button('Connect companion',()=>run(async signal=>{
    if(!await ensureCompanion('lips',{signal}))return
    service=await lipServiceStatus(signal)
  }),'Link2','secondary')
  const gen=button('Generate with Nano Banana',generate,'Image','secondary')
  const picker=modelPicker('lipImage','Image model for lip relief',()=>refresh())
  // An older service returns no model list. It supports only Nano Banana.
  const generator=()=>service?.models?picker.current():service?.available?{id:'nano-banana',shortName:'Nano Banana',provider:'Google'}:undefined
  const swap=button('Use local surface',()=>{
    useAI=!useAI
    show(chosen().pixels)
    message(useAI?'Generated relief selected.':'Local relief selected.')
    refresh()
  },'ArrowRightLeft','link')
  const aiNote=info('')
  const ai=div('lip-ai',chart,div('lip-ai-body',div('lip-actions',connect,picker.select,gen,swap),aiNote))
  const columns=div('lip-columns',
    div('lip-column',div('lip-actions',upload,board,source),photo),
    div('lip-column',modes,result,metrics,ai))
  if(!materials)main.append(info('Material overrides hide custom surfaces. Enable “Inherit UI parameters and source textures” under Materials to fit color and relief.'))
  main.append(input,columns,div('lip-config',choices,fit),
    div('lip-bottom',status,stop,cancel,apply))
  function message(text,error=false){
    status.textContent=text;status.classList.toggle('lip-error',error)
  }
  function chosen(){return useAI?output.generated:output.local}
  function show(pixels,key='fit'){
    mode=key
    canvas.getContext('2d').putImageData(pixels,0,0)
  }
  function fitOptionsEmpty(){return !checked(shape)&&!checked(surface)}
  function refresh(){
    const busy=!!active,canShape=checked(shape)
    dialog.setAttribute('aria-busy',String(busy))
    upload.disabled=board.disabled=empty.disabled=busy
    editor?.setDisabled(busy)
    for(const el of [shape,jaw,asym,surface]){
      el.querySelector('input').disabled=busy||el===shape&&locked||el===surface&&!materials||[jaw,asym].includes(el)&&!canShape
    }
    fit.disabled=busy||!editor?.getTrace()||fitOptionsEmpty()
    apply.disabled=busy||!output
    stop.hidden=!busy
    canvas.hidden=!output;placeholder.hidden=!!output
    for(const b of modes.children){pressed(b,b.dataset.key===mode);b.disabled=busy||!output}
    ai.hidden=!output?.chart
    const connected=companionEnabled('connection')
    picker.update(service?.models)
    const model=generator(),name=model?.shortName||'Nano Banana'
    picker.select.disabled=busy
    connect.hidden=!web||connected&&!!model
    connect.disabled=busy
    connect.lastChild.textContent=connected?'Check Nano Banana':'Connect companion'
    gen.hidden=!connect.hidden
    gen.disabled=busy||!model
    swap.hidden=!output?.generated
    swap.disabled=busy
    swap.lastChild.textContent=useAI?'Use local surface':'Use generated surface'
    aiNote.textContent=!connected?'Connect Humanoit Companion for optional Nano Banana generation. The local surface is ready to use.':
      model?'One paid '+model.provider+' request sends only the chart shown here. Generated relief is an estimate.':
      service?.message||(web?'Check Nano Banana availability before generating.':'Checking the local image service…')
    gen.lastChild.textContent=(output?.generated?'Regenerate with ':'Generate with ')+name
  }
  function reset(){
    output=null;useAI=false;mode='fit'
    chart.removeAttribute('src')
    editor?.setFit(null)
    metrics.textContent=editor?.getTrace()?.face?'Portrait · fit width and level using eye spacing.':'Crop · fit proportions at the current mouth size and position.'
    message(fitOptionsEmpty()?'Select Shape or Surface to fit.':locked?'Rig locked. Only surface changes are available.':'Check the contours and choose Fit lips.')
    refresh()
  }
  async function run(job){
    if(active||!dialog.open)return
    const controller=active=new AbortController()
    refresh()
    try{await job(controller.signal)}
    catch(e){
      if(dialog.open)message(controller.signal.aborted?'Stopped. No project changes.':e?.message||'Unable to fit this reference.',!controller.signal.aborted)
    }finally{
      active=null
      if(dialog.open)refresh()
      else dispose()
    }
  }
  function load(file,useFront=false){
    if(!file&&!useFront)return
    run(async signal=>{
      message('Reading the reference…')
      if(useFront)file=new Blob([await getAsset(front.id)])
      else if(!/^image\/(png|jpeg|webp)$/.test(file.type))throw Error('Choose a PNG, JPEG or WebP.')
      const decoded=await decodeLipPhoto(file,useFront&&front.flip)
      signal.throwIfAborted()
      ref=decoded
      editor?.destroy()
      editor=createTraceEditor(ref.image,reset)
      photo.replaceChildren(editor.root)
      source.textContent='Local photo'
      reset();message('Finding the lip borders…')
      let trace
      try{trace=await detectLips(ref.image)}
      catch(e){
        signal.throwIfAborted()
        editor.setTrace(null)
        message(e.message+' Mark the left and right corners to start manually.',true)
        return
      }
      signal.throwIfAborted()
      editor.setTrace(trace)
      source.textContent=trace.source+' · '+(trace.confidence<.5?'Check trace':'Auto trace')
      reset()
      if(trace.confidence>=.5&&!fitOptionsEmpty()){
        await fitCurrent(signal)
        if(trace.checkContact)message('A dark line may be a contact shadow. If the lips are apart, turn off Closed and choose Fit lips.')
      }else if(fitOptionsEmpty())message('Select Shape or Surface to fit.')
      else message('Detection is uncertain. Correct the contours before fitting.')
    })
  }
  async function renderer(signal){
    previewTask??=createLipPreview(ctx,base).catch(e=>{previewTask=null;throw e})
    preview=await previewTask
    signal.throwIfAborted()
    return preview
  }
  async function fitCurrent(signal){
    const trace=editor.getTrace()
    if(!trace||fitOptionsEmpty())return
    output=await fitTracedLips(ctx,base,ref,trace,{
      geom:checked(shape),surface:checked(surface),asymmetry:checked(asym),expression:checked(jaw),
      signal,message,renderer
    })
    const {solution,local,chart:url,geom}=output
    useAI=false
    if(url)chart.src=url
    editor.setFit(geom?solution.lines:null)
    show(local.pixels)
    const placement=solution.placement?.portrait?'Portrait scale':'Crop proportions'
    metrics.textContent=geom?placement+' · Mean contour error '+solution.before.toFixed(1)+' → '+solution.after.toFixed(1)+' px at analysis size.':'Surface only · Original geometry and expression.'
    message('Review the fit or drag the trace to refine it. Preview angles and lighting stay local.')
  }
  async function render(key,signal){
    const {solution,trace}=output
    return (await renderer(signal)).render(key==='before'?base.head:solution.head,key==='before'?{}:chosen().look,trace,solution.view,key)
  }
  function generate(){
    const model=generator()
    if(!output?.chart||!model)return
    run(async signal=>{
      message('Generating relief… Stopping may still incur a charge.')
      const url=await generateLipHeight(output.chart,signal,model.id)
      signal.throwIfAborted()
      const look=await blendGenerated(output.local.look,url)
      const {solution,trace}=output
      const pixels=await (await renderer(signal)).render(solution.head,look,trace,solution.view)
      signal.throwIfAborted()
      output.generated={look,pixels};useAI=true;show(pixels)
      message('Generated relief is selected. Compare with the local surface before applying.')
    })
  }
  function commit(){
    if(!output||active)return
    if(ctx.s!==original||ctx.pending||ctx.loading||ctx.motion.active||ctx.comparing||
       JSON.stringify(original.head)!==JSON.stringify(base.head)||JSON.stringify(original.look)!==JSON.stringify(base.look)){
      message('The character changed. Reopen the fit to use the new state.',true)
      return
    }
    const {look}=chosen()
    const {geom,solution}=output
    ctx.edit(s=>{
      if(geom)s.head=structuredClone(solution.head)
      if(look)Object.assign(s.look,look,{shade:'studio'})
    },'commit',{panel:true})
    if(ctx.s!==original)return message('The editor could not apply this fit.',true)
    close()
    ctx.notify('Lip fit applied · Undo restores the previous settings.')
  }
  function dispose(){
    preview?.dispose();preview=null
    editor?.destroy();editor=null
    output=ref=null
    chart.removeAttribute('src')
  }
  dialog.addEventListener('close',()=>{if(active)active.abort();else dispose()})
  dialog.oncancel=e=>{if(active){e.preventDefault();active.abort()}}
  dialog.ondragover=e=>{e.stopPropagation();e.preventDefault()}
  dialog.ondrop=e=>{e.preventDefault();e.stopPropagation();load(e.dataTransfer.files[0])}
  dialog.onpaste=e=>{
    const file=e.clipboardData.files[0]
    if(file){e.preventDefault();e.stopPropagation();load(file)}
  }
  input.onchange=()=>{load(input.files[0]);input.value=''}
  refresh()
  // Fitting a reference in the browser never needs a companion. Pairing
  // only checks availability, then the user chooses whether to send a chart.
  if(!web)lipServiceStatus().then(s=>{service=s;if(dialog.open)refresh()})
  if(fromFront&&front?.id)load(null,true)
}
