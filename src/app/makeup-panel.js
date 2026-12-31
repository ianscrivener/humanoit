import {Color} from 'three'
import {div,h,span,button,tool,toggle,row,slider,component,section,pressed,attr,info} from './ui.js'
import {accents} from '../portrait/accents.js'
import {makeupTypes,makeupFor,checkedMakeup,namedMakeup,skinLinear,shiftFoundation,hasMakeup,concealerColor,concealerEnabled} from '../portrait/makeup.js'
import {prepareMakeup,masksReady} from '../portrait/makeup-material.js'
import './makeup-panel.css'

const liners=accents.filter(c=>c.id==='liner'||c.id==='linerWing')
const hex=value=>'#'+new Color(...value).getHexString()
const title=name=>name.replace(/[A-Z]/g,(c,i)=>(i?' ':'')+c)
export function makeupPanel(ctx){
  const panel=div('param-body creator-eye-panel makeup-panel')
  const get=()=>makeupFor(ctx.s.look)
  const layer=g=>get()[g]
  const named=namedMakeup(ctx.s.preset)
  const fidelity=ctx.s.look.faceFidelity===true
  async function set(next,phase='commit',refresh=false,resetLiner=false){
    if(ctx.loading)return
    const before=ctx.s
    if(!masksReady(next))await ctx.task('Preparing makeup…',async()=>{await prepareMakeup(next);return true})
    if(ctx.s!==before||!masksReady(next))return
    const live=phase==='drag'&&before.look.shade==='studio'&&!ctx.comparing&&hasMakeup(before.look.creatorMakeup,fidelity)
    ctx.edit(s=>{
      s.look.creatorMakeup=next;s.look.makeupBase=s.look.skin
      if(resetLiner)for(const {id} of liners)delete s.look[id]
      s.look.shade='studio'
      if(live){
        ctx.stage.figure.surface.update(s.look)
        ctx.stage.render()
      }
    },phase,{panel:refresh,scene:!live})
  }
  function put(group,values,phase='commit',refresh=false){
    const m=get()
    return set(checkedMakeup({...m,[group]:{...m[group],...values}}),phase,refresh)
  }
  const number=(g,k,label=k)=>slider(ctx,{id:'mk-'+g+'-'+k,label,min:0,max:1,step:.01},
    ()=>layer(g)[k],(n,phase)=>put(g,{[k]:Math.fround(n)},phase),
    {places:3,continuous:true,aria:g+' '+label.toLowerCase(),saved:s=>makeupFor(s.look)[g][k]})
  const color=(g,key='Color',name=title(key))=>{
    const input=attr(h('input'),{type:'color','aria-label':g+' '+name.toLowerCase()}),out=span('eye-hex')
    const presetColor=g==='Foundation'&&key==='Color'
    const write=(value,phase)=>put(g,{[key]:value,...(presetColor?{PresetIndex:-1}:{})},phase)
    if(g==='Eyes'&&key==='SecondaryColor'&&layer(g).Type==='PandaSmudge'){
      input.title='Panda Smudge uses only the primary color. This color is retained for the other patterns.'
    }
    input.oninput=()=>write([...new Color(input.value).toArray(),1],'drag')
    input.onchange=()=>write([...new Color(input.value).toArray(),1],'end')
    const reset=tool('RotateCcw','Reset '+g+' '+name.toLowerCase(),()=>{
      const base=makeupFor(ctx.origin.state.look)[g]
      put(g,{[key]:structuredClone(base[key]),...(presetColor?{PresetIndex:base.PresetIndex}:{})})
    })
    ctx.watch(()=>{
      const value=key==='ConcealerColor'?concealerColor(layer(g)):layer(g)[key]
      input.value=hex(value);out.textContent=input.value.toUpperCase()
    })
    return row(name,div('eye-color',h('label','eye-color-input',input),out,reset),'color-row')
  }
  const preset=i=>put('Foundation',{PresetIndex:i,Color:shiftFoundation(skinLinear(ctx.s.look),i)})
  const palette=attr(div('mk-palette'),{role:'group','aria-label':'Foundation palette'})
  for(let i=0;i<35;i++){
    const c=shiftFoundation(skinLinear(ctx.s.look),i)
    const swatch=attr(h('button'),{type:'button','aria-label':'Foundation shade '+(i+1),title:hex(c).toUpperCase()})
    swatch.style.background=hex(c)
    swatch.onclick=()=>preset(i)
    ctx.watch(()=>pressed(swatch,layer('Foundation').PresetIndex===i))
    palette.append(swatch)
  }
  const area=(group,contents)=>{
    const grid=div('mk-grid'),value=layer(group).Type
    for(const id of makeupTypes[group]){
      const label=title(id),thumb=id==='None'?span('mk-off'):attr(h('img'),{src:'./thumbs/features/'+id+'.webp',alt:'',draggable:false})
      const tile=pressed(attr(h('button','mk-tile',thumb),{type:'button',title:label,'aria-label':group+' · '+label}),id===value)
      tile.onclick=()=>put(group,{Type:id},'commit',true)
      grid.append(tile)
    }
    const status=span('mk-selection',title(value))
    const items=[grid,...(value==='None'?[]:contents)]
    const box=section(ctx,group,items,true,status)
    box.dataset.layer=group
    return box
  }
  const restore=button(named?'Character makeup':'Default makeup',()=>set(named||checkedMakeup(),'commit',true,true),'RotateCcw','link')
  const clear=button('Remove all',()=>{
    const next=checkedMakeup(get())
    next.Foundation.bApplyFoundation=false
    next.Foundation.bApplyConcealer=null
    for(const key of Object.keys(makeupTypes))next[key].Type='None'
    set(next,'commit',true,true)
  },'Trash2','link')
  ctx.watch(()=>{clear.disabled=!hasMakeup(get(),fidelity)&&!liners.some(({id})=>ctx.s.look[id]>0)})
  const foundation=layer('Foundation')
  panel.append(div('mk-head',restore,clear))
  if(ctx.s.look.shade!=='studio')panel.append(div('pad',button('View materials',()=>set(get(),'commit',true),'Eye','secondary fill')))
  const conceal=concealerEnabled(foundation)
  const apply=toggle('Apply foundation',foundation.bApplyFoundation,on=>put('Foundation',{
    bApplyFoundation:on,...(fidelity?{bApplyConcealer:conceal}:{})
  },'commit',true))
  const foundationBox=section(ctx,'Foundation',[apply,...(foundation.bApplyFoundation?[
    color('Foundation'),palette,number('Foundation','Intensity'),number('Foundation','Roughness'),
    ...(fidelity?[]:[number('Foundation','Concealer')])
  ]:[])],true)
  foundationBox.dataset.layer='Foundation'
  panel.append(foundationBox)
  if(fidelity){
    const match=button('Match foundation',()=>put('Foundation',{ConcealerColor:[0,0,0,0]}),'Link2','link')
    ctx.watch(()=>pressed(match,!layer('Foundation').ConcealerColor?.[3]))
    const box=section(ctx,'Under-eye concealer',[
      toggle('Apply concealer',conceal,on=>put('Foundation',{bApplyConcealer:on},'commit',true)),
      ...(conceal?[
        color('Foundation','ConcealerColor','Concealer color'),
        match,
        number('Foundation','Concealer','Concealer coverage'),
        number('Foundation','ConcealerRoughness','Concealer roughness')
      ]:[])
    ],true)
    box.dataset.layer='Concealer'
    panel.append(box)
  }
  const single=fidelity&&layer('Eyes').Type==='PandaSmudge'
  panel.append(
    area('Eyes',[color('Eyes','PrimaryColor','Primary color'),
      single?info('Panda Smudge uses one pigment. Other patterns keep your second color.'):color('Eyes','SecondaryColor','Secondary color'),
      number('Eyes','Roughness'),number('Eyes','Opacity'),number('Eyes','Edge','Edge definition'),
      ...(single?[]:[number('Eyes','SecondaryStrength','Secondary strength')]),number('Eyes','Metalness')]),
    section(ctx,'Eyeliner',liners.map(c=>component(ctx,{...c,min:0,max:100,step:1,unit:'%'},s=>s.look,
      {onSet:s=>{s.look.shade='studio'}})),true),
    area('Blush',[color('Blush'),number('Blush','Intensity'),number('Blush','Roughness')]),
    area('Lips',[color('Lips'),number('Lips','Roughness'),number('Lips','Opacity'),number('Lips','Metalness')]))
  return panel
}
