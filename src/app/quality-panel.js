import {attr,button,div,h,info,row,section,select,slider,span,toggle} from './ui.js'
import {changeProfile,currentQuality,qualitySet,verifiedQuality,isBuiltIn,profileNames,postLimits,opticalLimits} from '../studio/quality.js'
import {pref,setPref} from './preferences.js'
import {faceQualityPanel} from './face-quality-panel.js'
import './quality-panel.css'

const options=[
  ['bDynamicShadows','Dynamic shadows'],['bTransmissionForAllLights','Light transmission'],
  ['bSubsurfaceScattering','Subsurface scattering'],['bGlobalIllumination','Screen-space bounce'],
  ['bTemporalAA','Temporal antialiasing'],['bTonemapper','Tonemapper'],['bDepthOfField','Depth of field']
]
function available(){
  const base=qualitySet()
  try{
    const profiles=pref('qualityProfiles',[])
    return verifiedQuality({profiles:[...base.profiles,...profiles]})
  }catch{return base}
}
export function qualityPanel(ctx){
  const q=ctx.s.look.quality||available(),p=currentQuality(ctx.s.look.quality)
  const index=q.selected
  const box=div('quality-panel pad stack')
  const library=()=>setPref('qualityProfiles',ctx.s.look.quality.profiles.slice(profileNames.length))
  const action=(type,v)=>{
    const next=structuredClone(q)
    try{
      if(type==='select'&&v==='studio')next.studio=true
      else{
        delete next.studio
        changeProfile(next,type,type==='select'?Number(v):v)
      }
      ctx.edit(s=>{s.look.quality=next},'commit',{panel:true})
      if(type!=='select'&&type!=='reset')library()
    }catch(e){ctx.notify(e.message,true);ctx.panel(true)}
  }
  const opts=[['studio','Studio'],...q.profiles.map((v,i)=>[i,v.name])]
  const selector=select('Rendering quality',opts,p?index:'studio',v=>action('select',v))
  box.append(row('Rendering quality',selector))
  const delivery=ctx.s.engine==='epic'&&ctx.s.look.faceFidelity===true?faceQualityPanel(ctx,q):null
  if(!p){
    box.append(info('The Studio view uses the original browser lighting. Choose a Creator profile for screen resolution and lens effects.'))
    return delivery?div('quality-group',box,delivery):box
  }
  const builtin=isBuiltIn(index)
  const name=attr(h('input','quality-name'),{type:'text','aria-label':'Profile name',maxlength:120,spellcheck:'false'})
  name.value=p.name
  name.onchange=()=>action('rename',name.value)
  name.onkeydown=e=>{
    if(e.key==='Escape')name.value=p.name
    if(['Enter','Escape'].includes(e.key)){e.stopPropagation();name.blur()}
  }
  if(!builtin)box.append(row('Profile name',name))
  const controls=div('quality-actions')
  for(const [op,label,icon] of [['add','Add','Plus'],['clone','Clone','Copy'],builtin?['reset','Reset','RotateCcw']:['remove','Remove','Trash2']]){
    controls.append(attr(button(label,()=>action(op),icon,'secondary'),{'aria-label':label+' profile',title:label+' profile'}))
  }
  box.append(controls)
  const write=(key,field,value,phase='commit',panel=false)=>{
    ctx.edit(s=>{currentQuality(s.look.quality)[key][field]=value},phase,{panel})
    if(phase!=='drag'&&!builtin)library()
  }
  const check=(field,label,key='flags')=>toggle(label,p[key][field],on=>write(key,field,on,'commit',true))
  const c=(group,id,label,step=1,unit='',disabled)=>{
    const bounds=(group==='post'?postLimits:group==='optics'?opticalLimits:{PreviewScreenPercentage:[1,400]})[id]
    const field=s=>currentQuality(s.look.quality)?.[group][id]
    const fallback=qualitySet().profiles[builtin?index:2][group][id]
    const saved=s=>s.look.quality?.profiles?.[index]?.[group]?.[id]??fallback
    return slider(ctx,{label,min:bounds[0],max:bounds[1],step,unit},()=>field(ctx.s)??fallback,
      (value,phase)=>write(group,id,value,phase),{disabled,saved,restore:s=>write(group,id,saved(s))})
  }
  const status=span('quality-resolution')
  ctx.watch(()=>{
    const {width,height,hdr}=ctx.stage.quality.stats
    status.textContent=[width+' × '+height+' px',hdr?'HDR':'SDR'].join(' · ')
  })
  box.append(check('bPreviewingScreenPercentage','Use screen percentage'),
    c('flags','PreviewScreenPercentage','Screen percentage',1,'%',()=>!p.flags.bPreviewingScreenPercentage),status)
  const post=(key,label,step=.01,unit='',disabled)=>c('post',key,label,step,unit,disabled)
  const noDepth=()=>!p.flags.bDepthOfField
  const noTone=()=>!p.flags.bTonemapper
  const source=[['Lumen GI','bLumenGlobalIllumination'],['Lumen reflections','bLumenReflections']].map(([label,key])=>
    row(label,span('quality-source',p.flags[key]?'Requested':'Off')))
  return div('quality-group',box,delivery,
    section(ctx,'Viewport',[
      ...options.map(([flag,label])=>check(flag,label)),
      info('Temporal samples accumulate when the view settles. Bounce lighting uses visible surfaces.')
    ],true),
    section(ctx,'Lens and exposure',[
      c('optics','fstop','Aperture',.1,' ƒ',noDepth),
      c('optics','focus','Focus distance',.5,' cm',noDepth),
      info('Aperture at zero keeps everything sharp. Focus at zero follows the orbit center.'),
      post('AutoExposureBias','Exposure bias',.05,' EV'),
      check('AutoExposureApplyPhysicalCameraExposure','Physical exposure','post'),
      info('Manual exposure uses ISO 100 and a shutter speed of 1/60 s.'),
      post('BloomIntensity','Bloom'),post('LensFlareIntensity','Flare'),post('VignetteIntensity','Vignette')
    ]),
    section(ctx,'Color and motion',[
      post('BlueCorrection','Blue correction',.01,'',noTone),
      post('ExpandGamut','Expand gamut',.01,'',noTone),
      post('ToneCurveAmount','Tone curve',.01,'',noTone),
      post('MotionBlurAmount','Camera blur'),post('MotionBlurMax','Blur limit',.1,'%'),
      info('Camera movement drives blur. Individual joint velocities are unavailable.')
    ]),
    section(ctx,'Unreal settings',[
      ...source,row('Path tracing',span('quality-source',p.post.PathTracingMaxBounces+' bounces')),
      info('These settings are recorded with the profile. WebGL cannot run Lumen or Unreal’s path tracer.')
    ]))
}
