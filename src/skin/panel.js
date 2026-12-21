import {directLibrary} from '../platform/library-cache.js'
import './panel.css'
import {download} from '../app/download.js'
import {skinValues,readSkinFile} from './file.js'
export {skinValues}
import {accents} from './identity.js'
import {skinMotionControls} from './motion-panel.js'
import {tonePicker} from './tone.js'
import {inspectCheek} from './focus.js'
import {skinGroups,skinDefaults,skinLibrary,tones,finishes,views,applyFinish} from './parameters.js'

function panelGroups(epic,fidelity){
  const groups=skinGroups.filter(g=>(epic||g.name!=='Body detail')&&!g.fidelity)
  if(!fidelity)return groups
  const [identity,local,specks]=skinGroups.filter(g=>g.fidelity)
  const [spots]=groups.splice(groups.findIndex(g=>g.name==='Freckles & spots'),1)
  return [identity,local,{...spots,controls:[...spots.controls,...specks.controls]},...groups]
}
function field(c){
  const reset=`<button aria-label="Reset ${c.label}" title="Reset ${c.label}">↺</button>`
  if(c.choices)return `<div class="sk-choice read-row" data-control="${c.id}" title="${c.tip}">
    <label for="sk-${c.id}">${c.label}</label>
    <select id="sk-${c.id}">${c.choices.map((label,i)=>`<option value="${i}">${label}</option>`).join('')}</select>${reset}
  </div>`
  return `<div class="sk-row" data-control="${c.id}" title="${c.tip}">
    <div><label for="sk-${c.id}">${c.label}</label><input type="number" aria-label="${c.label} value" step="${c.step}" min="${c.min}" max="${c.max}"><span>${c.unit}</span>${reset}</div>
    <input id="sk-${c.id}" type="range" aria-label="${c.label}" min="${c.min}" max="${c.max}" step="${c.step}">
  </div>`
}
function localRegions(box){
  const label=document.createElement('label')
  label.className='sk-view sk-regions'
  label.textContent='Area'
  const menu=document.createElement('select')
  for(const [key,name] of accents)menu.add(new Option(name,key))
  label.append(menu)
  box.querySelector('summary').after(label)
  menu.onchange=()=>{
    for(const row of box.querySelectorAll('.sk-row')){
      row.classList.toggle('sk-other-region',!row.dataset.control.startsWith('skinLocal'+menu.value))
    }
  }
  menu.onchange()
}

// Inspector state is local. Diagnostic channels never go into a saved look.
export function skinPanel({ctx,read,change,base,saved,resetLabel,focus,stage,view,onMacro,packages,open=new Map()}){
  const root=document.createElement('div')
  const epic=stage.figure.body.engine==='epic'
  const fidelity=read().faceFidelity===true
  const groups=panelGroups(epic,fidelity)
  root.className='skin-panel'
  root.innerHTML=`
    <div class="sk-intro">
      <div class="sk-actions"><button data-zoom="head">Face</button><button data-zoom="macro" title="Zoom to the cheek to inspect pores">Macro</button><button data-zoom="hands">Hand</button><button data-zoom="full">Body</button><button class="sk-reset">Reset skin</button></div>
      <label class="sk-view">Inspect<select aria-label="Inspect skin">${views.map(v=>'<option>'+v+'</option>').join('')}</select></label>
      <label class="sk-view">Library<select aria-label="Skin library"></select></label>
      <span class="sk-library-status" role="status" hidden></span>
      <button type="button" class="sk-packages" hidden>Open Packages</button>
      <div class="sk-tone"><label>Base tone <input type="color" aria-label="Custom skin tone"></label><output></output></div>
      <div class="sk-colors">${tones.map(t=>`<button aria-label="Skin tone ${t}" title="${t}" style="background:${t}"></button>`).join('')}</div>
      <label class="sk-view">Finish<select aria-label="Skin finish">${Object.keys(finishes).map(v=>'<option>'+v+'</option>').join('')}<option disabled>Custom</option></select></label>
    </div>
    ${groups.map(({name,controls})=>`<details ${name==='Library detail'?'class="sk-library"':''} ${(open.get(name)??['Skin identity','Library detail','Body detail','Pigment'].includes(name))?'open':''}>
      <summary>${name}</summary>
      ${name==='Photo detail'?'<div class="sk-actions"><button class="sk-map">Remove photo detail</button></div>':''}
      ${controls.map(field).join('')}
    </details>`).join('')}
    <div class="sk-files"><button>Import skin</button><button>Save skin</button><input type="file" accept=".json" hidden></div>
    <p role="status"></p>`
  const one=s=>root.querySelector(s),all=s=>[...root.querySelectorAll(s)]
  const [inspect,library,finish]=all('select'),color=one('[type=color]'),chips=all('.sk-colors button')
  for(const [id,label] of Object.entries(skinLibrary))library.add(new Option(label,id))
  const status=one('p[role=status]'),libraryStatus=one('.sk-library-status')
  const openPackages=one('.sk-packages')
  if(packages)openPackages.onclick=packages
  const rows=[]
  const picker=fidelity?tonePicker(edit):null
  if(picker)one('.sk-tone').after(picker.root)
  const material=stage.figure.surface.material
  const textureStatus=document.createElement('p')
  const textureChanged=()=>{
    libraryStatus.textContent=material.userData.skinLibraryStatus||''
    libraryStatus.hidden=!libraryStatus.textContent||library.value==='procedural'
    openPackages.hidden=directLibrary||!packages||libraryStatus.hidden||!stage.figure.surface.library?.failed
    textureStatus.textContent=material.userData.bodyTextureStatus||''
    textureStatus.hidden=!textureStatus.textContent
  }
  material.addEventListener('bodytexture',textureChanged)
  const matches=Object.entries(finishes).map(([key])=>{
    const fields={}
    applyFinish(fields,key)
    return [key,Object.entries(fields)]
  })
  function refresh(){
    const look=read(),s=skinValues(look),initial=saved?skinValues(saved()):skinDefaults
    library.value=s.skinLibrary
    one('.sk-library').classList.toggle('sk-inactive',s.skinLibrary==='procedural')
    textureChanged()
    const remove=one('.sk-map')
    remove.disabled=!look.faceMap
    remove.textContent=look.faceMap?'Remove photo detail':'No photo detail yet'
    color.value=s.skin||base()
    one('.sk-tone output').textContent=color.value.toUpperCase()
    picker?.refresh(color.value,s)
    chips.forEach((b,i)=>b.setAttribute('aria-pressed',tones[i]===color.value))
    for(const {c,bar,num,button,row} of rows){
      const v=s[c.id]
      if(num&&document.activeElement!==num)num.value=v
      bar.value=v
      row.style.setProperty('--amount',((v-c.min)/(c.max-c.min))*100+'%')
      button.disabled=v===initial[c.id]
      if(saved){
        button.title='Reset '+c.label+' to '+resetLabel()+' · '+(c.choices?.[initial[c.id]]??initial[c.id]+c.unit)
        row.classList.toggle('changed',!button.disabled)
      }
    }
    finish.value=matches.find(([,values])=>values.every(([id,v])=>v===s[id]))?.[0]||'Custom'
    inspect.selectedIndex=stage.figure.surface.uniforms.skinLight.value.z
    motion?.refresh()
  }
  function edit(fn,phase='commit'){
    status.textContent=''
    change(fn,phase)
    refresh()
  }
  function diagnostic(i){
    if(i&&motion){
      stage.figure.surface.uniforms.skinMotionView.value=0
      motion.refresh()
    }
    stage.figure.surface.uniforms.skinLight.value.z=i
    inspect.selectedIndex=i
    stage.render()
  }
  inspect.onchange=()=>diagnostic(inspect.selectedIndex)
  library.onchange=()=>{const id=library.value;edit(look=>look.skinLibrary=id)}
  for(const b of all('[data-zoom]'))b.onclick=()=>{
    if(b.dataset.zoom!=='macro')return focus(b.dataset.zoom)
    onMacro?.()
    inspectCheek(stage,view)
  }
  function bind(input,apply){
    let active=false
    input.oninput=()=>{active=true;edit(apply,'drag')}
    input.onchange=input.onblur=input.onpointercancel=()=>{
      if(active){active=false;edit(apply,'end')}
    }
  }
  bind(color,look=>look.skin=color.value)
  chips.forEach((b,i)=>b.onclick=()=>edit(look=>look.skin=tones[i]))
  finish.onchange=()=>{const key=finish.value;edit(look=>applyFinish(look,key))}
  one('.sk-map').onclick=()=>edit(look=>{delete look.faceMap})
  one('.sk-reset').onclick=()=>{
    diagnostic(0)
    if(motion)stage.figure.surface.uniforms.skinMotionView.value=0
    edit(look=>{
      const initial=saved?skinValues(saved()):{...skinDefaults,skinLibrary:'procedural',skin:base(),faceMap:null}
      for(const key of ['skinMotion','skinMotionProcedural','skinMotionColor','skinMotionRelief']){
        if(!(key in initial))delete look[key]
      }
      Object.assign(look,initial)
    })
  }
  all('details').forEach((box,i)=>{
    const {name,controls}=groups[i]
    if(name==='Body detail'&&!stage.figure.surface.uniforms.bodyDetailMap.value){
      box.querySelectorAll('.sk-row').forEach(row=>row.remove())
      const note=document.createElement('p')
      note.className='sk-missing'
      note.textContent='Body detail needs the optional Skin detail package.'
      box.append(note)
      if(packages){
        const setup=document.createElement('button')
        setup.type='button'
        setup.className='sk-packages'
        setup.textContent='Open Packages'
        setup.onclick=packages
        box.append(setup)
      }
      return
    }
    if(name==='Body detail'){
      box.append(textureStatus)
    }
    box.ontoggle=()=>{if(box.isConnected&&!box.hasAttribute('data-filter'))open.set(name,box.open)}
    if(name==='Local accents')localRegions(box)
    box.querySelectorAll('.sk-row,.sk-choice').forEach((row,j)=>{
      const c=controls[j],[num,bar]=row.querySelectorAll('input'),button=row.querySelector('button')
      button.onclick=()=>edit(look=>look[c.id]=saved?skinValues(saved())[c.id]:c.default)
      if(saved){
        button.classList.add('reset-value')
        row.querySelector('label').ondblclick=()=>button.click()
      }
      if(c.choices){
        const select=row.querySelector('select')
        select.onchange=()=>edit(look=>look[c.id]=+select.value)
        rows.push({c,bar:select,button,row})
        return
      }
      if(c.id==='skinBodyTexture'){
        // Fetch only the final selection when dragging across the nine sets.
        bar.oninput=()=>{num.value=bar.value}
        bar.onchange=()=>edit(look=>look[c.id]=+bar.value)
      }else bind(bar,look=>look[c.id]=+bar.value)
      num.onkeydown=e=>{
        if(e.key==='Escape'){num.value=bar.value;e.stopPropagation();num.blur()}
        if(e.key==='Enter')num.blur()
      }
      num.onchange=()=>{
        if(num.value===''){num.value=bar.value;return}
        bar.value=num.value
        num.value=bar.value
        edit(look=>look[c.id]=+bar.value)
      }
      rows.push({c,bar,num,button,row})
    })
  })
  const motion=fidelity?skinMotionControls({ctx,read,edit,stage,open,diagnostic}):null
  if(motion)one('details').after(motion.root)
  const file=one('.sk-files [type=file]'),[load,save]=all('.sk-files button')
  load.onclick=()=>file.click()
  file.onchange=async()=>{
    const item=file.files[0]
    if(!item)return
    try{
      // A full face map plus the optional 512 × 256 lip chart occupy 1.29 MB.
      if(item.size>1.4e6)throw Error()
      const values=readSkinFile(JSON.parse(await item.text()))
      if(root.isConnected)edit(look=>Object.assign(look,values))
    }catch{status.textContent='Choose a Humanoit skin JSON saved from this panel.'}
    file.value=''
  }
  save.onclick=()=>{
    const data=JSON.stringify({format:'humanoit-skin-1',skin:skinValues(read())},null,2)
    download(data,'Humanoit-skin.json','application/json')
  }
  refresh()
  return {root,refresh,clearView:()=>{
    material.removeEventListener('bodytexture',textureChanged)
    motion?.clearView()
    if(inspect.selectedIndex&&stage.renderer.domElement.isConnected)diagnostic(0)
  }}
}
