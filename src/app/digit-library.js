import {directLibrary} from '../platform/library-cache.js'
import {attr,button,div,h,icon,info,pressed,span,title,titleRow,toggle,tool} from './ui.js'
import {sharePreset} from './community-share.js'
import './digit-library.css'

export function digitLibrary(ctx,part,{items,optional,current,capture,same,apply,thumbnail,list,save,rename,remove}){
  const side=ctx.side,feet=part==='foot',plural=feet?'feet':'hands',label=title(part)
  const target=side==='both'?'both '+plural:side+' '+part
  const poseKey=part+'PoseIncluded'
  const pose=()=>({pose:ctx[poseKey]??feet})
  const builtIn=[],custom=[]
  // Keep the existing foot library selectors while sharing the presentation.
  const cls=(suffix='')=>'digit-library'+suffix+' '+part+'-library'+suffix
  const grid=div(cls('-grid'))
  const own=div(cls('-grid')+' '+cls('-custom'))
  const search=attr(h('input'),{type:'search',placeholder:'Find a preset','aria-label':'Find saved '+part+' preset'})
  const count=span(cls('-count'))
  const empty=info('No presets match this name.')
  const saved=div('stack',div('split',count,search),own,empty)
  saved.hidden=true
  const problem=attr(info(''),{role:'alert'})
  const retry=button('Retry',()=>reload(),'RefreshCw','link')
  const error=div('split',problem,retry)
  error.hidden=true
  function refresh(){
    if(ctx.pending)return
    for(const {item,pick} of [...builtIn,...custom]){
      pressed(pick,same(ctx.s,item.identity,side,pose()))
    }
  }
  function filter(){
    const text=search.value.trim().toLowerCase()
    let visible=0
    for(const {card,item} of custom){
      card.hidden=!item.name.toLowerCase().includes(text)
      if(!card.hidden)visible++
    }
    empty.hidden=visible>0
    own.hidden=!visible
    own.scrollTop=0
  }
  search.oninput=filter

  // Library writes outlive the current panel. A late read must not put a
  // deleted entry back, or clear the list after a successful save.
  let revision=0
  async function reload(){
    const version=++revision
    error.hidden=true
    try{
      const entries=await list()
      if(!grid.isConnected||version!==revision)return
      custom.length=0
      own.replaceChildren(...entries.map(item=>tile(item,true)))
      saved.hidden=!entries.length
      count.textContent='My presets · '+entries.length
      search.hidden=entries.length<=6
      search.value=''
      filter()
      refresh()
    }catch(e){
      if(version!==revision)return
      saved.hidden=true
      problem.textContent=e.message||'Could not load your presets.'
      error.hidden=false
    }
  }
  function editItem(action,item){
    const deleting=action==='Delete'
    const {dialog,main,close}=ctx.modal(action+' '+part+' preset',{cls:cls('-dialog')})
    const input=attr(h('input'),{type:'text',maxlength:64,'aria-label':'Preset name',placeholder:'Preset name'})
    input.value=item?.name??''
    const cancel=button('Cancel',close,'','secondary')
    const issue=attr(info(''),{role:'alert'})
    const submit=button(deleting?'Delete':item?'Rename':'Save preset',async()=>{
      if(!deleting&&!input.value.trim()){
        issue.textContent='Enter a preset name.'
        input.focus()
        return
      }
      const busy=on=>{
        dialog.setAttribute('aria-busy',String(on))
        input.disabled=submit.disabled=cancel.disabled=dialog.querySelector('.modal-top button').disabled=on
      }
      busy(true)
      try{
        if(deleting)await remove(item.id)
        else if(item)await rename(item.id,input.value.trim())
        else await save(input.value.trim(),capture(ctx.s,side))
        close()
        ctx.notify(label+' preset '+(deleting?'deleted':item?'renamed':'saved to My presets'))
        await reload()
      }catch(e){
        busy(false)
        issue.textContent=e.message||'Could not update your presets.'
        if(!deleting)input.focus()
      }
    },deleting?'Trash2':'Save','primary')
    dialog.oncancel=e=>{if(submit.disabled)e.preventDefault()}
    input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit.click()}}
    const gesture=feet?'skin details, resting curl and toe pose':'skin details and finger pose'
    if(deleting)main.append(h('p','','Delete “'+item.name+'”? Characters using this preset will keep their current '+plural+'.'))
    else main.append(input,info(item?'This name is shown across projects in this browser.':
      'Save '+target+' with shape, nails, '+gesture+'. Available to every project in this browser.'))
    main.append(issue,div('modal-bottom',cancel,submit))
    if(deleting)cancel.focus()
    else input.select()
  }
  function tile(item,personal){
    const pick=attr(button('',()=>{
      if(same(ctx.s,item.identity,side,pose()))return
      ctx.edit(s=>apply(s,item.identity,side,pose()))
    },'',cls('-pick'),item.description||item.name),{'aria-label':'Apply '+item.name+' to '+target})
    const thumb=attr(span(cls('-thumb'),thumbnail(ctx,item)),{'aria-hidden':true})
    const name=span(cls('-name'),item.name)
    if(!personal&&!optional&&items.length===1&&item.description){
      pick.classList.add('digit-library-featured')
      name.append(span('digit-library-description',item.description))
    }
    pick.append(thumb,name,icon('Check',12))
    const card=div(cls('-card'),pick)
    if(personal){
      const more=tool('Ellipsis',label+' preset options · '+item.name,()=>ctx.showMenu(more,[
        ['Rename preset','FileText',()=>editItem('Rename',item)],
        ['Share with the community','Upload',()=>sharePreset(ctx,plural,{name:item.name,data:item.identity})],
        ['Delete preset','Trash2',()=>editItem('Delete',item)]
      ]),cls('-menu'))
      card.append(more)
    }
    const cards=personal?custom:builtIn
    cards.push({item,pick,card})
    return card
  }
  const add=button('Save current',()=>editItem('Save'),'Plus','secondary small','Save '+target+' as a reusable '+part+' preset')
  const include=toggle(feet?'Include toe pose':'Include finger pose',pose().pose,on=>{ctx[poseKey]=on;refresh()})
  include.title=feet?'Turn off to keep the current toe bends and spread when applying a preset.':
    'Turn on to apply finger bends and spread. The wrist keeps its current pose.'
  for(const entry of items){
    if(!entry.packages){
      grid.append(tile(entry,false))
      continue
    }
    if(directLibrary){
      const ready=current?.()
      if(ready){grid.append(tile(ready,false));continue}
      const pick=attr(h('button',cls('-pick'),
        span(cls('-thumb')+' library-foot-icon',icon('Footprints',32)),
        span(cls('-name'),entry.name)),{'aria-label':'Apply '+entry.name+' to '+target})
      const card=div(cls('-card'),pick)
      pick.onclick=async()=>{
        const state=ctx.s
        pick.disabled=true
        try{
          const item=await optional()
          if(!card.isConnected||state!==ctx.s)return
          card.replaceWith(tile(item,false))
          if(!same(state,item.identity,side,pose()))ctx.edit(s=>apply(s,item.identity,side,pose()))
          refresh()
        }catch(error){ctx.error(error)}
        finally{pick.disabled=false}
      }
      grid.append(card)
      continue
    }
    const note=info('Checking local files…')
    const retry=button('Retry',()=>load(),'RefreshCw','link')
    const status=div(cls('-card')+' digit-library-setup',span('',entry.name),note,retry)
    grid.append(status)
    async function load(){
      retry.hidden=true
      try{
        const item=await optional()
        if(!status.isConnected)return
        status.replaceWith(tile(item,false))
        refresh()
      }catch{
        note.textContent='Download both Footsie 2 packages in Settings → Integrations → Packages.'
        retry.hidden=false
      }
    }
    load()
  }
  ctx.watch(refresh)
  reload()
  return attr(div(cls()+' stack',titleRow(label+' identity',add),grid,saved,error,include),
    {role:'group','aria-label':label+' identity presets'})
}
