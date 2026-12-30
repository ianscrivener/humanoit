import {footTests} from '../motion/foot-tests.js'
import {attr,button,div,h,info,pressed,span,titleRow,tool} from './ui.js'
import './foot-tests.css'

export function footTestsPanel(ctx,contact){
  const m=ctx.motion
  const inspector=(label,leg,icon,hint)=>button(label,async()=>{
    try{
      const {openFootTissue}=await import('./foot-tissue.js')
      if(ctx.tab==='Feet'&&panel.isConnected)await openFootTissue(ctx,leg)
    }catch(error){ctx.error(error)}
  },icon,'link',hint)
  const inspect=inspector('Anatomy',false,'Bone','Inspect the current foot and its internal structures')
  const calf=inspector('Calf',true,'Activity','Inspect the shin, calf and Achilles tendon without a foot study package')
  const mechanics=button('Mechanics',async()=>{
    try{
      const {openCalfLab}=await import('./calf-dialog.js')
      if(ctx.tab==='Feet'&&panel.isConnected)openCalfLab(ctx)
    }catch(error){ctx.error(error)}
  },'','chip','Compare muscle forces and soft contact on the current lower leg')
  const supported=contact.status==='available'
  const entries=supported?[...Object.entries(footTests),['Footsie',{label:'Footsie 2'}]]:[]
  let prior
  function restore(){
    if(prior&&ctx.crop==='feet'&&ctx.side===prior.side)ctx.view.restore(prior)
    prior=null
  }
  const motions=entries.map(([id,clip])=>{
    const pick=button(clip.label,async()=>{
      if(m.active&&m.id===id){m.play();return}
      if(ctx.crop!=='feet')ctx.focus('feet')
      if(prior&&id!=='FootKneel')restore()
      // The native standing tests have a wider stance than the take.
      // Fit that pair once. Leave an intentionally isolated foot alone.
      const paired=ctx.side==='both'&&!ctx.footCloseUp&&!ctx.dom.references.active
      const entering=paired&&id!=='Footsie'&&id!=='FootKneel'&&(!m.active||m.id==='Footsie'||m.id==='FootKneel')
      if(entering)ctx.beforeFootTests=ctx.view.save('feet','both')
      const kneeling=id==='FootKneel'&&!ctx.dom.references.active
      const view=kneeling&&ctx.view.save('feet',ctx.side)
      await m.start(id,id==='FootStand'?0:1,0)
      if(!pick.isConnected||id!==m.id)return
      if(entering)ctx.view.focus('feet',null,false,'both')
      if(kneeling){prior=view;ctx.view.focus('feet','kneel',false,ctx.side)}
      if(id==='Footsie'&&paired&&ctx.beforeFootTests){
        ctx.view.restore(ctx.beforeFootTests)
        ctx.beforeFootTests=null
      }
    },'','chip','Preview '+clip.label.toLowerCase()+' without editing the pose')
    pick.dataset.footTest=id
    return pick
  })
  const arch=button('Arch load',async()=>{
    try{
      const {openArchLab}=await import('./arch-lab.js')
      if(ctx.tab==='Feet'&&panel.isConnected)openArchLab(ctx)
    }catch(error){ctx.error(error)}
  },'','chip','Compare the fitted arch at rest and under five test loads')
  const buttons=supported?[...motions,arch,mechanics]:[arch]
  const range=attr(h('input'),{type:'range',min:0,step:1,'aria-label':'Foot test frame'})
  range.oninput=()=>m.seek(Number(range.value)/m.footClip.fps)
  const play=tool('Play','Play foot test',()=>m.play())
  const pause=tool('Pause','Pause foot test',()=>m.pause())
  const stop=tool('Square','End foot test',()=>m.stop())
  const keep=tool('Check','Keep this frame',()=>m.keep())
  const time=span('foot-test-time')
  const bar=div('foot-test-bar',play,pause,range,time,keep,stop)
  const balance=span('foot-test-time')
  const brace=button('Brace calves',()=>{
    m.footClip.braced=!m.footClip.braced
    m.redraw()
  },'','chip','Compare a firmer calf at the same body weight')
  const panel=div('stack',titleRow('Test motion',calf,inspect),
    attr(div('chip-grid',buttons),{role:'group','aria-label':'Foot motion tests'}),bar,brace,balance)
  if(!supported)panel.append(info(contact.reason))
  function refresh(){
    const active=m.feet&&(m.active||m.loading)
    bar.hidden=!active
    if(prior&&!active)restore()
    const force=active&&m.id==='FootKneel'&&!m.loading&&m.model?.kneel
    brace.hidden=balance.hidden=!force
    if(force){
      pressed(brace,m.footClip.braced)
      const {calf,heel,remaining}=force
      balance.textContent='Thigh / calf '+Math.round(calf)+' N · Seat / heel '+Math.round(heel)+' N · Remaining '+Math.round(remaining)+' N'
    }
    motions.forEach((pick,i)=>pressed(pick,active&&entries[i][0]===m.id))
    if(!active)return
    const clip=m.footClip
    play.hidden=m.playing||m.loading
    pause.hidden=!m.playing
    keep.hidden=m.id!=='Footsie'
    keep.disabled=range.disabled=m.loading
    range.max=clip.length*clip.fps
    range.value=Math.round(m.time*clip.fps)
    time.textContent=m.loading?'…':m.time.toFixed(2)+' s'
  }
  m.bindFootStrip(panel,refresh)
  refresh()
  return panel
}
