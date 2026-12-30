import {createElement,PenTool,Spline,Tangent,MousePointer2,Scissors,Pin,FlipHorizontal2} from 'lucide'
import {div,span,h,attr,tool,button,clamp,pressed} from '../app/ui.js'
import {attachmentPoints} from './pattern-tacks.js'
import {validatePattern,sampleEdge,edgeLength,mirrorPanel,splitEdge,removePoint,cutPanel} from './pattern.js'
import {panelBounds,transformPanel,edgeParameter,setLength,seamLength,nextPanelId,dropPanel,reversedSeam} from './draft-tools.js'
import {drawDraft,svgElement} from './draft-render.js'
import './draft.css'

const find=(pattern,id)=>pattern.panels.find(p=>p.id===id)
const buttons=[
  ['edit','Edit',MousePointer2,'Move points, edges and panels. Double-click an edge to add a point.'],
  ['draw','Draw',PenTool,'Place points, then click the first point to close.'],
  ['curve','Curve',Tangent,'Drag an edge to bend it. Use the control handle to adjust.'],
  ['cut','Cut',Scissors,'Click two places on the outline of one panel.'],
  ['sew','Sew',Spline,'Choose the first edge of a seam.'],
  ['pin','Pin',Pin,'Click an edge to pin it, or inside a panel to add a pin.'],
  ['mirror','Mirror',FlipHorizontal2,'Create a mirrored copy of the selected panel.']
]
function num(label,value,aria,apply,min=-1e5,max=1e5){
  const input=attr(h('input'),{'aria-label':aria,type:'number',step:'any',min,max})
  input.value=Number(value.toFixed(2))
  input.onchange=()=>{
    if(input.value===''||!input.checkValidity())input.value=Number(value.toFixed(2))
    else apply(+input.value)
  }
  input.onkeydown=e=>{
    if(e.key==='Escape'){input.value=Number(value.toFixed(2));input.blur()}
    if(e.key==='Enter')input.blur()
  }
  return h('label','draft-value',label,input)
}

export function createDraft({host,onChange,onSelect=()=>{},onWidth=()=>{},onClose}){
  const toolbar=attr(div('draft-toolbar'),{role:'group','aria-label':'Pattern tools'})
  const garment=span('draft-name'),summary=span('draft-summary')
  const top=div('draft-header',garment,summary,onClose&&tool('X','Close pattern',onClose))
  const svg=svgElement('svg',{tabindex:0,class:'draft-svg','aria-label':'2D garment pattern in millimetres',role:'application'})
  const surface=div('draft-paper',svg)
  const status=attr(div('draft-prompt'),{role:'status'})
  const detail=div('draft-detail'),scaleTag=span('draft-zoom')
  const snap=attr(h('select'),{'aria-label':'Pattern snap interval'})
  for(const n of [0,1,5,10,25,50])snap.add(new Option(n?n+' mm':'Off',n))
  snap.value='5'
  const bottom=div('draft-foot',tool('Minus','Zoom pattern out',()=>zoom(.8)),scaleTag,
    tool('Plus','Zoom pattern in',()=>zoom(1.25)),tool('Focus','Fit pattern',fit),
    h('label','','Snap',snap))
  const bar=attr(div('draft-split'),{role:'separator',tabindex:0,'aria-label':'Pattern width','aria-orientation':'vertical'})
  const root=attr(h('section','draft-pane',bar,top,toolbar,surface,status,detail,bottom),{'aria-label':'Pattern editor'})
  root.hidden=true
  host.append(root)
  let pattern,id,source,selection={},mode='edit',drawn=[],pending,cursor,hover,drag,ratio=.44,baseScale=1
  let view={x:0,y:0,scale:1},width=0,height=0,sentWidth=0,autoFit=true,frame=0
  const commands=new Map()
  for(const [key,label,icon,tip] of buttons){
    const b=attr(button(label,()=>key==='mirror'?mirror():activate(key),'','',tip),{'aria-label':label})
    b.prepend(createElement(icon,{width:14,height:14,'stroke-width':1.8,'aria-hidden':'true'}))
    toolbar.append(b);commands.set(key,b)
  }
  const report=px=>{if(px!==sentWidth){sentWidth=px;onWidth(px)}}
  function resize(){
    if(root.hidden)return
    const w=host.clientWidth
    const size=w<385&&onClose?w:Math.round(clamp(w*ratio,Math.min(254,w*.75),Math.max(254,w-150)))
    root.style.width=size+'px'
    bar.setAttribute('aria-valuenow',Math.round(100*size/(w||1)))
    report(Math.min(size,Math.max(0,w-1)))
  }
  function reshape(){
    if(root.hidden)return
    const w=svg.clientWidth,h=svg.clientHeight
    if(!w||!h||width===w&&height===h)return
    if(!autoFit){view.x+=(w-width)/2;view.y+=(h-height)/2}
    width=w;height=h
    if(autoFit)fit()
    else paint()
  }
  const hostObserver=new ResizeObserver(resize),paperObserver=new ResizeObserver(reshape)
  hostObserver.observe(host);paperObserver.observe(surface)
  let resizing=null
  bar.onpointerdown=e=>{
    if(e.button!==0)return
    bar.setPointerCapture(e.pointerId)
    resizing={start:e.clientX,width:root.offsetWidth}
  }
  bar.onpointermove=e=>{
    if(!resizing)return
    ratio=clamp((resizing.width+resizing.start-e.clientX)/host.clientWidth,.2,.82)
    resize()
  }
  bar.onlostpointercapture=()=>{resizing=null}
  bar.ondblclick=()=>{ratio=.44;resize()}
  bar.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return
    ratio=clamp(ratio+(e.key==='ArrowLeft'?.04:-.04),.2,.82)
    resize();e.preventDefault()
  }
  function fit(){
    if(!pattern?.panels.length||!width||!height)return
    const boxes=pattern.panels.map(panelBounds)
    const x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y))
    const w=Math.max(...boxes.map(b=>b.x+b.w))-x,h=Math.max(...boxes.map(b=>b.y+b.h))-y
    baseScale=Math.max(.001,Math.min((width-62)/Math.max(w,1),(height-70)/Math.max(h,1)))
    view={x:(width-baseScale*w)/2-x*baseScale,y:(height-baseScale*h)/2-y*baseScale,scale:baseScale}
    autoFit=true;paint()
  }
  function zoom(amount,x=width/2,y=height/2){
    const scale=clamp(view.scale*amount,.15*baseScale,32*baseScale)
    view.x=x-(x-view.x)*scale/view.scale;view.y=y-(y-view.y)*scale/view.scale
    view.scale=scale;autoFit=false;paint()
  }
  function paint(){
    if(!pattern||root.hidden)return
    const grid=[1,2,5,10,20,50,100,200,500,1000,2000,5000].find(n=>view.scale*n>=14)||5000
    const g=grid*view.scale
    surface.style.backgroundSize=g+'px '+g+'px'
    surface.style.backgroundPosition=view.x+'px '+view.y+'px'
    scaleTag.textContent=Math.round(100*view.scale/baseScale)+'%'
    scaleTag.title='Grid spacing '+grid+' mm · Scroll to zoom · Drag blank space to pan'
    drawDraft(svg,{pattern,view,selection,mode,drawn,pending,cursor,hover})
  }
  function queuePaint(){
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;paint()})
  }
  function prompt(message,error=false){
    let help=buttons.find(([key])=>key===mode)[3]
    if(mode==='cut'&&pending)help='Choose the other end of the cut on this panel.'
    if(mode==='sew'&&pending)help='Choose a second edge. Flip or shorten the seam below.'
    if(mode==='edit'&&selection.edge!=null)help='Drag the edge or enter its length. Shift bypasses snapping.'
    if(mode==='sew'&&!pending&&selection.seam!=null)help='Adjust the seam below. Pick another edge to start sewing.'
    if(mode==='draw'&&drawn.length)help=drawn.length+(drawn.length===1?' point':' points')+' · Click the first to close. Esc cancels.'
    status.textContent=message||help
    status.classList.toggle('error',error)
  }
  function clearGesture(){
    svg.classList.remove('panning')
    pending=cursor=hover=drag=null
    drawn=[]
  }
  function activate(tool){
    if(drag?.before)pattern=drag.before
    clearGesture()
    mode=tool
    svg.focus({preventScroll:true});refresh()
  }
  function select(s,send=true){
    selection={...s,region:s.panel}
    refresh()
    if(send)onSelect({...selection})
  }
  function commit(next,s=selection,refit=false,copySource){
    validatePattern(next)
    pattern=next;selection={...s,region:s.panel}
    clearGesture()
    if(refit)fit()
    refresh()
    // Only publish valid patterns. A pointer drag is one editor undo step.
    const chosen={...selection}
    onChange(next,'commit',copySource?{from:copySource,to:s.panel}:undefined)
    select(chosen)
  }
  function edit(change,refit=false,copySource){
    const next=structuredClone(pattern)
    try{
      const s=change(next,find(next,selection.panel))
      commit(next,s||selection,refit,copySource)
    }catch(err){refresh();prompt(err.message,true)}
  }
  function mirror(){
    edit((next,p)=>{
      if(!p)throw Error('Select a panel to mirror.')
      const copy=mirrorPanel(p,nextPanelId(next,'mirror')),xs=p.points.map(q=>q.x)
      const right=Math.max(...next.panels.map(p=>{const b=panelBounds(p);return b.x+b.w}))
      const pins=(next.pins||[]).filter(q=>q.panel===p.id).map(q=>({...q,panel:copy.id,x:Math.min(...xs)+Math.max(...xs)-q.x}))
      transformPanel(copy,pins,{dx:right-panelBounds(copy).x+60})
      next.panels.push(copy);(next.pins??=[]).push(...pins)
      mode='edit'
      return {panel:copy.id}
    },true,selection.panel)
  }
  function closePanel(){
    if(drawn.length<3){prompt('Place three or more points to close a panel.',true);return}
    edit(next=>{
      const id=nextPanelId(next)
      const p={id,name:'Panel '+(next.panels.length+1),placement:'front',grain:0,points:structuredClone(drawn)}
      next.panels.push(p)
      validatePattern(next);mode='edit'
      return {panel:id}
    })
  }
  function remove(){
    const {panel,point,pin,seam}=selection
    edit(next=>{
      if(seam!=null)next.seams.splice(seam,1)
      else if(pin!=null)next.pins.splice(pin,1)
      else if(point!=null)removePoint(next,panel,point)
      else if(selection.edge!=null)throw Error('Select a corner to remove it.')
      else {dropPanel(next,panel);return {panel:next.panels[0].id}}
      return {panel}
    })
  }
  function insert(panel,edge,t){
    edit(next=>({panel,point:splitEdge(next,panel,edge,clamp(t,.001,.999))}))
  }
  function refresh(){
    if(!pattern||root.hidden)return
    for(const [key,el] of commands)if(key!=='mirror')pressed(el,mode===key)
    svg.dataset.mode=mode
    summary.textContent=pattern.panels.length+(pattern.panels.length===1?' panel':' panels')+' · '+pattern.seams.length+(pattern.seams.length===1?' seam':' seams')
    const {panel,edge,point,pin,seam}=selection,p=find(pattern,panel)
    commands.get('mirror').disabled=!p
    detail.replaceChildren()
    prompt();paint()
    if(mode==='draw'){
      const close=button('Close panel',closePanel,'Check','primary small')
      close.disabled=drawn.length<3
      detail.append(div('draft-row',close,button('Undo point',()=>{drawn.pop();refresh()},'Undo2','link'),button('Cancel',()=>activate('edit'),'X','link')))
      return
    }
    if(!p)return
    const trash=title=>tool('Trash2',title,remove)
    const label=span('draft-caption',p.name||p.id)
    if(seam!=null&&pattern.seams[seam]){
      const pair=pattern.seams[seam]
      const a=seamLength(find(pattern,pair.a.panel),pair.a),b=seamLength(find(pattern,pair.b.panel),pair.b)
      const flip=button('Flip',()=>edit(n=>{
        const q=n.seams[seam].b
        ;[q.start,q.end]=[q.end,q.start]
      }),'ArrowRightLeft','secondary small','Reverse the second seam direction')
      detail.append(div('draft-row',span('draft-caption','Seam '+(seam+1)+' · Δ '+Math.abs(a-b).toFixed(1)+' mm'),flip,trash('Remove seam')))
      for(const key of ['a','b']){
        const q=pair[key],name=key.toUpperCase()
        const field=(label,prop)=>num(label,100*q[prop],'Seam '+name+' '+label+' percent',v=>edit(n=>{n.seams[seam][key][prop]=v/100}),0,100)
        detail.append(div('draft-row',span('draft-caption',name+' · '+(key==='a'?a:b).toFixed(1)+' mm'),field('From','start'),field('To','end'),'%'))
      }
      const joined=pair.strength!==0
      detail.append(div('draft-row',pressed(button(joined?'Sewn':'Open',()=>edit(n=>{
        n.seams[seam].strength=joined?0:1
      }),'','secondary small','Join these edges in NeDO'),joined)))
    }else if(point!=null||pin!=null){
      const pos=(n,p)=>pin!=null?n.pins[pin]:p.points[point]
      const field=key=>num(key.toUpperCase(),pos(pattern,p)[key],(pin!=null?'Pin ':'Point ')+key,v=>edit((n,p)=>{pos(n,p)[key]=v}))
      detail.append(div('draft-row',span('draft-caption',pin!=null?'Pin '+(pin+1):'Point '+(point+1)),
        field('x'),field('y'),'mm',trash(pin!=null?'Remove pin':'Remove point')))
      if(point!=null)detail.append(div('draft-row',label,pressed(button('Pin outgoing edge',()=>edit((n,p)=>{p.points[point].pin=!p.points[point].pin}),'Pin','secondary small'),p.points[point].pin)))
    }else if(edge!=null){
      const a=p.points[edge]
      const length=num('Length',edgeLength(p,edge),'Edge length in millimetres',v=>edit((n,p)=>{setLength(p,edge,v)}),.1)
      const add=button('Split',()=>insert(panel,edge,.5),'Plus','link','Insert a midpoint')
      const reset=button('Straight',()=>edit((n,p)=>{delete p.points[edge].cx;delete p.points[edge].cy}),'RotateCcw','link')
      const matches=pattern.seams.flatMap((s,i)=>[s.a,s.b].some(q=>q.panel===panel&&q.edge===edge)?[i]:[])
      const seams=attr(h('select'),{'aria-label':'Edit seam on edge'})
      seams.add(new Option('Seams',''))
      for(const i of matches)seams.add(new Option('Seam '+(i+1),i))
      seams.onchange=()=>{if(seams.value!=='')select({panel,edge,seam:+seams.value})}
      detail.append(div('draft-row',span('draft-caption','Edge '+(edge+1)),length,'mm',add))
      const pinEdge=pressed(button('Pin edge',()=>edit((n,p)=>{p.points[edge].pin=!a.pin}),'Pin','secondary small'),a.pin)
      detail.append(div('draft-row',pinEdge,a.cx!=null&&reset,matches.length>1?seams:matches.length===1&&button('Seam',()=>select({panel,edge,seam:matches[0]}),'Link2','link')))
      if(a.cx!=null){
        const axis=key=>num(key.toUpperCase(),a[key],'Curve control '+key[1],v=>edit((n,p)=>{p.points[edge][key]=v}))
        detail.append(div('draft-row',span('draft-caption','Curve'),axis('cx'),axis('cy'),'mm'))
      }
    }else{
      const bounds=panelBounds(p)
      const field=(key,name)=>num(key.toUpperCase(),bounds[key],'Panel '+name+' in millimetres',v=>edit((n,p)=>{
        transformPanel(p,attachmentPoints(n),{x:bounds.x,y:bounds.y,[key==='w'?'sx':'sy']:v/bounds[key]})
      },true),.1)
      const grain=num('Grain',p.grain||0,'Grain angle in degrees',v=>edit((n,p)=>{p.grain=v}),-360,360)
      const del=trash('Delete panel and its seams');del.disabled=pattern.panels.length<2
      const name=attr(h('input','draft-panel-name'),{'aria-label':'Panel name',maxlength:80,title:'Rename panel'})
      name.value=p.name||p.id
      name.onchange=()=>edit((n,p)=>{p.name=name.value.trim()||p.name||p.id})
      name.onkeydown=e=>{
        if(e.key==='Escape'){name.value=p.name||p.id;name.blur()}
        if(e.key==='Enter')name.blur()
      }
      const place=attr(h('select'),{'aria-label':'Panel placement'})
      place.add(new Option('Front','front'));place.add(new Option('Back','back'))
      if(pattern.kind!=='skirt'&&!pattern.trousers){
        place.add(new Option('Left arm','leftArm'));place.add(new Option('Right arm','rightArm'))
      }
      place.value=p.placement||'front'
      place.onchange=()=>edit((n,p)=>{p.placement=place.value})
      detail.append(div('draft-row',name,place,del),div('draft-row',span('draft-caption','Size'),field('w','width'),field('h','height'),'mm'),
        div('draft-row',span('draft-caption','Fabric direction'),grain,'°'))
    }
  }

  function target(e){
    const hit=e.target.closest('[data-panel]')
    if(!hit)return {}
    const d=hit.dataset,sel={panel:d.panel}
    for(const key of ['point','edge','handle','pin'])if(key in d)sel[key]=+d[key]
    return sel
  }
  function position(e){
    const r=svg.getBoundingClientRect()
    return {x:(e.clientX-r.left-view.x)/view.scale,y:(e.clientY-r.top-view.y)/view.scale}
  }
  function snapTo(p,e){
    const step=e.shiftKey?0:+snap.value
    return step?{x:Math.round(p.x/step)*step,y:Math.round(p.y/step)*step}:p
  }
  function chooseSeam(hit){
    const {panel,edge}=hit
    if(edge==null){prompt('Pick an outline segment.',true);return}
    if(!pending){
      pending={panel,edge}
      select({panel,edge})
      return
    }
    if(pending.panel===panel&&pending.edge===edge){pending=null;refresh();return}
    const i=pattern.seams.findIndex(s=>[s.a,s.b].some(a=>a.panel===pending.panel&&a.edge===pending.edge)
      &&[s.a,s.b].some(b=>b.panel===panel&&b.edge===edge))
    if(i>=0){pending=null;select({panel,edge,seam:i});return}
    edit(next=>{
      const a={...pending,start:0,end:1}
      const flip=reversedSeam(find(next,a.panel),a.edge,find(next,panel),edge)
      const b={panel,edge,start:flip?1:0,end:flip?0:1}
      next.seams.push({a,b})
      return {panel,edge,seam:next.seams.length-1}
    })
  }
  function cut(hit,pt){
    const {panel,point}=hit,p=find(pattern,panel)
    if(!p||point==null&&hit.edge==null){prompt('Pick a point on the panel outline.',true);return}
    const edge=point??hit.edge,t=point!=null?0:edgeParameter(p,edge,pt)
    const here={panel,edge,t}
    if(!pending){pending=here;select({panel,edge});return}
    if(pending.panel!==panel){prompt('The cut must end on the same panel.',true);return}
    edit(next=>{
      const other=cutPanel(next,panel,pending,here)
      // Separate the two pieces on paper so each side of the cut can
      // be sewn independently. The layout frame follows it in 2D.
      const q=find(next,other),right=Math.max(...next.panels.map(p=>{const b=panelBounds(p);return b.x+b.w}))
      transformPanel(q,attachmentPoints(next),{dx:right-panelBounds(q).x+60})
      mode='edit'
      return {panel:other}
    },true,panel)
  }
  function pinAt(hit,pt){
    const {panel,pin,point,edge}=hit
    if(panel==null)return
    edit(next=>{
      if(pin!=null){next.pins.splice(pin,1);return {panel}}
      if(edge!=null){
        const p=find(next,panel).points[edge]
        p.pin=!p.pin
        return {panel,edge}
      }
      const p=point!=null?find(next,panel).points[point]:pt
      next.pins.push({panel,x:p.x,y:p.y})
      return {panel,pin:next.pins.length-1}
    })
  }
  let lastClick=null
  svg.onpointerdown=e=>{
    if(drag||!pattern)return
    e.preventDefault();svg.focus({preventScroll:true})
    const hit=target(e),pt=position(e),pan=e.button!==0||e.altKey||mode==='edit'&&!hit.panel
    if(!pan){
      if(mode==='draw'){
        const q=snapTo(pt,e)
        if(drawn.length>=3&&Math.hypot(q.x-drawn[0].x,q.y-drawn[0].y)*view.scale<10)closePanel()
        else if(!drawn.length||Math.hypot(q.x-drawn.at(-1).x,q.y-drawn.at(-1).y)>.1){drawn.push(q);refresh()}
        return
      }
      if(mode==='cut'){cut(hit,pt);return}
      if(mode==='sew'){chooseSeam(hit);return}
      if(mode==='pin'){pinAt(hit,pt);return}
      if(mode==='curve'&&hit.edge==null&&hit.handle==null){prompt('Drag an outline to shape it.',true);return}
      const splitCandidate=hit.edge??hit.handle
      if(mode==='edit'&&splitCandidate!=null){
        if(lastClick&&e.timeStamp-lastClick.time<340&&hit.panel===lastClick.panel&&splitCandidate===lastClick.edge&&
          Math.hypot(e.clientX-lastClick.x,e.clientY-lastClick.y)<5){
          insert(hit.panel,splitCandidate,edgeParameter(find(pattern,hit.panel),splitCandidate,pt))
          lastClick=null;return
        }
        lastClick=hit.edge==null?null:{...hit,x:e.clientX,y:e.clientY,time:e.timeStamp}
      }else lastClick=null
    }
    svg.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,pan,start:pt,x:e.clientX,y:e.clientY,hit,view:{...view},before:pattern}
    if(pan)svg.classList.add('panning')
    else select(hit.handle!=null?{panel:hit.panel,edge:hit.handle}:hit)
  }
  svg.onpointermove=e=>{
    if(!pattern)return
    if(!drag){
      if(['draw','cut','sew'].includes(mode)){
        hover=target(e)
        cursor=mode==='draw'?snapTo(position(e),e):position(e)
        queuePaint()
      }
      return
    }
    if(e.pointerId!==drag.id)return
    const {hit,start,before}=drag
    const sx=e.clientX-drag.x,sy=e.clientY-drag.y
    if(!drag.moved&&Math.hypot(sx,sy)<2)return
    drag.moved=true;lastClick=null;autoFit=false
    if(drag.pan){
      view.x=drag.view.x+sx;view.y=drag.view.y+sy
    }else{
      // Reapply the gesture to original millimetres, never to rounded pixels.
      pattern=structuredClone(before)
      const panel=find(pattern,hit.panel),points=panel.points
      const pos=position(e),delta=snapTo({x:pos.x-start.x,y:pos.y-start.y},e)
      let feedback=''
      if(hit.pin!=null||hit.point!=null){
        const p=hit.pin!=null?pattern.pins[hit.pin]:points[hit.point]
        Object.assign(p,snapTo({x:p.x+pos.x-start.x,y:p.y+pos.y-start.y},e))
        feedback='X '+p.x.toFixed(1)+'   Y '+p.y.toFixed(1)+' mm'
      }else if(hit.handle!=null){
        const a=points[hit.handle],q=snapTo(pos,e)
        a.cx=q.x;a.cy=q.y
      }else if(hit.edge!=null){
        const a=points[hit.edge],b=points[(hit.edge+1)%points.length]
        if(mode==='curve'){
          // Place the curve under the cursor at the parameter picked.
          const t=clamp(edgeParameter(find(before,hit.panel),hit.edge,start),.15,.85)
          const w=2*t*(1-t)
          a.cx=(a.cx??(a.x+b.x)/2)+(pos.x-start.x)/w
          a.cy=(a.cy??(a.y+b.y)/2)+(pos.y-start.y)/w
          const q=snapTo({x:a.cx,y:a.cy},e)
          a.cx=q.x;a.cy=q.y
        }else{
          for(const p of [a,b]){p.x+=delta.x;p.y+=delta.y}
          if(a.cx!=null){a.cx+=delta.x;a.cy+=delta.y}
        }
        feedback='Edge '+(hit.edge+1)+'   ·   '+edgeLength(panel,hit.edge).toFixed(1)+' mm'
      }else{
        transformPanel(panel,attachmentPoints(pattern),{dx:delta.x,dy:delta.y})
        feedback='Move '+panel.name+'   ·   '+delta.x.toFixed(1)+' / '+delta.y.toFixed(1)+' mm'
      }
      prompt(feedback||'Drag to adjust. Esc cancels.')
    }
    queuePaint()
  }
  function finish(e,cancel=false){
    if(!drag||drag.id!==e.pointerId)return
    const {before,moved,pan}=drag
    drag=null;svg.classList.remove('panning')
    if(!moved||pan)return
    if(cancel){pattern=before;refresh();return}
    try{commit(pattern)}
    catch(err){pattern=before;refresh();prompt(err.message,true)}
  }
  svg.onpointerup=e=>finish(e)
  svg.onpointercancel=svg.onlostpointercapture=e=>finish(e,true)
  svg.oncontextmenu=e=>e.preventDefault()
  svg.onpointerleave=()=>{if(!drag){hover=cursor=null;queuePaint()}}
  svg.addEventListener('wheel',e=>{
    e.preventDefault();e.stopPropagation()
    if(drag)return
    const box=svg.getBoundingClientRect()
    zoom(Math.exp(clamp(-e.deltaY*.002,-.7,.7)),e.clientX-box.left,e.clientY-box.top)
  },{passive:false})
  root.onkeydown=e=>{
    if(e.metaKey||e.ctrlKey||e.altKey)return
    e.stopPropagation()
    if(e.target.matches('input, select, button'))return
    if(e.key==='Escape'){if(drag)finish({pointerId:drag.id},true);activate('edit')}
    else if(drag)return
    else if(e.key==='Backspace'||e.key==='Delete'){
      if(mode==='draw'){drawn.pop();refresh()}
      else if(mode==='edit'||selection.seam!=null)remove()
    }else if(e.key==='Enter'&&mode==='draw')closePanel()
    else if(e.key.toLowerCase()==='f')fit()
    else return
    e.preventDefault()
  }
  function update(item){
    if(!item?.pattern?.panels?.length){
      if(root.hidden)return
      root.hidden=true;pattern=source=id=null
      clearGesture();report(0);return
    }
    const changedId=id!==item.id||root.hidden
    const incoming=item.selection??item.draftSelection
    const incomingPanel=incoming?.panel||item.region
    const changedSelection=!!incoming&&['panel','edge','point','pin','seam'].some(k=>incoming[k]!==selection[k])
    if(!changedId&&source===item.pattern&&!changedSelection&&(!incomingPanel||incomingPanel===selection.panel||!find(pattern,incomingPanel))){
      garment.textContent=item.name||'Pattern'
      // Inspector toggles can mutate edge elasticity in place.
      if(selection.edge!=null&&!drag)queuePaint()
      return
    }
    const changedPattern=source!==item.pattern
    if(changedId||changedPattern){
      clearGesture()
      if(changedId)mode='edit'
    }
    source=pattern=item.pattern;id=item.id
    const p=find(pattern,incomingPanel)||find(pattern,changedId?null:selection.panel)||pattern.panels[0]
    const picked=(incoming||(!changedId&&selection))||{}
    selection={panel:p.id,region:p.id}
    if(picked.panel===p.id){
      for(const k of ['edge','point'])if(p.points[picked[k]])selection[k]=picked[k]
      if(pattern.seams[picked.seam])selection.seam=picked.seam
      if(pattern.pins[picked.pin]?.panel===p.id)selection.pin=picked.pin
    }
    if(pending&&!find(pattern,pending.panel))pending=null
    garment.textContent=item.name||'Pattern'
    root.hidden=false
    if(changedId){resize();autoFit=true}
    refresh()
    if(changedId){reshape();fit()}
  }
  function destroy(){
    cancelAnimationFrame(frame);hostObserver.disconnect();paperObserver.disconnect()
    root.remove();report(0)
  }
  return {update,destroy,fit,root}
}
