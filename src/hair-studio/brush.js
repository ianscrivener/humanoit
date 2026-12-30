import * as T from 'three'
import {N,guides,style,accentMask} from './curves.js'
import {scissors} from './scissors.js'
import {hairLayer,projectLocks,pickLocks,lockSweep} from './lock-picker.js'
import {rootLine} from './root-line.js'
import {fiberKey} from './trim.js'

// First intersection from root to tip with the circular end of the stroke.
function disk(x,y,dx,dy,r){
  const c=x*x+y*y-r*r
  if(c<=0)return 0
  const b=x*dx+y*dy,d=b*b-c*(dx*dx+dy*dy)
  return b>=0||d<0?Infinity:c/(Math.sqrt(d)-b)
}

// In coordinates along and across the cursor path, the swept brush consists
// of two disks and a strip. Intersect the fiber with all three so a fast
// drag works between pointer events, including when both events miss hair.
function entry(x,y,dx,dy,r,length){
  const first=disk(x,y,dx,dy,r)
  if(!length||!first)return first
  if(x>=0&&x<=length&&Math.abs(y)<=r)return 0
  const t=(Math.sign(y)*r-y)/dy,along=x+t*dx
  const side=t>=0&&along>=0&&along<=length?t:Infinity
  return Math.min(first,side,disk(x-length,y,dx,dy,r))
}

export function cutSweep(projection,start,radius,zone=0,reach=.03,guideFilter){
  const {points:p,perspective,depth,fibers,base,zones,w,h,tiles}=projection
  const {times,ids}=fibers,front=hairLayer(projection),hits=new Map()
  let last
  return end=>{
    const from=last??start
    if(last&&last.x===end.x&&last.y===end.y)return hits
    last=end
    const dx=end.x-from.x,dy=end.y-from.y,length=Math.hypot(dx,dy)
    const cos=length?dx/length:1,sin=length?dy/length:0
    const left=Math.min(from.x,end.x)-radius,right=Math.max(from.x,end.x)+radius
    const top=Math.min(from.y,end.y)-radius,bottom=Math.max(from.y,end.y)+radius
    const list=tiles?.fibers(left,top,right,bottom)
    for(let item=0,last=list?list.length:ids.length;item<last;item++){
      const id=list?list[item]:item
      if((zone&&zones[ids[id]]!==zone)||(guideFilter&&!guideFilter.has(ids[id])))continue
      const key=fiberKey(base,ids.length,id),offset=id*N
      const limit=hits.get(key)?.t??times?.[offset+N-1]??N-1
      for(let j=1;j<N;j++){
        const k=offset+j,i=k*3,a=times?.[k-1]??j-1
        if(a>=limit-.0001)break
        const ax=p[i-3],ay=p[i-2],bx=p[i],by=p[i+1],z0=p[i-1],z1=p[i+2]
        if(ax<left&&bx<left||ax>right&&bx>right||ay<top&&by<top||ay>bottom&&by>bottom||perspective&&(z0<=0||z1<=0))continue
        const sx=bx-ax,sy=by-ay,x=ax-from.x,y=ay-from.y
        const u=x*cos+y*sin,v=y*cos-x*sin,du=sx*cos+sy*sin,dv=sy*cos-sx*sin
        const first=entry(u,v,du,dv,radius,length)
        if(first>1)continue
        // If the entry is hidden, follow the segment until it emerges or
        // leaves the circle. Convert screen distance to the original sample
        // time, including on a previously shortened follower.
        const step=1/Math.min(Math.max(w,h),Math.max(1,Math.abs(sx),Math.abs(sy)))
        for(let q=first;q<=1;q+=step){
          const along=u+q*du
          if(q>first&&Math.max(-along,along-length,0)**2+(v+q*dv)**2>radius*radius)break
          const px=ax+q*sx,py=ay+q*sy
          const f=perspective?q*z0/((1-q)*z1+q*z0):q,z=z0+f*(z1-z0)
          if(z>depth(px,py)+.0005||z>front(px,py,i)+reach)continue
          // Keep the root even when the circle encloses the whole strand.
          const t=Math.max(.001,a+f*((times?.[k]??j)-a))
          if(t<limit-.0001)hits.set(key,{t,x:px,y:py})
          break
        }
        if(hits.get(key)?.t<limit)break
      }
    }
    return hits
  }
}

// Signed millimetres relative to the global root length. Repainting blends
// toward the requested offset, so a zero brush can erase one lock at a time.
export function paintRoots(groom,hits,offset){
  const values=groom.rootOffsets?.slice()??Array(guides).fill(0)
  for(const [id,weight] of hits){
    const target=typeof offset==='function'?offset(id):offset
    values[id]=Math.round(10*T.MathUtils.lerp(values[id],T.MathUtils.clamp(target,-120,120),weight))/10
  }
  groom.strandDetail=true
  if(values.some(Boolean))groom.rootOffsets=values
  else delete groom.rootOffsets
}

export function brush(ctx,ui,select){
  const stage=ctx.stage,studio=stage.figure.studio,canvas=stage.renderer.domElement
  const ring=document.createElement('div')
  ring.className='groom-cursor';ring.hidden=true;document.body.append(ring)
  const abort=new AbortController(),listen=(event,f)=>canvas.addEventListener(event,f,{capture:true,signal:abort.signal})
  const cutting=ui.tool==='Cut'
  const coloring=ui.tool==='Tint'||ui.tool==='Untint'||ui.tool==='Roots'
  const tracingRoots=ui.tool==='Roots'&&ui.traceRootLine
  if(tracingRoots)canvas.classList.add('scissors-active')
  const playing=()=>stage.model?.preview||stage.model?.hairPlayback
  const cursor=e=>{
    if(tracingRoots)return
    if(ui.tool==='Orbit'||!studio.root.visible||studio.source?.visible||playing()||e.altKey){ring.hidden=true;return}
    const size=2*(cutting?ui.cutSize:ui.size)+'px'
    ring.hidden=false
    Object.assign(ring.style,{left:e.clientX+'px',top:e.clientY+'px',width:size,height:size})
  }
  listen('pointermove',cursor)
  listen('pointerleave',()=>{ring.hidden=true})
  if(cutting){
    const cancel=scissors(ctx,ui,(e,projection,start)=>{
      cursor(e)
      return cutSweep(projection,start,ui.cutSize,ui.zone,ui.cutDepth*.001,ui.guideFilter)
    })
    return ()=>{cancel();abort.abort();ring.remove()}
  }
  const selecting=ui.tool==='Select',painting=selecting||coloring
  const line=painting?document.createElement('canvas'):null
  if(line){line.className='groom-blade';line.hidden=true;document.body.append(line)}
  let drag
  function release(){
    if(!drag)return
    const {pointer,orbit,view,initial}=drag
    drag=null;ring.hidden=true
    if(line){line.hidden=true;line.width=line.height=0}
    stage.orbit.enabled=orbit
    if(canvas.hasPointerCapture(pointer))canvas.releasePointerCapture(pointer)
    if(initial){
      if(studio.view===view&&!playing())studio.stop()
      studio.brush(false)
      stage.render()
    }
  }
  function onDrag(type,handle){
    listen(type,e=>{
      if(!drag||drag.pointer!==e.pointerId)return
      e.stopImmediatePropagation()
      if(e.altKey||drag.view!==studio.view||drag.groom!==ctx.s.look.groom||drag.tool!==ui.tool||
         drag.filter!==ui.guideFilter||!studio.root.visible||studio.source?.visible||playing())return release()
      try{handle({x:e.clientX-drag.rect.left,y:e.clientY-drag.rect.top},e)}
      catch(error){release();ctx.error(error)}
    })
  }
  function stroke(end){
    const {start,tool,hits,rect}=drag
    if(tracingRoots)return {op:tool,hits:Array.from(hits.keys(),id=>[id,1])}
    let weight=0,time=0
    for(const hit of hits.values()){weight+=hit.weight;time+=hit.weight*hit.station}
    const t=T.MathUtils.clamp(time/(weight*(N-1)),0,1),delta=new T.Vector3()
    if(!painting){
      const {camera}=stage,m=camera.projectionMatrix.elements
      const depth=camera.isOrthographicCamera?1:drag.depth
      // Convert a displacement at the visible strand's depth to hair-local
      // metres. A direction transform would normalize away the drag length.
      const local=new T.Matrix4().copy(studio.root.matrixWorld).invert().multiply(camera.matrixWorld)
      delta.set(2*(end.x-start.x)*depth/(m[0]*rect.width),2*(start.y-end.y)*depth/(m[5]*rect.height),0)
      delta.applyMatrix3(new T.Matrix3().setFromMatrix4(local)).clampLength(0,.18)
    }
    return {op:tool,hits:Array.from(hits.values(),v=>[v.id,v.weight]),t,delta:delta.toArray()}
  }
  function preview(end){
    const {groom,view,initial}=drag
    const next=style(studio.base,{...groom,edits:[...groom.edits,stroke(end)]},studio.base.prev)
    const a=view.motion.image.data
    for(let i=0,j=0;i<next.out.length;i+=3,j+=4){
      for(let d=0;d<3;d++){a[j+d]=next.out[i+d]-initial.out[i+d];next.out[i+d]=studio.styled.out[i+d]+a[j+d]}
    }
    view.motion.needsUpdate=true
    if(view.guides.visible)view.paint(next.out)
    stage.render()
  }
  listen('pointerdown',e=>{
    if(studio.source?.visible||ui.tool==='Orbit'||e.button!==0||e.altKey||!studio.root.visible||!studio.view||drag)return
    e.stopImmediatePropagation()
    if(!selecting&&ui.guideFilter?.size===0)return
    if(playing())return ctx.notify('Pause playback before editing hair.')
    if(document.activeElement?.matches('.groom-studio input[type=number]'))document.activeElement.blur()
    if(abort.signal.aborted)return
    studio.stop()
    const rect=canvas.getBoundingClientRect(),start={x:e.clientX-rect.left,y:e.clientY-rect.top}
    const groom=ctx.s.look.groom
    drag={pointer:e.pointerId,rect,start,groom,tool:ui.tool,filter:ui.guideFilter,view:studio.view,orbit:stage.orbit.enabled}
    try{
      stage.orbit.enabled=false;canvas.setPointerCapture(e.pointerId)
      stage.render()
      const projection=projectLocks(stage,studio,rect.width,rect.height)
      if(painting){
        // A new selection can add to an existing one. All editing tools
        // remain constrained by the current group, including an empty set.
        const options=selecting?{...ui,strength:100,guideFilter:undefined}:ui
        drag.sweep=tracingRoots?rootLine(projection,start,ui,groom):lockSweep(projection,start,options)
        drag.hits=drag.sweep(start)
        drag.mark=paintPreview(line,rect,projection,drag.sweep.path)
        drag.mark(start,drag.hits)
      }else{
        const hits=pickLocks(projection,start,ui)
        if(!hits.length)return release()
        drag.hits=new Map(hits.map(v=>[v.id,v]))
        drag.depth=hits[0].depth
        drag.initial=style(studio.base,groom,studio.base.prev)
        studio.brush(true)
      }
    }catch(error){release();ctx.error(error)}
  })
  onDrag('pointermove',end=>{
    if(painting)drag.mark(end,drag.sweep(end))
    else preview(end)
  })
  onDrag('pointerup',(end,e)=>{
    if(painting)drag.sweep(end)
    const {hits,groom,initial}=drag
    const edit=hits.size&&!selecting?stroke(end):null
    release()
    if(!hits.size)return
    if(selecting)return select?.(new Set(hits.keys()),e)
    if((edit.op==='Comb'||edit.op==='Grab')&&!edit.delta.some(Boolean))return
    if(initial){
      // A clamped length, a straight lock or an already pinned guide can
      // leave both the shape and hold unchanged. Keep undo for real edits.
      const next=style(studio.base,{...groom,edits:[...groom.edits,edit]},studio.base.prev)
      if(next.holds.every((v,i)=>v===initial.holds[i])&&next.out.every((v,i)=>v===initial.out[i]))return
    }
    if(edit.op==='Tint'||edit.op==='Untint'){
      const weights=accentMask(groom),target=edit.op==='Tint'?1:0
      if(edit.hits.every(([id,w])=>Math.fround(weights[id]+(target-weights[id])*w)===weights[id]))return
    }
    const offset=tracingRoots?id=>hits.get(id).offset:ui.rootShift
    if(edit.op==='Roots'){
      const next={rootOffsets:groom.rootOffsets}
      paintRoots(next,edit.hits,offset)
      if(edit.hits.every(([id])=>(groom.rootOffsets?.[id]??0)===(next.rootOffsets?.[id]??0)))return
    }
    ctx.edit(s=>{
      if(edit.op==='Roots')paintRoots(s.look.groom,edit.hits,offset)
      else s.look.groom.edits.push(edit)
    },'commit',{panel:coloring})
  })
  for(const event of ['pointercancel','lostpointercapture'])listen(event,e=>{if(drag?.pointer===e.pointerId)release()})
  const opts={signal:abort.signal}
  window.addEventListener('blur',release,opts)
  window.addEventListener('resize',release,opts)
  window.addEventListener('keydown',e=>{
    if(drag&&(e.key==='Escape'||e.key==='Alt')){e.stopImmediatePropagation();release()}
  },{...opts,capture:true})
  return ()=>{
    release();abort.abort();line?.remove();ring.remove()
    if(tracingRoots)canvas.classList.remove('scissors-active')
  }
}

// Keep markers on the overlay until release. Do not change pigment or
// selection just to preview which visible fibers the brush has reached.
function paintPreview(canvas,rect,{points},path){
  const g=canvas.getContext('2d'),ratio=devicePixelRatio
  canvas.width=Math.ceil(rect.width*ratio);canvas.height=Math.ceil(rect.height*ratio)
  Object.assign(canvas.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'})
  canvas.hidden=false
  g.scale(ratio,ratio)
  return (end,hits)=>{
    g.clearRect(0,0,rect.width,rect.height)
    if(path){
      g.beginPath()
      for(const p of path)g.lineTo(p.x,p.y)
      g.lineJoin='round'
      g.lineWidth=3;g.strokeStyle='#191529ba';g.stroke()
      g.lineWidth=1.5;g.strokeStyle='white';g.stroke()
    }
    g.beginPath()
    for(const {x,y,segment,fiber,screenFraction:t} of hits.values()){
      const k=3*(fiber*N+segment)
      const dx=points[k+3]-points[k],dy=points[k+4]-points[k+1],s=7/Math.max(1,Math.hypot(dx,dy))
      const a=Math.min(s,t),b=Math.min(s,1-t)
      g.moveTo(x-a*dx,y-a*dy);g.lineTo(x+b*dx,y+b*dy)
    }
    g.lineCap='round'
    g.lineWidth=3;g.strokeStyle='#191529a0';g.stroke()
    g.lineWidth=1.5;g.strokeStyle='#73ffdd';g.stroke()
    const x=Math.max(0,Math.min(rect.width-104,end.x+12)),y=Math.max(0,Math.min(rect.height-26,end.y-34))
    g.fillStyle='#181727ee';g.beginPath();g.roundRect(x,y,104,26,6);g.fill()
    g.font='600 12px system-ui';g.fillStyle=hits.size?'#73ffdd':'white'
    g.fillText(hits.size+' guide'+(hits.size===1?'':'s'),x+10,y+17)
  }
}
