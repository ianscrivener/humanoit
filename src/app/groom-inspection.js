import {groomVisibility} from '../portrait/fiber-visibility.js'
import {attr,button,div,info,pressed,section,span,toggle} from './ui.js'

const layers={
  tint:'Brow fill',brow:'Eyebrows',lash:'Eyelashes',beard:'Beard',mustache:'Mustache',
  fuzz:'Peach fuzz',follicles:'Follicles',stubble:'Five o’clock shadow',shadow:'Fiber shadows'
}
const names=Object.keys(layers)
const visibleExcept=hidden=>Object.fromEntries(names.map(id=>[id,!hidden.has(id)]))

// Runs only on the primary stage. Keep the authored density and the
// mustache link intact, including during playback and brush drags.
export function startGroomInspection(ctx){
  const {origin,stage}=ctx
  let hidden=new Set(),suspended=false
  const here=()=>ctx.stage===stage&&ctx.origin===origin&&ctx.tab==='Hair'&&
    ctx.sub==='Brows & lashes'&&ctx.s.look.faceFidelity===true
  function preview(model,look){
    if(!hidden.size||suspended||!here())return
    const visible=visibleExcept(hidden)
    const noGrowth=!visible.brow&&!visible.beard&&!visible.mustache&&!visible.fuzz
    visible.folliclesOnly=visible.follicles&&noGrowth
    visible.stubbleOnly=visible.stubble&&noGrowth
    visible.shadowOnly=visible.shadow&&noGrowth
    return {...look,[groomVisibility]:visible,browFill:visible.tint?look.browFill:0,
      fiberDebug:visible.shadowOnly||visible.stubbleOnly||visible.folliclesOnly?'off':look.fiberDebug}
  }
  stage.onUpdate.add(preview)
  function draw(){
    if(ctx.stage===stage&&stage.model)stage.update(stage.model,ctx.s.look)
  }
  function show(next){
    hidden=next
    draw()
  }
  function suspend(){
    if(suspended||!hidden.size||!here())return
    suspended=true
    try{draw()}catch(e){suspended=false;throw e}
    return ()=>{
      suspended=false
      if(here())draw()
    }
  }
  return {here,suspend,get hidden(){return hidden},
    toggle(id){
      const next=new Set(hidden)
      if(next.has(id))next.delete(id)
      else next.add(id)
      show(next)
    },
    solo:id=>show(new Set(names.filter(key=>key!==id))),
    restore:()=>show(new Set()),
    dispose(){
      stage.onUpdate.delete(preview)
      if(stage.look?.[groomVisibility])draw()
    }
  }
}

export function groomInspectionPanel(ctx){
  const view=ctx.groomInspection??=startGroomInspection(ctx)
  const previous=ctx.clearHairPanel
  ctx.clearHairPanel=()=>{
    previous?.()
    if(!view.here()){
      ctx.groomInspection=null
      view.dispose()
    }
  }
  const status=span('target')
  function paint(){
    const hidden=view.hidden
    status.textContent=hidden.size?(names.length-hidden.size)+' of '+names.length:''
    reset.disabled=!hidden.size
    for(const {id,show,solo} of rows){
      const visible=!hidden.has(id)
      show.firstChild.checked=visible
      pressed(solo,visible&&hidden.size===names.length-1)
    }
  }
  const reset=button('Restore',()=>{view.restore();paint()},'RotateCcw','link','Show all facial hair layers')
  const rows=Object.entries(layers).map(([id,name])=>{
    const show=toggle(name,!view.hidden.has(id),()=>{view.toggle(id);paint()})
    const solo=attr(button('Solo',()=>{
      if(!view.hidden.has(id)&&view.hidden.size===names.length-1)view.restore()
      else view.solo(id)
      paint()
    },'','mode secondary small'),{'aria-label':'Solo '+name})
    return {id,show,solo}
  })
  paint()
  return section(ctx,'Inspect layers',[
    div('split',button('Hide all',()=>{view.solo(null);paint()},'EyeOff','link'),reset),
    ...rows.map(({show,solo})=>div('split',show,solo)),
    info('This preview resets when you leave Brows & lashes. Exports use the settings under Hair output.')
  ],false,status)
}
