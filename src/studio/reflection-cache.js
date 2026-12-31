// Separate, expendable browser cache. Project files still contain original HDRs,
// never GPU-specific derived data. Bump the key whenever the layout/filter changes.
const dbName='humanoit-reflection-maps-v1'
export const reflectionCacheLimit=512*1024*1024
const limit=reflectionCacheLimit
let dbPromise
const request=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})
const done=tx=>{
  const completion=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error)})
  completion.catch(()=>{}) // a failed request can abort before the caller awaits completion
  return completion
}
function database(){
  if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
    const open=indexedDB.open(dbName,1)
    open.onupgradeneeded=()=>{open.result.createObjectStore('maps');open.result.createObjectStore('meta',{keyPath:'key'})}
    open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)
    open.onblocked=()=>reject(Error('Reflection cache is blocked.'))
  })
  return dbPromise
}
export async function cachedReflection(key){
  try{
    const db=await database(),tx=db.transaction(['maps','meta'],'readwrite'),finish=done(tx)
    const entry=await request(tx.objectStore('maps').get(key))
    if(entry)tx.objectStore('meta').put({key,bytes:entry.data.byteLength,used:Date.now()})
    await finish
    return entry??null
  }catch{return null} // storage restrictions, private browsing or quota never stop a render
}
export async function cacheReflection(key,entry){
  if(entry.data.byteLength>limit)return
  try{
    const db=await database(),tx=db.transaction(['maps','meta'],'readwrite'),finish=done(tx)
    const meta=tx.objectStore('meta'),maps=tx.objectStore('maps')
    const rows=(await request(meta.getAll())).filter(row=>row.key!==key).sort((a,b)=>a.used-b.used)
    let total=entry.data.byteLength+rows.reduce((n,row)=>n+row.bytes,0)
    while(rows.length>=12||total>limit){
      const old=rows.shift();total-=old.bytes;meta.delete(old.key);maps.delete(old.key)
    }
    maps.put(entry,key);meta.put({key,bytes:entry.data.byteLength,used:Date.now()})
    await finish
  }catch{} // optional cache, no project data is at risk
}


// Read the small index only; never load all of the HDR atlas buffers just
// to display storage usage. This is the logical payload, not disk blocks.
export async function reflectionCacheUsage(){
  const db=await database(),tx=db.transaction('meta','readonly'),finish=done(tx)
  const rows=await request(tx.objectStore('meta').getAll())
  await finish
  return {bytes:rows.reduce((sum,row)=>sum+(Number.isFinite(row.bytes)?row.bytes:0),0),count:rows.length,limit}
}

// Clear only the two expendable reflection stores. A single transaction
// keeps the metadata and actual cached atlases consistent even on failure.
export async function clearReflectionCache(){
  const db=await database(),tx=db.transaction(['maps','meta'],'readwrite'),finish=done(tx)
  tx.objectStore('maps').clear()
  tx.objectStore('meta').clear()
  await finish
}
