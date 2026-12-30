import {fittingBody,garmentSupport} from './support.js'
import {templates} from './definitions.js'
import {nightDesigns} from './night.js'
import {equalBuffer,libraryPattern} from './library-fit.js'
import {fittingPose} from './tailored.js'

const createWorker=()=>new Worker(new URL('./library-fit-worker.js',import.meta.url),{type:'module'})

// The solver reuses its typed arrays. Comparing object identities alone
// would let a previous portrait, pose or measurement supply the next fit.
function snapshot({positions,joints,rotations,seated}){
  return {positions:positions.slice(),joints:joints.slice(),rotations:rotations.slice(),seated}
}
function matches(saved,frame){
  return saved.seated===frame.seated&&equalBuffer(saved.joints,frame.joints)&&
    equalBuffer(saved.rotations,frame.rotations)&&equalBuffer(saved.positions,frame.positions)
}

function sessionFor(body,model){
  const frame=snapshot(model),source=fittingPose(body,model)
  const {stature,tapes,skin}=source
  const ref=equalBuffer(frame.positions,source.positions)?frame:snapshot(source)
  ref.stature=stature
  ref.tapes=structuredClone(tapes)
  // Pressure can require skin binding even when the wearer starts
  // in the spread-arm reference pose.
  const {offsets,jointIds,weights}=skin
  ref.skin={offsets:offsets.slice(),jointIds:jointIds.slice(),weights:weights.slice()}
  return {body:fittingBody(body),frame,ref}
}

// Allow the six looks to coexist, including both pressured and ordinary
// fits of the same piece. Bound the cache by geometry as well as count.
function trim(entries){
  let bytes=0,count=0
  for(const [key,job] of Array.from(entries).reverse()){
    if(!job.result)continue
    const {cut,base,contacts}=job.result
    bytes+=base.byteLength+(contacts?.byteLength??0)+(job.positions?.byteLength??0)+
      cut.positions.byteLength+cut.indices.byteLength+cut.uv.byteLength+
      cut.occlusion.byteLength+cut.regions.length*8
    if(++count>32||bytes>96*1024*1024)entries.delete(key)
  }
}

// Bounded in-memory cache for one editor only. Worker results are immutable.
// A live layer gets its own copies of the arrays changed by refit and posing.
export function libraryCache(factory=createWorker,limit=4){
  const entries=new Map(),workers=new Set(),waiting=[]
  let wearer,session,rest,idle
  function current(body,model){
    if(wearer!==body||!session||session.ref.stature!==model.stature||
      !equalBuffer(rest,model.restPositions)||!matches(session.frame,model))return false
    const {skin,tapes}=session.ref,waist=tapes?.waist?.samples,active=model.tapes?.waist?.samples
    return waist?.length===active?.length&&(!waist||waist.every((row,i)=>equalBuffer(row,active[i])))&&
      equalBuffer(skin.offsets,model.skin.offsets)&&equalBuffer(skin.jointIds,model.skin.jointIds)&&
      equalBuffer(skin.weights,model.skin.weights)
  }
  function close(){
    for(const slot of workers){
      clearTimeout(slot.watch)
      slot.worker.terminate()
      slot.job?.complete()
    }
    workers.clear()
    clearTimeout(idle)
  }
  function clear(){
    close()
    for(const job of waiting)job.complete()
    waiting.length=0
    entries.clear()
    wearer=session=rest=null
  }
  function run(){
    clearTimeout(idle)
    while(waiting.length){
      let slot=Array.from(workers).find(s=>!s.job)
      if(!slot&&workers.size>=limit)return
      const job=waiting.shift()
      try{
        if(!slot){
          const worker=factory()
          slot={worker}
          workers.add(slot)
          worker.onmessage=({data})=>{
            if(!workers.has(slot))return
            clearTimeout(slot.watch)
            slot.job.complete(data)
            slot.job=null
            run()
          }
          worker.onerror=worker.onmessageerror=e=>{
            if(!workers.delete(slot))return
            clearTimeout(slot.watch)
            console.warn('Using the live garment fitter.',e.message)
            worker.terminate()
            slot.job?.complete()
            run()
          }
        }
        slot.job=job
        slot.worker.postMessage({session:slot.sent?null:session,item:job.item,
          positions:job.positions,stretch:!!templates[job.item.type].stretchFit})
        slot.watch=setTimeout(()=>slot.worker.onerror({message:'The fitting worker timed out.'}),15000)
        slot.sent=true
      }catch(error){
        console.warn('Using the live garment fitter.',error)
        if(slot){slot.worker.terminate();workers.delete(slot)}
        job.complete()
      }
    }
    if(!Array.from(workers).some(s=>s.job))idle=setTimeout(close,15000)
  }
  function enqueue(item,positions){
    const pattern=libraryPattern(item),key=(positions?'pressed':'')+JSON.stringify(pattern)
    const entry=entries.get(key)
    if(entry&&(entry.positions===positions||entry.positions&&positions&&equalBuffer(entry.positions,positions))){
      entries.delete(key);entries.set(key,entry)
      const i=waiting.indexOf(entry)
      if(i>=0)waiting.unshift(...waiting.splice(i,1))
      return entry.promise
    }
    let done
    const promise=new Promise(resolve=>{done=resolve})
    const job={item:pattern,positions,promise,complete(result){
      if(entries.get(key)!==job)return done()
      if(result){
        job.result=result
        trim(entries)
      }else entries.delete(key)
      done()
    }}
    entries.set(key,job)
    waiting.unshift(job)
    return promise
  }
  async function prepare(body,model,items,frame=model){
    if(!current(body,model)){
      clear()
      session=sessionFor(body,model)
      wearer=body;rest=model.restPositions.slice()
    }
    const positions=frame===model||equalBuffer(frame.positions,model.positions)?null:frame.positions.slice()
    const jobs=items.filter(i=>i.visible&&Object.hasOwn(nightDesigns,i.type)&&
      garmentSupport(body,model,i).status==='available').map(i=>enqueue(i,positions))
    run()
    await Promise.all(jobs)
  }
  function read(body,model,frame,item){
    if(!session||!Object.hasOwn(nightDesigns,item.type))return
    const key=JSON.stringify(libraryPattern(item))
    const pressed=frame!==model&&!equalBuffer(frame.positions,model.positions)
    const entry=entries.get(pressed?'pressed'+key:key)??entries.get(pressed?key:'pressed'+key)
    if(!entry?.result||!current(body,model))return
    const {cut,base,contacts}=entry.result
    const ref={...model,...session.ref,skin:model.skin,refinement:null}
    // Active tissue pressure can move a limb independently of the rig. The
    // cut remains valid but its binding must follow the actual posed surface.
    const target=entry.positions?{...session.frame,positions:entry.positions}:session.frame
    const projected=matches(target,frame)?{base:base.slice(),contacts:contacts?.slice()}:null
    return {ref,cut:{...cut,uv:cut.uv.slice(),occlusion:cut.occlusion.slice()},...projected}
  }
  return {prepare,read,clear}
}
