import {blocksRigEdit} from '../rig/schema.js'
import {button,div,fmt,info,titleRow,toggle} from './ui.js'
import {propertyNumber,propertyReadout} from './inspector.js'

// Only opt in bindings that resolve their target from the current state.
// A tool can be unmounted while a control is still being inspected.
export function bindControl(ctx,row,c,read,write,extra){
  const {tab,sub}=ctx
  const {inspect,aria=c.label,readonly,saved,restore}=extra
  const key=JSON.stringify([tab,sub,c.group,c.id,aria,inspect.side])
  const scale=()=>extra.factor?.()??1
  const unit=()=>extra.unit?.()??c.unit??''
  const format=v=>Number.isFinite(v)?fmt(v*scale(),extra.places??2)+' '+unit():'Automatic'
  const bounds=()=>{
    const {min,max}=extra.bounds?.()??c
    return {min:min*scale(),max:max*scale(),disabled:extra.disabled?.()}
  }
  const provider={
    key,title:aria,icon:'SlidersHorizontal',
    valid:()=>!blocksRigEdit(ctx.s,tab,sub)&&(!inspect.valid||inspect.valid()),
    render(watch){
      const label=inspect.measured?'Target':'Value'
      const panel=div('pad stack',info([tab,sub,c.group,inspect.side].filter(Boolean).join(' · ')))
      if(!readonly){
        panel.append(propertyNumber(watch,label,()=>read()*scale(),v=>write(v/scale(),'commit'),bounds,extra.places??2,extra.mixed))
        if(inspect.pin){
          const pin=toggle('Pinned',extra.pinned(),inspect.pin)
          watch(()=>pin.querySelector('input').checked=extra.pinned())
          panel.append(pin)
        }
      }
      if(inspect.measured||readonly)panel.append(propertyReadout(watch,'Measured',()=>format((inspect.measured||read)())))
      if(!readonly)panel.append(titleRow('Range'),
        propertyReadout(watch,'Minimum',()=>format(bounds().min/scale())),
        propertyReadout(watch,'Maximum',()=>format(bounds().max/scale())))
      if(saved&&!readonly){
        panel.append(propertyReadout(watch,'Reset value',()=>{
          const v=saved(ctx.origin.state)
          return Array.isArray(v)?[...new Set(v.map(format))].join(' / '):format(v)
        }),button('Reset control',()=>restore?restore(ctx.origin.state):write(saved(ctx.origin.state),'commit'),'RotateCcw','secondary fill'))
      }
      if(extra.tip)panel.append(info(extra.tip))
      return panel
    }
  }
  row.inspect=()=>ctx.inspector.select(provider)
  row.dataset.selection=key
  row.addEventListener('click',row.inspect)
  row.addEventListener('focusin',row.inspect)
  row.classList.toggle('inspected',ctx.inspector.selection?.key===key)
}
