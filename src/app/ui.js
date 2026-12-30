import {stepper} from './nixie/stepper.js'
import {createElement,BriefcaseBusiness,History,Menu,Coffee,Heart,Lock,LoaderCircle,ExternalLink,Clock,Scissors,Square,UserRound,PersonStanding,ScanFace,Move3D,Hand,Footprints,Shirt,Orbit,Undo2,Redo2,FilePlus2,FolderOpen,Save,Download,ChevronDown,ChevronUp,ChevronLeft,ChevronRight,SlidersHorizontal,Check,Pin,PinOff,Search,Plus,Minus,Maximize,Scan,Rotate3D,RotateCcw,Box,Sun,Grid3X3,Camera,Bone,CircleHelp,Eye,EyeOff,Trash2,X,Upload,FileText,Ellipsis,Layers,ScanLine,Library,Folder,Palette,VenetianMask,Ruler,Move,Axis3D,Combine,Blend,MousePointer2,Keyboard,TriangleAlert,ArrowUpRight,Sparkles,Copy,Columns2,PanelLeft,PanelRight,LockKeyhole,LockKeyholeOpen,Globe,ZoomIn,ZoomOut,Focus,Frame,Activity,FlipHorizontal2,Link2,Unlink,MoveHorizontal,Monitor,Split,Play,Pause,Notebook,Brush,Smile,Info,Waypoints,CircleDot,FileDown,FileUp,Component,Moon,SwatchBook,Settings,Image,ArrowRightLeft,SwitchCamera,RefreshCw,Archive,FileBox,FileJson2,FileSpreadsheet,BookOpen,Expand,Minimize2,Maximize2} from 'lucide'
const icons={BriefcaseBusiness,History,Menu,Coffee,Heart,Lock,LoaderCircle,ExternalLink,Clock,Scissors,Square,UserRound,PersonStanding,ScanFace,Move3D,Hand,Footprints,Shirt,Orbit,Undo2,Redo2,FilePlus2,FolderOpen,Save,Download,ChevronDown,ChevronUp,ChevronLeft,ChevronRight,SlidersHorizontal,Check,Pin,PinOff,Search,Plus,Minus,Maximize,Scan,Rotate3D,RotateCcw,Box,Sun,Grid3X3,Camera,Bone,CircleHelp,Eye,EyeOff,Trash2,X,Upload,FileText,Ellipsis,Layers,ScanLine,Library,Folder,Palette,VenetianMask,Ruler,Move,Axis3D,Combine,Blend,MousePointer2,Keyboard,TriangleAlert,ArrowUpRight,Sparkles,Copy,Columns2,PanelLeft,PanelRight,LockKeyhole,LockKeyholeOpen,Globe,ZoomIn,ZoomOut,Focus,Frame,Activity,FlipHorizontal2,Link2,Unlink,MoveHorizontal,Monitor,Split,Play,Pause,Notebook,Brush,Smile,Info,Waypoints,CircleDot,FileDown,FileUp,Component,Moon,SwatchBook,Settings,Image,ArrowRightLeft,SwitchCamera,RefreshCw,Archive,FileBox,FileJson2,FileSpreadsheet,BookOpen,Expand,Minimize2,Maximize2}
export const $=(query,root=document)=>root.querySelector(query)
export const all=(query,root=document)=>[...root.querySelectorAll(query)]
export const h=(tag,cls='',...children)=>{
  const el=document.createElement(tag)
  if(cls)el.className=cls
  el.append(...children.flat(Infinity).filter(x=>x!=null&&x!==false))
  return el
}
export const div=(cls,...kids)=>h('div',cls,...kids)
export const span=(cls,...kids)=>h('span',cls,...kids)
export const icon=(key,size=17)=>createElement(icons[key],{width:size,height:size,'stroke-width':1.8,'aria-hidden':'true',class:'ic'})
export const title=t=>t.charAt(0).toUpperCase()+t.slice(1)
export const attr=(el,attrs)=>{for(const [key,val] of Object.entries(attrs))el.setAttribute(key,val);return el}
export const clamp=(v,min,max)=>Math.min(max,Math.max(min,v))
export const round=(v,k=2)=>Number.isFinite(v)?Number(v.toFixed(k)):0
export function pressed(el,value){
  const state=String(!!value)
  if(el.getAttribute('aria-pressed')!==state)el.setAttribute('aria-pressed',state)
  return el
}
export const fmt=(v,k=2)=>Number.isFinite(v)?Number(v).toFixed(k):'—'
export const slug=s=>s.trim().replace(/[^\p{L}\p{N} ._-]+/gu,' ').trim().replace(/\s+/g,'-').slice(0,70)||'Humanoit'
export function button(label,action,ico='',cls='',tip=''){
  const el=h('button',cls,ico&&icon(ico),label&&span('',label))
  el.type='button'
  if(tip)el.title=tip
  if(action)el.onclick=action
  return el
}
export function tool(ico,label,action,cls=''){
  return attr(button('',action,ico,'tool '+cls,label),{'aria-label':label})
}
export function entries(list){
  if(Array.isArray(list))return list.map(x=>typeof x==='string'?[x,x]:Array.isArray(x)?x:[x.id,x.label||x.name,x.icon])
  return Object.entries(list).map(([v,o])=>[v,typeof o==='object'?o.label||o.name:o])
}
export function select(label,list,value,change,cls=''){
  const el=attr(h('select'),{'aria-label':label})
  for(const [id,name] of entries(list))el.add(new Option(name,id))
  el.value=String(value)
  el.onchange=()=>change(el.value)
  return div('select '+cls,el,icon('ChevronDown',14))
}
export function choose(label,list,current,change,cls=''){
  const root=attr(div('choose '+cls),{role:'group','aria-label':label})
  for(const [id,name,ico] of entries(list)){
    const btn=pressed(button(name,()=>change(id),ico),current===id)
    btn.dataset.id=id
    root.append(btn)
  }
  return root
}
export function toggle(label,checked,fn,cls=''){
  const box=h('input');box.type='checkbox';box.checked=!!checked;box.onchange=()=>fn(box.checked)
  return h('label','toggle '+cls,box,span('tick',icon('Check',12)),span('tlabel',label))
}
export function row(label,field,cls=''){return div('line '+cls,span('line-label',label),field)}
export function info(text){return h('p','hint',text)}
export function note(text){return div('note',icon('Info',15),span('',text))}
export function titleRow(name,...actions){return div('group-title',h('h3','',name),...actions)}
export function section(ctx,name,contents,open=false,suffix=null,tag=''){
  const key=[ctx.tab,ctx.sub,tag,name].join('.')
  const sum=h('summary','pg-module-head',icon('ChevronRight',14),span('section-title',name),suffix)
  const box=h('details','section',sum,div('section-inner',contents))
  box.open=ctx.open.get(key)??open
  box.ontoggle=()=>{if(box.isConnected&&!box.hasAttribute('data-filter'))ctx.open.set(key,box.open)}
  return box
}
export const groupBy=(items,property='group')=>{
  const groups={}
  for(const c of items)(groups[c[property]]??=[]).push(c)
  return groups
}
let serial=0
// Bound controls always paint the actual controller result. Endpoints need
// 'any' to represent the precise height-scaled native value at both ends.
export function slider(ctx,c,read,write,extra={}){
  const {label,unit='',step=1}=c
  const id='parameter-'+(++serial)
  const accessible=extra.aria||label
  const name=h('label','param-label',label);name.htmlFor=id
  const value=attr(h('input'),{type:'number','aria-label':accessible+' value',step:'any',inputmode:'decimal'})
  const track=attr(h('input','track'),{type:'range',id,'aria-label':accessible,step:'any'})
  const unitText=span('u',unit)
  const actual=span('actual')
  const box=extra.readonly?div('readout',value,unitText):stepper(track,value,unitText,accessible,
    d=>send(round(+track.value+d*step,6),'commit'),c.unitsPerPixel)
  // Read the checkpoint on demand so Save also updates mounted controls.
  // A paired field may have two different saved values behind one number.
  const reset=!extra.readonly&&extra.saved&&ctx.origin?tool('RotateCcw','Reset '+accessible,()=>{
    const base=ctx.origin.state
    if(extra.restore)extra.restore(base)
    else write(extra.saved(base),'commit')
  },'reset-value'):null
  const labelRow=div('param-head',name,actual,box,div('param-tools',extra.pin,reset))
  const row=div('param '+(extra.cls||''),labelRow)
  if(c.id!=null)row.dataset.control=c.id
  if(extra.tip)row.title=extra.tip
  const left=span('min'),right=span('max')
  if(extra.readonly){value.readOnly=true;row.classList.add('readonly')}
  if(extra.ends&&!extra.readonly)row.append(div('range-ends',left,right))
  const decimals=extra.places??(step<.1?2:step<1?1:0)
  let min,max,moving=false,typing=false
  // A pair of whole-number settings can have a half-step mean.
  const display=v=>fmt(v,extra.mixed&&round(v,decimals)!==v?decimals+1:decimals)
  function refresh(){
    const bounds=extra.bounds?.()||c
    min=bounds.min;max=bounds.max
    const v=read()
    const scale=extra.factor?.()||1
    const suffix=extra.unit?.()??unit
    track.min=min;track.max=max
    track.value=Number.isFinite(v)?v:0
    box.style.setProperty('--amount',(100*clamp((v-min)/(max-min||1),0,1))+'%')
    if(!typing)value.value=display(v*scale)
    if(!extra.readonly){value.min=min*scale;value.max=max*scale}
    unitText.textContent=suffix
    if(extra.ends){left.textContent=fmt(min*scale,decimals);right.textContent=fmt(max*scale,decimals)}
    const hint=extra.mixed?.()?'Mixed':extra.actual?.()
    actual.textContent=hint||''
    if(extra.title)row.title=extra.title()
    if(extra.pin){
      const set=!!extra.pinned()
      pressed(extra.pin,set);row.classList.toggle('pinned',set)
      extra.pin.title=(set?'Release ':'Pin ')+label
    }
    if(reset){
      const saved=extra.saved(ctx.origin.state)
      const current=extra.current?extra.current(ctx.s):Array.isArray(saved)?extra.saved(ctx.s):v
      const same=(a,b)=>a===b||Math.abs(a-b)<1e-8
      const clean=Array.isArray(saved)?saved.every((x,i)=>same(x,current[i])):same(saved,current)
      reset.disabled=clean
      row.classList.toggle('changed',!clean)
      const format=x=>Number.isFinite(x)?fmt(x*scale,decimals)+suffix:'Automatic'
      const values=Array.isArray(saved)?[...new Set(saved.map(format))].join(' / '):format(saved)
      reset.title='Reset '+accessible+' to '+ctx.resetLabel+' · '+values
      name.title='Double-click · '+reset.title
    }
    if(extra.disabled){
      track.disabled=value.disabled=extra.disabled()
      row.classList.toggle('muted',track.disabled)
      for(const b of box.querySelectorAll('button'))b.disabled=track.disabled
    }
  }
  function send(v,phase){
    if(!Number.isFinite(v))return refresh()
    const x=clamp(v,min,max)
    // Chrome serializes range.value with fewer significant digits than
    // range.min/max. Keep the exact engine endpoint when the thumb hits it.
    const e=Number.EPSILON*64*Math.max(Math.abs(min),Math.abs(max),1)
    const z=x-min<=e?min:max-x<=e?max:extra.continuous?x:clamp(round(step*Math.round(x/step),6),min,max)
    write(z,phase)
    refresh()
  }
  if(!extra.readonly){
    track.oninput=()=>{moving=true;send(+track.value,'drag')}
    const finish=()=>{if(moving){moving=false;send(+track.value,'end')}}
    track.onchange=track.onpointercancel=track.onblur=finish
    track.onkeydown=e=>{
      if(e.key==='Home'||e.key==='End'){
        e.preventDefault()
        send(e.key==='Home'?min:max,'commit')
        return
      }
      const direction=['ArrowUp','ArrowRight'].includes(e.key)?1:['ArrowLeft','ArrowDown'].includes(e.key)?-1:0
      if(!direction)return
      e.preventDefault()
      send(round(+track.value+direction*step*(e.shiftKey?10:1),6),'commit')
    }
    if(reset)name.ondblclick=()=>reset.click()
    let typed=false
    value.onfocus=()=>{typing=true;typed=false;value.select()}
    if(extra.mixed)value.oninput=()=>{typed=true}
    value.onkeydown=e=>{
      if(e.key==='Enter'){e.preventDefault();value.blur()}
      if(e.key==='Escape'){e.stopPropagation();typed=false;typing=false;refresh();value.blur()}
      if(e.key==='ArrowUp'||e.key==='ArrowDown'){
        e.preventDefault()
        const d=e.key==='ArrowUp'?1:-1
        value.value=display(+value.value+step*d*(e.shiftKey?10:1))
      }
    }
    value.onblur=()=>{
      const scale=extra.factor?.()||1,original=display(read()*scale)
      const proposed=value.value
      typing=false
      // Explicitly typing the mean links both sides. Merely focusing it must leave them alone.
      if(proposed!==''&&typed&&extra.mixed?.()&&+original===+proposed)write(+proposed/scale,'commit')
      else if(proposed!==''&&original!==proposed)send(+proposed/scale,'commit')
      else refresh()
    }
  }
  if(extra.hover){
    row.onpointerenter=()=>extra.hover(true)
    row.onpointerleave=()=>extra.hover(false)
    value.onfocusin=()=>extra.hover(true)
    value.addEventListener('blur',()=>extra.hover(false))
  }
  if(extra.inspect)ctx.bindControl?.(row,c,read,write,extra)
  ctx.watch(refresh)
  return row
}
export function picker(ctx,property,label,colors,onSet){
  return colorPicker(ctx,label,colors,()=>ctx.s.look[property],(value,phase)=>
    ctx.edit(s=>{s.look[property]=value;onSet?.(s)},phase))
}
export function colorPicker(ctx,label,colors,read,write){
  const swatches=div('swatches')
  const buttons=colors.map(hex=>{
    const el=attr(h('button','swatch'),{'aria-label':label+' '+hex,title:hex})
    el.style.background=hex;el.onclick=()=>write(hex,'commit')
    swatches.append(el)
    return [el,hex]
  })
  const custom=attr(h('input'),{type:'color','aria-label':/color$/i.test(label)?label:label+' color'})
  custom.oninput=()=>write(custom.value,'drag')
  custom.onchange=()=>write(custom.value,'end')
  swatches.append(h('label','add-color',custom))
  ctx.watch(()=>{
    const v=read()
    if(v)custom.value=v
    buttons.forEach(([el,hex])=>pressed(el,hex===v))
  })
  return div('color-row',span('line-label',label),swatches)
}
export {download} from './download.js'
export function readFile(accept){
  return new Promise(resolve=>{
    const input=attr(h('input'),{type:'file',accept})
    input.onchange=()=>resolve(input.files[0]||null)
    input.oncancel=()=>resolve(null)
    input.click()
  })
}
export function component(ctx,c,record,options={}){
  const id=c.id,initial=c.default??0
  const read=()=>record(ctx.s)?.[id]??initial
  const apply=(value,phase)=>ctx.edit(s=>{
    record(s)[id]=value
    options.onSet?.(s,value)
    if(options.range)ctx.rebounds=true
  },phase)
  return slider(ctx,c,read,apply,{saved:s=>record(s)?.[id]??initial,
    restore:base=>ctx.edit(s=>{
      const source=record(base)
      if(source&&Object.hasOwn(source,id)){
        record(s)[id]=source[id]
      }else delete record(s)?.[id]
      if(options.range)ctx.rebounds=true
    }),...options})
}
