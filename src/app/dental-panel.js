import {crownControls,smileControls,enamelControls,plaqueControl,oralControls,dentalPresets,setDentalPreset} from '../head/dental-identity.js'
import {isRigged,lockMessage} from '../rig/schema.js'
import {Color} from 'three'
import {div,h,span,button,tool,toggle,row,slider,section,pressed,attr,choose,titleRow,clamp,fmt,info} from './ui.js'
import {lashTypes,dentalDefaults,oralDefaults,lashDefaults} from '../portrait/head-properties.js'
import {lashPaletteURL} from './lash-palette.js'
import {fidelitySwitch} from './fidelity-panel.js'
import './dental-panel.css'

const label=id=>id==='none'?'None':id==='default'?'Natural':id.replace(/([a-z])([A-Z])/g,'$1 $2')
// Offsets from the center of thumbs/features/teeth.webp at 336 x 257.
const diagram={
  narrow:[-140,-30],recession:[-56,-49,1],canine:[-87,-20,1],length:[24,-20,1],
  upperShift:[2,-80],overbite:[112,-30],wear:[-46,18,1],spacing:[0,31],
  lowerShift:[0,80],overjet:[130,20]
}

function materialFields(ctx,key,defaults){
  const get=()=>ctx.s.look[key]??defaults
  function write(values,phase='commit',panel=false){
    ctx.edit(s=>{s.look[key]={...get(),...values};s.look.shade='studio'},phase,{panel})
  }
  const field=(id,label=id)=>slider(ctx,{id,label,min:0,max:1,step:.001},()=>get()[id]??defaults[id],(v,p)=>write({[id]:Math.fround(v)},p),
    {places:3,continuous:true,aria:(key==='creatorLashes'?'Eyelash ':'Dental ')+label.toLowerCase(),saved:s=>s.look[key]?.[id]??defaults[id]})
  function tint(id,name){
    const input=attr(h('input'),{type:'color','aria-label':name}),value=span('eye-hex')
    const update=phase=>write({[id]:[...new Color(input.value).toArray(),1]},phase)
    input.oninput=()=>update('drag')
    input.onchange=()=>update('end')
    ctx.watch(()=>{
      input.value='#'+new Color(...(get()[id]??defaults[id])).getHexString()
      value.textContent=input.value.toUpperCase()
    })
    return row(name,div('eye-color',h('label','eye-color-input',input),value,
      tool('RotateCcw','Reset '+name.toLowerCase(),()=>write({[id]:structuredClone(ctx.origin.state.look[key]?.[id]??defaults[id])}))),'color-row')
  }
  return {get,field,tint,write}
}

export function lashPanel(ctx){
  const m=materialFields(ctx,'creatorLashes',lashDefaults)
  const select=id=>ctx.edit(s=>{
    s.head.lashes=id
    s.look.creatorLashes??=structuredClone(lashDefaults)
    if(id==='default')s.look.creatorLashes.bEnableGrooms=true
    s.look.shade='studio'
  },'commit',{panel:true})
  const active=ctx.s.head.lashes||'default'
  const list=attr(div('lash-tiles'),{role:'group','aria-label':'Eyelash shape'})
  for(const name of [...lashTypes,'default']){
    const pic=name==='none'?span('mk-off'):name==='default'?span('lash-default','Natural'):
      attr(h('img'),{src:'./thumbs/features/'+name+'.webp',alt:'',draggable:false})
    const b=attr(pressed(h('button','mk-tile',pic),name===active),{'aria-label':label(name),title:label(name),type:'button'})
    b.dataset.lash=name;b.onclick=()=>select(name)
    list.append(b)
  }
  if(isRigged(ctx.s)){list.inert=true;list.title=lockMessage;list.style.opacity='.45'}
  const puck=span('lash-point')
  const pad=attr(div('lash-color',attr(h('img'),{src:lashPaletteURL(),alt:'',draggable:false}),puck),
    {role:'group','aria-label':'Melanin and redness'})
  ctx.watch(()=>{puck.style.left=m.get().Melanin*100+'%';puck.style.top=m.get().Redness*100+'%'})
  const pick=(e,phase)=>{
    const {x,y,width,height}=pad.getBoundingClientRect()
    m.write({Melanin:clamp((e.clientX-x)/width,0,1),Redness:clamp((e.clientY-y)/height,0,1)},phase)
  }
  pad.onpointerdown=e=>{if(e.button===0){pad.setPointerCapture(e.pointerId);pick(e,'drag')}}
  pad.onpointermove=e=>{if(pad.hasPointerCapture(e.pointerId))pick(e,'drag')}
  pad.onpointerup=e=>{if(pad.hasPointerCapture(e.pointerId)){pad.releasePointerCapture(e.pointerId);pick(e,'end')}}
  pad.onpointercancel=()=>m.write({Melanin:m.get().Melanin,Redness:m.get().Redness},'end')
  const enabled=active!=='none',fidelity=ctx.s.look.faceFidelity===true
  const controls=div('pad stack',titleRow('Eyelashes',span('mk-selection',label(active)),tool('Focus','Frame eyelashes',()=>ctx.focus('eyes'))),list)
  if(enabled&&active!=='default'){
    const strands=m.get().bEnableGrooms!==false
    const set=v=>m.write({bEnableGrooms:v},'commit',true)
    controls.append(fidelity?
      row('Lashes',choose('Eyelash representation',[['strands','Strands'],['cards','Cards']],strands?'strands':'cards',v=>set(v==='strands'))):
      toggle('Enable grooms',strands,set))
  }
  if(enabled&&(active==='default'||m.get().bEnableGrooms!==false))controls.append(
    m.field('UpperLength','Upper length'),m.field('LowerLength','Lower length'),
    m.field('FibreWidth','Thickness'),m.field('Curl'),m.field('Fan','Outer sweep'),m.field('Clumping'))
  if(enabled)controls.append(m.tint('DyeColor','Dye color'),div('lash-picker',pad,div('lash-fields',m.field('Melanin'),m.field('Redness'))),m.field('Roughness'))
  if(enabled&&fidelity)controls.append(m.field('Lightness'),m.field('SaltAndPepper','White hairs'))
  return div('makeup-panel creator-eye-panel lash-panel',controls)
}

export function featurePanel(ctx){
  const lashes=ctx.featureTool==='lashes'
  const switcher=choose('Head model',[['teeth','Teeth','Smile'],['lashes','Eyelashes','Eye']],lashes?'lashes':'teeth',id=>{
    if(ctx.featureTool===id)return
    ctx.featureTool=id;ctx.teethVisible=true
    ctx.refreshDental();ctx.panel();ctx.repaint();ctx.focus(ctx.featureCrop())
  })
  const panel=div('param-body creator-eye-panel dental-panel',div('pad stack',switcher))
  if(lashes){panel.append(fidelitySwitch(ctx),lashPanel(ctx));return panel}
  const data=()=>ctx.s.head.teeth
  const controls=ctx.body.head.teethControls
  const get=id=>controls.find(c=>c.id===id)
  const write=(c,v,phase='commit')=>ctx.edit(s=>{
    if(c.id==='variation')delete s.head.teeth.variant
    s.head.teeth[c.id]=Math.fround(v)
  },phase)
  const field=c=>slider(ctx,c,()=>data()[c.id]??0,(n,p)=>write(c,n,p),{
    places:c.id==='seed'?0:3,continuous:c.id!=='seed',saved:s=>s.head.teeth[c.id]??0,hover:on=>{
      if(diagram[c.id]&&on)highlight(c.id)
    }
  })
  const arch=attr(div('dental-map',attr(h('img'),{src:'./thumbs/features/teeth.webp',alt:'',draggable:false})),{role:'group','aria-label':'Bite and tooth position'})
  const readout=span('dental-property'),num=span('dental-number')
  const highlights=new Map()
  function highlight(id){
    if(!diagram[id])return
    ctx.toothSelection=id
    for(const [k,b] of highlights)b.classList.toggle('picked',id===k)
    readout.textContent=get(id).label
    num.textContent=fmt(data()[id]??0,3)
  }
  for(const [id,[x,y,vertical]] of Object.entries(diagram)){
    const c=get(id)
    const b=attr(h('button','bite-handle'+(vertical?' vertical':'')),{
      type:'button',role:'slider','aria-label':'Diagram · '+c.label,'aria-orientation':vertical?'vertical':'horizontal',
      'aria-valuemin':c.min,'aria-valuemax':c.max,title:c.label
    })
    b.append(span('bite-axis'),span('bite-knob'))
    b.style.left=50+x/3.36+'%';b.style.top=50+y/2.57+'%'
    let grab
    function move(e,phase){
      if(!grab||grab.pointer!==e.pointerId)return
      const distance=vertical?grab.y-e.clientY:e.clientX-grab.x
      const next=grab.value+(e.shiftKey?.1:1)*distance*(c.max-c.min)/Math.max(60,arch.clientWidth*.27)
      const val=clamp(next,c.min,c.max)
      if(val!==grab.value||grab.dragging){
        grab.dragging=true;write(c,val,phase)
      }
      highlight(id)
    }
    b.onfocus=()=>highlight(id)
    b.onpointerenter=()=>{if(!arch.querySelector('.moving'))highlight(id)}
    b.onpointerdown=e=>{
      if(e.button!==0||grab)return
      b.setPointerCapture(e.pointerId)
      grab={pointer:e.pointerId,value:data()[id]??0,x:e.clientX,y:e.clientY}
      b.classList.add('moving');highlight(id)
    }
    b.onpointermove=e=>move(e,'drag')
    b.onpointerup=e=>{
      if(grab?.pointer!==e.pointerId)return
      move(e,'end');grab=null;b.releasePointerCapture(e.pointerId);b.classList.remove('moving')
    }
    b.onlostpointercapture=()=>{if(grab?.dragging)write(c,data()[id]??0,'end');grab=null;b.classList.remove('moving')}
    b.ondblclick=()=>write(c,0)
    b.onkeydown=e=>{
      const delta={ArrowRight:1,ArrowUp:1,ArrowDown:-1,ArrowLeft:-1}[e.key]
      if(delta==null&&!['Home','End'].includes(e.key))return
      e.preventDefault();e.stopPropagation()
      write(c,delta?clamp((data()[id]??0)+delta*(e.shiftKey?.001:.01),c.min,c.max):e.key==='Home'?c.min:c.max)
    }
    ctx.watch(()=>{
      const n=data()[id]??0
      b.setAttribute('aria-valuenow',String(n))
      b.style.setProperty('--bite-pos',((n-c.min)/(c.max-c.min)-.5)*70+'px')
    })
    highlights.set(id,b);arch.append(b)
  }
  ctx.watch(()=>highlight(ctx.toothSelection??'length'))
  const show=toggle('Show teeth',ctx.teethVisible!==false,on=>{
    ctx.teethVisible=on;ctx.refreshDental();ctx.panel(true);ctx.repaint()
  })
  const modes=choose('Dental preview',[['','Inspect'],['smile','Smile'],['laugh','Laugh']],ctx.dentalPose||'',id=>{
    ctx.dentalPose=id;ctx.teethVisible=true;ctx.refreshDental();ctx.panel(true);ctx.repaint()
  })
  const preview=div('pad stack',div('dental-tools',show,tool('Focus','Frame mouth',()=>ctx.focus('mouth'))),modes)
  if(ctx.teethVisible!==false&&!ctx.dentalPose){
    preview.append(field({id:'jawOpen',label:'Jaw open',min:0,max:1,step:.001}))
    if(!isRigged(ctx.s))preview.append(arch,div('bite-summary',readout,num,
      tool('RotateCcw','Reset selected tooth control',()=>write(get(ctx.toothSelection),ctx.origin.state.head.teeth[ctx.toothSelection]??0))))
  }
  panel.append(preview,fidelitySwitch(ctx))
  const fidelity=ctx.s.look.faceFidelity===true
  const m=materialFields(ctx,'creatorDental',fidelity?{...dentalDefaults,...oralDefaults}:dentalDefaults)
  const tones=enamelControls.map(c=>slider(ctx,c,()=>m.get()[c.id]??0,(v,p)=>m.write({[c.id]:v},p),
    {saved:s=>s.look.creatorDental?.[c.id]??0}))
  let switched=false
  const smile=smileControls.map(c=>slider(ctx,c,()=>ctx.s.head.smileStyle?.[c.id]??0,(v,p)=>{
    if(!ctx.dentalPose||ctx.teethVisible===false){
      ctx.dentalPose='smile';ctx.teethVisible=true
      for(const b of modes.children)pressed(b,b.dataset.id==='smile')
      show.querySelector('input').checked=true
      // Keep the active stepper under the pointer while dragging.
      switched=true
    }
    ctx.edit(s=>{(s.head.smileStyle??={})[c.id]=v},p,{panel:switched})
  },{saved:s=>s.head.smileStyle?.[c.id]??0}))
  if(!isRigged(ctx.s))panel.append(section(ctx,'Smile style',[smile[0],info('Smile and Laugh preview your settings without changing the saved pose.'),
    ...smile.slice(1)],true))
  panel.append(section(ctx,'Teeth material',[...tones,info('Whiteness runs from ivory to bright. Gum tone runs from red to pink.'),
    m.tint('TeethColor','Teeth color'),m.tint('GumColor','Gum color'),
    m.tint('PlaqueColor','Plaque color'),m.field(plaqueControl.id,plaqueControl.label),
    ...(fidelity?[...oralControls.map(c=>m.field(c.id,c.label)),
      m.tint('TongueColor','Tongue tint')]:[])],true))
  if(isRigged(ctx.s)){
    preview.append(info(lockMessage))
  }else{
    const styles=div('dental-styles',Object.keys(dentalPresets).map(name=>button(name,
      ()=>ctx.edit(s=>setDentalPreset(s.head,name),'commit',{panel:true}),'','secondary')))
    const identity=[styles,...crownControls.map(field),field(get('length')),field(get('spacing')),field(get('canine')),field(get('variation'))]
    if(data().variant!=null){
      const legacy=info('Saved variation '+data().variant+' is mixed directly. Moving Variation switches to the continuous range.')
      ctx.watch(()=>legacy.hidden=data().variant==null);identity.push(legacy)
    }
    panel.append(section(ctx,'Dental identity',identity,true),
      section(ctx,'Bite and wear',controls.filter(c=>!['length','spacing','canine','variation'].includes(c.id)).map(field),true))
  }
  return panel
}
