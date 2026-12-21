import {activePipeline} from '../studio/preview-pipelines.js'
import {paletteUrl} from '../portrait/iris-palette.js'
import {irisPreview} from '../portrait/iris-fibres.js'
import {eyeFields,eyeLook,paintEye,materialPreset,readMaterialPreset,applyMaterialPreset,opticalKeys} from '../portrait/eye-settings.js'
import {headPanel} from './face-panel.js'
import {gazePad,setGaze,expressionControl} from './gaze.js'
import {fidelitySwitch} from './fidelity-panel.js'
import {scleraTint} from '../portrait/sclera.js'
import {inheritSource} from '../studio/material-slots.js'
import {worldTarget} from './gaze-target.js'
import {Color} from 'three'
import {div,h,span,button,tool,toggle,select,choose,row,info,slider,section,pressed,fmt,attr,clamp,download,readFile,slug} from './ui.js'
import {eyePresets,eyeLimits,eyePatterns,eyeMatches,checkedPair,creatorEyesOn,
  editedPair,pairFor,eyeSide,defaultEyes,namedEyes} from '../portrait/creator-eyes.js'
import {prepareEyeMaps,hasEyeMaps} from '../portrait/eye-atlas.js'
import './eye-panel.css'
const proceduralPairs=[
  materialPreset({eyeColor:'#648db4',eyeInnerMix:54,eyeSeed:7212,eyeFractal:78,eyeFibres:69,eyePupil:25,eyeCrypts:71},'Blue amber'),
  materialPreset({eyeColor:'#597d66',eyeInnerColor:'#b4b77d',eyeInnerMix:46,eyeSeed:230,eyeFurrows:74,eyeRing:69,eyeRelief:64},'Jade'),
  materialPreset({eyeColor:'#684522',eyeInnerColor:'#e0a053',eyeInnerMix:49,eyeSeed:419,eyeFibres:82,eyeCrypts:59,eyeWetness:76},'Chestnut')
]
// The illustrated eye responds to these channels in portrait/anime.js.
const illustratedMotion=new Set(['blink','blinkL','blinkR','squint','lookX','lookY'])
const key='ultrahuman.eye-presets.v1'
const selected=s=>pairFor(s.look,s.preset)
const hex=c=>'#'+new Color(...c).getHexString()
const savedEyes=()=>{
  try{return JSON.parse(localStorage.getItem(key)||'[]').map(readMaterialPreset)}catch{return []}
}
function store(ctx,all){
  try{localStorage.setItem(key,JSON.stringify(all));ctx.panel(true);return true}
  catch{ctx.notify('No space to save this preset. Use Download eyes.',true);return false}
}
const label=(name,id=0)=>name+' '+String(id).padStart(3,'0')
export function eyePanel(ctx){
  const panel=div('param-body creator-eye-panel')
  const illustrated=ctx.s.look.animeFace&&activePipeline(ctx.s.look).id==='anime'
  if(illustrated){
    const note=ctx.sub==='Motion'?'The illustrated eyes support gaze, blinks and squint. The native face has more lid controls.':
      'These controls edit the native eyes. The illustrated face has its own eye shape and colors.'
    panel.append(div('pad stack',info(note),button('Show native face',()=>ctx.edit(s=>{
      s.look.animeFace=false
    },'commit',{panel:true}),'Eye','secondary fill','Turn off Anime face rig and keep the Anime fill')))
  }
  const fidelity=ctx.s.look.faceFidelity===true
  if(['Iris','Optics','Motion'].includes(ctx.sub))panel.append(fidelitySwitch(ctx))
  const current=()=>selected(ctx.s)
  const side=ctx.eyeSelection??='both'
  const active=side==='both'?['left','right']:[side]
  const read=()=>current()[eyeSide(side)]
  const enabled=creatorEyesOn(ctx.s.look)
  const switches=choose('Edit eyes',[['both','Both'],['left','Left'],['right','Right']],side,v=>{
    ctx.eyeSelection=v;ctx.panel(true);ctx.focus('eyes')
  })
  switches.title='Left and right are the character’s sides'
  const frame=tool('Focus','Frame selected eyes',()=>ctx.focus('eyes'))
  const face=tool('ScanFace','Frame the face',()=>ctx.focus('head'))
  if(ctx.sub==='Motion'){
    const release=()=>{ctx.gazeGoal=null}
    const target=gazePad(()=>ctx.s.head.expression,(x,y,p)=>ctx.edit(s=>{
      release()
      setGaze(s.head,x,y)
    },p))
    ctx.watch(target.refresh)
    const pose=ctx.body.head.expressions.filter(c=>c.group==='Eyes'&&(!illustrated||illustratedMotion.has(c.id)))
      .map(c=>expressionControl(ctx,c))
    panel.append(div('pad stack',ctx.eyes.control,target.root),worldTarget(ctx),section(ctx,'Eye pose',pose,true))
    return panel
  }
  if(ctx.sub!=='Presets')panel.append(div('eye-toolbar',switches,face,frame))
  if(ctx.sub==='Shape'){
    panel.append(headPanel(ctx))
    return panel
  }
  const edit=(write,phase='commit',rerender=false)=>{
    const live=phase==='drag'&&ctx.s.look.shade==='studio'&&!ctx.comparing
    ctx.edit(s=>{
      write(s.look)
      s.look.shade='studio'
      if(live){
        ctx.stage.figure.portrait.previewEyes(s.look)
        ctx.stage.render()
      }
    },phase,{panel:rerender,scene:!live})
  }
  const applyPreset=async preset=>{
    if(ctx.loading)return
    const next=preset.eyes,s=ctx.s
    if(next&&!hasEyeMaps(next))await ctx.task('Preparing eyes…',async()=>{await prepareEyeMaps(next);return true})
    if(s!==ctx.s||next&&!hasEyeMaps(next))return
    edit(look=>applyMaterialPreset(look,preset),'commit',true)
  }
  const setPair=value=>applyPreset({eyes:checkedPair(value)})
  const set=(g,values,phase='commit',rebuild=false)=>{
    const next=editedPair(current(),side,g,values,fidelity)
    if(!hasEyeMaps(next))return setPair(next)
    edit(look=>{look.creatorEyes=next},phase,rebuild)
  }
  if(ctx.sub==='Presets')return presetsPanel(ctx,panel,current,enabled,setPair,applyPreset)
  const sourcePicker=choose('Eye material',[['studio','Procedural'],['creator','Creator']],enabled?'creator':'studio',id=>{
    if(enabled===(id==='creator'))return
    if(id==='creator')setPair(current())
    else edit(look=>{look.eyeSource='studio'},'commit',true)
  })
  panel.append(div('eye-line eye-source',span('','Material'),sourcePicker))
  if(ctx.s.look.shade!=='studio')panel.append(div('pad',button('View materials',()=>ctx.shade('studio'),'Eye','secondary fill')))
  if(!inheritSource(ctx.s.look))panel.append(div('pad stack',
    info('Material overrides hide these eye settings. Enable source materials to preview them on the character.'),
    button('Include source materials',()=>edit(look=>{look.creatorMaterials.inherit=true},'commit',true),'Eye','secondary fill')))
  const readField=id=>eyeLook(ctx.s.look,side==='right'?'right':'left')[id]??eyeFields[id].default
  const change=(id,value,phase)=>edit(look=>{
    if(id==='eyeInnerColor'&&phase==='drag'&&!readField('eyeInnerMix'))paintEye(look,side,'eyeInnerMix',65)
    paintEye(look,side,id,value)
  },phase)
  const field=id=>{
    const c=eyeFields[id]
    const values=s=>active.map(k=>eyeLook(s.look,k)[id]??c.default)
    const restore=base=>edit(look=>{
      const v=values(base)
      if(side==='both'&&v[0]===v[1])paintEye(look,side,id,v[0])
      else active.forEach((k,i)=>paintEye(look,k,id,v[i]))
    })
    const reset=()=>restore(ctx.origin.state)
    if(typeof c.default==='string'){
      const input=attr(h('input'),{type:'color','aria-label':c.label}),out=span('eye-hex')
      input.oninput=()=>change(id,input.value,'drag')
      input.onchange=()=>change(id,input.value,'end')
      ctx.watch(()=>{input.value=readField(id);out.textContent=input.value.toUpperCase()})
      return row(c.label,div('eye-color',h('label','eye-color-input',input),out,tool('RotateCcw','Reset '+c.label,reset)),'color-row')
    }
    return slider(ctx,{...c,unit:id==='eyeRotation'?'°':'%'},()=>readField(id),(v,p)=>change(id,v,p),{saved:values,restore})
  }
  if(ctx.sub==='Optics'){
    const controls=opticalKeys.filter(id=>fidelity||id!=='eyePupilResponse').map(field)
    if(fidelity)controls.push(info('Pupils widen in dim light and narrow in bright light. Set response to zero to keep the authored size.'))
    panel.append(section(ctx,'Reflections and depth',controls,true))
  }
  if(!enabled){
    if(fidelity)panel.append(div('pad',info(ctx.sub==='Iris'?
      'Choose Creator for iris patterns, pigment blending and pupil softness.':
      'Choose Creator for limbus, sclera tint and transmission controls.')))
    if(ctx.sub==='Iris'){
      const palette=div('eye-swatches')
      for(const color of ['#372222','#613722','#845229','#b07c3d','#757442','#498369','#648db4','#8999a0']){
        const b=attr(h('button','swatch'),{type:'button','aria-label':'Iris color '+color,title:color})
        b.style.background=color
        b.onclick=()=>change('eyeColor',color)
        ctx.watch(()=>pressed(b,readField('eyeColor')===color))
        palette.append(b)
      }
      const seed=attr(h('input','eye-number'),{type:'number',min:0,max:99999,step:1,'aria-label':'Pattern seed'})
      ctx.watch(()=>{if(document.activeElement!==seed)seed.value=readField('eyeSeed')})
      seed.onkeydown=e=>{if(e.key==='Enter')seed.blur()}
      seed.onchange=()=>{
        if(Number.isFinite(seed.valueAsNumber))change('eyeSeed',clamp(Math.round(seed.valueAsNumber),0,99999))
        seed.value=readField('eyeSeed')
      }
      const variation=row('Pattern seed',div('eye-line',seed,
        tool('RefreshCw','New pattern',()=>change('eyeSeed',1+Math.floor(Math.random()*99999))),
        tool('RotateCcw','Reset pattern',()=>edit(look=>{for(const k of active)paintEye(look,k,'eyeSeed',eyeLook(ctx.origin.state.look,k).eyeSeed??0)}))),'eye-seed')
      panel.append(section(ctx,'Iris color',[palette,field('eyeColor'),field('eyeInnerColor'),field('eyeInnerMix')],true),
        section(ctx,'Iris and pupil',['eyeIris','eyePupil','eyeRing'].map(field),true),
        section(ctx,'Iris texture',[variation,...['eyeRotation','eyeFibres','eyeFractal','eyeCrypts','eyeFurrows','eyeRelief'].map(field)],true))
    }else panel.append(section(ctx,'Sclera',['eyeVeins','eyeVesselReach'].map(field),true))
    return panel
  }
  if(side==='both'&&!eyeMatches(current(),{EyeLeft:read(),EyeRight:read()})){
    panel.append(div('pad',info(fidelity?'Values show the left eye. Editing both eyes preserves other differences.':'These eyes differ. Editing a Creator setting with Both selected copies the left material to the right.')))
  }
  return creatorPanel(ctx,panel,read,set,active,edit)
}

function presetsPanel(ctx,panel,current,enabled,setPair,applyPreset){
  const stored=savedEyes()
  const saveName=attr(h('input','eye-preset-name'),{type:'text','aria-label':'Eye preset name',maxlength:72,placeholder:'Preset name'})
  saveName.value=ctx.s.name+' '+String(stored.length+1).padStart(2,'0')
  const name=()=>saveName.value.trim()||label('Eyes',stored.length+1)
  const user=div('eye-user')
  for(const [i,p] of stored.entries()){
    const apply=button(p.name,()=>applyPreset(p),'Eye','eye-saved')
    apply.title=p.name
    user.append(div('eye-line',apply,
      tool('Download','Download '+p.name,()=>download(JSON.stringify(p,null,2),slug(p.name)+'.eyes.json','application/json')),
      tool('Trash2','Delete '+p.name,()=>store(ctx,stored.filter((_,j)=>j!==i)))))
  }
  const save=button('Save eye preset',()=>{
    const entry=materialPreset(ctx.s.look,name())
    if(store(ctx,[entry,...stored]))ctx.notify('Saved '+entry.name)
  },'Save','secondary')
  const write=tool('Download','Download eyes',()=>download(JSON.stringify(materialPreset(ctx.s.look,name()),null,2),slug(name())+'.eyes.json','application/json'))
  const load=tool('Upload','Load eye preset',async()=>{
    const file=await readFile('.json')
    if(!file)return
    try{
      if(file.size>128000)throw Error('Choose an eye settings JSON file.')
      const entry=readMaterialPreset(await file.text());saveName.value=entry.name
      await applyPreset(entry)
    }catch(e){ctx.notify(e.message,true)}
  })
  const grid=div('eye-grid')
  let pick=eyePresets.findIndex(v=>enabled&&eyeMatches(current(),v))
  const selection=span('','')
  const apply=button('Apply pair',()=>{if(pick>=0)setPair(eyePresets[pick])},'Check','link')
  const refreshPick=()=>{
    for(const [i,el] of [...grid.children].entries()){
      pressed(el,i===pick)
      el.classList.toggle('applied',creatorEyesOn(ctx.s.look)&&eyeMatches(eyePresets[i],current()))
    }
    selection.textContent=pick===-1?'Double-click a preset':eyePresets[pick].label
    apply.disabled=pick===-1
  }
  for(const [i,entry] of eyePresets.entries()){
    const number=String(i+1).padStart(2,'0')
    const thumb=attr(h('img'),{src:'./thumbs/features/eye-'+number+'.webp',alt:'',draggable:false})
    const tile=attr(h('button','eye-tile',thumb,span('',number)),{type:'button',title:entry.label,'aria-label':entry.label})
    tile.onclick=e=>{pick=i;refreshPick();if(!e.detail)setPair(entry)}
    tile.ondblclick=()=>setPair(entry)
    grid.append(tile)
  }
  ctx.watch(refreshPick)
  const base=namedEyes(ctx.s.preset)
  const restore=button(base?'Character eyes':'Creator defaults',()=>setPair(base||defaultEyes),'RotateCcw','link')
  const library=section(ctx,'My eye presets',[user,div('eye-line',saveName,load,write),save],true,span('eye-count',String(stored.length)))
  const pairs=div('eye-pairs',proceduralPairs.map(p=>{
    const b=button(p.name,()=>applyPreset(p),'','secondary')
    const dot=span('eye-sample')
    dot.style.background='radial-gradient(#181313 23%, '+p.left.eyeInnerColor+' 29%, '+p.left.eyeColor+' 52%, #211d1b 70%)'
    b.prepend(dot)
    return b
  }))
  panel.append(section(ctx,'Procedural pairs',[pairs],true),section(ctx,'Creator pairs',[grid,div('eye-line',selection,apply),restore],true),
    library,div('pad',info('Presets apply to both eyes. Save the active material, colors and optics as a pair.')))
  return panel
}

function creatorPanel(ctx,panel,read,set,active,edit){
  const fidelity=ctx.s.look.faceFidelity===true
  const raw=!!ctx.rawEyes
  const restore=(group,...keys)=>edit(look=>{
    const pair=structuredClone(selected(ctx.s))
    const saved=selected(ctx.origin.state)
    for(const side of active){
      const eye=eyeSide(side)
      for(const key of keys)pair[eye][group][key]=structuredClone(saved[eye][group][key])
    }
    look.creatorEyes=pair
  })
  const props=(g,k,name)=>{
    const [lo,hi]=eyeLimits[g][k]
    const readValue=()=>read()[g][k]
    const inactive=fidelity&&k==='VascularityCoverage'?
      ()=>active.every(side=>selected(ctx.s)[eyeSide(side)].Sclera.VascularityIntensity===0):null
    const toField=x=>raw?x:(x-lo)/(hi-lo)
    const save=(x,phase)=>set(g,{[k]:Math.fround(raw?x:lo+x*(hi-lo))},phase)
    return slider(ctx,{id:'eye-'+k,label:name,min:raw?lo:0,max:raw?hi:1,step:raw?.001:.01},
      ()=>clamp(toField(readValue()),raw?lo:0,raw?hi:1),save,{
        saved:s=>active.map(side=>toField(selected(s)[eyeSide(side)][g][k])),
        restore:()=>restore(g,k),places:raw?4:3,continuous:true,
        disabled:inactive,
        title:()=>inactive?.()?'Raise vessel intensity to adjust coverage.':name+' · '+fmt(readValue(),5)+'  ('+lo+' – '+hi+')',aria:name
      })
  }
  const color=(g,k,name,disabled=false)=>{
    const input=attr(h('input'),{type:'color','aria-label':name}),out=span('eye-hex')
    input.disabled=disabled
    const put=phase=>{if(!disabled)set(g,{[k]:[...new Color(input.value).toArray(),1]},phase)}
    input.oninput=()=>put('drag');input.onchange=()=>put('end')
    const reset=tool('RotateCcw','Reset '+name,()=>restore(g,k));reset.disabled=disabled
    ctx.watch(()=>{
      const auto=disabled&&fidelity&&k==='Tint'
      input.value=hex(auto?scleraTint(read().Sclera,ctx.s.look):read()[g][k])
      out.textContent=input.value.toUpperCase()
    })
    return row(name,div('eye-color',h('label','eye-color-input',input),out,reset),'color-row'+(disabled?' muted':''))
  }
  const iris=(k,name)=>props('Iris',k,name)
  const colorPlane=prefix=>{
    const label=prefix+' color',u=prefix+'ColorU',v=prefix+'ColorV'
    const dot=h('i'),map=attr(div('iris-plane',dot),{role:'group','aria-label':label+' field',tabindex:0})
    map.style.backgroundImage='url("'+paletteUrl()+'")'
    const field=(k,label)=>{
      const input=attr(h('input','eye-number'),{type:'number',min:0,max:1,step:'any','aria-label':prefix+' '+label})
      ctx.watch(()=>{if(document.activeElement!==input)input.value=fmt(read().Iris[k],4)})
      input.onkeydown=e=>{if(e.key==='Enter')input.blur();if(e.key==='Escape'){input.value=fmt(read().Iris[k],4);input.blur()}}
      input.onchange=()=>{if(Number.isFinite(input.valueAsNumber))set('Iris',{[k]:clamp(input.valueAsNumber,0,1)});input.value=fmt(read().Iris[k],4)}
      return h('label','',span('',label),input)
    }
    const mark=()=>{
      dot.style.left=read().Iris[u]*100+'%';dot.style.top=read().Iris[v]*100+'%'
    }
    ctx.watch(mark)
    const drag=(e,phase)=>{
      const r=map.getBoundingClientRect()
      set('Iris',{[u]:Math.fround(clamp((e.clientX-r.left)/r.width,0,1)),[v]:Math.fround(clamp((e.clientY-r.top)/r.height,0,1))},phase)
    }
    map.onpointerdown=e=>{if(e.button===0){e.preventDefault();map.setPointerCapture(e.pointerId);drag(e,'drag')}}
    map.onpointermove=e=>{if(map.hasPointerCapture(e.pointerId))drag(e,'drag')}
    map.onpointerup=e=>{if(map.hasPointerCapture(e.pointerId)){map.releasePointerCapture(e.pointerId);drag(e,'end')}}
    map.onpointercancel=()=>set('Iris',{},'end')
    map.onkeydown=e=>{
      const direction={ArrowLeft:[u,-1],ArrowRight:[u,1],ArrowUp:[v,-1],ArrowDown:[v,1]}[e.key]
      if(!direction)return
      const [k,d]=direction;e.preventDefault();e.stopPropagation()
      set('Iris',{[k]:clamp(read().Iris[k]+d*(e.shiftKey?.05:.005),0,1)})
    }
    return div('eye-uv',div('eye-line',span('',label),tool('RotateCcw','Reset '+label,()=>restore('Iris',u,v))),map,
      div('eye-coord',field(u,'U'),field(v,'V')))
  }
  panel.append(div('eye-line eye-source',span('','Values'),choose('Eye values',[['norm','Slider'],['raw','Material']],raw?'raw':'norm',v=>{ctx.rawEyes=v==='raw';ctx.panel(true)})))
  if(ctx.sub==='Optics'){
    const sclera=(k,name)=>props('Sclera',k,name)
    const tint=read().Sclera.bUseCustomTint
    panel.append(section(ctx,'Cornea',[props('Cornea','Size','Cornea size'),props('Cornea','LimbusSoftness','Limbus softness'),color('Cornea','LimbusColor','Limbus color')],true),
    section(ctx,'Sclera',[sclera('Rotation','Sclera rotation'),toggle('Custom sclera tint',tint,v=>set('Sclera',{bUseCustomTint:v},'commit',true)),
      color('Sclera','Tint',!tint&&fidelity?'Tint from skin':'Sclera tint',!tint),sclera('TransmissionSpread','Transmission spread'),color('Sclera','TransmissionColor','Transmission color'),
      sclera('VascularityIntensity','Vessel intensity'),sclera('VascularityCoverage','Vessel coverage')],true))
    return panel
  }
  const pattern=div('iris-grids')
  for(const [index,id] of eyePatterns.entries()){
    const image=attr(h('img'),{src:irisPreview(index+1),alt:'',draggable:false})
    const tile=attr(h('button','iris-pattern',image),{title:id,'aria-label':id,type:'button'})
    tile.onclick=()=>set('Iris',{IrisPattern:id})
    ctx.watch(()=>pressed(tile,read().Iris.IrisPattern===id))
    pattern.append(tile)
  }
  panel.append(section(ctx,'Iris',[pattern,fidelity?iris('Relief','Iris relief'):null,iris('IrisRotation','Iris rotation'),div('eye-split',colorPlane('Primary'),colorPlane('Secondary')),
      iris('ColorBlend','Color blend'),row('Blend method',select('Blend method',['Radial','Structural'],read().Iris.BlendMethod,v=>set('Iris',{BlendMethod:v}))),
      iris('ColorBlendSoftness','Blend softness'),iris('ShadowDetails','Shadow details'),iris('LimbalRingSize','Limbal ring size'),
      iris('LimbalRingSoftness','Ring softness'),color('Iris','LimbalRingColor','Ring color'),iris('GlobalSaturation','Saturation'),color('Iris','GlobalTint','Iris tint')],true),
    section(ctx,'Pupil',[props('Pupil','Dilation','Dilation'),props('Pupil','Feather',fidelity?'Pupil softness':'Feather')],true))
  return panel
}
