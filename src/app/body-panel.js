import {armControl,armValue,setArmValue} from '../epic/arm-controls.js'
import {ageControl,ageOf,setAge} from '../character/age.js'
import {contourGroups} from '../epic/contour.js'
import {proportions,editProportions} from '../epic/proportions.js'
import {isRigged} from '../rig/modes.js'
import {sculptOffsets} from './sculpt-offsets.js'
export {sculptOffsets}
import {pinned,estimated,forgetEstimate,fitBounds} from './fit-targets.js'
import {profileOffsets} from '../survey/profile.js'
import {neckSections} from '../survey/neck.js'
import {torsoPanel} from './breast-panel.js'
import {applyPetiteFit} from '../survey/petite-fit.js'
import {bodyPreset} from './studio-presets.js'
import {rangeDialog} from './range-report.js'
import {globalSize,globalScale,fittedHeight} from '../character/global-scale.js'
import {bodyDelta} from './body-delta.js'
import {nativeBlendPanel} from './blend.js'
import {surfaceControls} from '../survey/surface.js'
import {sectionLabel} from './section-editor.js'
import {legacyDetail} from '../survey/legacy.js'
import {div,span,h,attr,icon,button,tool,select,toggle,choose,info,note,titleRow,section,groupBy,slider,component,row,pressed,fmt,clamp,round} from './ui.js'
import {localControls} from '../epic/sculpt.js'
import {surveyReport} from '../survey/index.js'
import {labelOf} from './storage.js'
import {designControls,identityBase} from '../epic/design.js'

// Relative to the measured design, with the same bilateral mapping used
// for studio presets. Keep the edited prior independent of active pins.
function regionalIdentity(ctx){
  const {native,presets,rawNames}=ctx.body,key=ctx.s.preset
  const controls=native.identityNames.filter(k=>k.startsWith('local_'))
  const regions=[...new Set(controls.map(k=>k.slice(6,k.lastIndexOf('_'))))]
  const region=regions.includes(ctx.identityRegion)?ctx.identityRegion:'spine_03'
  const selectRegion=select('Identity region',regions.map(k=>[k,k.replace(/_l$/,'').replaceAll('_',' ')]),region,k=>{
    ctx.identityRegion=k
    ctx.open.set([ctx.tab,ctx.sub,"","Regional identity"].join("."),true)
    ctx.panel(true)
  })
  const defaults=designControls[key]??{}
  let original
  const measured=()=>identityBase(native,presets,key)
  const rows=controls.filter(k=>k.startsWith('local_'+region+'_')).map((k,i)=>{
    const index=rawNames.indexOf(k)
    const read=(s=ctx.s)=>s.sourceRaw?s.sourceRaw[index]-measured()[index]:defaults[k]??0
    const set=(v,phase)=>ctx.edit(s=>{
      original??=native.identityControls(measured(),defaults)
      const next=native.identityControls(s.sourceRaw??original,{[k]:v-read()})
      s.sourceRaw=Array.from(next)
      s.prior=null
    },phase,{measure:true,resetFit:true})
    return slider(ctx,{label:'Mode '+(i+1),min:-3,max:3,step:.01},read,set,
      {tip:k,aria:k,places:3,saved:read})
  })
  return section(ctx,'Regional identity',[info('Advanced Humanoit controls for Creator’s local shape modes. The ±3 editing interval is a studio setting. Paired limbs change together.'),selectRegion,...rows])
}

function armSwitcher(ctx){
  const select=choose('Arm side',[['both','Both'],['left','Left'],['right','Right']],ctx.armSide??'both',side=>{
    ctx.armSide=side
    ctx.panel(true)
  })
  return [row('Arm side',select),info('Only arm controls follow the side selection.')]
}

function armSlider(ctx,field,key,group){
  const {id,label}=field,side=ctx.armSide??'both'
  const sides=side==='both'?['left','right']:[side]
  const values=s=>sides.map(k=>armValue(s.detail[key],id,k))
  const get=k=>armValue(ctx.s.detail[key],id,k)
  const read=()=>side==='both'?(get('left')+get('right'))/2:get(side)
  const edit=s=>key==='proportions'?editProportions(s.detail):(s.detail[key]??={})
  const write=(v,phase)=>ctx.edit(s=>setArmValue(edit(s),id,side,v),phase)
  return slider(ctx,field,read,write,{
    aria:group+' '+label,saved:values,
    inspect:{side,valid:()=>!ctx.fixed&&(ctx.armSide??'both')===side},
    mixed:()=>side==='both'&&get('left')!==get('right'),
    restore:base=>ctx.edit(s=>{
      const record=edit(s),saved=base.detail[key]
      if(side!=='both')return setArmValue(record,id,side,armValue(saved,id,side))
      for(const k of [id,'left.'+id,'right.'+id]){
        if(saved?.[k]===undefined)delete record[k]
        else record[k]=saved[k]
      }
    })
  })
}

function contourPanel(ctx){
  const groups=Object.keys(contourGroups)
  const selected=ctx.contourRegion??groups[0]
  const location=select('Contour section',groups,selected,key=>{
    ctx.contourRegion=key
    ctx.open.set([ctx.tab,ctx.sub,'','Local contours'].join('.'),true)
    ctx.panel(true)
  })
  const rows=contourGroups[selected].map(field=>{
    if(armControl(field.id))return armSlider(ctx,field,'localContours',selected)
    const read=s=>s.detail.localContours?.[field.id]??0
    return slider(ctx,field,()=>read(ctx.s),(value,phase)=>ctx.edit(s=>{
      (s.detail.localContours??={})[field.id]=value
    },phase),{saved:read,aria:selected+' '+field.label})
  })
  const arms=contourGroups[selected].some(field=>armControl(field.id))
  if(arms)rows.unshift(...armSwitcher(ctx))
  const clear=button('Reset section',()=>ctx.edit(s=>{
    const record=s.detail.localContours,side=ctx.armSide??'both'
    if(record)for(const {id} of contourGroups[selected]){
      if(armControl(id))setArmValue(record,id,side,0)
      if(side==='both'||!armControl(id))delete record[id]
    }
  },'commit',{panel:true}),'RotateCcw','secondary fill')
  return section(ctx,'Local contours',[location,...rows,clear,
    info(arms?'Positive values extend the chosen edge.':'The surface curves between sections on both sides of the body. Positive values extend the chosen edge.')])
}

function shapeControls(ctx){
  const panel=div('pad')
  const controls=proportions.map(field=>{
    if(armControl(field.id))return armSlider(ctx,field,'proportions','Proportions')
    const read=s=>s.detail.proportions?.[field.id]??0
    return slider(ctx,field,()=>read(ctx.s),(value,phase)=>ctx.edit(s=>{
      editProportions(s.detail)[field.id]=value
    },phase),{saved:read,aria:'Proportions '+field.label})
  })
  controls.splice(proportions.findIndex(field=>armControl(field.id)),0,...armSwitcher(ctx))
  const {proportions:values,proportionVersion}=ctx.s.detail
  if(!isRigged(ctx.s)&&!proportionVersion&&values&&Object.keys(values).length){
    controls.unshift(button('Separate hands and hips',()=>ctx.edit(s=>{
      s.detail.proportionVersion=2
    },'commit',{panel:true}),'','secondary fill'),
    info('This fit uses the original arm mapping. Separating it can move the fingers and hips. Undo restores the original fit.'))
  }
  controls.unshift(button('Reset proportions',()=>ctx.edit(s=>{
    delete s.detail.proportions
    delete s.detail.proportionVersion
    delete s.detail.localContours
  },'commit',{panel:true}),'RotateCcw','secondary fill'))
  panel.append(section(ctx,'Proportions',controls),contourPanel(ctx))
  return panel
}

function muscleControl(ctx){
  const read=(s=ctx.s)=>s.detail.muscleDefinition??0
  const write=(value,phase)=>ctx.edit(s=>{
    if(value)s.detail.muscleDefinition=value
    else delete s.detail.muscleDefinition
  },phase,{definition:true})
  const amount=slider(ctx,{id:'muscleDefinition',label:'Muscle definition',min:0,max:100,step:1,unit:'%'},read,write,{
    saved:read,tip:'Transfer local contours to the abdomen, arms and legs. Zero keeps your original shape.'
  })
  return section(ctx,'Definition',[amount],true)
}
function rangeTools(ctx){
  return div('range-settings',
    button('Body ranges',()=>ctx.preferences('ranges'),'Settings','secondary fill'),
    button('Inspect target ranges',()=>rangeDialog(ctx),'Ruler','secondary fill'),
    bodyDelta(ctx),
    button('Reset body to neutral',()=>ctx.resetParametricBody(),'RotateCcw','secondary fill','Use the Creator neutral body and keep the current face, style and pose'))
}
const unitFactor={cm:1,mm:10,in:1/2.54}
function pinSet(ctx,ids,active){
  const m=ctx.model,values=m.creatorValues||m.values
  ctx.edit(s=>{
    for(const id of ids){
      forgetEstimate(s,id)
      if(active)s.targets[id]??=values[id]
      else delete s.targets[id]
    }
  },'commit',{measure:true})
}
function param(ctx,c){
  const k=c.id,epic=ctx.s.engine==='epic'
  const read=()=>ctx.s.targets[k]??(ctx.model.creatorValues||ctx.model.values)[k]
  const locked=()=>pinned(ctx.s,k)
  const factor=()=>c.metric?unitFactor[ctx.units]:1
  const suffix=()=>c.metric?ctx.units:''
  const target=s=>s.targets[k]
  const restore=base=>ctx.edit(s=>{
    forgetEstimate(s,k)
    if(estimated(base,k))(s.fitTargets??={})[k]=target(base)
    if(target(base)==null)delete s.targets[k]
    else s.targets[k]=target(base)
    // Reuse the precise native solve only if all other constraints match.
    const same=(!Number.isFinite(s.targets[27])||!!s.ranges.creatorFit===!!base.ranges?.creatorFit)&&
      ['preset','prior','sourceRaw','targets','layers','blend'].every(key=>JSON.stringify(s[key])===JSON.stringify(base[key]))
    s.solved=same?base.solved?.slice()??null:null
  },'commit',{range:true})
  const pin=c.pinnable&&!c.diagnostic?tool('Pin','Pin '+c.label,()=>pinSet(ctx,[k],!locked()),'pin'):null
  const value=()=>ctx.model.values[k]
  const measured=()=>(ctx.model.creatorValues||ctx.model.values)[k]
  const title=()=>{
    const range=epic?ctx.bounds[k]:c
    const format=v=>fmt(v*factor(),2)+' '+suffix()
    let txt=c.label+' · '+format(measured())
    if(!c.diagnostic)txt+='\n'+format(range.min)+' – '+format(range.max)
    if(epic&&Math.abs(measured()-value())>.005)txt+='\nWith sculpt  '+format(value())
    return txt
  }
  // Keep the starting value reachable for the entire gesture, even when
  // a preset falls outside the current Creator range.
  let start
  const set=(x,phase)=>{
    if(phase==='drag')start??=read()
    else start=undefined
    ctx.edit(s=>{forgetEstimate(s,k);s.targets[k]=x},phase,{measure:true,measurementId:k})
  }
  const el=slider(ctx,c,read,set,{
    inspect:{measured:value,pin:pin?on=>pinSet(ctx,[k],on):null,valid:()=>c.diagnostic||!ctx.fixed},
    pin,pinned:locked,readonly:c.diagnostic,places:epic?2:0,ends:epic&&ctx.showEnds,
    continuous:epic,saved:target,current:target,restore,unit:suffix,factor,title,
    bounds:()=>epic?fitBounds(ctx.pending?start??read():read(),ctx.bounds[k]):c,
    actual:()=>estimated(ctx.s,k)?'Auto':epic&&locked()?fmt(measured()*factor(),2)+' actual':'',
    hover:epic?on=>ctx.hoverTape(on?k:null):null
  })
  if(epic&&c.metric){
    const adjusted=span('sculpt-reading')
    el.append(adjusted)
    ctx.watch(()=>{
      adjusted.textContent=(ctx.s.custom||ctx.s.detail.breasts||ctx.s.detail.glutes||ctx.s.detail.age)&&Math.abs(value()-measured())>.03?'With sculpt '+fmt(value()*factor(),2)+' '+suffix():''
    })
  }
  return el
}
function fatFit(ctx){
  const creator=ctx.s.ranges.creatorFit===true
  const change=id=>{
    if(creator===(id==='creator'))return
    const pinned=Number.isFinite(ctx.s.targets[27])
    ctx.edit(s=>{
      s.ranges.creatorFit=id==='creator'
      // Changing a preference alone must not refit an existing solution.
      if(!pinned)s.solved=Array.from(ctx.model.raw)
    },'commit',{measure:pinned,resetFit:true,scene:pinned,panel:true})
  }
  return div('fat-fit',
    row('Fat fit',choose('Fat fit',[['stable','Stable'],['creator','Creator']],creator?'creator':'stable',change)),
    info(creator?'Epic’s global fit can change skeletal proportions.':'Humanoit preserves the skeleton as volume changes.'))
}
function sizeControl(ctx){
  const read=()=>globalScale(ctx.s)
  const set=(v,phase)=>ctx.edit(s=>{s.globalScale=v},phase,{scene:false})
  const control=slider(ctx,globalSize,read,set,{saved:globalScale,ends:ctx.showEnds})
  const height=info('')
  ctx.watch(()=>{
    const raw=fittedHeight(ctx.body,ctx.model),unit=ctx.units
    const format=v=>round(v*unitFactor[unit],2)+' '+unit
    const scale=read()
    const original=scale===1?'':' ('+format(raw)+' before scaling)'
    height.textContent=Number.isFinite(raw)?'Height '+format(raw*scale)+original:''
  })
  return section(ctx,'Character size',[control,height,
    info('Scales the whole character in GLB and OBJ. The fit and viewport framing stay unchanged.')],true)
}

export function bodyParams(ctx){
  const epic=ctx.s.engine==='epic'
  const clear=button('Clear pins',()=>ctx.edit(s=>{for(const id in s.targets)if(pinned(s,id))delete s.targets[id]},'commit',{measure:true,resetFit:!ctx.s.ranges?.creatorFit}),'','link')
  const count=span('pin-count')
  const gear=pressed(tool('SlidersHorizontal','Body range tools',()=>{ctx.showRanges=!ctx.showRanges;ctx.panel(true)}),ctx.showRanges)
  const panel=div('param-body',sizeControl(ctx))
  if(epic){
    ctx.watch(()=>{
      const ids=Object.keys(ctx.s.targets),n=ids.filter(k=>pinned(ctx.s,k)).length
      count.textContent=n+' pinned'+(ids.length>n?' · '+(ids.length-n)+' auto':'')
      clear.disabled=n===0
    })
    if(!ctx.fixed){
      const age=slider(ctx,ageControl,()=>ageOf(ctx.s),(years,phase)=>ctx.edit(s=>setAge(s,years),phase),
        {saved:ageOf,ends:ctx.showEnds})
      panel.append(section(ctx,'Adult shape',[age,
        info('30 keeps the original shape. Age adjusts the face, posture and waist without changing skin maps.')],true),shapeControls(ctx))
    }
    panel.append(div('section-tools',count,clear,gear))
    if(!ctx.fixed)panel.append((ctx.runtime.root.definitionField||ctx.runtime.athletic)?muscleControl(ctx):section(ctx,'Definition',
      import.meta.env?.HUMANOIT_PROFILE_ONLY?[info('Athletic muscle definition is unavailable in this browser build.')]:[
        info('Muscle definition needs the optional Athletic shape package.'),
        button('Open Packages',()=>ctx.preferences('packages'),'Package','secondary fill')
      ]))
    if(bodyPreset(ctx.s.preset)?.fit==='petite'&&!ctx.file&&!ctx.s.detail.sections){
      const apply=button('Apply '+labelOf(ctx.s.preset)+' fit',()=>{
        ctx.gluteTab='shape'
        ctx.edit(applyPetiteFit,'commit',{panel:true})
      },'UserRound','secondary fill','Add missing chest and hip settings while keeping existing edits')
      const row=div('pad',apply)
      ctx.watch(()=>{row.hidden=!!(ctx.s.detail.glutes&&ctx.s.detail.breasts)})
      panel.append(row)
    }
    if(ctx.s.custom||Object.keys(ctx.s.detail||{}).some(key=>!['age','breasts','glutes','muscleDefinition','proportions','proportionVersion','localContours'].includes(key))){
      panel.append(div('section-tools',toggle('Apply Humanoit sculpt',!!ctx.s.custom,v=>ctx.edit(s=>s.custom=v,'commit',{panel:true})),
        tool('Info','Additional shaping after the Creator fit',()=>ctx.notify('Switches the Sculpt panel edits on or off. Measurements and torso controls stay active.'))))
    }
    if(ctx.showRanges)panel.append(rangeTools(ctx))
    if(!ctx.file&&!ctx.s.prior&&!ctx.s.layers.length&&ctx.body.native?.identityNames&&Object.hasOwn(ctx.body.presets,ctx.s.preset))
      panel.append(regionalIdentity(ctx))
  }
  if(ctx.fixed){
    panel.append(note('This is a fixed compatibility body. Convert it to edit individual dimensions.'),
      div('pad',button('Fit parametric body',()=>ctx.convertFixed(),'UserRound','secondary fill')))
  }
  for(const [group,controls] of Object.entries(groupBy(ctx.body.controls))){
    const ids=controls.filter(c=>c.pinnable&&!c.diagnostic).map(c=>c.id)
    const pin=ids.length&&!ctx.fixed?tool('Pin','Pin '+group+' group',e=>{
      e.preventDefault();e.stopPropagation()
      pinSet(ctx,ids,!ids.every(k=>pinned(ctx.s,k)))
    },'pin group-pin'):null
    if(pin)ctx.watch(()=>{
      const n=ids.filter(k=>pinned(ctx.s,k)).length
      pressed(pin,n===ids.length);pin.classList.toggle('mixed',n>0&&n<ids.length)
      pin.title=(n===ids.length?'Release ':'Pin ')+group
    })
    const content=controls.map(c=>param(ctx,ctx.fixed?{...c,diagnostic:true}:c))
    if(epic&&!ctx.fixed&&group==='Global'&&ctx.body.native)content.splice(controls.findIndex(c=>c.id===27)+1,0,fatFit(ctx))
    if(group==='Diagnostics')content.unshift(info('Measured from the fitted model. These values follow the other parameters.'))
    const fields=epic&&!ctx.fixed&&['Upper Torso','Lower Torso'].includes(group)
      ?torsoPanel(ctx,content,pin,unitFactor,group==='Lower Torso'):content
    panel.append(section(ctx,group,fields,false,pin))
  }
  return panel
}

const groups={
  'Upper body':['head','posture','deltoid','armProfile','forearmProfile','hands'],
  'Torso':['abdomen','taper'],
  'Lower body':['contour','shinDefinition','ankles','length','feet','instep']
}
export function customBody(ctx){
  const enabled=ctx.s.custom
  const panel=div('param-body',div('pad',
    toggle('Apply Humanoit sculpt',enabled,v=>ctx.edit(s=>s.custom=v,'commit',{panel:true})),
    info('These offsets are applied after the Creator fit. Switching them off keeps your settings.')))
  if(!enabled)return panel
  const table=Object.fromEntries(localControls.map(([id,label,min=-100,max=100])=>[id,{id,label,min,max,unit:'%',step:1}]))
  for(const [group,ids] of Object.entries(groups))
    panel.append(section(ctx,group,ids.map(id=>component(ctx,table[id],s=>s.detail,{inspect:true})),group!=='Lower body'))
  if(ctx.s.detail.sections){
    if(ctx.s.detail.sections.surface){
      const sliders=surfaceControls.map(([id,label,min,max,unit='mm'])=>
        component(ctx,{id,label,min,max,unit,step:1,default:legacyDetail.sections.surface[id]},s=>s.detail.sections?.surface))
      sliders.push(button('Restore torso shaping',()=>ctx.edit(s=>{
        s.detail.sections.surface={...legacyDetail.sections.surface}
      },'commit',{panel:true}),'RotateCcw','secondary'))
      panel.append(section(ctx,'Torso shaping',sliders,true))
    }
    const rows=ctx.s.detail.sections.rows
    const index=Math.max(0,rows.findIndex(r=>r[0]===(ctx.sectionLevel??462)))
    const axes=['Width','Depth']
    const controls=axes.map(k=>component(ctx,{label:k+' influence',id:'section'+k,unit:'%',min:0,max:150,step:1,default:100},s=>s.detail))
    const local=axes.map((name,k)=>slider(ctx,{label:name+' adjustment',unit:'%',min:-30,max:30,step:.5},
      ()=>ctx.s.detail.sections.rows[index][k+1],
      (v,phase)=>ctx.edit(s=>s.detail.sections.rows[index][k+1]=v,phase),
      {saved:s=>s.detail.sections?.rows.find(r=>r[0]===rows[index][0])?.[k+1]??0}))
    const {units}=ctx.s.detail.sections
    const legacy=units===legacyDetail.sections.units
    const pick=select('Reference section',rows.map(([y],i)=>[String(i),legacy?sectionLabel(y):fmt(100*y/units,1)+'% from crown']),String(index),v=>{
      ctx.sectionLevel=rows[+v][0]
      ctx.panel(true)
    })
    const restore=button('Restore section',()=>ctx.edit(s=>{
      const level=s.detail.sections.rows[index][0]
      const original=(legacy?legacyDetail.sections:ctx.origin.state.detail.sections)?.rows.find(r=>r[0]===level)
      if(original)s.detail.sections.rows[index]=original.slice()
    },'commit'),'RotateCcw','secondary')
    panel.append(section(ctx,'Reference outline',[...controls,pick,...local,restore],true))
    panel.append(section(ctx,'Arm sections',[['armCap','Shoulder taper'],['forearmTaper','Forearm taper'],['wristTaper','Wrist taper']].map(
      ([id,label])=>component(ctx,{label,id,unit:'%',min:-30,max:30,step:.5},s=>s.detail)),false))
  }
  const profile=new Set(neckSections.map(([id])=>id))
  for(const name of ['Body profile','Neck profile','Landmark offsets']){
    const rows=Object.entries(sculptOffsets).filter(([id])=>
      (profile.has(id)?'Neck profile':id in profileOffsets?'Body profile':'Landmark offsets')===name)
    panel.append(section(ctx,name,rows.map(([id,[label,min,max]])=>
      slider(ctx,{label,id,min,max,step:.1,unit:'mm'},()=>ctx.s.detail.survey?.[id]??0,
        (v,p)=>ctx.edit(s=>(s.detail.survey??={})[id]=v,p),{inspect:true,saved:s=>s.detail.survey?.[id]??0})),false))
  }
  return panel
}
export function bodyBlend(ctx){
  if(ctx.s.engine==='epic')return nativeBlendPanel(ctx)
  return div('pad stack',info('Momentum has no body presets to blend.'))
}
export function surveyPanel(ctx){
  const panel=div('param-body')
  const tools=div('pad stack',titleRow('Standing measurements'),
    info('These values follow the current pose. The optional target is interpolated at 154 cm from AIST’s 1997–98 adult female sample.'))
  const compare=toggle('Show 154 cm survey targets',ctx.compareSurvey,v=>{ctx.compareSurvey=v;ctx.panel(true)})
  tools.append(compare)
  panel.append(tools)
  const rows=surveyReport(ctx.body,ctx.model)
  const fields=[]
  for(const [status,label] of [['direct','Measured'],['proxy','Estimated landmarks'],['unsupported','Unavailable']]){
    const table=div('read-table')
    const list=rows.filter(r=>r.status===status)
    for(const r of list){
      const value=span('number')
      const target=span('target')
      const el=div('read-row',span('metric-name',r.label),value,target)
      el.title=r.method;table.append(el)
      fields.push({id:r.id,value,target})
    }
    if(list.length)panel.append(section(ctx,label+' · '+list.length,table,status!=='unsupported'))
  }
  ctx.watch(()=>{
    const report=surveyReport(ctx.body,ctx.model)
    for(const {id,value,target} of fields){
      const r=report.find(row=>row.id===id)
      const unit=r.unit==='mm'?' mm':'°'
      value.textContent=r.value==null?'—':fmt(r.value,1)+unit
      target.textContent=ctx.compareSurvey&&r.target!=null?fmt(r.target,1):''
    }
  })
  return panel
}
