import {mappedPoses} from '../rig/morphs.js'
import {mixChannels} from '../rig/pose-mix-fit.js'
import {attr,button,div,download,info,section,select,slider,span,titleRow,toggle,tool} from './ui.js'

export function poseMixer(ctx,friendly){
  let entries
  try{entries=mappedPoses(ctx.runtime.root.head)}
  catch{return null}
  if(!entries?.length)return null
  const current=s=>s.rig.options?.poseMix??{}
  const mix=current(ctx.s),names=Object.keys(mix)
  const results=attr(div('stack'),{'aria-live':'polite'})
  function show(s,strength=1){
    s.head.expression={}
    s.head.rawExpression=mixChannels(entries,current(s),strength)
  }
  function change(patch,phase='commit',panel=true){
    results.replaceChildren()
    ctx.edit(s=>{
      const options=s.rig.options??={}
      const values={...current(s)}
      for(const [name,v] of Object.entries(patch)){
        if(v==null)delete values[name]
        else values[name]=v
      }
      if(Object.keys(values).length)options.poseMix=values
      else{delete options.poseMix;delete options.mixExport}
      show(s)
    },phase,{panel})
  }
  const free=entries.filter(p=>!names.includes(p.name))
  const content=div('stack',info('Set each action separately. The fitted joints, cheeks and lips respond to the whole mix.'),
    free.length>0&&select('Add expression to mix',[['','Add expression…'],...free.map(p=>[p.name,friendly(p.name)])],'',id=>{
      if(id)change({[id]:.5})
    },'fill'))
  if(!names.length){
    content.append(button('Try a layered smile',()=>change({mouthSmileLeft:.82,mouthSmileRight:.56,jawOpen:.28,
      cheekSquintLeft:.46,eyeBlinkRight:.39,browOuterUpLeft:.68}),'Smile','secondary fill'))
  }else{
    for(const name of names){
      const label=friendly(name)
      const row=slider(ctx,{label,min:0,max:100,unit:'%',step:1},(s=ctx.s)=>(current(s)[name]??0)*100,
        (v,phase)=>change({[name]:v/100},phase,false),{aria:'Mix '+label})
      row.querySelector('.param-tools').append(tool('X','Remove '+label,()=>change({[name]:null})))
      content.append(row)
    }
    const compare=button('Compare joint playback',()=>ctx.task('Testing mixed pose playback…',async()=>{
      const {reviewPoseMix}=await import('../rig/pose-mix-review.js')
      const rows=await reviewPoseMix(ctx)
      const stats=(label,key)=>div('stack',titleRow(label),rows.map(({weight,[key]:{rmsMm,peakMm}})=>
        div('rig-duration',span('',weight==null?'Varied':weight*100+'%'),span('',rmsMm.toFixed(3)+' mm RMS · '+peakMm.toFixed(3)+' mm peak'))))
      results.replaceChildren(stats('Editor vs. fitted joints','solver'),stats('Editor vs. live helper','runtime'),
        stats('Fitted joints vs. live helper','difference'),
        info('Face vertices with '+(ctx.s.rig.options.multi?'all weights':'four weights')+'. The 70% pose falls between samples.'+(rows.length>3?' Varied reduces alternate sliders to 35% of their selected value.':'')))
      results.scrollIntoView({block:'nearest'})
    }),'Ruler','secondary fill')
    ctx.watch(()=>compare.disabled=!Object.values(current(ctx.s)).some(Boolean))
    const enabled=!!ctx.s.rig.options?.mixExport
    content.append(div('rig-actions',button('Half mix',()=>ctx.edit(s=>show(s,.5)),'Activity','secondary'),
      button('Full mix',()=>ctx.edit(s=>show(s)),'Smile','secondary')),
      button('Clear mix',()=>change(Object.fromEntries(names.map(name=>[name,null]))),'RotateCcw','secondary fill'),
      compare,results,toggle('Export joint mix',enabled,v=>ctx.edit(s=>{
        if(v)s.rig.options.mixExport=true
        else delete s.rig.options.mixExport
      },'commit',{panel:true,scene:false})))
    if(enabled)content.append(info('Adds a two-second clip and live controls when any slider is above zero. The animation GLB uses joints. The game GLB adds eight shapes. Play separately from other facial tracks.'),
      button('Download joint helper',()=>ctx.task('Reading joint helper…',async()=>{
        const {default:source}=await import('../rig/pose-mix.js?raw')
        download(source,'pose-mix.js','text/javascript')
      }),'FileDown','secondary fill'))
  }
  return section(ctx,'Expression mixer',content,true)
}
