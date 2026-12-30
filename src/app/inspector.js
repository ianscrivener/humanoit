import {attr,div,h,icon,info,tool} from './ui.js'

// A selectable object supplies {key, title, icon, render(watch)}. Bindings
// live for this selection, independently of the tool panel's ctx.watch list.
// Optional valid() invalidates deleted objects. release() clears scene selection.
export function propertyInspector(){
  let ctx
  const clear=tool('X','Clear selection',()=>select(null))
  const header=div('rail-title pg-panel-chrome',h('h2','',icon('SlidersHorizontal'),'Properties'),clear)
  const content=div('property-content')
  const root=attr(h('aside','inspector pg-particle-panel',header,content),{'aria-label':'Properties'})
  let selection=null,bindings=[]
  function watch(fn){bindings.push(fn);fn()}
  function refresh(){
    if(selection?.valid&&!selection.valid())return select(null)
    for(const fn of bindings)fn()
  }
  function render(){
    bindings=[]
    clear.hidden=!selection
    if(!selection){
      content.replaceChildren(div('empty',icon('MousePointer2'),info('No selection')))
      return
    }
    const {title,icon:ico}=selection
    content.replaceChildren(h('h3','property-title',icon(ico||'Component'),title),selection.render(watch))
  }
  // A drawer must not cover a gesture in progress on smaller displays.
  function select(next,{reveal=innerWidth>=1024}={}){
    if(next&&reveal){
      if(ctx.dom.root.classList.contains('maximized'))ctx.maximize()
      ctx.dom.root.classList.remove('no-inspector','open-gallery')
      if(innerWidth<1024)ctx.dom.root.classList.add('open-inspector')
    }else if(!next)ctx.dom.root.classList.remove('open-inspector')
    if(next&&next.key===selection?.key){
      refresh()
      ctx.dom.update()
      return
    }
    const previous=selection
    selection=next
    previous?.release?.()
    for(const row of ctx.dom.editor.querySelectorAll('[data-selection]')){
      row.classList.toggle('inspected',row.dataset.selection===next?.key)
    }
    render()
    content.scrollTop=0
    ctx.dom.update()
  }
  render()
  return {root,select,refresh,bind(context){ctx=context},get selection(){return selection}}
}

// Property editors resolve values from the live model on every refresh,
// including after undo replaces the project state.
export function propertyReadout(watch,label,read){
  const value=h('output','number')
  watch(()=>{const text=String(read());if(text!==value.value)value.value=text})
  return div('read-row',h('span','metric-name',label),value)
}

export function propertyNumber(watch,label,read,write,bounds,places=2,mixed){
  const input=attr(h('input','property-value'),{type:'number',step:'any','aria-label':label})
  const refresh=()=>{
    const {min,max,disabled}=bounds()
    input.min=min;input.max=max
    input.disabled=!!disabled||min===max
    if(document.activeElement!==input)input.value=read().toFixed(places)
  }
  let cancelled=false,typed=false
  input.onfocus=()=>{cancelled=false;typed=false}
  if(mixed){
    // Browsers omit change when the entered value equals the displayed mean.
    input.oninput=()=>{typed=true}
    input.onblur=()=>{if(typed&&mixed())input.onchange()}
  }
  input.onkeydown=e=>{
    if(e.key==='Escape'){e.stopPropagation();cancelled=true;input.blur();refresh()}
    if(e.key==='Enter')input.blur()
  }
  input.onchange=()=>{
    typed=false
    const {min,max}=bounds()
    if(!cancelled&&Number.isFinite(input.valueAsNumber))write(Math.min(max,Math.max(min,input.valueAsNumber)))
    input.value=read().toFixed(places)
  }
  watch(refresh)
  return h('label','split',label,input)
}
