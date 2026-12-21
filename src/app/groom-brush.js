import {Raycaster} from 'three'
import {groomMismatch} from '../portrait/fiber-recipe.js'
import {validateFaceGroom} from '../portrait/face-groom.js'
import {groomRegions} from '../portrait/groom-regions.js'
import {fidelitySettings} from '../portrait/fidelity-settings.js'
import {appendGroomPoint,groomSteps,pickGroomPoint,regionPaths,groomRootCount} from './groom-path.js'
import {faceAngles} from './reference-data.js'
import {button,colorPicker,div,info,pressed,row,select,slider,titleRow,toggle,tool} from './ui.js'

const regions={auto:'Auto',brows:'Eyebrows',beard:'Beard',mustache:'Mustache',fuzz:'Peach fuzz'}
const tools={
  comb:'Comb',clump:'Clump',part:'Part',guide:'Single hair',density:'Paint density',erase:'Erase',restore:'Restore',
  length:'Length',diameter:'Diameter',elevation:'Lift',gray:'White hairs',dye:'Local dye'
}
const hints={
  comb:'Drag in the direction of growth. Reverse flips the stroke.',
  clump:'Trace the center of a lock in the direction of growth. A dab gathers hairs toward a point. Set clumping to zero to loosen a lock.',
  dye:'Paint the roots you want to color. Choose a second color to blend toward the tips.',
  part:'Trace the part to open a narrow gap and sweep hairs away from it.',
  guide:'Draw a hair from root to tip. The closest follicle follows the curve and length of your stroke.',
  density:'Paint within the selected hairline. 100% restores the base density. Higher values fill sparse spots.',
  erase:'Paint out roots. At full strength the inner circle clears all roots. The outer ring feathers the edge.',
  restore:'Bring back the original density and photo fit here. Length, direction and color edits stay in place.',
  length:'Paint a fraction of the current length. At zero the follicle remains shaved.',
  diameter:'Paint a fraction of the current diameter without moving roots.',
  elevation:'Paint a change to the angle above the skin. Negative values flatten hairs.',
  gray:'Paint a change in the share of white hairs. Negative values bring back color.'
}
const targets={
  clump:['Clumping',0,100],density:['Target density',0,200],length:['Target length',0,200],diameter:['Target diameter',10,200],
  elevation:['Lift adjustment',-60,60,'°'],gray:['White hair adjustment',-100,100]
}

function brushTint(brush){
  if(brush.tool==='dye')return brush.dyeColor
  if(brush.tool==='erase')return '#ff6c4a'
  if(brush.tool==='restore')return '#46daa9'
  return '#7e9fff'
}

export function attachGroomBrush(ctx,brush,exit){
  const {stage}=ctx,canvas=stage.renderer.domElement,ray=new Raycaster()
  const doc=canvas.ownerDocument,view=doc.defaultView
  const ring=doc.createElement('div'),trace=doc.createElement('canvas')
  ring.className='groom-cursor';trace.className='groom-blade'
  // Composite the preview as one layer. Overlapping dabs must never
  // obscure the skin, regardless of pointer frequency.
  trace.style.opacity='.38'
  ring.hidden=trace.hidden=true
  doc.body.append(ring,trace)
  const core=doc.createElement('div')
  core.className='groom-cursor'
  core.style.background='transparent'
  core.style.borderStyle='dashed'
  core.hidden=true
  doc.body.append(core)
  const label=doc.createElement('div')
  label.className='groom-blade face-groom-label'
  Object.assign(label.style,{background:'#231c19ed',color:'#fff',borderRadius:'5px',
    fontSize:'12px',padding:'4px 7px',boxShadow:'0 1px 4px #0005',whiteSpace:'nowrap'})
  label.hidden=true
  doc.body.append(label)
  const cursor=canvas.style.cursor
  canvas.style.cursor='crosshair'
  const events=new AbortController(),opts={signal:events.signal,capture:true}
  const references=ctx.dom.references
  const cells=faceAngles.map(angle=>references.facePair?.(angle)).filter(Boolean)
  let drag,warning
  function release(){
    ring.hidden=core.hidden=label.hidden=trace.hidden=true
    if(!drag)return
    const {pointer,orbit,element}=drag
    drag=null
    stage.orbit.enabled=orbit
    if(element.hasPointerCapture(pointer))element.releasePointerCapture(pointer)
  }
  function usable(element){
    const ready=element===canvas?!references.active:references.active&&!references.placing
    return ready&&!groomMismatch(ctx.s.look,ctx.body)&&!ctx.loading&&!ctx.pending&&!ctx.fullImage&&!ctx.comparing&&
      !ctx.dom.finder.active&&!ctx.motion.active&&ctx.s.look.faceFidelity
  }
  function pick(e,intermediate=false){
    const hit=sample(e,intermediate)
    if(!intermediate&&!hit){
      ring.hidden=core.hidden=true
      label.hidden=!warning
    }
    return hit
  }
  function sample(e,intermediate){
    const {clientX:x,clientY:y}=e
    warning=null
    const element=drag?.element??e.currentTarget
    if(!usable(element)||e.altKey||!ctx.body.head.picker)return
    if(!drag&&element!==canvas&&(!e.shiftKey||e.target.closest('button')))return
    if(!drag&&e.buttons&&e.type!=='pointerdown')return
    if(drag&&doc.elementFromPoint(x,y)!==element)return
    // Calibrated reference cells include their own lens, offset and zoom.
    // Trace only on the model/overlay, never on a separate photo pane.
    const camera=element===canvas?stage.camera:cells.find(p=>p.top===element).camera
    if(!camera)return
    const rect=element.getBoundingClientRect()
    const hit=pickGroomPoint(ctx,ray,camera,(x-rect.left)/rect.width,(y-rect.top)/rect.height)
    if(!hit)return
    const depth=camera.isOrthographicCamera?1:-hit.world.applyMatrix4(camera.matrixWorldInverse).z
    const scale=ctx.model.head?.scale??1
    const radius=Math.max(2,brush.radius*.001*scale*camera.projectionMatrix.elements[5]*rect.height/(2*depth))
    const face=stage.figure.portrait?.face
    const previous=drag?.last?.point
    const connected=previous&&Math.hypot(...previous.map((v,i)=>v-hit.point[i]))<=.02
    const layers=groomRegions(face,hit.point,brush.radius,brush.region,connected?previous:undefined)
    let target=brush.region==='auto'?layers[0]:brush.region
    if(drag&&brush.tool==='guide')target=drag.target
    else if(!layers.includes(target)){
      warning=layers.length?'Switch to '+regions[layers[0]]+' or Auto':'No roots here · increase radius'
    }
    if(drag&&!warning){
      if(brush.region==='auto'&&brush.tool!=='guide')for(const key of layers)drag.layers.add(key)
      else drag.layers.add(target)
      if(drag.layers.size>1)drag.layers.delete('fuzz')
    }
    // Sample the whole gesture, but only update the overlay at its tip.
    // Toggling hidden before elementFromPoint forces a layout per sample.
    const point={point:hit.point,radius,target,x:x-rect.left,y:y-rect.top}
    if(intermediate)return warning?undefined:point
    const text=warning||(drag?[...drag.layers].map(k=>regions[k]).join(' + ')+' · Preview':regions[target])
    if(label.textContent!==text)label.textContent=text
    if(label.hidden)label.hidden=false
    label.style.color=warning?'#ffc49c':'white'
    label.style.left=Math.min(x+12,rect.left+rect.width-170)+'px'
    label.style.top=(y-radius>rect.top+35?y-radius-32:y+radius+10)+'px'
    if(warning)return
    Object.assign(ring.style,{left:x+'px',top:y+'px',width:2*radius+'px',height:2*radius+'px'})
    const softness=brush.tool==='guide'?0:(brush.softness??65)/100
    const diameter=2*radius*(1-softness)
    const tint=brushTint(brush)+Math.round(255*(.08+.2*brush.strength/100)).toString(16)
    ring.style.background=softness?'radial-gradient(closest-side, '+tint+' '+100*(1-softness)+'%, transparent)':tint
    if(softness){
      const size=Math.max(2,diameter)+'px'
      Object.assign(core.style,{left:x+'px',top:y+'px',width:size,height:size})
      if(core.hidden)core.hidden=false
    }
    if(ring.hidden)ring.hidden=false
    return point
  }

  // Preview the precise gesture without rebuilding the whole portrait on
  // every pointer event. Release creates one undo entry including its mirror.
  function append(hit,final=false){
    const {last,ink,paths}=drag
    if(!appendGroomPoint(drag,hit,brush.radius,final))return
    const {x,y,radius}=hit
    const split=paths.at(-1).length===1
    ink.beginPath()
    if(!split)ink.moveTo(last.x,last.y)
    else ink.moveTo(x,y)
    ink.lineTo(x+.01,y)
    ink.lineCap='round'
    ink.strokeStyle=brushTint(brush)+'88'
    ink.lineWidth=2*radius
    ink.stroke()
    ink.strokeStyle='#ffffffe6'
    ink.lineWidth=1.5
    ink.stroke()
  }
  function start(e){
    if(e.button!==0||e.altKey||e.isPrimary===false||drag||ctx.dom.finder.active)return
    const element=e.currentTarget
    if(element!==canvas&&(!e.shiftKey||references.placing||e.target.closest('button')))return
    if(doc.activeElement?.matches('input[type=number]'))doc.activeElement.blur()
    if(events.signal.aborted)return
    if(groomMismatch(ctx.s.look,ctx.body))return ctx.notify('Rebind groom under Hair → Brows & lashes before painting.')
    if(!usable(element))return ctx.notify('Stop playback and close comparison to groom the face.')
    e.stopImmediatePropagation();e.preventDefault()
    try{
      if(!ctx.body.head.picker)return ctx.notify('The face brush is still loading.')
      ctx.view.stop()
      const hit=pick(e)
      if(!hit)return ctx.notify(warning||'Start the stroke on exposed facial skin.')
      const rect=element.getBoundingClientRect()
      trace.width=rect.width;trace.height=rect.height
      Object.assign(trace.style,{left:rect.left+'px',top:rect.top+'px'})
      trace.hidden=false
      label.textContent=regions[hit.target]+' · Preview'
      drag={element,target:hit.target,layers:new Set([hit.target]),pointer:e.pointerId,orbit:stage.orbit.enabled,state:ctx.s,paths:[],ink:trace.getContext('2d')}
      stage.orbit.enabled=false
      if(e.isTrusted)element.setPointerCapture(e.pointerId)
      append(hit)
    }catch(error){release();ctx.error(error)}
  }
  function move(e){
    try{
      if(!drag){pick(e);return}
      if(e.pointerId!==drag.pointer)return
      e.stopImmediatePropagation()
      if(!usable(drag.element)||e.altKey||ctx.s!==drag.state)return release()
      const end=e.type==='pointerup'
      // Sample fast drags between pointer events so a long stroke hugs
      // a curved jaw, splitting the path when it leaves the face.
      if(drag.last){
        const rect=drag.element.getBoundingClientRect()
        const x=drag.last.x+rect.left,y=drag.last.y+rect.top
        const dx=e.clientX-x,dy=e.clientY-y
        const steps=groomSteps(dx,dy)
        for(let i=1;i<steps;i++)append(pick({clientX:x+dx*i/steps,clientY:y+dy*i/steps},true))
      }
      append(pick(e),end)
      if(!end)return
      const strokes=regionPaths(ctx,drag.paths,brush)
      release()
      if(!strokes.length)return ctx.notify('Drag to set a direction.')
      const next=[...ctx.s.look.faceGroom??[],...strokes]
      validateFaceGroom(next)
      const layers=[...new Set(strokes.map(s=>s.region))]
      const names=layers.map(k=>regions[k]).join(' + ')
      const count=groomRootCount(ctx,layers)
      ctx.edit(s=>{s.look.faceGroom=next;s.look.shade='studio'})
      const delta=groomRootCount(ctx,layers)-count
      if(brush.tool==='erase'||brush.tool==='restore'){
        const effect=delta?Math.abs(delta)+' root'+(Math.abs(delta)===1?'':'s')+(delta<0?' removed':' restored'):'No root count change'
        ctx.notify(names+' · '+effect)
      }else ctx.notify(names+' · '+tools[brush.tool]+' applied')
    }catch(error){release();ctx.notify(error.message,true)}
  }
  view.addEventListener('pointerdown',e=>{if(drag&&drag.pointer!==e.pointerId)release()},opts)
  for(const element of [canvas,...cells.map(p=>p.top)]){
    element.addEventListener('pointerdown',start,opts)
    element.addEventListener('wheel',e=>{if(drag){e.stopImmediatePropagation();e.preventDefault()}},opts)
    element.addEventListener('pointermove',move,opts)
    element.addEventListener('pointerup',e=>{if(drag)move(e)},opts)
    element.addEventListener('pointerleave',()=>{ring.hidden=core.hidden=label.hidden=true},opts)
    for(const type of ['pointercancel','lostpointercapture'])element.addEventListener(type,e=>{
      if(drag?.pointer===e.pointerId)release()
    },opts)
  }
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)release()},opts)
  view.addEventListener('keydown',e=>{
    if(!drag&&e.target.matches?.('textarea,input,select,[contenteditable]'))return
    if(drag){
      e.stopImmediatePropagation()
      e.preventDefault()
      if(e.key==='Escape'||e.key==='Alt')release()
      return
    }
    if(e.key==='Escape'&&!ctx.dom.finder.active&&!ctx.dom.references.active&&!doc.querySelector('dialog[open]')){
      e.stopImmediatePropagation();e.preventDefault()
      exit()
    }else if(e.key==='Alt')release()
  },opts)
  for(const type of ['blur','resize'])view.addEventListener(type,release,{signal:events.signal})
  return ()=>{events.abort();release();ring.remove();core.remove();label.remove();trace.remove();canvas.style.cursor=cursor}
}

export function groomBrushPanel(ctx){
  const brush=ctx.faceBrush??={region:'auto',tool:'comb',radius:4,strength:100,softness:65,
    clump:85,dyeColor:'#77432e',tipColor:'#cb875d',density:160,length:60,diameter:140,elevation:15,gray:80,mirror:false,reverse:false}
  const active=!!ctx.origin&&brush.origin===ctx.origin
  if(!active)brush.origin=null
  function arm(on){
    brush.origin=on?ctx.origin:null
    if(on){
      if(ctx.dom.finder.active)ctx.dom.finder.change()
      ctx.eyes.set('off')
      ctx.body.head.enablePicking().catch(ctx.error)
    }
    ctx.panel(true)
  }
  const open=pressed(button(active?'Finish grooming':'Groom on face',()=>arm(!active),active?'Check':'Brush','secondary fill'),active)
  const panel=div('pad stack',open)
  if(!active)return panel
  const clearView=attachGroomBrush(ctx,brush,()=>arm(false))
  ctx.clearHairPanel=()=>{
    clearView()
    if(ctx.tab!=='Hair'||ctx.sub!=='Brows & lashes'||!ctx.s.look.faceFidelity||ctx.origin!==brush.origin)brush.origin=null
  }
  const change=key=>value=>{brush[key]=value;ctx.panel(true)}
  const field=(key,label,min,max,unit='%',step=1)=>slider(ctx,{label,min,max,unit,step},()=>brush[key],v=>{brush[key]=v})
  const region=brush.region
  const clear=button('Clear region',()=>ctx.edit(s=>{
    s.look.faceGroom=s.look.faceGroom.filter(stroke=>stroke.region!==region)
    if(!s.look.faceGroom.length)delete s.look.faceGroom
  }),'RotateCcw','link')
  clear.hidden=region==='auto'
  const undo=tool('Undo2','Undo',()=>ctx.travel(-1)),redo=tool('Redo2','Redo',()=>ctx.travel(1))
  const count=info(''),visibility=info('')
  const focus=tool('Focus','Frame '+regions[region].toLowerCase(),
    ()=>ctx.focus(region==='brows'?'eyes':region==='mustache'?'mouth':'head'))

  ctx.watch(()=>{
    const n=ctx.s.look.faceGroom?.filter(s=>region==='auto'||s.region===region).length??0
    count.textContent=n+' stroke'+(n===1?'':'s')+' · Alt + drag to rotate · Esc to cancel'
    clear.disabled=!n;undo.disabled=!ctx.undo.length;redo.disabled=!ctx.redo.length
    if(region==='auto'){
      visibility.textContent='Auto follows the hair under the brush. Select a region to isolate or clear it.'
      return
    }
    const look=ctx.s.look,settings=fidelitySettings(look)
    const density=region==='brows'?look.browDensity??68:region==='fuzz'?settings.fuzzDensity:
      region==='mustache'&&(look.beardMustacheDensity??-1)>=0?look.beardMustacheDensity:look.beardDensity??0
    const length=settings[(region==='brows'?'brow':region)+'LengthMm']
    visibility.textContent=!density?'Raise the region’s density to see your strokes.':
      !(length<0?settings.beardLengthMm:length)?'Raise the region’s length to see strands above the skin.':''
  })
  panel.append(row('Region',select('Groom region',regions,region,change('region'))),
    row('Brush',select('Groom brush',tools,brush.tool,change('tool'))),
    visibility,info(hints[brush.tool]),field('radius',brush.tool==='guide'?'Root search radius':'Brush radius',.2,25,'mm',.1),
    field('strength','Brush strength',1,100))
  if(brush.tool!=='guide')panel.append(field('softness','Softness',0,100))
  if(targets[brush.tool])panel.append(field(brush.tool,...targets[brush.tool]))
  if(brush.tool==='dye'){
    const swatches=['#231813','#77432e','#cb875d','#e2c7a0','#ede6da','#72869b']
    for(const [key,label] of [['dyeColor','Root dye'],['tipColor','Tip dye']]){
      panel.append(colorPicker(ctx,label,swatches,()=>brush[key],value=>{brush[key]=value;ctx.refresh()}))
    }
    panel.append(button('Match tips to roots',()=>{brush.tipColor=brush.dyeColor;ctx.refresh()},'Copy','link'))
  }
  panel.append(div('split',toggle('Mirror',brush.mirror,v=>{brush.mirror=v}),
    brush.tool==='comb'?toggle('Reverse',brush.reverse,v=>{brush.reverse=v}):null),
    titleRow(regions[region],focus,undo,redo,clear),count,
    info('In Face References, Shift + drag on the model or photo overlay to trace the selected brush.'))
  return panel
}
