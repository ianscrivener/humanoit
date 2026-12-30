// One browser-native directory chooser may be active per editor context.
// Invoke synchronously to retain the initiating user gesture; never forward a
// read-only selection to a read-write request or retry automatically.
let active=null
export function directoryPicker(scope,open){
  if(active){
    if(active.scope===scope)return active.result
    return Promise.reject(Object.assign(Error('A folder picker is already open. Complete or cancel that selection before choosing another folder.'),{name:'PickerAlreadyActiveError'}))
  }
  const entry={scope,result:null}
  // Set ownership before calling the chooser, then clear only our own entry.
  active=entry
  try{
    entry.result=Promise.resolve(open()).finally(()=>{
      if(active===entry)active=null
    })
  }catch(error){
    if(active===entry)active=null
    return Promise.reject(error)
  }
  return entry.result
}
