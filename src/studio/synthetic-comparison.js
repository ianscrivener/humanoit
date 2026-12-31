// The synthetic treatment is only a deterministic pixel comparison.
// A new viewport revision invalidates every pending result.
export function frameGate(){
  let revision=0,closed=false
  return {
    invalidate:()=>++revision,
    begin:()=>{closed=false;return ++revision},
    current:id=>!closed&&id===revision,
    close:()=>{closed=true;++revision}
  }
}

export function syntheticPixels(bytes,intensity=.65){
  const out=new Uint8ClampedArray(bytes)
  for(let i=0;i<out.length;i+=4){
    out[i]=Math.round(out[i]*(1-.12*intensity)+20*intensity)
    out[i+1]=Math.round(out[i+1]*(1-.08*intensity)+10*intensity)
  }
  return out
}

export function mountSyntheticComparison(host,source){
  const holder=document.createElement('aside')
  holder.dataset.syntheticComparison=''
  holder.style.cssText='position:absolute;inset:0;box-sizing:border-box;padding:14px 15px;display:flex;flex-direction:column;align-items:flex-end;justify-content:flex-end;gap:6px;z-index:20;pointer-events:none'
  host.append(holder)
  const root=holder.attachShadow({mode:'open'})
  root.innerHTML=`<style>
    :host{font:500 12px/1.4 system-ui;color:#fdf2df;letter-spacing:.01em}
    button{font:inherit;color:inherit;border:1px solid #645047;background:#312824;border-radius:6px;padding:6px 10px;cursor:pointer}
    button:hover{background:#59423a}button:disabled{opacity:.55;cursor:default}
    button:focus-visible,input:focus-visible{outline:2px solid #ffb585}
    #panel{pointer-events:auto;box-sizing:border-box;width:min(290px,100%);min-height:0;overflow:auto;padding:12px;border:1px solid #655049;border-radius:10px;background:#211d1cf7}
    p{margin:6px 0 9px;color:#ccbcb2}label{display:flex;align-items:center;gap:7px;margin:9px 0}
    input[type=range]{flex:1;min-width:50px;accent-color:#f0ac8a}output{display:block;margin-top:8px;color:#f5c79f;overflow-wrap:anywhere}
    #toolbar{pointer-events:none;display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px;max-width:100%;flex:none}
    #toolbar>*{pointer-events:auto;box-sizing:border-box;max-width:100%}
    #splitRow{white-space:nowrap;background:#211d1ce8;border-radius:6px;padding:4px 10px;margin:0;min-width:0}
    #splitRow input{width:100px;min-width:0}[hidden]{display:none!important}
  </style>
  <section id="panel" hidden aria-label="Synthetic comparison controls">
    <strong>Synthetic comparison</strong><p>Deterministic color treatment of the current viewport only. Project and export are unchanged.</p>
    <label>Strength <input id="strength" aria-label="Comparison strength" type="range" min="0" max="100" value="65"></label>
    <label><input id="follow" type="checkbox" checked>Follow settled viewport changes</label>
    <button id="run">Compare</button> <button id="reset">Original</button>
    <button id="hide">Minimize</button><output id="report" aria-live="polite">Ready</output>
  </section>
  <div id="toolbar"><label id="splitRow" hidden>Original <input id="split" aria-label="Original and comparison split" type="range" min="0" max="100" value="50"> Treated</label>
  <button id="open" aria-expanded="false">Synthetic comparison</button></div>`
  const $=name=>root.getElementById(name),gate=frameGate(),events=new AbortController()
  const listen=(target,name,handler,options={})=>target.addEventListener(name,handler,{...options,signal:events.signal})
  let overlay=null,original=null,treated=null,sourceOpacity=null,enabled=false,disposed=false,timer=0,pending=0
  const message=value=>{$('report').textContent=value}
  const split=()=>{
    if(!overlay||!original||!treated)return
    const context=overlay.getContext('2d')
    const edge=Math.round(overlay.width*Number($('split').value)/100)
    context.clearRect(0,0,overlay.width,overlay.height)
    context.drawImage(original,0,0)
    // Replace the treated rectangle, including alpha, at a single integer
    // boundary. Separate CSS clip paths can overlap on a fractional pixel.
    if(edge<overlay.width)context.putImageData(treated,0,0,edge,0,overlay.width-edge,overlay.height)
  }
  function removeOverlay(){
    // Opacity keeps the real canvas in layout and hit testing. Restore its
    // exact inline value and priority on every exit, even after a failed draw.
    if(sourceOpacity){
      const {value,priority}=sourceOpacity
      if(value)source.style.setProperty('opacity',value,priority)
      else source.style.removeProperty('opacity')
      sourceOpacity=null
    }
    for(const canvas of [overlay,original])if(canvas){canvas.remove();canvas.width=canvas.height=0}
    overlay=original=treated=null
    $('splitRow').hidden=true
  }
  function clearPending(){
    clearTimeout(timer);timer=0
    if(pending)cancelAnimationFrame(pending)
    pending=0;$('run').disabled=false
  }
  function queue(){
    clearTimeout(timer);timer=0
    if(enabled&&!disposed&&$('follow').checked&&!document.hidden)timer=setTimeout(()=>{timer=0;draw()},160)
  }
  function invalidate(){
    if(disposed||!enabled)return
    gate.invalidate();clearPending();removeOverlay()
    message('Viewport changed. Waiting for a fresh comparison.')
    queue()
  }
  function stop(){
    enabled=false;gate.close();clearPending();removeOverlay()
    $('follow').checked=false;message('Original viewport')
  }
  function menu(show){$('panel').hidden=!show;$('open').setAttribute('aria-expanded',String(show))}
  function draw(){
    if(disposed||!enabled||document.hidden||!source.isConnected)return
    clearPending();removeOverlay()
    const id=gate.begin()
    $('run').disabled=true;message('Preparing comparison…')
    pending=requestAnimationFrame(()=>{
      pending=0
      if(!gate.current(id)||disposed||!enabled||document.hidden||!source.isConnected){$('run').disabled=false;return}
      let out,before
      try{
        if(source.width<1||source.height<1)throw Error('Wait for the viewport to finish loading.')
        // Keep the display-only work bounded even on very large monitors.
        const factor=Math.min(1,2048/Math.max(source.width,source.height),Math.sqrt(2e6/(source.width*source.height)))
        out=document.createElement('canvas');before=document.createElement('canvas')
        out.width=before.width=Math.max(1,Math.round(source.width*factor))
        out.height=before.height=Math.max(1,Math.round(source.height*factor))
        const beforeContext=before.getContext('2d')
        if(!beforeContext)throw Error('Original display canvas is unavailable.')
        beforeContext.drawImage(source,0,0,before.width,before.height)
        const context=out.getContext('2d',{willReadFrequently:true})
        if(!context)throw Error('Comparison canvas is unavailable.')
        context.drawImage(before,0,0,out.width,out.height)
        const pixels=context.getImageData(0,0,out.width,out.height)
        pixels.data.set(syntheticPixels(pixels.data,Number($('strength').value)/100))
        if(!gate.current(id)||!enabled||disposed)return
        const rect=source.getBoundingClientRect(),box=host.getBoundingClientRect()
        out.dataset.syntheticFrame=''
        out.setAttribute('aria-label','Synthetic comparison result')
        const displayStyle='position:absolute;inset:auto;z-index:5;pointer-events:none;left:'+(rect.x-box.x)+'px;top:'+(rect.y-box.y)+'px;width:'+rect.width+'px;height:'+rect.height+'px;display:block;opacity:'+getComputedStyle(source).opacity
        out.style.cssText=displayStyle
        overlay=out;original=before;treated=pixels;split()
        // A single combined display canvas replaces the visible source, so
        // translucent pixels are composited exactly once against the host.
        sourceOpacity={value:source.style.getPropertyValue('opacity'),priority:source.style.getPropertyPriority('opacity')}
        source.style.setProperty('opacity','0','important')
        host.append(out);$('splitRow').hidden=false
        message('Comparison '+out.width+' × '+out.height+' · synthetic treatment')
      }catch(error){
        enabled=false;gate.close();removeOverlay();message(error.message||'Comparison unavailable.')
      }finally{
        if(out&&out!==overlay)out.width=out.height=0
        if(before&&before!==original)before.width=before.height=0
        $('run').disabled=false
      }
    })
  }
  listen($('open'),'click',()=>menu($('panel').hidden))
  listen($('hide'),'click',()=>menu(false))
  listen($('split'),'input',split)
  listen($('strength'),'change',()=>{if(enabled)draw()})
  listen($('run'),'click',()=>{enabled=true;draw()})
  listen($('reset'),'click',stop)
  listen($('follow'),'change',()=>{if($('follow').checked){enabled=true;draw()}else{clearTimeout(timer);timer=0}})
  listen(host,'pointerdown',event=>{if(!event.composedPath().includes(holder))invalidate()},{capture:true})
  listen(host,'wheel',event=>{if(!event.composedPath().includes(holder))invalidate()},{passive:true,capture:true})
  listen(document,'input',event=>{if(!event.composedPath().includes(holder))invalidate()},{capture:true})
  listen(document,'click',event=>{if(!event.composedPath().includes(holder)&&!host.contains(event.target))invalidate()},{capture:true})
  listen(document,'keydown',event=>{if(event.key==='Escape'&&(!$('panel').hidden||enabled)){stop();menu(false)}})
  listen(window,'resize',invalidate)
  listen(window,'pagehide',stop)
  listen(document,'visibilitychange',()=>{if(document.hidden)invalidate();else queue()})
  return {invalidate,stop,dispose(){
    if(disposed)return
    stop();disposed=true;events.abort();holder.remove()
  }}
}
