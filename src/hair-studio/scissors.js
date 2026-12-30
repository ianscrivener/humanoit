import * as T from 'three'
import {N} from './curves.js'
import {fiberKey,commitTrim} from './trim.js'

// Capture opaque surfaces once per drag. Depth follows the active camera,
// including orthographic views. Exclude transparent hair and helper overlays.
function sceneDepth({renderer,camera,scene},w,h){
  const width=Math.ceil(w),height=Math.ceil(h)
  const target=new T.WebGLRenderTarget(width,height)
  const depth=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking,side:T.DoubleSide})
  const pixels=new Uint8Array(width*height*4),hidden=[]
  const prev=renderer.getRenderTarget(),material=scene.overrideMaterial,background=scene.background
  try{
    scene.traverseVisible(o=>{
      if(o.material&&(!o.isMesh||o.material.depthWrite===false||o.material.visible===false))hidden.push(o)
    })
    for(const o of hidden)o.visible=false
    scene.overrideMaterial=depth
    scene.background=new T.Color(0xffffff)
    renderer.setRenderTarget(target)
    renderer.clear()
    renderer.render(scene,camera)
    renderer.readRenderTargetPixels(target,0,0,width,height,pixels)
  }finally{
    renderer.setRenderTarget(prev)
    scene.overrideMaterial=material;scene.background=background
    for(const o of hidden)o.visible=true
    depth.dispose();target.dispose()
  }
  const m=camera.projectionMatrixInverse.elements
  return (x,y)=>{
    if(x<0||y<0||x>=w||y>=h)return -Infinity
    const i=4*((height-1-Math.floor(y))*width+Math.floor(x))
    if(pixels[i]===255&&pixels[i+1]===255&&pixels[i+2]===255&&pixels[i+3]===255)return Infinity
    const z=(pixels[i]+(pixels[i+1]+(pixels[i+2]+pixels[i+3]/255)/256)/256)/128-1
    return -(m[10]*z+m[14])/(m[11]*z+m[15])
  }
}

export function project(stage,studio,w,h){
  const depth=sceneDepth(stage,w,h)
  const {camera}=stage,{fibers}=studio.view
  const local=new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse,studio.root.matrixWorld)
  const a=fibers.out.slice(),v=new T.Vector3()
  for(let i=0;i<a.length;i+=3){
    const j=i/3%N
    if(j){
      const u=Math.min(1,j/4)
      if(a[i+1]<=1.53)studio.contact.project(a,i,.006)
      studio.scalp.project(a,i,.00055+.00225*u*u*(3-2*u))
    }
    v.fromArray(a,i).applyMatrix4(local)
    a[i+2]=-v.z
    v.applyMatrix4(camera.projectionMatrix)
    a[i]=(1+v.x)*w*.5;a[i+1]=(1-v.y)*h*.5
  }
  const perspective=camera.isPerspectiveCamera
  return {points:a,perspective,depth,fibers,base:studio.base,zones:studio.styled.zones,w,h,
    tiles:segmentTiles(a,w,h,perspective)}
}

export function segmentTiles(p,w,h,perspective,size=32){
  const cols=Math.max(1,Math.ceil(w/size)),rows=Math.max(1,Math.ceil(h/size)),cells=cols*rows
  const count=p.length/3,box=new Int32Array(count*4),starts=new Uint32Array(cells+1),always=[]
  const col=x=>Math.min(cols-1,Math.max(0,Math.floor(x/size))),row=y=>Math.min(rows-1,Math.max(0,Math.floor(y/size)))
  for(let k=1;k<count;k++){
    box[4*k]=-1
    if(!(k%N))continue
    const i=3*k,ax=p[i-3],ay=p[i-2],bx=p[i],by=p[i+1]
    if(perspective&&(p[i-1]<=0||p[i+2]<=0))continue
    if(!(Number.isFinite(ax)&&Number.isFinite(ay)&&Number.isFinite(bx)&&Number.isFinite(by))){always.push(k);continue}
    const a=col(Math.min(ax,bx)),b=col(Math.max(ax,bx)),c=row(Math.min(ay,by)),d=row(Math.max(ay,by))
    if((b-a+1)*(d-c+1)>64){always.push(k);continue}
    box[4*k]=a;box[4*k+1]=b;box[4*k+2]=c;box[4*k+3]=d
    for(let y=c;y<=d;y++)for(let x=a;x<=b;x++)starts[x+y*cols+1]++
  }
  for(let c=0;c<cells;c++)starts[c+1]+=starts[c]
  const items=new Uint32Array(starts[cells]),fill=starts.slice(0,-1)
  for(let k=1;k<count;k++){
    if(box[4*k]<0)continue
    for(let y=box[4*k+2];y<=box[4*k+3];y++)for(let x=box[4*k];x<=box[4*k+1];x++)items[fill[x+y*cols]++]=k
  }
  const mask=new Int32Array((count+31)>>5),found=new Uint32Array(count),fibers=new Uint32Array(Math.ceil(count/N))
  function segments(left,top,right,bottom){
    if(!(left<=right&&top<=bottom))return null
    const a=col(left),b=col(right),c=row(top),d=row(bottom)
    if(2*(b-a+1)*(d-c+1)>cells)return null
    let lo=mask.length,hi=-1
    const mark=k=>{
      const word=k>>5
      mask[word]|=1<<(k&31)
      if(word<lo)lo=word
      if(word>hi)hi=word
    }
    for(let y=c;y<=d;y++)for(let x=a;x<=b;x++)for(let id=starts[x+y*cols],end=starts[x+y*cols+1];id<end;id++)mark(items[id])
    for(const k of always)mark(k)
    let size=0
    for(let word=lo;word<=hi;word++){
      let bits=mask[word]
      if(!bits)continue
      mask[word]=0
      while(bits){
        const low=bits&-bits
        bits^=low
        found[size++]=(word<<5)|(31-Math.clz32(low))
      }
    }
    return found.subarray(0,size)
  }
  return {segments,fibers(left,top,right,bottom){
    const list=segments(left,top,right,bottom)
    if(!list)return null
    let size=0
    for(const k of list){
      const fiber=Math.floor(k/N)
      if(!size||fibers[size-1]!==fiber)fibers[size++]=fiber
    }
    return fibers.subarray(0,size)
  }}
}

// Intersect the blade with actual fiber segments, including mid-segment
// hits. Compare depths locally along the line, not across the whole stroke.
export function crossings({points:p,perspective,depth,fibers,base,zones,tiles},start,end,zone=0,reach=.03,guideFilter){
  const dx=end.x-start.x,dy=end.y-start.y,length=Math.hypot(dx,dy)
  const hits=new Map()
  if(length<3)return hits
  const near=new Float32Array(Math.ceil(length)+1).fill(Infinity),candidates=[]
  const left=Math.min(start.x,end.x),right=Math.max(start.x,end.x)
  const top=Math.min(start.y,end.y),bottom=Math.max(start.y,end.y)
  const list=tiles?.segments(left,top,right,bottom)
  for(let item=list?0:1,last=list?list.length:p.length/3;item<last;item++){
    const i=3*(list?list[item]:item),j=i/3%N
    if(!j)continue
    const ax=p[i-3],ay=p[i-2],bx=p[i],by=p[i+1]
    if(ax<left&&bx<left||ax>right&&bx>right||ay<top&&by<top||ay>bottom&&by>bottom)continue
    const sx=bx-ax,sy=by-ay,x=ax-start.x,y=ay-start.y
    const det=dx*sy-dy*sx
    if(Math.abs(det)<1e-8)continue
    const u=(x*sy-y*sx)/det,v=(x*dy-y*dx)/det
    if(u<0||u>1||v<0||v>1)continue
    const z0=p[i-1],z1=p[i+2]
    if(perspective&&(z0<=0||z1<=0))continue
    const f=perspective?v*z0/((1-v)*z1+v*z0):v,z=z0+(z1-z0)*f
    if(z>depth(start.x+u*dx,start.y+u*dy)+.0005)continue
    const slot=Math.round(u*length),id=Math.floor(i/(3*N))
    near[slot]=Math.min(near[slot],z)
    const guide=fibers.ids[id]
    if((zone&&zones[guide]!==zone)||(guideFilter&&!guideFilter.has(guide)))continue
    const a=fibers.times?.[i/3-1]??j-1,b=fibers.times?.[i/3]??j
    const t=a+(b-a)*f
    if(t>.0001&&t<(fibers.times?.[(id+1)*N-1]??N-1)-.0001)candidates.push({id,slot,z,t,u})
  }
  for(const {id,slot,z,t,u} of candidates){
    // Keep a thin surface layer of the many translucent fibers in a lock.
    if(z>near[slot]+reach)continue
    const key=fiberKey(base,fibers.ids.length,id)
    if(!hits.has(key)||t<hits.get(key).t)hits.set(key,{t,u})
  }
  return hits
}

// The round Cut brush and straight blade share the same frozen projection,
// preview, cancellation and single undo checkpoint on release.
export function scissors(ctx,ui,brush){
  const {stage}=ctx,studio=stage.figure.studio,canvas=stage.renderer.domElement
  const line=document.createElement('canvas'),g=line.getContext('2d')
  const abort=new AbortController(),opts={capture:true,signal:abort.signal}
  line.className='groom-blade';line.hidden=true;document.body.append(line)
  canvas.classList.add('scissors-active')
  let drag
  function cancel(){
    if(!drag)return
    const {pointer,orbit}=drag
    drag=null;line.hidden=true;stage.orbit.enabled=orbit
    if(canvas.hasPointerCapture(pointer))canvas.releasePointerCapture(pointer)
  }
  function preview(e){
    const {start,rect,projection,sweep}=drag
    const end={x:e.clientX-rect.left,y:e.clientY-rect.top}
    g.clearRect(0,0,rect.width,rect.height)
    const hits=sweep?sweep(end):crossings(projection,start,end,ui.zone,ui.cutDepth*.001,ui.guideFilter)
    g.fillStyle='#73ffdd'
    if(sweep){
      for(const {x,y} of hits.values())g.fillRect(x-1.5,y-2,3,4)
    }else{
      const dx=end.x-start.x,dy=end.y-start.y
      g.beginPath();g.moveTo(start.x,start.y);g.lineTo(end.x,end.y)
      g.setLineDash([]);g.lineWidth=3;g.strokeStyle='#191529ba';g.stroke()
      g.setLineDash([5,4]);g.lineWidth=1.5;g.strokeStyle='white';g.stroke()
      for(const {u} of hits.values())g.fillRect(start.x+u*dx-1.5,start.y+u*dy-2,3,4)
    }
    const label=hits.size+' strand'+(hits.size===1?'':'s')
    const x=Math.max(0,Math.min(rect.width-110,end.x+12)),y=Math.max(0,Math.min(rect.height-26,end.y-34))
    g.fillStyle='#181727ee';g.beginPath();g.roundRect(x,y,110,26,6);g.fill()
    g.font='600 12px system-ui';g.fillStyle=hits.size?'#73ffdd':'white';g.fillText(label,x+10,y+17)
    return hits
  }
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.altKey||drag||!studio.root.visible||!studio.view?.mesh.visible)return
    e.stopImmediatePropagation()
    if(ui.guideFilter?.size===0)return
    if(stage.model?.preview||stage.model?.hairPlayback)return ctx.notify('Pause playback before cutting hair.')
    // Number controls commit on blur. Read the new radius/depth and any
    // newly fitted curves before freezing the stroke, even without Enter.
    if(document.activeElement?.matches('.groom-studio input[type=number]'))document.activeElement.blur()
    if(abort.signal.aborted)return
    studio.stop()
    const rect=canvas.getBoundingClientRect(),start={x:e.clientX-rect.left,y:e.clientY-rect.top}
    const ratio=devicePixelRatio
    line.width=Math.ceil(rect.width*ratio);line.height=Math.ceil(rect.height*ratio)
    Object.assign(line.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'})
    g.scale(ratio,ratio)
    drag={pointer:e.pointerId,orbit:stage.orbit.enabled,rect,start,view:studio.view,filter:ui.guideFilter}
    stage.orbit.enabled=false;canvas.setPointerCapture(e.pointerId)
    try{
      stage.render()
      drag.projection=project(stage,studio,rect.width,rect.height)
      if(brush){
        drag.sweep=brush(e,drag.projection,start)
        preview(e)
      }
      line.hidden=false
    }catch(error){cancel();ctx.error(error)}
  },opts)
  canvas.addEventListener('pointermove',e=>{
    if(drag?.pointer!==e.pointerId)return
    e.stopImmediatePropagation();preview(e)
  },opts)
  canvas.addEventListener('pointerup',e=>{
    if(drag?.pointer!==e.pointerId)return
    e.stopImmediatePropagation()
    if(drag.view!==studio.view||drag.filter!==ui.guideFilter)return cancel()
    const hits=preview(e)
    cancel()
    if(!hits.size)return ctx.notify(brush?'No visible strands under the brush.':'No visible strands crossed the line.')
    const cuts=Array.from(hits,([key,{t}])=>[key,t])
    let trimmed
    ctx.edit(s=>{trimmed=s.look.groom;commitTrim(trimmed,cuts)})
    if(brush&&trimmed===ctx.s.look.groom)ctx.notify('Trimmed '+hits.size+' strand'+(hits.size===1?'':'s')+'.')
  },opts)
  for(const event of ['pointercancel','lostpointercapture'])canvas.addEventListener(event,e=>{
    if(drag?.pointer===e.pointerId)cancel()
  },opts)
  window.addEventListener('keydown',e=>{if(drag&&e.key==='Escape'){e.stopImmediatePropagation();cancel()}},opts)
  // Clicking the canvas blurs the last toolbar control after pointerdown.
  // Only leaving the window should cancel a stroke.
  window.addEventListener('blur',cancel,{signal:abort.signal})
  window.addEventListener('resize',cancel,opts)
  return ()=>{cancel();abort.abort();line.remove();canvas.classList.remove('scissors-active')}
}
