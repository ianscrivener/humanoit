// A bake failure may carry internal details (native paths, URLs). Only
// plain prose solver reasons may reach the assistant status; everything
// else keeps the generic guidance in garment-bake.js.
const clean=reason=>typeof reason!=='string'?undefined:reason.replace(/\s+/g,' ').trim()

export function sanitizeBakeReason(reason){
  const message=clean(reason)
  if(!message||message.length>160)return undefined
  if(/[/\\]|:\/\//.test(message))return undefined
  return message
}
