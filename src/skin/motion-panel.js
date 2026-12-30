import {fidelityControls,fidelitySettings} from '../portrait/fidelity-settings.js'
import {download} from '../app/download.js'
import {posedControls} from './posed-panel.js'

const views=['Off','Live response','Brows','Eyes','Cheeks and nose','Mouth and jaw','Smile + squint','Expression maps']
const title='Expression detail'
const fields=fidelityControls.filter(c=>c.id.startsWith('skinMotion')&&c.type==='range')

export function skinMotionControls(options){
  const {read,edit,stage,open=new Map()}=options
  const root=document.createElement('div'),section=document.createElement('details')
  const maps=posedControls(options)
  root.append(section,maps.root)
  section.open=open.get(title)??true
  section.innerHTML=`<summary>${title}</summary>
    <label class="sk-view">Follow facial motion<input type="checkbox" data-motion="skinMotion"></label>
    <label class="sk-view">Procedural folds and flush<input type="checkbox" data-motion="skinMotionProcedural"></label>
    <p class="sk-missing" role="status"></p>
    ${fields.map(c=>`<div class="sk-row" data-control="${c.id}">
      <div><label for="sk-${c.id}">${c.label}</label>
        <input type="number" aria-label="${c.label} value" min="${c.min}" max="${c.max}" step="1">
        <span>%</span><button type="button" aria-label="Reset ${c.label}">↺</button>
      </div>
      <input type="range" id="sk-${c.id}" aria-label="${c.label}" min="${c.min}" max="${c.max}" step="1">
    </div>`).join('')}
    <label class="sk-view">Inspect motion<select aria-label="Inspect motion">${views.map(name=>'<option>'+name+'</option>').join('')}</select></label>
    <p class="sk-missing">Masks follow the current pose. At rest, choose a region to see its full extent. Turn off procedural folds to use maps alone.</p>`
  if(options.ctx?.switchTab){
    const jump=document.createElement('button')
    jump.type='button'
    jump.textContent='Edit facial expression'
    jump.className='sk-packages'
    jump.onclick=()=>options.ctx.switchTab('Face',false,'Expression')
    section.append(jump)
  }
  const helper=document.createElement('button')
  if(options.ctx?.task){
    helper.type='button'
    helper.textContent='Download skin helper'
    helper.title='Play expression detail on animation and game GLBs with Three.js'
    helper.className='sk-packages'
    helper.onclick=()=>options.ctx.task('Reading skin helper…',async()=>{
      const {default:source}=await import('../rig/face-skin.js?raw')
      await download(source,'face-skin.js','text/javascript')
    })
    section.append(helper)
  }
  const switches=section.querySelectorAll('[data-motion]'),status=section.querySelector('[role=status]')
  const inspect=section.querySelector('select'),{motion,uniforms}=stage.figure.surface
  const view=uniforms.skinMotionView
  section.ontoggle=()=>{if(section.isConnected){open.set(title,section.open);report()}}
  function select(index){
    view.value=index
    inspect.selectedIndex=index
    if(index&&uniforms.skinLight.value.z&&options.diagnostic)options.diagnostic(0)
    else if(stage.renderer.domElement.isConnected)stage.render()
  }
  inspect.onchange=()=>select(inspect.selectedIndex)
  for(const box of switches)box.onchange=()=>edit(look=>look[box.dataset.motion]=box.checked)
  function report(){
    if(root.hidden||!section.open)return
    let summary=motion.reason
    if(motion.active){
      const peak=side=>Math.round(100*Math.max(...Object.values(motion.weights[side])))
      summary='Peak activation · Left '+peak('left')+'% · Right '+peak('right')+'%'
      if((uniforms.customFace.value.x===1||uniforms.customFace.value.y===1)&&!uniforms.customFaceDetail.value)
        summary+=' · Custom textures override matching channels. Raise Skin detail over maps to layer them.'
    }
    if(motion.active&&view.value===7&&!uniforms.poseCount?.value)
      summary='No expression map is active for this pose.'
    if(motion.active&&view.value>=2&&view.value<=6&&!uniforms.skinMotionGain.value.z)
      summary='Enable procedural folds to inspect this region.'
    if(status.textContent!==summary)status.textContent=summary
  }
  const rows=fields.map(c=>{
    const row=section.querySelector('[data-control="'+c.id+'"]')
    const [num,bar]=row.querySelectorAll('input'),reset=row.querySelector('button')
    const baseline=()=>options.ctx?.origin?.state?.look?.[c.id]??c.default
    const set=look=>look[c.id]=+bar.value
    let editing=false
    bar.oninput=()=>{editing=true;edit(set,'drag')}
    bar.onchange=bar.onblur=bar.onpointercancel=()=>{
      if(editing){editing=false;edit(set,'end')}
    }
    num.onkeydown=e=>{
      if(e.key==='Escape'){num.value=bar.value;e.stopPropagation();num.blur()}
      if(e.key==='Enter')num.blur()
    }
    num.onchange=()=>{
      if(num.value===''){num.value=bar.value;return}
      bar.value=num.value
      num.value=bar.value
      edit(set)
    }
    reset.className='reset-value'
    reset.onclick=()=>edit(look=>look[c.id]=baseline())
    row.querySelector('label').ondblclick=()=>reset.click()
    return settings=>{
      bar.value=settings[c.id]
      if(document.activeElement!==num)num.value=bar.value
      reset.disabled=+bar.value===baseline()
      reset.title='Reset '+c.label.toLowerCase()+' to '+baseline()+'%'
      row.classList.toggle('changed',!reset.disabled)
      row.style.setProperty('--amount',100*bar.value/c.max+'%')
    }
  })
  function refresh(){
    const settings=fidelitySettings(read())
    root.hidden=!settings.faceFidelity
    helper.disabled=!settings.skinMotion
    if(root.hidden&&view.value)select(0)
    for(const box of switches)box.checked=settings[box.dataset.motion]
    for(const row of rows)row(settings)
    inspect.selectedIndex=view.value
    report()
    maps.refresh()
  }
  stage.onRender?.add(report)
  refresh()
  return {root,refresh,clearView(){
    stage.onRender?.delete(report)
    if(view.value)select(0)
    maps.clearView?.()
  }}
}
