import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,OrthographicCamera,Vector3} from 'three'
import {attachGroomBrush} from '../../src/app/groom-brush.js'

import {groomSites} from '../../src/portrait/groom-regions.js'

function setup(options={}){
  const view=new EventTarget(),doc=new EventTarget(),canvas=new EventTarget()
  const ink={beginPath(){},moveTo(){},lineTo(){},stroke(){}}
  const overlays=new Set()
  doc.body={append(...items){for(const el of items)overlays.add(el)}}
  doc.defaultView=view
  doc.createElement=()=>({style:{},getContext:()=>ink,remove(){overlays.delete(this)}})
  doc.querySelector=()=>null
  canvas.ownerDocument=doc
  canvas.style={cursor:'default'}
  canvas.hasPointerCapture=()=>false
  canvas.getBoundingClientRect=()=>({left:0,top:0,width:100,height:100})
  const camera=new OrthographicCamera(-.05,.05,.05,-.05)
  const model={head:{scale:1}},position=new Vector3(),normal=new Vector3(0,0,1)
  const picker={query(m,ray,p,template){
    assert.equal(m,model);assert.equal(p,position);assert.equal(template,true)
    return {normal,template:[ray.origin.x,ray.origin.y,0]}
  }}
  const top=new EventTarget()
  top.closest=()=>null
  top.hasPointerCapture=()=>false
  top.getBoundingClientRect=()=>({left:100,top:0,width:100,height:100})
  const cell={top,camera:new OrthographicCamera(-.01,.01,.01,-.01)}
  const references={facePair:a=>a==='Left'?cell:null}
  doc.elementFromPoint=x=>x<0?null:x>=100?top:canvas
  const face=new Group(),brow=new Group()
  face.add(brow)
  groomSites(brow,'brows',Array.from({length:31},(_,i)=>[.001*i,0,0]))
  const history=[],messages=[]
  const ctx={
    stage:{camera,model,renderer:{domElement:canvas},figure:{group:{position},portrait:{face}},orbit:{enabled:true}},
    model,body:{head:{picker}},s:{look:{faceFidelity:true}},
    dom:{references,finder:{}},motion:{},view:{stop(){}},
    notify:message=>messages.push(message),error:e=>{throw e},
    edit(write){history.push(structuredClone(ctx.s));write(ctx.s)}
  }
  const dispose=attachGroomBrush(ctx,{tool:'comb',region:'brows',radius:2,strength:100,mirror:true,...options},()=>messages.push('exit'))
  const emit=(type,x=60,extra={})=>(type==='keydown'?view:x>=100?top:canvas).dispatchEvent(
    Object.assign(new Event(type,{cancelable:true}),{button:0,pointerId:1,clientX:x,clientY:50,...extra}))
  return {ctx,emit,history,messages,overlays,dispose,canvas,normal}
}

test('one mirrored viewport gesture creates one native history edit on release',()=>{
  const {ctx,emit,history,messages,overlays,dispose,canvas}=setup()
  assert.equal(emit('pointerdown'),false)
  assert.equal(ctx.stage.orbit.enabled,false)
  emit('pointermove',71)
  assert.equal(history.length,0)
  emit('pointerup',75)
  assert.equal(history.length,1)
  assert.equal(history[0].look.faceGroom,undefined)
  assert.equal(ctx.stage.orbit.enabled,true)
  const [left,right]=ctx.s.look.faceGroom
  assert.equal(left.points.at(-1)[0],.025)
  assert.equal(right.points.at(-1)[0],-.025)
  assert.equal(emit('keydown',0,{key:'Escape'}),false)
  assert.deepEqual(messages,['Eyebrows · Comb applied','exit'])
  dispose()
  assert.equal(overlays.size,0)
  assert.equal(canvas.style.cursor,'default')
  assert.equal(emit('pointerdown'),true)
})

test('cancellation, capture loss and navigation leave no stroke and restore viewport input',()=>{
  for(const type of ['keydown','lostpointercapture','pointercancel','dispose']){
    const {ctx,emit,history,dispose}=setup()
    emit('pointerdown');emit('pointermove',70)
    assert.equal(emit('keydown',0,{key:'z',metaKey:true}),false)
    if(type==='dispose')dispose()
    else emit(type,0,{key:'Escape'})
    emit('pointerup',74)
    assert.equal(ctx.stage.orbit.enabled,true)
    assert.equal(history.length,0)
    dispose()
  }
})

test('Alt-drag, back faces, an inactive studio canvas and other pointers cannot paint',()=>{
  const {ctx,emit,history,dispose,normal}=setup()
  assert.equal(emit('pointerdown',60,{altKey:true}),true)
  emit('pointerup',70)
  normal.negate()
  emit('pointerdown');emit('pointerup',70)
  normal.negate()
  ctx.dom.references.active=true
  emit('pointerdown');emit('pointerup',70)
  ctx.dom.references.active=false
  emit('pointerdown');emit('pointerup',75,{pointerId:2})
  assert.equal(history.length,0)
  dispose()
})

test('Shift tracing uses the reference camera and leaves panning and photo alignment alone',()=>{
  const {ctx,emit,history,dispose}=setup()
  const ref=ctx.dom.references
  ref.active=true
  assert.equal(emit('pointerdown',160),true)
  emit('pointerup',170)
  ref.placing=true
  assert.equal(emit('pointerdown',160,{shiftKey:true}),true)
  emit('pointerup',170)
  assert.equal(history.length,0)
  ref.placing=false
  assert.equal(emit('pointerdown',160,{shiftKey:true}),false)
  emit('pointerup',175)
  assert.equal(history.length,1)
  assert.deepEqual(ctx.s.look.faceGroom[0].points.map(p=>p[0]),[.002,.0035,.005])
  dispose()
})

test('Auto paints across coarse layers with one history edit and leaves overlapping fuzz alone',()=>{
  const {ctx,emit,history,overlays,dispose}=setup({region:'auto',tool:'erase',radius:6,softness:70,mirror:false})
  const face=new Group()
  ctx.stage.figure.portrait={face}
  for(const [region,x] of [['beard',.01],['mustache',.02],['fuzz',.011]]){
    const mesh=new Group()
    face.add(mesh)
    groomSites(mesh,region,[[x,0,0]])
  }
  const label=[...overlays].find(el=>el.className.includes('face-groom-label'))
  emit('pointerdown',60)
  assert.equal(label.textContent,'Beard · Preview')
  emit('pointermove',70)
  assert.equal(label.textContent,'Beard + Mustache · Preview')
  emit('pointerup',71)
  assert.equal(history.length,1)
  assert.deepEqual(ctx.s.look.faceGroom.map(stroke=>stroke.region),['beard','mustache'])
  assert.equal(ctx.s.look.faceGroom[1].softness,.7)
  dispose()
})

test('wrong explicit region gives guidance without painting, then Auto can restore an invisible patch',()=>{
  for(const region of ['brows','auto']){
    const {ctx,emit,history,messages,overlays,dispose}=setup({region,tool:'restore',mirror:false})
    const face=new Group(),mesh=new Group()
    face.add(mesh);mesh.visible=false
    groomSites(mesh,'beard',[[.01,0,0]])
    ctx.stage.figure.portrait={face}
    emit('pointerdown',60)
    if(region==='brows'){
      assert.match(messages[0],/Switch to Beard or Auto/)
      assert.ok([...overlays].filter(el=>el.className==='groom-cursor').every(el=>el.hidden))
    }
    emit('pointerup',60)
    if(region==='brows')assert.equal(history.length,0)
    else assert.equal(ctx.s.look.faceGroom[0].region,'beard')
    dispose()
  }
})

test('mirrored clump and dye strokes survive a portable project round trip',async()=>{
  const {project}=await import('../../src/app/models.js')
  const {bundle,readProject}=await import('../../src/app/storage.js')
  const s=project('neutral')
  s.look.faceFidelity=true
  const tools=[{tool:'clump',clump:75},{tool:'dye',dyeColor:'#4c3f22',tipColor:'#dfa976'}]
  for(const brush of tools){
    const {ctx,emit,dispose}=setup({...brush,softness:55})
    ctx.s=s
    emit('pointerdown')
    emit('pointermove',68)
    emit('pointerup',70)
    dispose()
  }
  assert.equal(s.look.faceGroom.length,4)
  assert.equal(s.look.faceGroom[1].value,.75)
  assert.equal(s.look.faceGroom[2].dyeColor,'#4c3f22')
  assert.equal(s.look.faceGroom[3].tipColor,'#dfa976')
  const decoded=await readProject(await bundle(s))
  assert.deepEqual(decoded.look.faceGroom,s.look.faceGroom)
})

test('an incompatible recipe blocks painting and cancels an in-progress drag',()=>{
  const {ctx,emit,history,messages,dispose}=setup()
  emit('pointerdown')
  assert.equal(ctx.stage.orbit.enabled,false)
  ctx.s.look.fiberRecipe={version:999,topology:'unknown'}
  emit('pointerup',75)
  assert.equal(ctx.stage.orbit.enabled,true)
  emit('pointerdown')
  assert.match(messages.at(-1),/Rebind groom/)
  assert.equal(history.length,0)
  dispose()
})
