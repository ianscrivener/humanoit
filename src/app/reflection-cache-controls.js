import {button,div,row,span,attr} from './ui.js'
import {reflectionCacheLimit} from '../studio/reflection-cache.js'

const mib=bytes=>Number((bytes/1024**2).toFixed(1))
export function reflectionCacheControls(ctx){
  const manager=ctx.stage?.background
  if(!manager?.reflectionCacheUsage||!manager?.watchReflectionCache||!manager?.clearReflections)return null
  const usage=attr(span('reflection-cache-usage','…'),{'aria-live':'polite'})
  let alive=true,revision=0
  const clear=button('Clear reflection cache',async()=>{
    try{
      await manager.clearReflections()
      ctx.notify('Reflection cache cleared. Change lighting resolution or toggle environmental lighting to regenerate.')
    }catch(error){ctx.error(error)}
  },'Trash2','secondary fill','Clear generated reflection maps only; keep the active viewport and all scene files.')
  const off=manager.watchReflectionCache(({generating,clearing})=>{
    clear.disabled=generating||clearing
    clear.title=clearing?'Clearing reflection cache…':generating?'Wait for reflection generation to finish.':
      'Clear all generated reflection maps, not imported HDRs or project settings.'
    const ticket=++revision
    manager.reflectionCacheUsage().then(({bytes,limit})=>{
      if(alive&&ticket===revision)usage.textContent=mib(bytes)+' / '+mib(limit)+' MiB'
    }).catch(()=>{
      if(alive&&ticket===revision)usage.textContent='Unavailable'
    })
  })
  usage.title='Cached reflection data on disk, up to '+mib(reflectionCacheLimit)+' MiB. The active displayed map may remain in memory until you switch lighting.'
  ctx.pickerCleanups.push(()=>{alive=false;off()})
  return div('stack reflection-cache-controls',row('Reflection cache',usage),clear)
}
