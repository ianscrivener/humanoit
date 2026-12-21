import {attr,button,choose,div,h,info,pressed,span,tool} from './ui.js'
import {textureSizes} from './preferences.js'
import './groom-preview.css'

const paint=()=>new Promise(done=>requestAnimationFrame(()=>setTimeout(done,0)))
const groups={all:'All hair',beard:'Beard',mustache:'Mustache',vellus:'Peach fuzz',brows:'Brows',lashes:'Lashes'}

function canvas(size){
  const el=h('canvas')
  el.width=el.height=size
  return el
}

function image(data){
  const el=canvas(data.width)
  el.getContext('2d').putImageData(data,0,0)
  return el
}

function mask(data){
  const size=Math.sqrt(data.length),el=canvas(size)
  const ctx=el.getContext('2d',{alpha:false}),strip=ctx.createImageData(size,32)
  const scale=data.BYTES_PER_ELEMENT===2?257:1
  strip.data.fill(255)
  for(let y=0;y<size;y+=strip.height){
    for(let i=0,j=y*size;i<strip.data.length;i+=4,j++){
      strip.data[i]=strip.data[i+1]=strip.data[i+2]=Math.round(data[j]/scale)
    }
    ctx.putImageData(strip,0,y)
  }
  return el
}

function comparison({live,baked},{coverage,roots},descriptor,projection,projectArea){
  const {size,rootSize,group,footprintPx,layers,warnings}=descriptor
  const total=key=>Object.values(layers).reduce((sum,row)=>sum+(row[key]??0),0)
  const photos=[image(live),image(baked)]
  const views=[canvas(1024),canvas(1024)]
  const captions=[h('figcaption'),h('figcaption')]
  const pair=div('groom-pair',views.map((el,i)=>h('figure','',div('groom-image',el),captions[i])))
  const help=info(''),values=span('groom-values'),hint=span('')
  const hybrid=descriptor.output==='hybrid'
  let maps,area,uv=false,zoom=1,x=.5,y=.5,spanUV=1
  function engine(stats){
    if(stats.reason)return 'CPU fallback · '+stats.reason
    if(stats.backend==='cpu')return 'CPU projection'
    if(!stats.rays)return 'No GPU hits'
    return stats.rays.toLocaleString()+' GPU rays · '+stats.refined.toLocaleString()+' CPU refinements'
  }
  const report=attr(info(''),{role:'status'})
  const check=button('Check area at 4K',async()=>{
    check.disabled=true
    report.textContent='Rebaking the visible area on CPU and GPU…'
    await paint()
    if(!pair.isConnected||!uv||zoom===1||!check.disabled)return
    try{
      const next=projectArea(x,y,zoom)
      area={...next,canvas:mask(next.coverage)}
      x=(area.left+area.size/2)/4096
      y=(area.top+area.size/2)/4096
      spanUV=area.size/4096
      show()
    }catch(error){
      report.textContent=error.message
      check.disabled=false
    }
  },'Scan','secondary small','Rebake this UV window at 4K density and compare GPU projection with the CPU export path.')
  function show(){
    const sources=uv?(maps??=[mask(coverage),mask(roots)]):photos
    const labels=uv?['Shaft coverage · '+size+' px','Root influence · '+rootSize+' px']:
      ['Live groom · all layers',(hybrid?'Hybrid · ':'Skin projection · ')+groups[group]]
    if(area)labels[0]='4K coverage · '+area.size+' px crop'
    for(const [i,el] of views.entries()){
      captions[i].textContent=labels[i]
      const g=el.getContext('2d'),src=sources[i],length=src.width*spanUV
      g.imageSmoothingEnabled=!uv||zoom===1
      g.imageSmoothingQuality='high'
      if(area&&!i)g.drawImage(area.canvas,0,0,el.width,el.height)
      else g.drawImage(src,x*src.width-length*.5,y*src.height-length*.5,length,length,0,0,el.width,el.height)
    }
    values.textContent=''
    pair.classList.remove('sampling')
    hint.textContent=zoom===1?'Click either image to zoom':'Click either image to fit both'
    check.hidden=!uv
    check.disabled=zoom===1||!!area||!count
    report.textContent=engine(area?.projection??projection)
    if(area&&area.projection.rays&&area.projection.backend==='gpu'){
      const delta=x=>x===0?'0':x.toExponential(2)
      report.textContent+=' · Max CPU/GPU difference in coverage '+delta(area.maxCoverage)+', depth '+delta(area.maxDepth)+
        ' · '+area.different+' different nearest hits'
    }else if(uv&&zoom===1&&count)report.textContent+=' · Zoom in to compare CPU and GPU on a 4K area.'
    help.textContent=uv?
      'Move over either map to read both pixels from the upper left. Roots combine selected channels by maximum, including shaved roots. Radius '+footprintPx+' px.':
      (hybrid?'Hybrid keeps selected strands in 3D and projects the rest. ':'Skin projection flattens raised hairs. ')+
      'Both views share a camera and standard skin shading. Exports use CPU projection.'
    pair.classList.toggle('magnified',zoom>1)
    for(const btn of mode.children)pressed(btn,btn.dataset.id===(uv?'uv':'face'))
    for(const btn of scale.children)pressed(btn,+btn.dataset.id===zoom)
  }
  function magnify(factor,cx=.5,cy=.5){
    const half=.5/factor
    x=Math.max(half,Math.min(1-half,cx))
    y=Math.max(half,Math.min(1-half,cy))
    if(area)area.canvas.width=0
    area=null
    spanUV=1/factor
    zoom=factor
    show()
  }
  const mode=choose('Bake view',[['face','On face'],['uv','UV maps']],'face',id=>{
    uv=id==='uv';magnify(1)
  })
  const scale=choose('Bake zoom',[['1','Fit'],['3','3×'],['12','12×']],'1',id=>magnify(+id,x,y))
  for(const el of views){
    function point(event){
      const box=el.getBoundingClientRect()
      return [x+((event.clientX-box.left)/box.width-.5)*spanUV,y+((event.clientY-box.top)/box.height-.5)*spanUV]
    }
    el.title='Click to zoom in on the same point in both images. Click again to fit.'
    el.onclick=e=>magnify(zoom>1?1:uv?12:3,...point(e))
    el.onpointerleave=()=>pair.classList.remove('sampling')
    el.onpointermove=e=>{
      if(!uv)return
      const [u,v]=point(e)
      pair.style.setProperty('--sample-x',100*((u-x)/spanUV+.5)+'%')
      pair.style.setProperty('--sample-y',100*((v-y)/spanUV+.5)+'%')
      pair.classList.add('sampling')
      function sample(data,n,max,crop){
        const index=t=>Math.max(0,Math.min(n-1,Math.floor(t*n)))
        const a=index(crop?(u*4096-crop.left)/n:u),b=index(crop?(v*4096-crop.top)/n:v)
        return '('+(a+(crop?.left??0))+', '+(b+(crop?.top??0))+') '+(100*data[b*n+a]/max).toFixed(2)+'%'
      }
      values.textContent='Coverage '+sample(area?.coverage??coverage,area?.size??size,65535,area)+' · Roots '+sample(roots,rootSize,255)
    }
  }
  const count=total('curves'),shaved=total('shaved'),ribbons=total('ribbons')
  const note=!count?(shaved?'Shaved roots have no shaft coverage.':'All selected strands remain in 3D.'):!coverage.some(Boolean)?
    'No shafts reached the face. Check the projection side and reach.':''
  show()
  const content=[div('groom-tools',mode,span('',groups[group]+' · '+count.toLocaleString()+' projected · '+(hybrid?ribbons.toLocaleString()+' in 3D · ':'')+shaved.toLocaleString()+' shaved'),scale),
    pair,div('groom-readout',hint,check,values),report,help,
    note&&info(note),warnings.length?info(warnings.join(' ')):null].filter(Boolean)
  return {content,dispose(){
    if(area)area.canvas.width=0
    for(const el of [...views,...photos,...(maps??[])])el.width=el.height=0
  }}
}

export function previewBake(ctx){
  const {stage,origin}=ctx
  const dialog=attr(h('dialog','window groom-preview'),{'aria-label':'Preview bake'})
  const body=div('modal-main')
  const close=tool('X','Close bake preview',()=>dialog.close())
  let backend='cpu',resolution=ctx.resolution
  const size=choose('Preview texture size',textureSizes,resolution,n=>{resolution=n;run(n)})
  const method=choose('Projection engine',[['cpu','CPU'],['gpu','GPU']],backend,id=>{
    backend=id
    for(const btn of method.children)pressed(btn,btn.dataset.id===id)
    run(resolution)
  })
  dialog.append(div('modal-top',h('h2','','Preview bake'),method,size,close),body)
  let preview
  dialog.onclose=()=>{preview?.dispose();preview=null;dialog.remove()}
  document.body.append(dialog)
  dialog.showModal()
  run(ctx.resolution)

  async function run(n){
    preview?.dispose();preview=null
    const status=attr(span('','Preparing face textures…'),{role:'status'})
    body.replaceChildren(div('groom-tools',status,button('Cancel',()=>dialog.close(),'','secondary small')))
    for(const el of method.children)el.disabled=true
    for(const el of size.children){el.disabled=true;pressed(el,+el.dataset.id===n)}
    function check(){
      if(ctx.origin!==origin||ctx.stage!==stage)throw Error('The project changed. Open a new preview.')
      if(stage.reference||ctx.dom?.references?.active||ctx.motion?.active||ctx.view.spin)
        throw Error('Pause motion and turntable, then close References and Compare.')
      if(!stage.figure.portrait?.face.visible||stage.look.shade!=='studio')
        throw Error('Use the shaded fitted face to preview a bake.')
      if(ctx.groomInspection?.hidden.size||stage.look.fiberDebug&&stage.look.fiberDebug!=='off')
        throw Error('Choose Shaded under Inspect and restore all facial hair layers.')
    }
    let geometry
    try{
      check()
      const {previewTile,groomPortraits,groomMasks,areaProjector}=await import('../studio/groom-preview.js')
      if(!dialog.open)return
      await stage.figure.surface.library.ready()
      status.textContent='Projecting strands onto the '+n+' px face tile…'
      await paint()
      if(!dialog.open)return
      check()
      const pose=stage.figure.geometry.attributes.position.version
      const result=previewTile(stage,n,backend)
      geometry=result.geometry
      status.textContent='Rendering the matched pair…'
      await paint()
      if(!dialog.open)return
      check()
      if(stage.figure.geometry.attributes.position.version!==pose)
        throw Error('The pose moved during projection. Pause playback and eye motion, then retry.')
      const projectArea=areaProjector(geometry,result.tile.groom)
      const portraits=groomPortraits(stage,geometry,result.tile)
      status.textContent='Reading coverage and root masks…'
      await paint()
      if(!dialog.open)return
      check()
      const {groom}=result.tile
      preview=comparison(portraits,groomMasks(groom),groom.descriptor,groom.atlas.projection,projectArea)
      body.replaceChildren(...preview.content)
    }catch(error){
      if(dialog.open)body.replaceChildren(attr(info(error.message),{role:'alert'}))
    }finally{
      geometry?.dispose()
      for(const el of [...size.children,...method.children])el.disabled=false
    }
  }
}
