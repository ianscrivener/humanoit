import {h,div,span,attr,clamp,button,component} from './ui.js'
import {writeGaze,gazeKey} from '../posing/gaze-target.js'
import {allExpressionPresets} from '../head/catalog.js'
import './gaze.css'

// The rig labels horizontal motion from the subject's point of view.
export function setGaze(head,x,y){
  writeGaze(head,{x,y})
}

// A manual direction slider takes over only its own axis. Its reset also
// restores that axis' per-eye values from the saved project.
export function expressionControl(ctx,c,options={}){
  if(ctx.s.look.faceFidelity===true&&(c.id==='lookX'||c.id==='lookY')){
    const id=c.id
    const apply=(s,source)=>{
      ctx.gazeGoal=null
      const raw=s.head.rawExpression??={}
      for(const key of Object.keys(raw))if(gazeKey(key,id))delete raw[key]
      for(const [key,value] of Object.entries(source?.rawExpression??{}))if(gazeKey(key,id))raw[key]=value
    }
    options={...options,onSet:s=>apply(s),
      saved:s=>[s.head.expression?.[id]??0,...['L','R'].flatMap(side=>
        (id==='lookX'?['Left','Right']:['Down','Up']).map(name=>{
          const k='eyeLook'+name+side
          return s.head.rawExpression?.[k]??s.head.rawExpression?.['CTRL_expressions.'+k]
        }))],
      restore:base=>ctx.edit(s=>{
        if(base.head.expression?.[id]==null)delete s.head.expression[id]
        else s.head.expression[id]=base.head.expression[id]
        apply(s,base.head)
      })}
  }
  return component(ctx,c,s=>s.head.expression,options)
}

export function gazePad(read,change){
  const dot=span('gaze-dot')
  const pad=attr(div('gaze-target',dot),{tabindex:0,role:'group','aria-label':'Gaze target. Drag or use arrow keys. Home centers the gaze.'})
  const label=span('gaze-value')
  const reset=button('Center gaze',()=>apply(0,0,'commit'),'RotateCcw')
  const root=div('gaze-control',div('gaze-caption',h('strong','','Gaze'),label,reset),pad)
  let x,y
  function refresh(){
    const e=read()
    const values=typeof e==='string'?allExpressionPresets[e]?.values:e
    x=values?.lookX||0;y=values?.lookY||0
    dot.style.left=(50-46*x)+'%'
    dot.style.top=(50-40*y)+'%'
    label.textContent=Math.round(-100*x)+' / '+Math.round(100*y)
  }
  const norm=t=>Math.round(100*clamp(t,-1,1))/100
  function apply(u,v,phase){
    change(norm(u),norm(v),phase)
    refresh()
  }
  function point(e){
    const box=pad.getBoundingClientRect()
    apply((.5-(e.clientX-box.left)/box.width)/.46,(.5-(e.clientY-box.top)/box.height)/.4,'drag')
  }
  pad.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return
    pad.setPointerCapture(e.pointerId)
    point(e)
  }
  pad.onpointermove=e=>{if(pad.hasPointerCapture(e.pointerId))point(e)}
  pad.onlostpointercapture=()=>apply(x,y,'end')
  pad.onkeydown=e=>{
    const step=e.shiftKey ? .2 : .04
    const delta={ArrowLeft:[step,0],ArrowRight:[-step,0],ArrowUp:[0,step],ArrowDown:[0,-step],Home:[-x,-y]}[e.key]
    if(!delta)return
    e.preventDefault()
    apply(x+delta[0],y+delta[1],'commit')
  }
  refresh()
  return {root,refresh}
}
