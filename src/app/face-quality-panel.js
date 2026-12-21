import {attr,button,choose,div,h,info,pressed,section,select,span,titleRow,tool} from './ui.js'
import {faceCapabilities} from '../studio/face-capabilities.js'
import {currentQuality} from '../studio/quality.js'
import {applyFaceTier,boundSkinMaps,faceGeometry,faceTier,faceTiers} from '../studio/face-quality.js'
import {faceSnapshot,facePasses} from './face-comparison.js'
import './face-quality-panel.css'

// A comparison belongs to this open document. A project replacement cannot
// accidentally show another character, even if the renderer was reused.
const snapshots=new WeakMap()
const format=new Intl.NumberFormat('en-US')
const count=n=>format.format(n)
const ms=n=>n==null?'Unavailable':n.toFixed(1)+' ms'
const layerNames={brow:'Brows',lash:'Lashes',fuzz:'Peach fuzz',mustache:'Mustache',beard:'Beard'}
const outputNames={strands:'Strands',both:'Strands + maps',bake:'Baked',hybrid:'Hybrid',none:'Off'}

function readings({stage,resolution}){
  const {pipeline,quality,figure,renderer}=stage
  const {width,height,hdr,samples,cpuMs,gpuMs}=quality.stats
  const look=pipeline.look,profile=currentQuality(look.quality)
  const {surface,layers}=faceGeometry(figure)
  const {motion,uniforms}=figure.surface
  const {skinLibraryStatus,bodyTextureStatus}=figure.surface.material.userData
  const data=[
    ['Renderer',pipeline.id.charAt(0).toUpperCase()+pipeline.id.slice(1)+' · '+(profile?.name??'Studio')],
    ['Render buffer',width+' × '+height+(profile?(hdr?' HDR':' SDR'):'')],
    ['Output buffer',renderer.domElement.width+' × '+renderer.domElement.height],
    ['Samples',samples],['CPU submit',ms(cpuMs)],['GPU sample',ms(gpuMs)],
    ['GPU resources',count(renderer.info.memory.geometries)+' geometries · '+count(renderer.info.memory.textures)+' textures'],
    ['Body + head',count(surface)+' triangles'],
    ['Face material',look.creatorMaterials?.enabled&&look.shade==='studio'?look.creatorMaterials.lod:'Default'],
    ['Expression detail',motion.active?'Active':motion.reason||'Off'],
    ['Fiber detail',look.fiberQuality??'auto'],
    ['Fiber mesh',count(layers.reduce((n,l)=>n+l.triangles,0))+' triangles'],
    ['After fade',count(layers.reduce((n,l)=>n+(l.fade<1?l.triangles:0),0))+' triangles']
  ]
  for(const {name,triangles,roots,shaved,fade} of layers){
    let detail=count(triangles)+' tri'
    if(roots||shaved)detail+=' · '+count(roots)+' roots'+(shaved?' + '+count(shaved)+' shaved':'')
    if(fade>0)detail+=' · '+Math.round(fade*100)+'% skin'
    data.push([layerNames[name]??name,detail])
  }
  if(skinLibraryStatus)data.push(['Skin sample',skinLibraryStatus])
  if(bodyTextureStatus)data.push(['Body texture',bodyTextureStatus])
  if(figure.surface.overrides.pending)data.push(['Texture overrides','Loading…'])
  return [...data,...boundSkinMaps(uniforms),['Export tile',resolution+' px'],
    ['Fiber output',outputNames[look.fiberOutput??'strands']],['Root map',(look.fiberRootSize??1024)+' px']]
}

function compareDialog(a,b){
  const title=b?'Compare face snapshots':'Face snapshot'
  const dialog=attr(h('dialog','window face-review'),{'aria-label':title})
  const pictures=div('face-pictures')
  const first=a.images[0],size=first.width+' × '+first.height+' px'
  const passes=facePasses.map((label,i)=>[i,label])
  const index=b?0:2
  const second=b??a
  function show(i){
    const pair=[a.images[b?i:0],second.images[i]]
    const caption=[b?'A · '+a.caption:'Scene',b?'B · '+b.caption:facePasses[i]]
    pictures.replaceChildren(...pair.map((canvas,j)=>h('figure','',canvas,h('figcaption','',caption[j]))))
  }
  show(index)
  const opacity=attr(h('input','track'),{type:'range','aria-label':'Second image opacity',min:0,max:100,value:50})
  opacity.oninput=()=>pictures.style.setProperty('--fade',opacity.value/100)
  const fade=div('face-fade',span('','A'),opacity,span('','B'))
  fade.hidden=true
  const layout=choose('Comparison layout',['Split','Overlay'],'Split',name=>{
    for(const el of layout.children)pressed(el,el.dataset.id===name)
    fade.hidden=name==='Split'
    pictures.classList.toggle('overlay-pair',!fade.hidden)
  })
  const light=select('Snapshot lighting',b?passes:passes.slice(1),index,id=>show(Number(id)))
  dialog.append(div('modal-top',h('h2','',title),tool('X','Close comparison',()=>dialog.close())),
    div('modal-main',div('face-review-tools',span('',size+' · stills'),b&&layout,light),pictures,b&&fade,
      info(b&&a.lighting!==b.lighting?'Lighting or exposure settings changed since A. Compare with care.':
        'The key rotates around its target. Clay isolates the skin material. Stills ignore the preview screen percentage.')))
  dialog.onclose=()=>{pictures.replaceChildren();dialog.remove()}
  document.body.append(dialog)
  dialog.showModal()
}

function review(ctx){
  const {origin}=ctx
  function capture(compare){
    if(ctx.origin!==origin)return
    try{
      const baseline=compare?snapshots.get(origin):null
      const snapshot=faceSnapshot(ctx,baseline)
      if(!baseline)snapshots.set(origin,snapshot)
      refresh()
      if(baseline)compareDialog(baseline,snapshot)
      else compareDialog(snapshot)
    }catch(error){ctx.notify(error.message,true)}
  }
  const take=button('Snapshot A',()=>capture(false),'Camera','secondary')
  const compare=button('Compare B',()=>capture(true),'Columns2','secondary')
  const clear=tool('Trash2','Clear snapshot',()=>{snapshots.delete(origin);refresh()})
  const help=info('')
  function refresh(){
    const ready=snapshots.has(origin)
    compare.disabled=clear.disabled=!ready
    help.textContent=ready?'Compare B reuses the camera from A. Snapshot A replaces it. Images stay in memory.':
      'Frame a close-up, pause motion and take a snapshot. Edit the face, then compare at the same camera and three key angles.'
  }
  refresh()
  const views=[['Front','head'],['¾ view','head','threeQuarter'],['Profile','head','left'],['Eyes','eyes'],['Mouth','mouth']]
  const shortcuts=div('face-frames',views.map(([name,crop,angle])=>button(name,()=>{
    if(ctx.dom.references.active||ctx.comparing)return ctx.notify('Close References and Compare to change the frame.')
    ctx.focus(crop,false,'both')
    if(angle)ctx.view.orient(angle,false)
  },'','link')))
  return [titleRow('Matched views',clear),shortcuts,div('face-snapshot-actions',take,compare),help]
}

function exportSupport(ctx){
  const kinds={glb:'Rigged model',game:'Game-ready GLB',animation:'Animation rig',performance:'Performance',
    assembly:'Local assembly',faceCurves:'Facial hair curves',faceMaps:'Face textures',maps:'Material maps',
    obj:'Surface model',project:'Editable project'}
  const report=div('face-report')
  function show(kind){
    const data=faceCapabilities(ctx.s.look,kind)
    report.replaceChildren(...['Skin','Eyes','Mouth','Hair','Motion'].map(label=>
      div('',h('strong','',label),span('',data[label.toLowerCase()]))),
      ...data.limitations.map(info))
  }
  show('glb')
  return section(ctx,'Face export support',[select('Face export format',kinds,'glb',show),report])
}

export function faceQualityPanel(ctx,profiles){
  const selected=faceTier(ctx.s.look)
  const presets=choose('Face delivery',faceTiers.map(t=>t.label),selected?.label,label=>{
    const tier=faceTiers.find(t=>t.label===label)
    ctx.edit(s=>applyFaceTier(s.look,tier,profiles),'commit',{panel:true})
  })
  for(const [i,b] of Array.from(presets.children).entries()){
    const t=faceTiers[i]
    b.title=profiles.profiles[t.profile].name+' · '+t.fiberQuality+' detail · '+outputNames[t.fiberOutput]+' · '+t.fiberRootSize+' px roots'
  }
  const grid=h('dl','face-readings')
  function refresh(){
    const values=readings(ctx)
    // Keep the inspector stable while scrubbing and avoid extra scene draws.
    if(grid.childElementCount!==values.length*2){
      grid.replaceChildren(...values.flatMap(([k,v])=>[h('dt','',k),h('dd','',v)]))
    }else{
      values.flat().forEach((value,i)=>{
        const field=grid.children[i]
        if(field.textContent!==String(value))field.textContent=value
      })
    }
  }
  const metrics=section(ctx,'Effective quality',[
    titleRow('Last frame',tool('RefreshCw','Refresh quality metrics',refresh)),grid,
    info('Mesh counts precede camera culling. Fully faded fibers skip the strand draw. Texture sizes show loaded skin buffers. GPU time requires timer support and recent movement.')
  ])
  const {onRender}=ctx.stage
  let pending
  // Temporal refinement ends after the initial onRender event. Sample
  // settled frames too, without keeping an idle animation loop alive.
  function schedule(){
    if(!metrics.open||pending)return
    pending=setTimeout(()=>{
      pending=null
      if(metrics.isConnected&&metrics.open)refresh()
    },400)
  }
  onRender.add(schedule)
  ctx.pickerCleanups.push(()=>{clearTimeout(pending);onRender.delete(schedule)})
  metrics.addEventListener('toggle',()=>{if(metrics.open)refresh()})
  ctx.watch(()=>{
    schedule()
    const active=faceTier(ctx.s.look)?.label
    for(const b of presets.children)pressed(b,b.dataset.id===active)
  })
  return div('face-quality',section(ctx,'Face delivery',[
    presets,info('Selects a rendering profile, fiber detail and output. Portable keeps selected hairs in 3D and bakes the rest onto skin.'),
    ...review(ctx)
  ],true),metrics,exportSupport(ctx))
}
