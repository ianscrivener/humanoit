import {sourceText} from '../i18n/editor-locale.js'
import {searchable,translate} from '../i18n/engine.js'
import {attr,clamp,div,icon,h} from '../ui.js'
import {pref,setPref} from '../preferences.js'

export function handle(root,panel,left,scope=''){
  const side=left?'left':'right',label=left?'character editor':'inspector',key=scope+side+'Width'
  const min=left?390:scope==='properties'?280:326,max=left?720:640
  const grip=attr(div('pg-resize-handle vertical '+side+'-grip'),{
    role:'separator',tabindex:0,'aria-orientation':'vertical','aria-label':'Resize '+label,
    'aria-valuemin':min,'aria-valuemax':max,title:'Drag to resize '+label+' · Double-click to reset'
  })
  function resize(width){
    const prop='--'+side+'-width'
    if(width)root.style.setProperty(prop,clamp(width,min,max)+'px')
    else root.style.removeProperty(prop)
  }
  resize(pref(key,0))
  new ResizeObserver(()=>{
    if(panel.offsetWidth)grip.setAttribute('aria-valuenow',panel.offsetWidth)
  }).observe(panel)
  grip.onpointerdown=e=>{
    if(e.button!==0)return
    e.preventDefault()
    grip.setPointerCapture(e.pointerId)
    grip.classList.add('dragging')
    const start=e.clientX,width=panel.offsetWidth
    grip.onpointermove=move=>resize(width+(move.clientX-start)*(left?1:-1))
    grip.onlostpointercapture=()=>{
      grip.onpointermove=null
      grip.classList.remove('dragging')
      setPref(key,panel.offsetWidth)
    }
  }
  grip.ondblclick=()=>{resize(0);setPref(key,0)}
  grip.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
    e.preventDefault()
    const dir=(e.key==='ArrowRight'?1:-1)*(left?1:-1)
    resize(e.key==='Home'?min:e.key==='End'?max:panel.offsetWidth+dir*(e.shiftKey?32:8))
    setPref(key,panel.offsetWidth)
  }
  return grip
}

// Filter the actual bound fields. Keep their values and restore the open
// sections when the query clears, even after an edit rebuilds the tool panel.
export function filterFields(ctx,fields,keep){
  const groups=[...fields.querySelectorAll('details')]
  const rows=[...fields.querySelectorAll('.param,.axes,.sk-row,.read-row,.color-row')]
  if(!keep)ctx.fieldQuery=''
  if(rows.length<5)return
  const input=attr(h('input'),{type:'search',placeholder:'Filter controls','aria-label':'Filter controls'})
  const empty=div('hint pad','No matching controls')
  fields.append(empty)
  const initial=new Map(groups.map(g=>[g,g.open]))
  function filter(){
    ctx.fieldQuery=input.value
    const query=searchable(input.value.trim())
    for(const row of rows){
      const label=row.querySelector('label,.line-label,.metric-name')||row
      const section=row.closest('details')?.querySelector('.section-title,summary')
      const terms=[sourceText(label),section?sourceText(section):'',row.dataset.search||'']
      row.hidden=!!query&&!searchable([...terms,...terms.map(translate)].join(' ')).includes(query)
    }
    for(const g of groups){
      const children=rows.filter(row=>g.contains(row))
      g.hidden=!!query&&children.length>0&&children.every(row=>row.hidden)
      if(query){
        if(!g.hasAttribute('data-filter'))initial.set(g,g.open)
        g.dataset.filter=''
        if(children.length&&!g.hidden)g.open=true
      }else if(g.hasAttribute('data-filter')){
        g.open=initial.get(g)
        delete g.dataset.filter
      }
    }
    empty.hidden=!query||rows.some(row=>!row.hidden)
  }
  input.value=ctx.fieldQuery||''
  input.oninput=()=>{filter();fields.scrollTop=0}
  input.onkeydown=e=>{if(e.key==='Escape'){input.value='';input.oninput();input.blur();e.stopPropagation()}}
  filter()
  return div('search field-filter',icon('Search',14),input)
}
