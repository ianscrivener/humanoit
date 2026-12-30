import {div,span,button,h,fmt,download,slug,info,tool,attr} from './ui.js'
import './range-report.css'

// Probe engine bounds against the visible identity without perturbing the
// native solver's in-progress state. Scale, target and fit are separate inputs.
export function rangeReport(ctx){
  const b=ctx.body,m=ctx.model,s=ctx.s
  const values=m.creatorValues||m.values,scale=ctx.activeFile?.scale||1
  const height=values[0],target=s.targets[0]
  const query=opts=>b.native.ranges({height,scale,target,...opts})
  const fixed=query({scaleByHeight:false})
  const standard=query({scaleByHeight:true})
  const current=query(s.ranges)
  const rows=b.controls.map(c=>{
    const k=c.id,d=b.contours[k]
    const provided=Number.isFinite(d.minInputValue)&&Number.isFinite(d.maxInputValue)
    const variable=Number.isFinite(d.minVariableInputRange?.lower)&&Number.isFinite(d.maxVariableInputRange?.upper)
    return {id:k,label:c.label,group:c.group,unit:c.metric?'cm':'',editable:!ctx.fixed&&!c.diagnostic,
      origin:c.origin==='Fitted'?'Fitted':provided||variable?'DNA':'Global sweep',fixed:fixed[k],default:standard[k],active:current[k],
      target:s.targets[k]??null,fit:values[k],sculpt:m.values[k]}
  })
  return {model:s.name,height,heightTarget:target??null,scale,settings:{...s.ranges},rows}
}
export function rangeDialog(ctx){
  const report=rangeReport(ctx),{settings}=report
  const dialog=attr(h('dialog','window limits-window'),{'aria-label':'Body target ranges'})
  const close=()=>dialog.close()
  dialog.onclose=()=>dialog.remove()
  const title=div('modal-top',h('h2','','Body target ranges'),tool('X','Close dialog',close))
  const status=div('limits-status',
    span('','Height '+fmt(report.heightTarget??report.height,2)+' cm'+(report.heightTarget!==null?' pinned':'')),
    span('','Scale '+fmt(report.scale,4)),
    span('',settings.scaleByHeight?'Scaled by height':'Fixed ranges'),
    span('',settings.creatorFit?'Creator fat fit':'Stable fat fit'),
    span('',settings.unlock?'Unlocked ×'+fmt(settings.multiplier,2):'Standard limits'))
  const table=h('table','limits-table'),rows=h('tbody')
  const columns=['Measurement','Source','Fixed','At this height','Current limits','Pinned','Fitted','Sculpted']
  const row=h('tr','',columns.map(x=>h('th','',x)))
  table.append(h('thead','',row),rows)
  const bounds=range=>fmt(range.min,2)+' – '+fmt(range.max,2)
  const cell=n=>n==null?'—':fmt(n,2)
  for(const c of report.rows){
    const line=h('tr','',h('th','',c.label),[c.origin,bounds(c.fixed),bounds(c.default),c.editable?bounds(c.active):'Read only',cell(c.target),cell(c.fit),cell(c.sculpt)].map(txt=>h('td','',txt)))
    if(c.target!=null)line.classList.add('constrained')
    if(c.editable&&(c.fit<c.active.min||c.fit>c.active.max))line.children[6].classList.add('outside')
    rows.append(line)
  }
  const text=info('All lengths use cm. Fat, Muscularity and Masculine/Feminine have no units. The limits apply to the target you enter. Other adjustments can produce a fit outside those limits.')
  const footer=div('modal-bottom',button('Download exact values',()=>download(JSON.stringify(report,null,2),slug(report.model)+'-ranges.json','application/json'),'Download','secondary'),button('Done',close,'','primary'))
  dialog.append(title,div('limits-context',status,text),div('limits-scroll',table),footer)
  document.body.append(dialog)
  dialog.showModal()
}
