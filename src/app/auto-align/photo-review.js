import {attr,button,choose,div,h,info,pressed,toggle} from '../ui.js'
import {selectedHair} from './lower-hair-fit.js'
import './photo-review.css'

function panel(title){
  const image=attr(h('canvas'),{'aria-label':title})
  function draw({data,width,height,x=0,y=0,reverse},rect){
    image.style.transform=reverse?'scaleX(-1)':''
    image.width=rect.width
    image.height=rect.height
    image.getContext('2d').putImageData(new ImageData(data,width,height),x-rect.x,y-rect.y)
  }
  return {element:div('photo-fit-panel',h('b','',title),image),draw}
}

export async function reviewHair(ctx,base,sampler,{layers,views,photo,attached=[]}){
  const selected=new Set(Object.keys(layers))
  const profiles=layers.brow?.profiles??[]
  const front={angle:'Front',photo,rect:views.Face}
  const cameras=new Map(profiles.map(p=>[p.angle+' view',p]))
  const before=new Map(),after=new Map()
  const source=panel('Reference'),current=panel('Current'),next=panel('Proposed')
  const {dialog,main,close}=ctx.modal('Fit facial hair',{cls:'photo-fit-window'})
  let revision=0,candidate,result,region='Face',detail=true
  const apply=button('Apply fit',()=>{result=candidate;close()},'Check','primary')
  const status=attr(info(''),{'aria-live':'polite'})
  const locks=layers.brow?.info.locks
  const ignored=attached.filter(a=>!locks?.views.includes(a))
  const summary=info('')
  if(locks){
    summary.textContent=locks.roots+' inferred root directions in '+locks.groups+' locks · '+locks.views.join(' + ')+
      (locks.overlap?' · '+locks.overlap+' supported by two views':'')+
      ' · '+Math.round(100*locks.confidence)+'% mean direction weight'
  }
  if(ignored.length)summary.textContent+=' '+ignored.join(' and ')+' unused. Check alignment and visible hair.'
  summary.hidden=!summary.textContent
  async function preview(){
    const id=++revision
    apply.disabled=true
    status.textContent='Updating preview…'
    const camera=cameras.get(region)??front,rect=views[region]??camera.rect
    const {angle}=camera
    const active=detail?layers:{...layers,brow:layers.brow.coarse}
    const state=selectedHair(base,active,selected)
    try{
      if(!before.has(angle))before.set(angle,await sampler.render(base,camera))
      if(id!==revision||!dialog.open)return
      if(!after.has(angle))after.set(angle,selected.size?sampler.render(state,camera):before.get(angle))
      const image=await after.get(angle)
      if(id!==revision||!dialog.open)return
      source.draw(camera.photo,rect)
      current.draw(before.get(angle),rect)
      next.draw(image,rect)
      candidate=state
      apply.disabled=!selected.size||selected.size===1&&selected.has('brow')&&!active.brow.info.changed
      status.textContent=apply.disabled?'Select a change to apply.':
        'Apply the selected regions together. Refine local gaps and direction with the grooming brush.'
    }catch(error){
      if(id===revision){after.delete(angle);status.textContent='Preview failed. '+error.message}
    }
  }
  const choices=div('photo-fit-layers')
  let lockChoice
  for(const [region,label] of [['brow','Brows'],['mustache','Mustache'],['beard','Beard']]){
    if(!layers[region]){
      choices.append(info(label+' unchanged'))
      continue
    }
    const {info:details}=layers[region]
    const confidence=details.photo?.lighting??details.lighting
    const warning=details.obscured?' · '+details.obscured+' obscured':confidence<.72?' · uneven light':''
    const fill=region==='brow'&&base.look.browFill&&!layers.brow.state.look.browFill?' · fill off':''
    choices.append(toggle(label+fill+warning,true,on=>{
      if(on)selected.add(region)
      else selected.delete(region)
      if(region==='brow'&&lockChoice)lockChoice.querySelector('input').disabled=!on
      after.clear()
      preview()
    }))
    if(region==='brow'&&locks){
      lockChoice=toggle('Transfer brow locks',true,on=>{
        detail=on
        after.clear()
        preview()
      })
      choices.append(lockChoice)
    }
  }
  const zoom=choose('Compare region',[...Object.keys(views),...cameras.keys()],'Face',key=>{
    region=key
    for(const button of zoom.children)pressed(button,button.dataset.id===key)
    preview()
  },'photo-fit-zoom')
  main.append(zoom,div('photo-fit-grid',source.element,current.element,next.element),choices,summary,status,
    div('modal-bottom',button('Cancel',close,null,'secondary'),apply))
  preview()
  await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}))
  return result
}
