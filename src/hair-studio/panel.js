import {div,h,button,info,titleRow,choose,slider,picker,select,row,toggle,section,readFile,attr} from '../app/ui.js'
import {saveAsset} from '../app/storage.js'
import {settings,regions,stride,defaultAccent} from './curves.js'
import {detailDefaults} from './strand-detail.js'
import {adaptiveStrands} from './strand-preview.js'
import {encodeAsset,fitDefaults,readWig,solve,finishSolve} from './import.js'
import {createPanel,steps} from './create.js'
import {applyStyle,libraryPanel,readHairFile,rememberPreview,saveRow} from './library.js'
import {example} from './example.js'
import {scissors} from './scissors.js'
import {cutBounds} from './trim.js'
import {rootHold} from './flow.js'
import {brush} from './brush.js'
import {balancePins} from './balance-pins.js'
import {shapeTool} from './lock-shape.js'
import {sculptStroke} from './sculpt.js'
import {lockGroups} from './lock-groups.js'
import {paintSelection} from './paint-selection.js'
import {refineLocks} from './lock-refine-panel.js'
import {resetEdits} from './reset-edits.js'
import {referenceTools} from './reference.js'
import {blendTools} from './blend-panel.js'
import {silhouetteTools} from './silhouette-panel.js'
import {fitTools} from './fit-panel.js'
import './studio.css'

const sessions=new WeakMap()
const isCutTool=tool=>tool==='Cut'||tool==='Scissors'
const proportional=tool=>tool==='Sculpt'||tool==='Part'
function getUI(s){
  if(!sessions.has(s))sessions.set(s,{mode:'Library',page:'Edit',zone:0,tool:'Orbit',size:52,strength:80,cutSize:10,cutDepth:30,rootShift:20,brushDepth:12,singleGuide:false})
  return sessions.get(s)
}
const guard=(ctx,fn)=>async()=>{try{await fn()}catch(e){ctx.error(e)}}

// Only retain the alternative palette while this review draft is open.
const portraitChoices=new WeakMap()

export function hairPanel(ctx,colors){
  const state=ctx.s,ui=getUI(state),studio=ctx.stage.figure.studio
  const strandTool=tool=>isCutTool(tool)||tool==='Shape'||tool==='Select'||proportional(tool)||tool==='Roots'&&ui.traceRootLine
  if(ctx.openHairGenerator){ui.mode='Generate';ctx.openHairGenerator=false}
  const area=div('groom-studio pad stack')
  const panel=()=>{ctx.panel(false);ctx.repaint()}
  const switchTo=page=>{ui.page=page;panel()}
  const mode=value=>{if(ui.mode===value&&!ui.edit)return;ui.mode=value;ui.edit=false;panel()}
  const abort=new AbortController()
  const alive=()=>ctx.s===state&&!abort.signal.aborted
  let cleanup=()=>{}
  ctx.clearHairPanel=()=>{
    abort.abort();cleanup();ui.token=(ui.token||0)+1;ui.busy=false
    const editing=ctx.s===state&&ctx.tab==='Hair'&&ctx.sub==='Hairstyle'&&ui.edit&&ui.mode==='Library'&&ui.page==='Edit'
    if(!editing&&ctx.s===state&&studio.view&&state.look.groom&&!state.look.groom.pending){
      const preferred=state.look.groom.renderMode==='strands'?'Strands':'Hybrid'
      if(studio.mode!==preferred){studio.display(preferred);studio.refresh()}
      if(strandTool(ui.tool))ui.tool='Orbit'
    }
  }
  const look=state.look
  // Older unfinished wigs can resume fitting without replacing the source.
  if(look.hair==='studio'&&look.groom?.pending&&!ui.resumed){
    ui.resumed=true;ui.mode='Generate'
    ui.draft={groom:structuredClone(look.groom),data:studio.asset,item:state.attachments.groom,color:look.hairColor}
  }
  const draft=ui.mode==='Generate'&&ui.draft
  const s=draft?draft.groom:look.groom
  const redraw=(write,phase)=>{
    if(draft){write(s);studio.refresh();ctx.refresh();return}
    ctx.edit(st=>{write(st.look.groom);studio.refresh()},phase,{scene:false})
    if(phase!=='drag'&&ctx.motion.active)ctx.motion.refresh()
  }
  const field=(label,key,min,max,unit='',target='global',step=1)=>{
    const zone=target==='zone'&&ui.zone
    const read=()=>target==='local'?ui[key]:target==='fit'?(s.fit[key]??0):zone?s.zones[zone]?.[key]??s[key]:s[key]??detailDefaults[key]??settings(s.cut)[key]
    const saved=state=>{
      const g=state.look.groom??settings(s.cut)
      if(target==='fit')return g.fit?.[key]??fitDefaults[key]??0
      return zone?g.zones[zone]?.[key]??g[key]:g[key]??detailDefaults[key]??settings(g.cut)[key]
    }
    return slider(ctx,{label,min,max,unit,step},read,(v,p)=>{
      if(target==='local')ui[key]=v
      else redraw(g=>{
        if(target==='fit')g.fit[key]=v
        else if(zone)(g.zones[zone]??={})[key]=v
        else g[key]=v
      },p)
    },draft||target==='local'?{}:{saved})
  }
  async function preview(groom,data,name,color=look.hairColor,checkPlacement=false,choice){
    const item=await saveAsset(encodeAsset(data),name)
    if(!alive())return
    const next=ui.draft={groom,data,item,color,checkPlacement,name:groom.title||''}
    if(choice)portraitChoices.set(next,choice)
    if(!groom.pending){
      next.recentId=crypto.randomUUID()
      next.name=groom.title||name.replace(/\.(glb|obj)$/i,'')+' · '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})
    }
    ui.mode='Generate';ui.edit=false
    panel();ctx.focus('head')
    if(next.recentId){
      await rememberPreview(ctx,next)
    }
  }
  async function load(file,key,generated=false){
    if(!file||!alive())return
    if(/\.locks\.json$/i.test(file.name)){
      if(file.size>1e6)throw Error('Choose a lock recipe under 1 MB.')
      const {authorHair}=await import('./author.js')
      const {data,groom,color,name}=authorHair(JSON.parse(await file.text()))
      if(alive())await preview(groom,data,name,color,false)
      return
    }
    if(/\.hair$/i.test(file.name)){
      const entry=await readHairFile(file)
      if(alive())await applyStyle(ctx,entry)
      return
    }
    let data
    if(key){
      const {cleanBust}=await import('./cleanup.js')
      data=await cleanBust(file,key,abort.signal,generated,studio.scalpRadius)
    }else data=file==='sample'?example():await readWig(file)
    if(!data||!alive())return
    const fit={...fitDefaults,...data.fit}
    if(data.up)fit.up=data.up
    const checkPlacement=!key&&file!=='sample'&&!data.fit
    await preview({...settings('custom'),pending:true,fit},data,file.name||'Practice bob',data.color,checkPlacement)
  }
  async function fromPortrait(buffer,edge){
    const {fitSafeHair,portraitChoice}=await import('./safe-hair.js')
    if(!alive())return
    const {data,color,mapping,pigment}=fitSafeHair(buffer,studio.scalpRadius)
    const groom={...settings('custom'),fit:{...fitDefaults,follow:false},strandOnly:true,pending:false,
      density:20000,clump:0,frizz:0,hold:rootHold(data.fibers),renderMode:'strands',width:120}
    if(Number.isFinite(edge)){
      const {min,max}=cutBounds(data)
      const height=Math.round(edge*mapping.scaleY+mapping.originY)
      if(height>min&&height<=max)groom.edgeHeight=height
    }
    await preview(groom,data,'Portrait hairstyle',color,false,portraitChoice(groom,color,pigment,look))
  }
  function trimControls(){
    const {min,max}=cutBounds(draft?.data||studio.asset)
    if(max<=min)return div('')
    const update=(write,phase)=>{
      redraw(write,phase)
      if(draft&&phase!=='drag')rememberPreview(ctx,draft).catch(e=>ctx.error(e))
    }
    const amount=slider(ctx,{label:'Trim ends',min:0,max:max-min,unit:'mm'},()=>s.endHeight==null?0:s.endHeight-min,
      (v,p)=>update(g=>{if(v)g.endHeight=min+v;else delete g.endHeight},p))
    const variation=slider(ctx,{label:'Tip variation',min:0,max:15,unit:'mm'},()=>s.tipVariation||0,
      (v,p)=>update(g=>g.tipVariation=v,p),{disabled:()=>s.endHeight==null})
    const actions=div('groom-row')
    if(s.edgeHeight!=null)actions.append(button('Use portrait edge',()=>update(g=>g.endHeight=g.edgeHeight,'commit'),'Scissors','secondary'))
    const reset=button('Reset trim',()=>update(g=>{delete g.endHeight;delete g.tipVariation},'commit'),'RotateCcw','link')
    ctx.watch(()=>{reset.disabled=s.endHeight==null&&!s.tipVariation})
    actions.append(reset)
    return div('stack',amount,variation,actions)
  }
  const open=button('Import',guard(ctx,async()=>load(await readFile('.glb,.obj,.hair,.locks.json'))),'Upload','link','Open a .hair style, .locks.json recipe or hair-only OBJ or GLB')
  const remove=()=>ctx.edit(st=>{
    Object.assign(st.look,{hair:'none',showHair:true})
    delete st.look.groom;delete st.attachments.groom
    ui.edit=false
  },'commit',{panel:true})
  const generate=()=>mode('Generate')
  area.append(choose('Hairstyle',['Library','Generate'],ui.mode,mode,'hair-modes'))
  if(ui.mode==='Library'){
    const notice=info('')
    ctx.watch(()=>{
      notice.textContent=look.hair==='none'?'':look.clothing!==false&&look.head&&look.head!=='none'?'Headwear covers this hairstyle. Remove it in Clothing.':
        look.showHair===false?'Check Show hair above the viewport to see this hairstyle.':
        look.shade==='wire'?'Switch out of Wire to preview hair.':''
    })
    area.append(notice)
    if(!ui.edit||look.hair!=='studio'||!s||s.pending){
      const forget=id=>{if(ui.draft?.recentId===id)ui.draft=null}
      area.append(libraryPanel(ctx,{open,generate,forget,edit:()=>{ui.edit=true;ui.page='Edit';panel()},remove,signal:abort.signal}))
      return area
    }
    area.append(titleRow(s.title||'Current hairstyle',button('Back to library',()=>mode('Library'),'ChevronLeft','link')),
      choose('Hair tools',['Edit','Motion','Bake'],ui.page,switchTo,'groom-tabs'))
  }else if(!draft){
    area.append(createPanel(ctx,ui,(file,key)=>load(file,key,true),abort.signal,fromPortrait))
    const local=div('stack',
      button('Clean mannequin GLB',guard(ctx,async()=>load(await readFile('.glb'),'lime')),'Scan','secondary fill'),
      button('Try a practice wig',guard(ctx,()=>load('sample')),'Box','secondary fill'))
    area.append(section(ctx,'Legacy mesh tools',[local]))
    return area
  }else{
    // Mount only the candidate on the current head. Saving the project,
    // undo history and the original attachment stay independent of fitting.
    const prev=studio.asset,prevId=studio.assetId
    const previewLook={hair:'studio',groom:s,hairColor:draft.color,head:'none',shade:'studio',showHair:true}
    const token=Symbol('preview')
    cleanup=()=>{
      ctx.hairPreview=null
      if(ctx.s===state&&studio.assetId===token){
        studio.attach(prevId,prev?encodeAsset(prev):null)
        ctx.draw()
      }
    }
    const back=()=>{ui.draft=null;panel();ctx.focus('head')}
    try{
      studio.attach(token,encodeAsset(draft.data))
      ctx.hairPreview={state,look:previewLook}
      ctx.draw()
    }catch(e){
      cleanup();area.append(info(e.message),button('Back to designs',back,'ChevronLeft','secondary fill'))
      return area
    }
    area.append(steps(s.pending?2:3))
    if(!s.pending){
      const color=attr(h('input'),{type:'color','aria-label':'Hair color'})
      color.value=draft.color
      const choice=portraitChoices.get(draft),saved=info('')
      const changedColor=()=>{
        if(!choice)return
        delete draft.id
        saved.textContent=''
      }
      color.oninput=()=>{previewLook.hairColor=draft.color=color.value;changedColor();ctx.draw()}
      color.onchange=guard(ctx,()=>rememberPreview(ctx,draft))
      area.append(titleRow('Review hairstyle'),info(s.strandOnly?
        'Rotate to check the back and sides. Apply to use the brushes, or save a copy for other projects.':
        'Find this cut in Library → Recent. Apply it here or save a copy for all projects.'),
        row('Hair color',color))
      if(choice){
        const change=async(enabled,copy)=>{
          const prev=choice.enabled,prevCopy=choice.useFinish
          choice.select(draft,enabled,copy)
          previewLook.hairColor=color.value=draft.color
          try{ctx.draw()}catch(error){
            choice.select(draft,prev,prevCopy)
            previewLook.hairColor=color.value=draft.color
            if(palette)palette.querySelector('input').checked=prev
            if(finish)finish.querySelector('input').checked=prevCopy
            try{ctx.draw()}catch(restore){return ctx.error(restore)}
            return ctx.error(error)
          }
          changedColor()
          try{await rememberPreview(ctx,draft)}catch(error){ctx.error(error)}
        }
        const palette=choice.hasPortrait&&toggle('Use portrait colors',choice.enabled,v=>change(v,choice.useFinish))
        const finish=choice.hasFinish&&toggle('Use current finish',choice.useFinish,v=>change(choice.enabled,v))
        if(palette)area.append(palette,info(choice.lowlights?
          'Estimates base color, dark roots and lowlights. Turns on Detailed strands. Edit roots in Finish and lowlights with Tint after applying.':
          'Estimates base color and dark roots. Turns on Detailed strands. Edit roots in Finish after applying.'))
        if(finish)area.append(finish,info('Copy strand thickness, shine, shading and colors from the current hairstyle.'+
          (palette?' Portrait colors take priority when enabled.':'')))
      }
      if(s.strandOnly)area.append(trimControls())
      area.append(
        button('Apply hairstyle',()=>applyStyle(ctx,draft),'Check','primary fill'),
        saveRow(ctx,draft,entry=>{
          // The user may have switched palettes while the library saved.
          if(choice&&(entry.color!==draft.color||JSON.stringify(entry.groom)!==JSON.stringify(draft.groom)))return
          draft.name=entry.name;draft.id=entry.id;saved.textContent='Saved as '+entry.name+'.'
        }),
        saved)
      if(!s.strandOnly)area.append(button('Adjust fit',()=>{s.pending=true;panel()},'Scan','secondary fill'))
      area.append(button('Back to designs',back,'ChevronLeft','link'))
      return area
    }
    area.append(button('Back to designs',back,'ChevronLeft','link'))
  }
  if(s.pending){
    const msg=info(draft?.checkPlacement?
      'Automatic placement was uncertain. Check Rotate, Size and Lift before growing hair.':
      'Orbit to check the ears and nape. Approve only when the wig fits.')
    if(s.edits.length||s.lockGroups||s.rootOffsets||s.guideWidths)msg.textContent+=' A new solve clears strokes, refinements, painted roots and saved groups.'
    msg.setAttribute('role','status')
    const bar=attr(h('progress','groom-progress'),{max:100,'aria-label':'Growing hair'})
    bar.hidden=true
    const run=button('Approve shape & grow hair',async()=>{
      if(run.disabled)return
      const cancel=new AbortController()
      const signal=AbortSignal.any([abort.signal,cancel.signal])
      stop.onclick=()=>cancel.abort()
      run.disabled=run.hidden=fit.inert=true
      stop.hidden=bar.hidden=false
      bar.removeAttribute('value')
      msg.textContent='Preparing the hair solver…'
      function progress(p){
        bar.value=p
        msg.textContent='Growing 20,000 strands · '+p+'%'
      }
      try{
        const {positions,indices,flowMap}=studio.asset
        const curves=await solve(studio.source.geometry,s.fit,progress,signal,flowMap,flowMap?.coverage?studio.scalpRadius:null)
        if(!alive())return
        stop.hidden=true
        bar.value=100
        msg.textContent='Preparing the preview…'
        const g=finishSolve(s,curves)
        await preview(g,{positions,indices,flowMap,...curves},draft.item.name,draft.color)
        if(ctx.s===state)ctx.notify('Hair ready · '+curves.links.length.toLocaleString()+' strands')
      }catch(e){
        if(alive())msg.textContent=cancel.signal.aborted?'Solve cancelled. Your fit is unchanged.':e.message
        else if(ctx.s===state&&e.message!=='Solve cancelled')ctx.error(e)
      }finally{
        run.disabled=run.hidden=fit.inert=false
        stop.hidden=bar.hidden=true
        stop.onclick=null
      }
    },'Waypoints','primary fill')
    const stop=button('Cancel solve',null,'X','secondary fill');stop.hidden=true
    const up=draft?.data?.up
    const axis=up&&row('Up axis',select('Wig up axis',[['auto','Auto · '+up.toUpperCase()+' up'],['y','Y up'],['z','Z up']],
      draft.axis??'auto',value=>redraw(g=>{
        draft.axis=value
        const selected=value==='auto'?up:value
        if(g.fit.up===selected)return
        g.fit.up=selected
        // Only replace untouched automatic values. Keep manual adjustments.
        for(const [key,initial] of Object.entries(draft.data.fit??{})){
          const previous=g.fit.up===up?fitDefaults[key]:initial
          if(g.fit[key]===previous)g.fit[key]=g.fit.up===up?initial:fitDefaults[key]
        }
      },'commit')))
    const fit=div('stack',axis,toggle('Wire overlay',s.wire,v=>redraw(g=>g.wire=v,'commit')),
      row('Grooming',select('Grooming',[['follow','Follow mesh'],['raw','Original flow'],['comb','Combed'],['bangs','Combed with bangs']],
        s.fit.follow?'follow':!s.fit.comb?'raw':s.fit.bangs?'bangs':'comb',
        v=>redraw(g=>{g.fit.follow=v==='follow';g.fit.comb=v==='comb'||v==='bangs';g.fit.bangs=v==='bangs'},'commit'))),
      toggle('Smooth long waves',!!s.fit.longLocks,v=>redraw(g=>g.fit.longLocks=v,'commit')),
      row('Parting',select('Parting',['Auto','Center','Left','Right','Whorl'].map((v,i)=>[i,v]),s.fit.parting,v=>redraw(g=>g.fit.parting=+v,'commit'))),
      ...[['Hairline','hairline',-45,55,'°'],['Over chest','drape',-150,150,'mm'],['Chest sweep','sweep',-100,100,'mm'],['Size','scale',40,220,'%'],['Height','height',40,180,'%'],['Depth','depth',40,180,'%'],['Lift','y',-130,130,'mm'],['Forward','z',-150,150,'mm'],['Across','x',-120,120,'mm'],['Rotate','yaw',-180,180,'°'],['Pitch','pitch',-180,180,'°']].map(a=>field(...a,'fit')))
    area.append(titleRow('Fit the wig'),msg,bar,run,stop,fit)
    return area
  }
  const status=attr(info(''),{role:'status'})
  function strandStatus(){
    const view=studio.view
    if(!view?.reduced)return 'Full strands · original guide motion'
    if(view.refining)return 'Adaptive strands · original guide motion'
    return 'Adaptive strands · '+(2*view.mesh.geometry.instanceCount).toLocaleString()+' hair triangles'
  }
  function syncStrands(){
    if(studio.mode!=='Strands'||ui.page==='Bake'||['building','error'].includes(studio.lockStatus.phase))return
    const text=strandStatus()
    if(status.textContent!==text)status.textContent=text
  }
  ctx.stage.onRender.add(syncStrands)
  abort.signal.addEventListener('abort',()=>ctx.stage.onRender.delete(syncStrands),{once:true})
  const rebuild=button('Rebuild locks',guard(ctx,async()=>{
    if(rebuild.disabled)return
    try{await studio.ensureLocks({rebuild:true})}
    catch(e){if(e.name!=='AbortError')throw e}
  }),'RefreshCw','secondary fill')
  ctx.watch(()=>{rebuild.disabled=studio.lockStatus.phase==='building'||!studio.root.visible})
  studio.watchLocks(result=>{
    const {phase,progress,stats,parents}=result
    rebuild.disabled=phase==='building'||!studio.root.visible
    rebuild.hidden=phase!=='error'&&ui.page!=='Bake'
    status.textContent=phase==='error'?'Could not prepare locks. '+result.message:
      phase==='building'?'Preparing locks · '+Math.round(progress*100)+'%':
      studio.mode==='Strands'&&ui.page!=='Bake'?strandStatus():
      phase==='ready'?stats.locks+' locks · '+parents+' motion guides'+(studio.locks.storageError?' · session only':''):
      ui.page==='Bake'?'Locks will be prepared when needed.':''
    status.hidden=!status.textContent
  },abort.signal)
  if(ui.page==='Edit'){
    area.append(picker(ctx,'hairColor','Color',colors))
    if(s.strandOnly)area.append(trimControls())
    if(s.cut==='custom'&&!s.strandOnly)area.append(button('Refit original wig',()=>{
      const refit=structuredClone(s)
      refit.fit.comb??=true
      ui.draft={groom:{...refit,pending:true},item:state.attachments.groom,data:studio.asset,color:look.hairColor}
      generate()
    },'Scan','secondary fill'))
    const modes=['Hybrid','Strands','Locks','Guides']
    if(s.cut==='custom'&&!s.strandOnly)modes.push('Shape')
    function show(v){
      if(strandTool(ui.tool)&&v!=='Strands')ui.tool='Orbit'
      if(v==='Hybrid'||v==='Strands'){
        const choice=v.toLowerCase()
        if((s.renderMode??'hybrid')!==choice){
          ctx.edit(st=>{st.look.groom.renderMode=choice},'commit')
        }
      }
      studio.display(v);studio.refresh();panel()
    }
    function tool(k){
      const wasStrands=strandTool(ui.tool)
      ui.tool=k
      if(proportional(k)&&ui.through)ui.singleGuide=false
      if(strandTool(k))studio.display('Strands')
      else if(wasStrands)studio.display(s.renderMode==='strands'?'Strands':'Hybrid')
      if(wasStrands||strandTool(k))studio.refresh()
      ctx.panel(true)
    }
    area.append(choose('Display hair',modes,studio.mode,show,'groom-display'),status,rebuild)
    const disposeReference=referenceTools(ctx,ui,area)
    silhouetteTools(ctx,ui,area,abort.signal)
    fitTools(ctx,ui,area,abort.signal)
    area.append(titleRow('Brush'),choose('Hair brush',[['Orbit','Pan'],'Select','Sculpt','Shape','Grab','Comb','Puff','Smooth','Scissors','Cut','Grow','Part','Pin','Tint','Untint','Roots'],ui.tool,tool,'dense'),
      row('Section',select('Hair section',regions.map((r,i)=>[i,r]),ui.zone,k=>{ui.zone=+k;ctx.panel(true)})))
    const groups=lockGroups(ctx,ui,area)
    abort.signal.addEventListener('abort',()=>{groups.dispose();disposeReference()},{once:true})
    const coloring=ui.tool==='Tint'||ui.tool==='Untint'
    if(coloring||s.edits.some(e=>e.op==='Tint')){
      const input=attr(h('input'),{type:'color','aria-label':'Accent color'})
      input.value=s.accent??defaultAccent
      input.oninput=()=>redraw(g=>g.accent=input.value,'drag')
      input.onchange=()=>redraw(g=>g.accent=input.value,'commit')
      ctx.watch(()=>{input.value=ctx.s.look.groom?.accent??defaultAccent})
      area.append(row('Accent color',input))
    }
    if(ui.tool==='Roots')area.append(toggle('Trace root line',!!ui.traceRootLine,v=>{
      ui.traceRootLine=v
      studio.display(v||s.renderMode==='strands'?'Strands':'Hybrid')
      studio.refresh()
      ctx.panel(true)
    }))
    if(ui.tool==='Roots'&&ui.traceRootLine){
      area.append(info('Draw across visible hair at the center of the color blend. Release to set root lengths up to 120 mm. Esc cancels. Hold Alt to orbit.'),
        field('Brush depth','brushDepth',1,80,'mm','local'))
      cleanup=brush(ctx,ui)
    }else if(isCutTool(ui.tool)){
      if(studio.mode==='Strands'){
        const sweep=ui.tool==='Cut'
        const action=sweep?'Click or sweep over loose strands.':'Drag a line across the hair.'
        area.append(info(action+' Release to trim at the marks. Esc cancels. Hold Alt to orbit.'))
        if(sweep)area.append(field('Radius','cutSize',2,80,'px','local'))
        area.append(field('Cut depth','cutDepth',1,80,'mm','local'),
          info('Lower depth for stray hairs. Increase it to cut through a thicker lock.'))
        cleanup=sweep?brush(ctx,ui):scissors(ctx,ui)
      }else area.append(info('Switch to Strands to use '+ui.tool+'.'))
    }else if(ui.tool!=='Orbit'){
      const roots=ui.tool==='Roots'
      if(roots)area.append(field('Length offset','rootShift',-120,120,'mm','local'))
      const selecting=ui.tool==='Select',tracing=ui.tool==='Shape',sculpt=proportional(ui.tool)
      const hint=roots?'Paint root lengths on visible locks. Zero restores the global length. Painting enables Detailed strands.':
        ui.tool==='Part'?'Start on the part. Drag right to open it or left to close it. Drag up to lift both sides. Esc cancels.':
        sculpt?'Drag to reshape the silhouette. Through layers moves hidden locks inside the circle too. Esc cancels.':
        tracing?'Start on a lock and trace a new path toward its tip. Release to apply. Esc cancels.':
        selecting?'Paint a selection. Hold Shift to add locks. Choose All guides to clear the selection.':
        coloring?'Paint over the locks to change their tint. Use Strength to blend.':'Drag over a visible lock and release to apply.'
      area.append(info(hint+' Hold Alt to orbit.'),field('Radius','size',3,240,'px','local'))
      if(!selecting)area.append(field('Strength','strength',1,100,'%','local'))
      if(sculpt)area.append(toggle('Through layers',ui.through,v=>{
        ui.through=v
        if(v)ui.singleGuide=false
        ctx.panel(true)
      }))
      if(!sculpt||!ui.through)area.append(field('Brush depth','brushDepth',1,80,'mm','local'),
        toggle('Single guide',ui.singleGuide,v=>{ui.singleGuide=v}))
      paintSelection(ctx,ui,area)
      if(sculpt)cleanup=shapeTool(ctx,ui,(...args)=>sculptStroke(studio.styled,ui,...args))
      else cleanup=tracing?shapeTool(ctx,ui):brush(ctx,ui,selecting?groups.select:undefined)
    }
    refineLocks(ctx,ui,area)
    blendTools(ctx,ui,area)
    const detailed=toggle('Detailed strands',s.strandDetail,value=>redraw(g=>g.strandDetail=value,'commit'))
    const adaptive=toggle('Adaptive viewport',adaptiveStrands(s),value=>redraw(g=>g.adaptiveStrands=value,'commit'))
    const preview=div('stack',adaptive,info('Uses fewer triangles while you work. Turn off to inspect every strand at full detail. Photos and exports keep full detail.'))
    const root=attr(h('input'),{type:'color','aria-label':'Root color'})
    root.oninput=()=>redraw(g=>g.rootColor=root.value,'drag')
    root.onchange=()=>redraw(g=>g.rootColor=root.value,'commit')
    const depth=field('Self-shadow','strandDepth',0,100,'%')
    const chroma=field('Color contrast','strandChroma',0,100,'%')
    const fullness=field('Tip fullness','tipFullness',0,100,'%')
    const hairline=field('Hairline softness','rootFade',0,24,'mm')
    const dye=div('stack',row('Root color',root),field('Root length','rootLength',0,120,'mm'),
      field('Root blend','rootFeather',1,80,'mm'),hairline,depth,chroma,fullness,
      info('The Roots brush varies color length by lock. In Strands, Hairline softness fades each fiber in at the scalp. Tip fullness keeps more thickness near the ends.'))
    ctx.watch(()=>{
      const g=ctx.s.look.groom
      detailed.querySelector('input').checked=!!g?.strandDetail
      adaptive.querySelector('input').checked=adaptiveStrands(g)
      preview.hidden=!g?.strandDetail||studio.mode!=='Strands'||!studio.view?.canReduce
      dye.hidden=!g?.strandDetail
      hairline.hidden=depth.hidden=chroma.hidden=fullness.hidden=studio.mode!=='Strands'
      root.value=g?.rootColor??detailDefaults.rootColor
    })
    area.append(field('Length','length',35,160,'%','zone'),field('Volume','volume',-30,100,'%','zone'),
      field('Curl','curl',0,100,'%','zone'),field('Sweep','part',-100,100,'%','zone'),
      section(ctx,'Fiber detail',[field('Strands','density',1000,20000,'','global',500),field('Thickness','width',30,210,'%'),
        field('Coverage','coverage',0,150,'%'),info('Coverage fills the gaps between fine hairs in Hybrid. Thickness controls each fiber.'),
        field('Clumping','clump',0,100,'%'),field('Frizz','frizz',0,100,'%')]),
      section(ctx,'Finish',[field('Gloss','gloss',0,100,'%'),field('Dark roots','roots',0,100,'%'),field('Light tips','tips',0,100,'%'),detailed,preview,dye]))
    resetEdits(ctx,ui,area)
  }
  if(ui.page==='Motion'){
    const balance=button('Balance pins',()=>{
      const stroke=balancePins(studio.styled,ui.zone)
      if(!stroke)return ctx.notify('No extra hold needed in this section.')
      redraw(g=>g.edits.push(stroke),'commit')
      if(ctx.s.look.groom?.edits.at(-1)===stroke){
        const n=stroke.hits.length
        ctx.notify('Added hold to '+n+(n===1?' guide.':' guides.'))
      }
    },'Pin','secondary fill')
    ctx.watch(()=>{balance.disabled=ctx.loading||!studio.root.visible||!studio.styled})
    area.append(titleRow('Dynamics'),status,rebuild,div('groom-row',
      button('Shake test',()=>studio.shake(),'Play','primary fill'),
      button('Rest',()=>{redraw(g=>g.wind=0,'commit');studio.stop();ctx.stage.render()},'Pause','secondary fill')),
      button('Settle on body and clothing',()=>{
        studio.refit()
        if(studio.stats)ctx.notify('Settled '+studio.stats.touched.toLocaleString()+' strands against the current outfit')
      },'RefreshCw','secondary fill'),
      info('The shake test applies a lateral impulse to the guides. Wind keeps running until you press Rest.'),
      row('Section',select('Hold section',regions.map((v,i)=>[i,v]),ui.zone,v=>{ui.zone=+v;ctx.panel(true)})),
      field('Root hold','hold',0,98,'%','zone'),balance,
      info('Adds one Pin stroke to the selected section. Stronger pins stay in place and the ends stay free.'),
      field('Stiffness','stiffness',0,100,'%'),
      field('Damping','damping',1,100,'%'),field('Wind','wind',-100,100,'%'))
    if(s.renderMode!=='strands')area.append(field('Surface friction','friction',0,150,'%'),
      info('Higher friction lets the ends catch on skin and clothing before sliding. Set it to zero to see the same motion with free sliding.'))
  }
  if(ui.page==='Bake'){
    const count=info('')
    area.append(titleRow('Export hairstyle'),count,status,rebuild)
    ctx.watch(()=>{
      count.textContent=studio.root.visible?(studio.base.src.length/stride)+' guides · '+s.density.toLocaleString()+' fibers · 24 points each':''
    })
    const targets=[
      ['console','Console / PC · Baked'],
      ['portable','High detail · GLB'],
      ['mobile','Mobile · Compact']
    ]
    const detail={
      console:'Close-ups with fine hairs, baked lock animation and contact. Includes four GLBs, GPU data and a Three.js player.',
      portable:'Four skinned or rigid GLBs including a detailed close-up. No custom player required.',
      mobile:'Three lightweight GLBs. Near uses up to 3,000 vertices, Mid 1,500 and Crowd 500.'
    }
    const clips=[['auto','Dynamic or shake'],['dynamic','Dynamic only'],['shake','Shake sample']]
    const motion={
      auto:'Uses the matching Dynamic loop if available. Otherwise exports the three-second shake.',
      dynamic:'Requires a finished Dynamic loop for this cut and outfit. No sample animation.',
      shake:'Uses the three-second Shake test, even if a Dynamic loop is available.'
    }
    // These are export preferences. They never become edits to the groom
    // or invalidate the published body, hair and garment tracks.
    ui.gameTarget??='console'
    ui.gameMotion??='auto'
    const gameDescription=()=>detail[ui.gameTarget]+' '+motion[ui.gameMotion]
    for(const [type,label,desc] of [
      ['style','Save editable style','Open this .hair file on another Humanoit character.'],
      ['workspace','Workspace copy · ZIP','Extract the .hair and .jpg together into Projects/Hairstyles, then reopen the hair library.'],
      ['game','Game pack · ZIP',gameDescription()],
      ['live','Runtime data','Fitted fibers, motion rig, cards, texture maps and bindings in a ZIP.'],
      ['glb','Hair cards · GLB','Static cards with fitted tips, coverage and color in portrait space.'],
      ['abc','Unreal groom · ABC','Fitted guides and fibers in centimeters; detailed fibers retain 47 samples, source and guide IDs. Bind to the target head in Unreal.'],
      ['motion','Bake shake · 3 sec','90 frames of guide positions at 30 fps, with the current wind.']
    ]){
      const hint=info(desc)
      const game=type==='game'
      const prefs=[]
      if(game){
        const setting=(label,items,key)=>{
          const input=select(label,items,ui[key],value=>{
            ui[key]=value
            hint.textContent=gameDescription()
          })
          prefs.push(input.querySelector('select'))
          return row(label,input)
        }
        area.append(titleRow('Game export'),setting('Target',targets,'gameTarget'),setting('Animation',clips,'gameMotion'))
      }
      let exporting=false
      const save=button(label,guard(ctx,async()=>{
        if(exporting)return
        exporting=save.disabled=true
        for(const p of prefs)p.disabled=true
        hint.textContent='Preparing hair…'
        try{
          const {bake}=await import('./bake.js')
          await bake(ctx,type,{onProgress:text=>{hint.textContent=text},signal:abort.signal,
            target:ui.gameTarget,animation:ui.gameMotion})
        }catch(e){if(e.name!=='AbortError')throw e}
        finally{
          exporting=false;save.disabled=!studio.root.visible
          for(const p of prefs)p.disabled=false
          hint.textContent=game?gameDescription():desc
        }
      }),'Download',type==='style'?'primary fill':'secondary fill')
      ctx.watch(()=>{save.disabled=exporting||!studio.root.visible})
      area.append(div('groom-save',save,hint))
      if(game)area.append(titleRow('Other formats'))
    }
  }
  return area
}
