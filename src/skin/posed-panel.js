import './posed-panel.css'
import {bitmap} from '../studio/overrides.js'
import {poseKey,posedActions,posedChannels,normalizePosed,validatePoseCharts} from './posed-settings.js'

const labels={raise:'Brow raise',frown:'Knit brows',squint:'Squint',smile:'Smile',sneer:'Sneer',purse:'Purse',open:'Jaw open',combined:'Smile + squint'}
const section='Expression maps'
const selection='Expression map action'

// Request a single undoable project replacement only after decoding and
// checking the entire group. Never commit to a newly opened character.
async function changeChart(ctx,slot,file,valid){
  return ctx.task('Preparing expression map…',async()=>{
    if(!valid())return
    const state=ctx.snapshot()
    if(file){
      if(file.size>8e6)throw Error('Choose an expression map under 8 MB.')
      const bytes=new Uint8Array(await file.arrayBuffer())
      const image=await bitmap(bytes)
      const size={width:image.width,height:image.height}
      image.close()
      validatePoseCharts({...state.attachments,[slot]:size})
      if(!valid())return
      const {saveAsset}=await import('../app/storage.js')
      state.attachments[slot]=await saveAsset(bytes,file.name,size)
      state.look.posedMaps=true
    }else delete state.attachments[slot]
    if(valid())await ctx.replace(state,{id:ctx.saveId,keep:true,fit:false})
  })
}

export function posedControls({read,edit,ctx,open=new Map()}){
  const root=document.createElement('details')
  if(!ctx){
    root.hidden=true
    return {root,refresh(){}}
  }
  root.className='sk-posed'
  root.open=open.get(section)??false
  root.ontoggle=()=>{if(root.isConnected)open.set(section,root.open)}
  root.innerHTML=`<summary>${section}</summary>
    <div class="pose-stack">
      <label class="sk-view">Use expression maps<input type="checkbox" data-pose="all"></label>
      <label class="sk-view">Action<select data-pose="action"></select></label>
      <label class="sk-view">Enable this action<input type="checkbox" data-pose="Enabled"></label>
      <label class="sk-view">Strength<input type="range" min="0" max="100" data-pose="Strength"><output></output></label>
      ${posedChannels.map(c=>`<div class="pose-file"><span>${c}</span>
        <button type="button" data-pose="${c}" aria-label="Choose expression ${c.toLowerCase()}"></button>
        <button type="button" data-pose="clear${c}" aria-label="Remove expression ${c.toLowerCase()}">×</button></div>`).join('')}
      <label class="sk-view">Color<select data-pose="ColorDelta"><option>Absolute · sRGB</option><option>Delta · linear RGB</option></select></label>
      <label class="sk-view">Normal<select data-pose="NormalDelta"><option>Absolute · tangent</option><option>Delta · slope</option></select></label>
      <label class="sk-view">Orientation<select data-pose="DirectX"><option>OpenGL +Y</option><option>DirectX −Y</option></select></label>
      <label class="sk-view">Invert mask<input type="checkbox" data-pose="MaskInverted"></label>
      <button type="button" data-pose="paint">Paint mask</button>
      <div data-pose="painter" hidden></div>
      <small role="status"></small>
      <small>Use matching square frontal maps, 32–1024 px. PNG, JPEG or WebP up to 8 MB. Image right is the character’s left. White reveals, black hides. Delta maps use 128 for zero, 255 for +1. Normal deltas use red and green. Save the project to keep these maps.</small>
    </div>`
  const field=name=>root.querySelector('[data-pose="'+name+'"]')
  const actions=field('action'),all=field('all'),strength=field('Strength'),status=root.querySelector('small')
  for(const id of posedActions)actions.add(new Option(labels[id],id))
  if(posedActions.includes(open.get(selection)))actions.value=open.get(selection)
  const key=()=>poseKey(actions.value)
  let revision=0
  function closePainter(){
    revision++
    field('painter').replaceChildren()
    field('painter').hidden=true
    field('paint').hidden=false
    actions.disabled=false
    for(const button of root.querySelectorAll('.pose-file button'))button.disabled=false
  }
  function fresh(){
    const job=++revision,state=ctx.s
    return ()=>job===revision&&root.isConnected&&ctx.s===state
  }
  function refresh(){
    const look=read(),values=normalizePosed(look),prefix=key(),files=ctx.s.attachments
    all.checked=values.posedMaps
    for(const option of actions.options){
      const count=posedChannels.filter(c=>files[poseKey(option.value)+c]).length
      option.textContent=labels[option.value]+(count?' · '+count:'')
    }
    for(const name of ['Enabled','MaskInverted'])field(name).checked=values[prefix+name]
    for(const name of ['ColorDelta','NormalDelta','DirectX'])field(name).selectedIndex=Number(values[prefix+name])
    strength.value=values[prefix+'Strength']
    root.querySelector('output').textContent=strength.value+'%'
    for(const name of posedChannels){
      const item=files[prefix+name]
      field(name).textContent=item?.name||'Choose image'
      field(name).title=item?item.name+' · '+item.width+' × '+item.height:''
      field('clear'+name).hidden=!item
    }
    const maskOnly=!files[prefix+'Color']&&!files[prefix+'Normal']
    let message=''
    if(look.skinMotion===false)message='Enable Expression detail to use these maps.'
    else if(maskOnly&&files[prefix+'Mask']&&look.skinMotionProcedural===false)
      message='Enable procedural folds to use a mask on its own.'
    else if(maskOnly)message='A mask on its own limits procedural folds and flush. Add color or a normal map to mask only those images.'
    status.textContent=message
    status.hidden=!status.textContent
  }
  actions.onchange=()=>{closePainter();open.set(selection,actions.value);refresh()}
  all.onchange=()=>edit(look=>look.posedMaps=all.checked)
  for(const name of ['Enabled','MaskInverted'])field(name).onchange=()=>edit(look=>look[key()+name]=field(name).checked)
  for(const name of ['ColorDelta','NormalDelta','DirectX'])field(name).onchange=()=>edit(look=>look[key()+name]=field(name).selectedIndex===1)
  let dragging=false
  strength.oninput=()=>{
    dragging=true
    edit(look=>look[key()+'Strength']=+strength.value,'drag')
  }
  strength.onchange=strength.onpointercancel=strength.onblur=()=>{
    if(!dragging)return
    dragging=false
    edit(look=>look[key()+'Strength']=+strength.value,'end')
  }
  for(const name of posedChannels){
    field(name).onclick=()=>{
      const input=document.createElement('input')
      input.type='file'
      input.accept='.png,.jpg,.jpeg,.webp'
      const valid=fresh(),slot=key()+name
      input.onchange=()=>{if(input.files[0]&&valid())changeChart(ctx,slot,input.files[0],valid)}
      input.click()
    }
    field('clear'+name).onclick=()=>changeChart(ctx,key()+name,null,fresh())
  }
  field('paint').onclick=async()=>{
    const valid=fresh(),prefix=key()
    try{
      const {maskPainter}=await import('./posed-painter.js')
      const painter=await maskPainter(ctx.s.attachments,prefix,ctx.stage?.figure?.body,closePainter,file=>{
        if(valid())return changeChart(ctx,prefix+'Mask',file,valid)
      })
      if(!valid())return
      field('painter').replaceChildren(painter)
      field('painter').hidden=false
      field('paint').hidden=true
      actions.disabled=true
      for(const button of root.querySelectorAll('.pose-file button'))button.disabled=true
    }catch(e){if(valid())ctx.error(e)}
  }
  refresh()
  return {root,refresh,clearView:closePainter}
}
