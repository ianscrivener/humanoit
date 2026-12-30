import {isRigged,lockMessage} from '../rig/schema.js'
import {writeCharacterFile} from '../epic/package-writer.js'
import {confirmExport} from './download.js'
import {characterNotice} from '../character/export-source.js'
import './conform.css'
import {slots} from '../conform/topology.js'
import {readGeometry} from '../conform/geometry.js'
import {preparePart,inferSlot,commitConform,neutralFrame} from '../conform/apply.js'
import {attr,div,span,icon,button,tool,toggle,select,info,readFile,download,slug,fmt} from './ui.js'

const fmtCount=n=>n.toLocaleString('en-US')
const waitPaint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
const labels={combined:'54,412',body:'30,455',head:'24,049',teeth:'4,246',eyeLeft:'770',eyeRight:'770'}
export async function conformDialog(ctx,modal,first){
  if(ctx.s.engine!=='epic')return ctx.notify('Switch to the MetaHuman body to fit a template.')
  const {main,dialog,close}=modal('Conform mesh',{cls:'conform-window'})
  const fidelity=ctx.s.look?.faceFidelity===true
  const opts={neckInfluence:ctx.s.head.neckInfluence??1,useRotations:true,estimateJoints:false,byUV:true,units:'auto',replaceMesh:true,joints:'fit',translation:true,rotation:true,scale:true,fitPose:false,fitCombinedHead:true,isolate:false}
  const files={},parts={},problems={}
  const list=div('conform-parts'),settings=div('conform-options'),status=attr(div('conform-status'),{role:'status','aria-live':'polite'})
  const preview=div('conform-feedback')
  const run=button('Conform',apply,'Check','primary')
  const cancel=button('Cancel',close,'','secondary')
  const save=button('Template meshes',()=>guard(async()=>{
    const notice=characterNotice(ctx.runtime.root,ctx.s,'templates')
    if(notice&&!await confirmExport(notice))return message('Download cancelled.')
    const {bytes,suffix,type}=await writeCharacterFile(ctx,'templates')
    if(!await download(bytes,slug(ctx.s.name)+suffix,type,{covered:!!notice,kind:notice}))return message('Download cancelled.')
    message('Six neutral OBJ meshes saved in centimetres.')
  },'Preparing neutral templates…'),'Download','secondary')
  const subtitle=info('Edit a neutral template in your 3D tool, then open the matching OBJ or GLB here. Keep its polygon layout.')
  let busy=false,unmatched=first
  const custom=button('Different topology? Open custom mesh',()=>{
    const input=unmatched??(fidelity&&problems.head?files.head?.file:null)??files.combined?.file??files.body?.file??files.head?.file
    close();ctx.customMesh(input,false,fidelity&&input&&input===files.head?.file?'head':'combined')
  },'ScanLine','link')
  const controls=div('conform-matching',
    toggle('Match vertices by UVs',true,on=>{opts.byUV=on;refresh()}),
    div('conform-unit',span('','OBJ units'),select('OBJ units',[['auto','Auto'],['cm','Centimetres'],['m','Metres'],['mm','Millimetres']],opts.units,id=>{opts.units=id;refresh()},'slim')))
  const footer=div('modal-bottom',save,div('conform-actions',cancel,run))
  main.append(subtitle,custom,controls,list,settings,preview,status,footer)
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()})
  const x=dialog.querySelector('.modal-top button')
  function message(label,err=false){
    status.textContent=label
    status.classList.toggle('issue',err)
  }
  function lock(on){
    busy=on
    for(const el of [controls,list,settings,footer,x,custom])el.inert=on
    dialog.classList.toggle('in-progress',on)
    dialog.setAttribute('aria-busy',String(on))
  }
  async function guard(fn,title){
    if(busy)return
    lock(true);message(title)
    try{
      await waitPaint()
      await fn()
    }catch(e){message(e.message||'Could not fit this template.',true)}
    finally{lock(false);run.disabled=!valid()}
  }
  async function apply(){
    if(!valid())return
    await guard(async()=>{
      await commitConform(ctx,parts,opts,message)
      close()
    },'Checking the neutral fit…')
  }
  function valid(){
    return !isRigged(ctx.s)&&Object.keys(parts).length>0&&!Object.keys(problems).length&&!(parts.combined&&parts.body)
      &&(!opts.isolate||!!parts.head)&&(opts.replaceMesh||opts.joints!=='keep')
  }
  async function choose(slot,file){
    file??=await readFile('.obj,.glb')
    if(!file)return
    await guard(async()=>{
      if(!slot||slot==="combined"||slot==="body")unmatched=file
      const mesh=await readGeometry(file)
      slot??=await inferSlot(mesh,file.name)
      if(slot==='combined')clear('body')
      if(slot==='body')clear('combined')
      files[slot]={file,mesh};unmatched=null
      await inspect()
    },'Reading '+file.name+'…')
  }
  function clear(slot){
    delete files[slot];delete parts[slot];delete problems[slot]
  }
  const refresh=()=>guard(inspect,'Checking correspondence…')
  async function inspect(){
    for(const [slot,{mesh}] of Object.entries(files)){
      try{
        parts[slot]=await preparePart(ctx.runtime.root,mesh,slot,opts)
        delete problems[slot]
      }catch(e){problems[slot]=e.message;delete parts[slot]}
    }
    redraw()
  }
  function drawOptions(){
    const body=parts.body||parts.combined
    const hasHead=parts.head||parts.combined&&opts.replaceMesh&&opts.fitCombinedHead
    const widgets=[]
    if(!parts.head||!body)opts.isolate=false
    if(!body){opts.joints='fit';opts.replaceMesh=true}
    if(body){
      if(!body.rig||opts.fitPose)if(opts.joints==='import')opts.joints='fit'
      const rows=[['fit','Fit from mesh'],['keep','Keep current rig']]
      if(body.rig&&!opts.fitPose)rows.splice(1,0,['import','Use GLB rig'])
      const editing=div('conform-row',
        toggle('Target is in A-pose',!opts.fitPose,on=>{opts.fitPose=!on;redraw()}),
        div('conform-unit',span('','Joints'),select('Body joints',rows,opts.joints,id=>{opts.joints=id;redraw()},'slim')))
      const replace=div('conform-row',
        toggle('Replace body mesh',opts.replaceMesh,v=>{opts.replaceMesh=v;redraw()}),
        parts.combined&&!parts.head&&opts.replaceMesh?toggle('Fit face from full mesh',opts.fitCombinedHead,v=>{opts.fitCombinedHead=v;redraw()}):null,
        parts.head?toggle('Isolate head from body',opts.isolate,v=>{opts.isolate=v;redraw()}):null)
      widgets.push(editing,replace)
      if(opts.joints==='fit'||body.rig&&opts.fitPose)widgets.push(div('conform-row',
        opts.joints==='fit'&&toggle('Estimate hand and foot joints',opts.estimateJoints,v=>opts.estimateJoints=v),
        body.rig&&opts.fitPose&&toggle('Use GLB joint rotations',opts.useRotations,v=>opts.useRotations=v)))
      if(opts.fitPose)widgets.push(info('The articulated fit recovers a neutral body. For a rigged character, export its rest pose when possible.'))
    }
    const loose=parts.eyeLeft||parts.eyeRight||parts.teeth
    if(hasHead||fidelity&&loose){
      const axes=['translation','rotation','scale']
      const group=div('conform-row',span('conform-tag',hasHead?'Align head':'Align each part'))
      for(const key of axes){
        const box=toggle(key[0].toUpperCase()+key.slice(1),opts[key],v=>{opts[key]=v;redraw()})
        if(key!=='translation'&&!opts.translation){box.querySelector('input').disabled=true;box.classList.add('unavailable')}
        group.append(box)
      }
      widgets.push(group)
      if(!opts.translation)widgets.push(info('Alignment is off. The head, teeth and eyes must already share the face template’s coordinates.'))
      if(fidelity&&hasHead){
        const values=[['1','Keep fitted neck'],['0.5','Blend equally'],['0','Follow body']]
        if(!values.some(([id])=>+id===opts.neckInfluence))values.unshift([String(opts.neckInfluence),'Keep current mix'])
        widgets.push(div('conform-row',span('conform-tag','Neck transition'),select('Neck transition',values,opts.neckInfluence,v=>opts.neckInfluence=+v,'slim')))
        widgets.push(info('Adjust later with Face influence on neck. The original mesh stays intact.'))
      }else if(fidelity)widgets.push(info('The selected parts update independently. Your face settings and other parts stay editable.'))
    }else if(loose)widgets.push(info('Loose eyes and teeth are aligned independently to the active head.'))
    settings.replaceChildren(...widgets)
    settings.hidden=widgets.length===0
  }
  function redraw(){
    list.replaceChildren()
    for(const [slot,label] of Object.entries(slots)){
      const p=parts[slot],name=files[slot]?.file.name
      const from=attr(button(name||'Choose file',()=>choose(slot),name?'FileBox':'Plus','conform-pick'),{'aria-label':'Choose '+label.toLowerCase()+' mesh'})
      if(name)from.title=name
      const stats=p?fmtCount(p.count)+' pts'+(p.split?' · '+fmtCount(p.split)+' joins':''):labels[slot]+' pts'
      const item=div('conform-part'+(problems[slot]?' invalid':p?' ready':''),
        span('conform-label',icon(p?'Check':problems[slot]?'TriangleAlert':slot==='combined'?'PersonStanding':slot==='body'?'UserRound':slot.includes('eye')?'Eye':slot==='teeth'?'Smile':'ScanFace',15),label),
        span('conform-count',stats),from,name&&tool('X','Clear '+label.toLowerCase(),()=>{clear(slot);redraw()}))
      if(p)item.title=(p.byUV?'UVs · ':'')+p.mode+' · '+p.spans.map(x=>fmt(x,2)).join(' × ')+' cm'
      item.ondragover=e=>{e.preventDefault();e.stopPropagation();item.classList.add('drag-over')}
      item.ondragleave=()=>item.classList.remove('drag-over')
      item.ondrop=e=>{e.preventDefault();e.stopPropagation();item.classList.remove('drag-over');if(e.dataTransfer.files[0])choose(slot,e.dataTransfer.files[0])}
      list.append(item)
    }
    drawOptions()
    const selected=Object.values(parts)
    const bad=Object.entries(problems)[0]
    preview.replaceChildren()
    if(isRigged(ctx.s))message(lockMessage,true)
    else if(bad)message(slots[bad[0]]+' · '+bad[1],true)
    else if(!selected.length)message('Choose a full character or one or more separate parts.')
    else if(!valid())message('Choose a body mesh or joints to replace.',true)
    else{
      const p=parts.combined||parts.body||parts.head||selected[0]
      const dim=p.spans.map(x=>fmt(x,2)).join(' × ')+' cm'
      preview.append(span('conform-tag','Bounds'),span('',dim))
      message(selected.length+' '+(selected.length===1?'part matches':'parts match')+' · '+(opts.byUV?'UVs and faces verified':'Point order and faces verified'))
    }
    run.disabled=!valid()
  }
  redraw()
  if(first)await choose(null,first)
}
export async function convertFixed(ctx){
  const current=neutralFrame(ctx)
  const p=Float32Array.from(current.restPositions,x=>x*100)
  const part={slot:'combined',positions:p}
  await commitConform(ctx,{combined:part},{fitPose:false,replaceMesh:true,joints:'keep',fitCombinedHead:false},msg=>ctx.dom.busy.textContent=msg)
}
