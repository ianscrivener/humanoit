import {previewOrder,initialSpans} from './strand-preview-order.js'
import {movingBudget,strandScale,sameScale} from './strand-budget.js'

// Detailed imported fibers can already represent a complete hairstyle.
// Keep ordinary ribbons, guide-based styles and small draws on their
// original paths. No migration of old projects or library files is needed.
export const adaptiveStrands=g=>g?.adaptiveStrands??!!g?.strandOnly
export const canReduce=order=>order?.subdivisions?.spans>movingBudget

function source(u,subdivisions,styled,scalp,contact,body,groom){
  const {x:ox,y:oy,z:oz}=u.gridOrigin.value
  const {width:w,height:h,depth:l,data:bytes}=u.extinction.value.image
  const {stiffness,damping,wind}=groom
  return {...subdivisions,body,scalp:scalp.data,contact:contact.data,
    styled:{out:styled.out,holds:styled.holds},physics:{stiffness,damping,wind},
    grid:{w,h,l,ox,oy,oz,scale:u.gridScale.value,bytes},
    path:u.fiberPath.value.image.data,info:u.fiberInfo.value.image.data,
    shape:u.fiberShape.value?.image.data,roots:u.rootLengths.value.image.data,
    finish:{tipFullness:u.tipFullness.value,rootFeather:u.rootFeather.value,
      radius:u.finish.value.x,rootFade:u.rootFade.value,useTaper:u.useTaper.value}}
}

const close=Math.cos(2*Math.PI/180),turn=Math.cos(14*Math.PI/180),cut=Math.cos(30*Math.PI/180)
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]

// One worker per visible fit. Keep the last two view pairs for returning
// to a portrait, plus a camera-independent draw for arbitrary fast turns.
// At most one visibility pass can be queued, even during continuous orbit.
export function strandPreview(fibers,guideSamples,u,subdivisions,styled,scalp,contact,viewport){
  const order=previewOrder(fibers,guideSamples)
  const {transition}=order,views=[],latest=[0,0,1]
  let worker,thread,generation=0,orbit=initialSpans(fibers),job,busy=false,failed=false,frame=0,timer,refresh,signature,settings
  // Have the camera-independent turn ready before a close orbit starts.
  // The worker finishes the still view first.
  const turnBudget=158000
  let quick,requested=false,dragging=false
  let anchor,turningUntil=0,settled=0,scale=1,anchorScale=1,orbitScale=1
  function redraw(){
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;viewport.render()})
  }
  function stop(){
    clearTimeout(timer)
    clearTimeout(refresh)
    generation++
    quick=null;requested=false
    worker=job=null
    busy=false
  }
  function release(){
    stop()
    if(thread){
      thread.onmessage=thread.onerror=thread.onmessageerror=null
      thread.terminate()
    }
    thread=null
  }
  function fail(e){
    release()
    e.preventDefault?.()
    failed=true
    console.warn('Using full hair detail.',e.message)
    redraw()
  }
  function post(data){
    busy=true
    try{worker.postMessage({...data,generation})}catch(e){fail(e)}
  }
  function start(){
    try{
      // Structured clone only. Neither the live guide solver nor any
      // texture currently bound for drawing may lose ownership of a buffer.
      const input=source(u,subdivisions,styled,scalp,contact,viewport.body(),settings)
      if(thread){
        worker=thread
        const {path,info,shape,choices,spans,grid,...update}=input
        post({scale,update})
        return
      }
      worker=thread=new Worker(new URL('./strand-preview-worker.js',import.meta.url),{type:'module',name:'Strand preview'})
      worker.onmessage=({data})=>{
        if(data.generation!==generation||!worker)return
        busy=false
        const {kind,plan}=data
        if(kind==='turn'){
          quick=plan
        }else if(kind==='orbit'){
          views.length=0
          orbitScale=data.scale
          if(plan)orbit=plan
        }else if(kind==='zoom'){
          orbitScale=data.scale
          if(plan)orbit=plan
        }else if(kind==='portrait'){
          views.unshift(job)
          if(views.length>2)views.pop()
          job.portrait=plan
        }else if(kind==='moving'){
          job.moving=plan
          job.done=true
          job=null
        }
        if(kind!=='continue'&&!dragging)redraw()
        schedule()
      }
      worker.onerror=worker.onmessageerror=fail
      post({scale,source:input})
    }catch(e){fail(e)}
  }
  function prepareTurn(){
    if(!requested&&worker&&!busy&&orbit.words.length>2*turnBudget*1.15){
      requested=true
      post({turnBudget,scale})
    }
  }
  function schedule(){
    if(!worker||busy||dragging)return
    const delay=settled-performance.now()
    // If a turn stops, prioritize the new portrait over extra motion
    // coverage for the camera we just left.
    if(job&&sameScale(job.scale,scale)&&dot(job.direction,latest)>=(delay>0?turn:close)){
      post({pass:job.pass++})
      return
    }
    if(delay<=0&&!sameScale(Math.min(1,orbitScale),Math.min(1,scale))){
      job=null
      post({zoom:true,scale})
      return
    }
    clearTimeout(timer)
    if(delay>0){
      timer=setTimeout(schedule,delay)
      return
    }
    if(views.some(v=>v.done&&sameScale(v.scale,scale)&&dot(v.direction,latest)>=close)){
      prepareTurn()
      redraw()
      return
    }
    job={scale,direction:latest.slice(),pass:0}
    post({direction:job.direction,scale})
  }
  function select(axis,moving,groom,density=1750,underLoad=false,drag=false){
    // This draw already consumes any pending worker or transition update.
    if(frame){cancelAnimationFrame(frame);frame=0}
    const released=dragging&&!drag
    dragging=drag
    scale=strandScale(density)
    if(failed)return false
    latest[0]=axis.x;latest[1]=axis.y;latest[2]=axis.z
    const key=[u.rootLengths.value.version,u.finish.value.x,u.rootFade.value,u.rootFeather.value,
      u.tipFullness.value,groom.stiffness,groom.damping,groom.wind]
    if(!signature||key.some((v,i)=>v!==signature[i])){
      stop()
      settings=groom
      refresh=setTimeout(start,signature?160:0)
      signature=key
    }
    const now=performance.now()
    const jumped=anchor&&dot(anchor,latest)<cut
    if(released||!anchor||dot(anchor,latest)<1-1e-10||!sameScale(anchorScale,scale)){
      anchorScale=scale
      if(anchor){
        if(dot(anchor,latest)<.99998)turningUntil=now+90
        settled=now+120
      }
      anchor=latest.slice()
      schedule()
    }
    let best,score=-1
    // Do not start a portrait handoff on every revolution through the
    // cached angle. The orbit draw already covers the whole head.
    if(!dragging&&now>=turningUntil)for(const v of views){
      if(!sameScale(v.scale,scale))continue
      const d=dot(v.direction,latest)
      if(d>score){score=d;best=v}
    }
    const portrait=best&&score>=close&&!moving&&best.portrait
    const fastTurn=(dragging||underLoad&&now<turningUntil)&&orbit.words.length>2*turnBudget*1.15
    if(fastTurn)prepareTurn()
    const cover=fastTurn&&quick||orbit
    const plan=portrait||(best&&score>=turn&&best.moving)||cover
    // Never carry front-only coverage through a large camera cut.
    const duration=jumped||plan===cover&&best&&score<cut?0:plan===cover?80:125
    const changed=transition.advance(plan,now,duration)
    if(transition.pending&&!dragging)redraw()
    return changed
  }
  return {order,select,get ready(){return !failed&&!!transition.target},
    get orbiting(){return transition.target===orbit||transition.target===quick},
    get failed(){return failed},
    dispose(){
      release()
      if(frame)cancelAnimationFrame(frame)
      order.dispose()
    }}
}
