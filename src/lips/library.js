import {translate} from '../app/i18n/engine.js'
import {attr,button,choose,div,h,info,pressed,span,titleRow,toggle,tool} from '../app/ui.js'
import {listLipPresets,maxLipPresets,saveLipPreset,removeLipPreset} from '../app/storage.js'
import {captureLipPreset,applyLipPreset,checkedLipPreset,matchesLipPreset} from './recipe.js'
import './library.css'

export function lipLibrary(ctx){
  const project=ctx.lipScope==='project'
  const state=ctx.s
  const list=div('lip-library-grid')
  const scope=choose('Lip collection',[['library','My library','Library'],['project','This project','Folder']],
    project?'project':'library',id=>{ctx.lipScope=id;ctx.panel(true)})
  const pose=toggle('Include mouth pose',ctx.lipPose!==false,v=>{ctx.lipPose=v;refresh()})
  const available=()=>list.isConnected&&state===ctx.s
  let entries=[]
  const cards=[]
  function refresh(){
    const current=captureLipPreset(ctx.s)
    const matches=cards.filter(({row})=>matchesLipPreset(current,row,ctx.lipPose!==false))
    const selected=matches.find(({row})=>row.id===ctx.lipSelection)||matches[0]
    for(const card of cards)pressed(card.pick,card===selected)
  }
  function changeProject(rows){
    if(rows.length>maxLipPresets)throw Error('This project has '+maxLipPresets+' lip presets. Use My library or remove an unused preset.')
    ctx.edit(s=>{s.lipLibrary=rows},'commit',{panel:true,scene:false})
  }
  async function put(input,toProject){
    const row=checkedLipPreset(input)
    if(toProject===project)ctx.lipSelection=row.id
    if(toProject)changeProject([row,...(ctx.s.lipLibrary||[]).filter(r=>r.id!==row.id)])
    else{
      await saveLipPreset(row)
      if(!project&&available())fill([row,...entries.filter(r=>r.id!==row.id)])
    }
    ctx.notify(toProject?'“'+row.name+'” added · Save this project to keep it.':'“'+row.name+'” saved to My library.')
  }
  function naming(existing){
    if(ctx.loading||ctx.pending||ctx.motion.active)return ctx.notify('Finish editing and stop playback before saving lips.')
    const {main,close}=ctx.modal(existing?'Rename lip preset':'Save lip preset')
    const name=attr(h('input','hair-name'),{'aria-label':'Lip preset name',maxlength:64})
    name.value=existing?.name||('Lips '+(entries.length+1))
    const save=button(existing?'Rename':'Save preset',async()=>{
      const title=name.value.trim()
      if(!title)return name.focus()
      close()
      if(!available())return
      try{
        if(existing)return await put({...existing,name:title},project)
        const snapshot=ctx.snapshot(),recipe=captureLipPreset(snapshot)
        const thumb=await ctx.task('Rendering lip preview…',async()=>{
          const {renderLipThumbnail}=await import('./library-render.js')
          return renderLipThumbnail(ctx,snapshot)
        })
        if(thumb&&available())await put({...recipe,id:crypto.randomUUID(),name:title,thumb},project)
      }catch(e){ctx.error(e)}
    },'Save','primary')
    name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();save.click()}}
    main.append(name,info(project?'Shape, surface and mouth pose will travel with this project.':'Shape, surface and mouth pose will be available to every project in this browser.'),
      div('modal-bottom',button('Cancel',close,'','secondary'),save))
    name.select()
  }
  function apply(preset){
    try{
      if(!available())return
      if(ctx.loading||ctx.pending||ctx.motion.active||ctx.comparing)return ctx.notify('Finish editing, stop playback and close Compare before applying lips.')
      const withPose=ctx.lipPose!==false
      ctx.lipSelection=preset.id
      if(matchesLipPreset(captureLipPreset(ctx.s),preset,withPose)&&ctx.s.look.shade==='studio')return refresh()
      ctx.edit(s=>{
        applyLipPreset(s,preset,withPose)
        s.look.shade='studio'
      },'commit',{panel:true})
    }catch(e){ctx.error(e)}
  }
  function tile(row){
    const pick=attr(button('',()=>apply(row),'','lip-library-pick',row.name),{'aria-label':'Use lip preset · '+row.name})
    pick.append(attr(h('img'),{alt:'',src:row.thumb}),span('',row.name))
    cards.push({row,pick})
    const menu=tool('Ellipsis','Lip preset options · '+row.name,()=>ctx.showMenu(menu,[
      [project?'Copy to My library':'Copy to this project','Copy',async()=>{
        try{await put({...row,id:crypto.randomUUID()},!project)}catch(e){ctx.error(e)}
      }],
      ['Rename lip preset','FileText',()=>naming(row)],
      null,
      ['Remove lip preset','Trash2',async()=>{
        if(!window.confirm(translate('Remove “'+row.name+'” from '+(project?'this project':'My library')+'? The current lips and saved copies stay unchanged.')))return
        try{
          if(project)changeProject(ctx.s.lipLibrary.filter(r=>r.id!==row.id))
          else{
            await removeLipPreset(row.id)
            if(available())fill(entries.filter(r=>r.id!==row.id))
          }
        }catch(e){ctx.error(e)}
      }]
    ]),'lip-library-menu')
    return div('lip-library-card',pick,menu)
  }
  function fill(rows){
    entries=rows
    cards.length=0
    list.replaceChildren(...rows.map(tile))
    if(!rows.length)list.append(button('Save current lips',()=>naming(),'Plus','lip-library-new'))
    refresh()
  }
  fill(project?ctx.s.lipLibrary||[]:[])
  if(!project)listLipPresets().then(rows=>{if(available())fill(rows)}).catch(e=>ctx.error(e))
  ctx.watch(refresh)
  const save=button('Save preset',()=>naming(),'Plus','link')
  return div('stack lip-library',titleRow('Lip library',save),scope,list,pose)
}
