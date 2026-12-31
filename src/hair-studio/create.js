import {blobImageHeader} from '../platform/image-header.js'
import {translate} from '../app/i18n/engine.js'
import {preference} from '../app/preferences.js'
import {modelPicker} from '../app/provider-models.js'
import {web} from '../platform/host.js'
import {companionEnabled,ensureCompanion} from '../platform/companion.js'
import {hairRequest as api} from './service.js'
import {providerImage} from './provider-image.js'
import {hairDevice,hairSetup} from './setup.js'
import {saveAsset,getAsset} from '../app/storage.js'
import {h,div,button,info,readFile,titleRow,attr} from '../app/ui.js'
import './create.css'
import './progress.css'

export function steps(index){
  return div('hair-steps',...['Design','Portrait','Fit','Finish'].map((name,i)=>
    attr(h('span',i===index?'current':i<index?'complete':'',h('b','',i<index?'✓':String(i+1)),name),{'aria-current':i===index?'step':'false'})))
}

const imageData=src=>/^data:image\/(png|jpeg);base64,/.test(src)
// SAFE-Hair accepts a 12 MiB source. Larger references can still go to Nano Banana.
const tooLargeForFit=src=>src?.length>16*1024*1024+23
const readImage=async id=>new TextDecoder().decode(await getAsset(id))

// Only the fitting loop reports a measurable fraction. Startup, decoding
// and applying the finished curves have no predictable duration.
function fitProgress(anchor,stop,startedAt,signal,device){
  const returnBefore=stop.nextSibling
  const time=attr(h('span','hair-fit-time'),{role:'timer','aria-label':'Elapsed time'})
  const stage=attr(h('span','hair-fit-stage','Starting SAFE-Hair…'),{role:'status','aria-atomic':'true'})
  const line=attr(h('progress'),{max:500,'aria-label':'SAFE-Hair progress'})
  const track=div('hair-fit-track',line)
  const title=div('hair-fit-heading',h('strong','','Generating 3D hair'),time)
  const estimate=h('span','',device==='CPU'?'CPU · Several minutes':'Usually 1–2 min')
  const footer=div('hair-fit-footer',estimate,stop)
  const box=div('hair-fit-progress',title,track,stage,footer)
  anchor.before(box)
  function tick(){
    const seconds=Math.max(0,Math.floor((Date.now()-startedAt)/1000))
    time.textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
    if(seconds>=120&&device!=='CPU')estimate.textContent='Taking longer than usual'
  }
  tick()
  const clock=setInterval(tick,1000)
  // A long description or a small window can put the action below the fold.
  box.scrollIntoView({block:'nearest',inline:'nearest'})
  function close(){
    if(!box.parentNode)return
    clearInterval(clock)
    signal.removeEventListener('abort',close)
    returnBefore.before(stop)
    box.remove()
  }
  signal.addEventListener('abort',close,{once:true})
  function update({message,stage:phase,iteration}){
    const fitting=phase==='fit'&&Number.isInteger(iteration)&&iteration>=0&&iteration<line.max
    if(fitting){
      line.value=iteration
      line.setAttribute('aria-label','Strand fitting')
    }else{
      line.removeAttribute('value')
      line.setAttribute('aria-label','SAFE-Hair progress')
    }
    const text=phase==='fit'&&iteration>=line.max?'Preparing the fitted strands…':
      (message||'Processing the portrait…')+(fitting?' · '+iteration+' / '+line.max:'')
    if(stage.textContent!==text)stage.textContent=text
  }
  return {update,close}
}

// Retain all old IDs and metadata, including angle references and missing local
// assets. Only render the cards we can still load from this browser.
async function restoreGallery(book,key){
  const saved=localStorage.getItem(key)
  if(!saved)return
  const data=JSON.parse(saved)
  if(!Array.isArray(data?.ids))throw Error('Could not open the saved hair designs.')
  book.data=data
  data.sets??={}
  for(const id of data.ids){
    try{
      const src=await readImage(id)
      if(imageData(src))book.cards.push({src,id})
    }catch{book.warning='Some saved designs are unavailable in this browser.'}
  }
  book.selected=book.cards.find(card=>card.id===data.ids[data.selected])||book.cards[0]
}

export function createPanel(ctx,ui,load,signal,onGroom){
  const panel=div('hair-create stack'),state=ctx.s
  const hidden=preference('hideResearchHair')
  const terms=info(hidden?'Portrait fitting is hidden in Settings → Export → Asset use.':'Portrait fitting uses SAFE-Hair for internal noncommercial research only.')
  const progress=div(''),design=div('stack'),review=div('stack')
  const prompt=attr(h('textarea','groom-prompt'),{'aria-label':'Describe hairstyle',maxlength:1000,placeholder:'Collarbone length, loose chestnut waves, curtain bangs…'})
  const defaultHint=prompt.placeholder
  const gallery=div('groom-grid'),msg=attr(info(''),{role:'status'}),warning=info('')
  const jobKey='forma.hair.task.'+state.preset+'.'+state.name
  const promptKey=jobKey+'.prompt',galleryKey=jobKey+'.gallery',safeKey=jobKey+'.safe'
  const rawKey=jobKey+'.raw',recipeKey=jobKey+'.recipe'
  const current=()=>ctx.s===state&&ui.jobKey===jobKey&&panel.isConnected&&!signal?.aborted
  const task=()=>localStorage.getItem(safeKey)
  const startKey=safeKey+'.started'
  function forgetTask(){
    localStorage.removeItem(safeKey)
    localStorage.removeItem(startKey)
  }
  const legacyTask=()=>localStorage.getItem(jobKey)
  const meshyKey=jobKey+'.meshy'
  const meshyTask=()=>localStorage.getItem(meshyKey)
  function trackMesh(value){
    if(value)localStorage.setItem(meshyKey,value)
    else localStorage.removeItem(meshyKey)
    window.dispatchEvent(new Event('humanoit-meshy-job-changed'))
  }
  ui.token??=0
  if(ui.jobKey!==jobKey||!ui.book){
    ui.jobKey=jobKey;ui.reference=null;ui.review=false
    const book=ui.book={cards:[],data:{ids:[],sets:{}},restoring:true}
    book.ready=restoreGallery(book,galleryKey).catch(()=>{
      book.failed=true;book.warning='Could not open the saved hair designs. Your gallery has been left intact.'
    }).finally(()=>book.restoring=false)
  }
  const book=ui.book
  const active=()=>ui.review==='photo'?ui.reference:book.selected?.src
  const meta=()=>book.data.sets[book.selected?.id]
  prompt.value=localStorage.getItem(promptKey)||''
  prompt.oninput=()=>localStorage.setItem(promptKey,prompt.value)

  function select(card){
    book.selected=card
    ui.review='gallery'
    book.data.selected=book.data.ids.indexOf(card.id)
    localStorage.setItem(galleryKey,JSON.stringify(book.data))
    draw()
  }
  async function addDesign(src,style,valid){
    if(!imageData(src))throw Error(imageName()+' did not return a PNG or JPEG portrait.')
    const {id}=await saveAsset(new TextEncoder().encode(src).buffer,'Hair portrait')
    if(!valid())return
    let card=book.cards.find(c=>c.id===id)
    if(!card){
      card={src,id}
      book.cards.push(card)
      book.data.ids.push(id)
    }
    book.data.sets[id]??={portrait:true,style}
    select(card)
  }

  const pickImage=async()=>useReference(await readFile('.png,.jpeg,.jpg'))
  const attach=button('Attach reference',pickImage,'Image','secondary')
  const replace=button('Replace',pickImage,'RefreshCw','secondary')
  const remove=button('Remove reference',()=>setReference(null),'X','link')
  const thumb=attr(h('img'),{alt:'Hairstyle reference'})
  const empty=div('hair-attach',attach,info('Drop or paste a PNG or JPG'))
  const photoHint=info('')
  const attached=div('hair-reference',div('stack',photoHint,div('groom-row',replace,remove)))
  const direct=button('Use photo directly',()=>{ui.review='photo';msg.textContent='';draw()},'ScanFace','secondary fill')
  const promptTitle=titleRow('Describe the hairstyle')
  const input=div('hair-input stack',empty,attached,direct,promptTitle,prompt)
  let reading=false
  function setReference(src,referenceOnly=false){
    ui.reference=src;ui.referenceOnly=referenceOnly;ui.review=false
    msg.textContent=''
    draw()
  }
  async function useReference(file){
    if(!file||!current()||reading||ui.busy)return
    if(file.size>19e6||!['image/png','image/jpeg'].includes(file.type)){
      msg.textContent='Choose a PNG or JPEG under 19 MB.'
      return
    }
    reading=true;draw()
    try{
      await blobImageHeader(file,{type:file.type,maxBytes:19e6,maxPixels:48e6})
      const src=await new Promise((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error)
        reader.readAsDataURL(file)
      })
      const image=new Image()
      image.src=src
      await image.decode()
      if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth>16384||image.naturalHeight>16384||image.naturalWidth>48e6/image.naturalHeight)throw Error('Choose a cloud reference up to 48 megapixels.')
      if(current())setReference(src)
    }catch{msg.textContent='Could not load this image. Try a different PNG or JPEG.'}
    finally{reading=false;if(current())draw()}
  }
  input.ondragover=e=>{
    if(!e.dataTransfer.types.includes('Files'))return
    e.preventDefault();e.stopPropagation();input.classList.add('dropping')
  }
  input.ondragleave=e=>{if(!input.contains(e.relatedTarget))input.classList.remove('dropping')}
  input.ondrop=e=>{
    if(!e.dataTransfer.files.length)return
    e.preventDefault();e.stopPropagation();input.classList.remove('dropping')
    useReference(e.dataTransfer.files[0])
  }
  window.addEventListener('paste',e=>{
    if(ui.review||!current()||e.defaultPrevented)return
    if(![window,document,document.body].includes(e.target)&&!panel.contains(e.target))return
    const image=e.clipboardData?.files[0]
    if(image){e.preventDefault();e.stopPropagation();useReference(image)}
  },{signal})

  const picker=modelPicker('hairImage','Image model for portraits',()=>draw())
  const meshPicker=modelPicker('hairMesh','3D model for hair meshes',()=>draw())
  // An older Companion returns no model lists. It supports only the defaults.
  const imageChoice=()=>ui.services?.images?picker.current():ui.services?.concept?{id:'nano-banana',shortName:'Nano Banana'}:undefined
  const imageName=()=>imageChoice()?.shortName||'Nano Banana'
  const meshes=()=>ui.services?.meshes||(ui.services?.meshy?[{id:'meshy',shortName:'Meshy',provider:'Meshy',status:'ready'}]:[])
  // A task from a provider other than Meshy starts with the model ID.
  const meshOf=task=>meshes().find(model=>task?.replace('submitting:','').startsWith(model.id+'--'))||
    (task?.includes('--')?{shortName:'3D',provider:'the 3D provider'}:{id:'meshy',shortName:'Meshy',provider:'Meshy',status:ui.services?.meshy?'ready':'key'})
  const single=button('Generate with Nano Banana',()=>generate(1),'Image','primary fill')
  const gen=button('Generate 4 options',()=>generate(4),'Layers','secondary fill')
  const refine=button('Vary selection',()=>generate(1,true),'RefreshCw','secondary fill')
  const choices=button('Review designs',()=>{ui.review='gallery';msg.textContent='';draw()},'Layers','secondary fill')
  const previous=button('Back to prompt',()=>{ui.review=false;msg.textContent='';draw()},'ChevronLeft','link')
  const reuse=button('Use as reference',()=>setReference(active(),!!meta()&&!meta().portrait),'Image','link')
  const commit=button('Generate 3D Hair',()=>fit(),'Waypoints','primary fill')
  const resume=button('Resume 3D Hair',()=>fit(task()),'Play','secondary fill')
  const dismiss=button('Dismiss',()=>{
    forgetTask();msg.textContent='Stopped tracking this job. It may still finish locally.';draw()
  },'X','link')
  const pending=div('stack',info('An earlier SAFE-Hair job is saved here. Resume to check its result.'),div('groom-row',resume,dismiss))
  const mesh=button('Generate mesh with Meshy',startMesh,'Waypoints','secondary fill')
  const meshHint=info('')
  const meshResume=button('Resume Meshy job',()=>pollMesh(meshyTask()),'Play','secondary fill')
  const meshDismiss=button('Dismiss Meshy job',()=>{
    const {shortName,provider}=meshOf(meshyTask())
    if(!window.confirm(translate('Have you checked your '+provider+' task history? Dismissing only stops tracking this job. It does not cancel it or refund credits.')))return
    trackMesh()
    msg.textContent='Stopped tracking the '+shortName+' job.'
  },'X','link')
  const meshStatus=info('')
  const meshPending=div('stack',meshStatus,div('groom-row',meshResume,meshDismiss))
  const stop=button('Stop waiting',()=>{
    ui.token++;ui.busy=false;operation.abort()
    msg.textContent=activity==='concept'?'Stopped waiting. Submitted images may still incur charges.':'Stopped waiting. The job may still finish.'
    draw()
    if(activity==='fit')msg.scrollIntoView({block:'nearest'})
  },'Pause','secondary')
  const legacy=button('Resume earlier 3D job',()=>pollLegacy(legacyTask()),'RefreshCw','secondary fill')
  const uncertain=info('An earlier 3D request has no task ID. Check your provider’s task history before starting another.')
  const reopen=button('Review last raw mesh',async()=>{
    try{
      const {id,key}=JSON.parse(localStorage.getItem(rawKey))
      const bytes=await getAsset(id)
      if(current())await load(new File([bytes],'Tripo.glb'),key)
    }catch(e){msg.textContent=e.message}
  },'Scan','secondary fill')

  const servicesNote=info(''),description=info(''),fitHint=info(''),varyHint=info('')
  const extras=div('groom-views')
  const savedViews=h('details','hair-angles',h('summary','','Saved references'),extras)
  savedViews.ontoggle=async()=>{
    if(!savedViews.open)return
    const card=book.selected
    extras.replaceChildren()
    const names={wearerLeft:'Left',back:'Back',wearerRight:'Right'}
    for(const [name,id] of Object.entries(meta()?.ids||{})){
      try{
        const src=await readImage(id)
        if(!current()||book.selected!==card||!savedViews.open)return
        if(!imageData(src))continue
        const pick=h('button','',attr(h('img'),{src,alt:names[name]||name}),'Use as reference')
        pick.onclick=()=>setReference(src,true)
        extras.append(pick)
      }catch{msg.textContent='An earlier reference is unavailable in this browser.'}
    }
  }
  const connect=button('Connect companion',()=>refreshServices(true),'Link2','secondary fill')
  const setup=div('stack',info('Connect Humanoit Companion to generate portraits or fit hair locally.'),connect)
  const installed=attr(info(''),{role:'status'})
  const hair=hairSetup(signal,status=>{
    terms.hidden=!hidden&&!hair.card.hidden
    if(!companionEnabled('hair'))return
    const previous=ui.services
    ui.services=status||{...ui.services,safeHair:false}
    if(!status?.safeHair)installed.textContent=''
    else if(previous?.safeHairSetup?.state==='installing')installed.textContent='SAFE-Hair is ready on this computer.'
    servicesNote.textContent=!status?'':[
      !imageChoice()&&'To generate portraits, set up Nano Banana in Settings → Integrations.',
      legacyTask()&&!status.shape&&'Enable Tripo in Settings to recover your earlier job.'
    ].filter(Boolean).join(' ')
    // Avoid rebuilding the portrait gallery on every installation progress event.
    if(previous&&status&&previous.safeHair===status.safeHair&&previous.concept===status.concept&&
      previous.shape===status.shape&&previous.meshy===status.meshy&&
      JSON.stringify([previous.images,previous.meshes])===JSON.stringify([status.images,status.meshes])&&hairDevice(previous)===hairDevice(status))return
    draw()
  })
  const galleryTitle=titleRow('Choose a portrait')
  const preview=attr(h('img'),{alt:'Selected portrait'})
  const zoom=attr(h('button','hair-portrait',preview),{'aria-label':'Enlarge selected image'})
  zoom.onclick=()=>{
    const modal=h('dialog','groom-enlarge hair-zoom',preview.cloneNode())
    document.body.append(modal)
    const close=()=>modal.close()
    modal.onclose=()=>{signal?.removeEventListener('abort',close);modal.remove()}
    signal?.addEventListener('abort',close,{once:true})
    modal.onclick=close;modal.showModal()
  }
  const costHint=info('')
  design.append(titleRow('Start with a photo or description'),input,picker.select,single,gen,costHint,choices)
  review.append(previous,galleryTitle,gallery,zoom,description,commit,fitHint,meshPicker.select,mesh,meshHint,refine,varyHint,reuse,savedViews)
  panel.append(progress,terms,setup)
  if(!hidden)panel.append(hair.card)
  panel.append(installed,msg,stop,pending,meshPending,warning,design,review,servicesNote,legacy,uncertain,reopen)

  let checking=false,operation,activity
  book.ready.then(()=>{
    if(!current())return
    if(!prompt.value&&!ui.reference)prompt.value=meta()?.style||''
    draw()
  })
  book.starting?.then(draw,draw)
  function draw(){
    if(signal?.aborted)return
    const busy=!!ui.busy||reading
    setup.hidden=!web||!!ui.services
    connect.disabled=busy||checking
    connect.lastElementChild.textContent=companionEnabled('connection')?'Check services':'Connect companion'
    warning.textContent=book.warning||''
    picker.update(ui.services?.images)
    meshPicker.update(meshes())
    picker.select.disabled=meshPicker.select.disabled=busy
    const name=imageName(),meshChoice=meshPicker.current()
    single.lastElementChild.textContent='Generate with '+name
    costHint.textContent=name+' uses one paid request per portrait. Four options use four requests.'
    varyHint.textContent='One paid '+name+' image request.'
    const photo=ui.review==='photo',show=!!ui.review&&!!active()
    const portrait=photo||!!meta()?.portrait
    progress.replaceChildren(steps(ui.busy&&activity==='fit'?2:show?1:0))
    design.hidden=show;review.hidden=!show
    previous.disabled=prompt.disabled=busy
    empty.hidden=!!ui.reference
    promptTitle.querySelector('h3').textContent=ui.reference?'Changes to the reference (optional)':'Describe the hairstyle'
    prompt.placeholder=ui.reference?'Leave blank to match the hairstyle, or describe changes…':defaultHint
    attached.hidden=!ui.reference
    direct.hidden=hidden||!ui.reference||!!ui.referenceOnly
    photoHint.textContent=hidden||ui.referenceOnly?name+' can turn this reference into a portrait.':
      tooLargeForFit(ui.reference)?'For a direct fit, choose a photo up to 12 MiB. You can still use this reference with '+name+'.':
      'To skip '+name+', use a front photo with one clear face and the full hairstyle in frame.'
    if(!ui.reference){thumb.remove();thumb.removeAttribute('src')}
    else if(thumb.src!==ui.reference){thumb.src=ui.reference;attached.prepend(thumb)}
    attach.disabled=replace.disabled=remove.disabled=busy
    direct.disabled=busy||tooLargeForFit(ui.reference)
    choices.hidden=!book.cards.length;choices.disabled=busy||book.restoring
    choices.lastElementChild.textContent='Review designs ('+book.cards.length+')'
    gen.disabled=single.disabled=refine.disabled=busy||book.restoring||book.failed||!imageChoice()
    reuse.hidden=photo;reuse.disabled=busy
    gallery.hidden=photo||book.cards.length<2
    galleryTitle.querySelector('h3').textContent=!gallery.hidden?'Choose a portrait':portrait?'Review portrait':'Saved reference'
    gallery.replaceChildren()
    if(show){
      if(!gallery.hidden)book.cards.forEach((card,i)=>{
        const option=attr(h('button','groom-option',attr(h('img'),{src:card.src,alt:'Hairstyle '+(i+1)})),{'aria-pressed':card===book.selected})
        option.disabled=busy
        option.onclick=()=>{msg.textContent='';select(card)}
        gallery.append(option)
      })
      if(preview.src!==active()){preview.src=active();savedViews.open=false}
      savedViews.hidden=photo||!Object.keys(meta()?.ids||{}).length
      savedViews.inert=busy
      description.textContent=photo?'':meta()?.style||''
    }
    const fitting=ui.busy&&activity==='fit'
    const device=hairDevice(ui.services)
    commit.hidden=hidden||!portrait||fitting
    commit.disabled=busy||!!book.starting||!!task()||!portrait||!ui.services?.safeHair||!onGroom||tooLargeForFit(active())
    fitHint.hidden=hidden||fitting||!ui.services?.safeHair&&portrait&&!tooLargeForFit(active())
    fitHint.textContent=portrait&&tooLargeForFit(active())?'Choose a portrait up to 12 MiB to generate 3D hair.':
      portrait&&device==='CPU'?'SAFE-Hair runs on your CPU. Allow several minutes.':
      portrait?'SAFE-Hair runs locally'+(device?' with '+device:'')+'. Allow 1–2 minutes, or longer on the first run.':
      'This earlier design is a reference. Use it to make a portrait with a visible face.'
    pending.hidden=hidden||busy||!task()
    resume.disabled=!ui.services?.safeHair||!onGroom
    const tracked=meshyTask()
    const uncertainMesh=tracked?.startsWith('submitting:')
    const meshName=meshChoice?.shortName||'Meshy',job=meshOf(tracked)
    mesh.hidden=meshHint.hidden=!meshChoice
    meshPicker.select.hidden||=!meshChoice
    mesh.lastElementChild.textContent='Generate mesh with '+meshName
    meshHint.textContent='Paid cloud job. Use an image showing only the hairstyle: '+meshName+' reconstructs the whole image.'
    meshResume.lastElementChild.textContent='Resume '+job.shortName+' job'
    meshDismiss.lastElementChild.textContent='Dismiss '+job.shortName+' job'
    mesh.disabled=busy||!!book.meshStarting||!!tracked||!active()
    meshPending.hidden=busy||!!book.meshStarting||!tracked
    meshResume.hidden=uncertainMesh
    meshResume.disabled=job.status!=='ready'
    meshStatus.textContent=uncertainMesh?'A '+job.shortName+' request has no task ID. Check your '+job.provider+' task history before starting another.':
      job.status==='ready'?'A '+job.shortName+' job is saved here. Resume to check its result.':'Enable '+job.provider+' in Settings to resume this job.'
    reopen.disabled=busy
    reopen.hidden=!localStorage.getItem(rawKey)
    legacy.hidden=!legacyTask()
    legacy.disabled=busy||!ui.services?.shape
    uncertain.hidden=!!legacyTask()||!localStorage.getItem(jobKey+'.submission')
    stop.hidden=!ui.busy
  }

  async function run(kind,action){
    if(ui.busy||reading||!current())return
    const token=++ui.token
    const valid=()=>current()&&ui.token===token
    operation=new AbortController()
    const abort=signal?AbortSignal.any([signal,operation.signal]):operation.signal
    activity=kind;ui.busy=true;stop.disabled=false;draw()
    try{await action(valid,abort)}
    catch(e){if(valid())msg.textContent=e.message}
    finally{
      if(ui.token===token){
        ui.busy=false;draw()
        if(kind==='fit'&&current()&&msg.textContent)msg.scrollIntoView({block:'nearest'})
      }
    }
  }
  function generate(count,vary=false){
    const reference=vary?active():ui.reference||undefined
    const style=(vary?(ui.review==='gallery'&&meta()?.portrait?meta().style:''):prompt.value)?.trim()||''
    if(!reference&&!style){prompt.focus();msg.textContent='Describe the cut or attach a reference.';return}
    const description=style||'Match the hairstyle in the reference, including length, silhouette, part, texture and color.'
    const model=imageChoice()
    return run('concept',async(valid,abort)=>{
      const cloudReference=await providerImage(reference)
      if(!valid())return
      for(let variant=0;variant<count;variant++){
        if(!valid())return
        msg.textContent=model.shortName+' · generating '+(variant+1)+' of '+count+'…'
        const result=await api('concept',{portrait:true,reference:cloudReference,variant,requestId:crypto.randomUUID(),
          ...(model.id==='nano-banana'?{}:{modelId:model.id}),
          prompt:vary?description+' Make a close variation with subtle changes to the layering and sweep.':description},abort)
        if(!valid())return
        await addDesign(result.image,style,valid)
      }
      if(valid())msg.textContent=''
    })
  }
  function fit(taskId){
    if(preference('hideResearchHair'))return
    if(!taskId&&commit.disabled)return
    const startedAt=taskId&&Number(localStorage.getItem(startKey))||Date.now()
    return run('fit',async(valid,abort)=>{
      const anchor=taskId?pending:commit
      installed.textContent=msg.textContent=''
      const meter=fitProgress(anchor,stop,startedAt,abort,hairDevice(ui.services))
      try{
        if(taskId)meter.update({message:'Checking the local job…'})
        else taskId=await startFit(active(),startedAt)
        await pollFit(taskId,valid,abort,meter)
      }finally{
        meter.close()
      }
    })
  }
  function startFit(image,startedAt){
    // A closed panel may stop polling, but keep the task for explicit resumption.
    book.starting=api('safe-start',{image}).then(result=>{
      if(!result.task)throw Error('SAFE-Hair did not return a task ID.')
      localStorage.setItem(safeKey,result.task)
      localStorage.setItem(startKey,String(startedAt))
      return String(result.task)
    }).finally(()=>{book.starting=null;if(current())draw()})
    return book.starting
  }
  async function pollFit(taskId,valid,abort,meter){
    while(valid()&&task()===taskId){
      let result
      const query={task:taskId}
      if(ui.services?.safeHairSetup?.pigment===1)query.pigment=1
      try{result=await api('safe-poll',query,abort)}
      catch(e){
        if(e.status===400&&valid()&&task()===taskId)forgetTask()
        throw e
      }
      if(!valid()||task()!==taskId)return
      if(result.buffer instanceof ArrayBuffer){
        stop.disabled=true
        meter.update({message:'Fitting hair to your character…'})
        // Paint the final phase before the synchronous scalp registration.
        await new Promise(resolve=>setTimeout(resolve,30))
        if(!valid()||task()!==taskId)return
        await onGroom(result.buffer,result.edge)
        if(task()===taskId)forgetTask()
        if(valid())msg.textContent=''
        return
      }
      meter.update(result)
      await new Promise(resolve=>setTimeout(resolve,1600))
    }
  }
  function startMesh(){
    const model=meshPicker.current()
    if(mesh.disabled||meshyTask()||!model||!current())return
    if(!window.confirm(translate('Send this image to '+model.shortName+' for a paid 3D mesh job using your '+model.provider+' account?')))return
    const image=active(),requestId=crypto.randomUUID()
    // Name the provider, so that an uncertain request shows whose history to check.
    const marker='submitting:'+(model.id==='meshy'?'':model.id+'--')+requestId
    return run('meshy',async(valid,abort)=>{
      const cloudImage=await providerImage(image)
      if(!valid())return
      msg.textContent='Submitting '+model.shortName+' job…'
      trackMesh(marker)
      book.meshStarting=api('shape',{provider:model.id,approved:true,image:cloudImage,requestId}).then(result=>{
        if(!result.task)throw Error(model.shortName+' did not return a task ID.')
        return result
      }).finally(()=>{book.meshStarting=null;if(current())draw()})
      const {task,retryAfter}=await book.meshStarting
      if(meshyTask()===marker)trackMesh(task)
      await waitForMesh(task,valid,abort,retryAfter)
    })
  }
  function pollMesh(task){
    return run('meshy',(valid,abort)=>waitForMesh(task,valid,abort))
  }
  async function waitForMesh(task,valid,abort,retryAfter=0){
    const {id,shortName}=meshOf(task)
    msg.textContent='Checking '+shortName+' job…'
    while(valid()&&meshyTask()===task){
      if(retryAfter)await new Promise(resolve=>setTimeout(resolve,retryAfter*1000))
      if(!valid()||meshyTask()!==task)return
      const result=await api('poll',id==='meshy'?{provider:'meshy',task}:{task},abort)
      if(!valid()||meshyTask()!==task)return
      if(result instanceof Blob){
        stop.disabled=true
        await load(new File([result],shortName+'.glb'))
        if(meshyTask()===task)trackMesh()
        if(valid())msg.textContent=''
        return
      }
      msg.textContent=shortName+' job · '+result.progress+'%'
      retryAfter=result.retryAfter
    }
  }
  // Recovery only. Never create or resubmit an earlier provider request.
  function pollLegacy(taskId){
    return run('legacy',async(valid,abort)=>{
      msg.textContent='Checking earlier job…'
      while(valid()&&legacyTask()===taskId){
        const result=await api('poll',{task:taskId},abort)
        if(!valid()||legacyTask()!==taskId)return
        if(result instanceof Blob){
          const {key}=JSON.parse(localStorage.getItem(recipeKey)||'{}')
          if(key){
            const {id}=await saveAsset(await result.arrayBuffer(),'Tripo raw GLB')
            if(!valid()||legacyTask()!==taskId)return
            localStorage.setItem(rawKey,JSON.stringify({id,key}))
          }
          stop.disabled=true
          await load(new File([result],'Tripo.glb'),key)
          if(legacyTask()===taskId)localStorage.removeItem(jobKey)
          if(valid())msg.textContent=''
          return
        }
        msg.textContent='Earlier job · '+result.progress+'%'
        await new Promise(resolve=>setTimeout(resolve,3200))
      }
    })
  }
  function connectionChanged(){
    if(!companionEnabled('hair')){
      ui.services=null
      installed.textContent=servicesNote.textContent=''
    }else if(!ui.services&&!checking)refreshServices()
    draw()
  }
  async function refreshServices(interactive=false){
    if(checking||!interactive&&!companionEnabled('hair'))return
    checking=true
    connect.disabled=true
    try{
      if(interactive&&!await ensureCompanion('hair',{signal}))return
      servicesNote.textContent='Checking local services…'
      await hair.load()
    }catch(e){
      if(signal?.aborted)return
      ui.services=null
      servicesNote.textContent=e.message
    }finally{
      checking=false
      draw()
    }
  }
  if(companionEnabled('hair'))refreshServices()
  else connectionChanged()
  if(web)window.addEventListener('humanoit-companion-changed',connectionChanged,{signal})
  window.addEventListener('humanoit-meshy-job-changed',draw,{signal})
  window.addEventListener('storage',e=>{if(e.key===meshyKey)draw()},{signal})
  window.addEventListener('humanoit-keys-changed',()=>refreshServices(),{signal})
  return panel
}
