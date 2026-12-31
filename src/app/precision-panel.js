import {smoothingPanel} from './face-smoothing.js'
import {lipTools,lipMaterialPanel} from '../lips/panel.js'
import {anatomy} from '../head/anatomy.js'
import {regionalPresets} from '../precision/region-presets.js'
import {button,choose,div,section,slider,titleRow,clamp} from './ui.js'
import {pointPanel} from './precision-points.js'
import {referencePanel} from './precision-reference.js'
import {gazePad,setGaze} from './gaze.js'
import './precision-panel.css'

const sides=['left','right']
const regions=['Skeleton','Tissue','Brows','Eyes','Nose','Lips','Cheeks','Chin','Outline','Upper jaw','Lower jaw','Head shape']
export function precisionState(ctx){
  return ctx.precision??={mode:'Regions',region:'Eyes',side:'Both',group:'Eyes',vertex:3896,mirror:true,photoOpacity:48,angle:'Front'}
}
export function startPrecision(ctx,requested){
  const ui=precisionState(ctx)
  if(regions.includes(requested))ui.region=requested
  if(['Reference','Points','Smooth'].includes(requested))ui.mode=requested
  ui.armSmooth=requested==='Smooth'
}
export function selectPrecision(ctx,region){
  const ui=precisionState(ctx)
  ui.mode='Regions';ui.region=region;ui.visitedPoints=false
  ctx.switchSub('Precision')
  frameRegion(ctx,region)
}
function frameRegion(ctx,region){
  if(region==='Eyes'){
    ctx.eyeSelection=precisionState(ctx).side.toLowerCase()
    ctx.focus('eyes')
  }else ctx.focus(region==='Lips'?'mouth':'head')
}

function setValue(s,side,id,value){
  const map=((s.head.anatomy??={})[side]??={})
  if(value)map[id]=value
  else delete map[id]
}
export function anatomyRows(ctx,controls,shapeEdit,side='Both'){
  return controls.map(({id,label,paired})=>{
    const active=paired||side==='Both'?sides:[side.toLowerCase()]
    const read=k=>ctx.s.head.anatomy?.[k]?.[id]??0
    const mean=()=>active.reduce((sum,k)=>sum+read(k),0)/active.length
    const gap=()=>active.length===2?Math.abs(read('left')-read('right'))*.5:0
    return slider(ctx,{id,label,min:-100,max:100,step:.5},mean,(v,phase)=>shapeEdit(id,phase,s=>{
      const diff=v-mean()
      for(const k of active)setValue(s,k,id,clamp(read(k)+diff,-100,100))
    }),{bounds:()=>({min:gap()-100,max:100-gap()}),disabled:()=>gap()>=100,
      saved:s=>active.map(k=>s.head.anatomy?.[k]?.[id]??0),
      restore:base=>ctx.edit(s=>active.forEach(k=>setValue(s,k,id,base.head.anatomy?.[k]?.[id]??0)))})
  })
}
function regionPanel(ctx,ui,shapeEdit,shapeRow){
  const {region,side}=ui
  const regionLabel=({Eyes:'Eye',Lips:'Lip',Cheeks:'Cheek'})[region]||region
  const controls=anatomy[region]
  const {apply,presets}=regionPresets(ctx,region,side)
  const frame=button('Frame '+region.toLowerCase(),()=>frameRegion(ctx,region),'Focus','link')
  const intro=div('pad stack',titleRow('Region',frame),
    choose('Shape region',regions,region,v=>{
      ui.region=v;ui.visitedPoints=false;ctx.panel();ctx.repaint()
      if(['eyes','mouth'].includes(ctx.crop))frameRegion(ctx,v)
    },'precision-grid'),
    region==='Lips'?lipTools(ctx):null,
    titleRow('Character’s side'),choose('Character side',['Both','Left','Right'],side,v=>{
      ui.side=v;ctx.panel(true)
      if(region==='Eyes'&&ctx.crop==='eyes')frameRegion(ctx,region)
    }),titleRow(region==='Lips'?'Lip shape presets':regionLabel+' presets',button('Defaults',()=>apply({}),'RotateCcw','link')),
    div('chip-grid',presets))
  const result=[intro]
  if(region==='Lips')result.push(
    section(ctx,'Mouth size and position',ctx.body.head.controls.filter(c=>c.group==='Mouth').map(shapeRow)),
    lipMaterialPanel(ctx))
  if(region==='Skeleton')result.push(div('pad bal-info','Set Open jaw or Shift jaw in Expression to see the pivot and glide controls in motion. Check the bite in profile after changing either jaw.'))
  if(region==='Tissue')result.push(div('pad bal-info','Under-cheek depth draws the skin inward below the cheekbone. Cheek pad lift shifts fullness toward the crest. Use Both to keep the current left–right difference.'))
  if(controls.some(c=>c.structural)){
    result.push(section(ctx,'Structure',anatomyRows(ctx,controls.filter(c=>c.structural),shapeEdit,side),true,null,region))
  }
  if(region==='Brows'){
    result.push(section(ctx,'Brow shape and thickness',anatomyRows(ctx,controls.filter(c=>c.groom),shapeEdit,side),true))
    result.push(div('pad',button('Color, density and softness',()=>{ctx.tabs.Hair='Brows & lashes';ctx.switchTab('Hair')},'','secondary fill')))
  }
  const adjustments=controls.filter(c=>!c.structural&&!c.groom)
  if(adjustments.length)result.push(section(ctx,region==='Brows'?'Brow movement and support':regionLabel+' adjustments',anatomyRows(ctx,adjustments,shapeEdit,side),true))
  if(region==='Eyes'){
    const pad=gazePad(()=>ctx.s.head.expression,(x,y,p)=>ctx.edit(s=>setGaze(s.head,x,y),p))
    ctx.watch(pad.refresh)
    result.push(section(ctx,'Gaze and motion',[pad.root,ctx.eyes.control]))
  }
  if(region==='Skeleton'||region.endsWith('jaw'))result.push(div('pad',button('Teeth and bite',()=>{ctx.featureTool='teeth';ctx.switchSub('Features')},'Smile','secondary fill')))
  return result
}
export function precisionPanel(ctx,balance,shapeEdit,shapeRow){
  const ui=precisionState(ctx)
  const tabs=choose('Precision tools',['Regions','Points','Smooth','Reference'],ui.mode,mode=>{
    ui.mode=mode;ctx.adding=false
    ui.armSmooth=mode==='Smooth'
    if(mode==='Points'){
      ctx.eyes.set('off')
      if(['Eyes','Nose','Lips'].includes(ui.region)&&!ui.visitedPoints){
        ui.group=ui.region;ui.vertex={Eyes:3896,Nose:17088,Lips:6135}[ui.group]
      }
      ui.visitedPoints=true
    }
    ctx.panel();ctx.repaint()
  })
  const header=div('pad stack',balance.root,
    titleRow('Precision',button('Face files',()=>ctx.faceFiles(),'FolderOpen','link')),tabs)
  const contents=ui.mode==='Regions'?regionPanel(ctx,ui,shapeEdit,shapeRow):
    ui.mode==='Points'?pointPanel(ctx,ui):ui.mode==='Smooth'?smoothingPanel(ctx,ui):referencePanel(ctx,ui)
  return div('param-body precision-panel',header,contents)
}

export function regionPresets(ctx,region,side){
  const controls=anatomy[region]
  const apply=values=>ctx.edit(s=>{
    for(const {id,paired} of controls){
      for(const k of paired||side==='Both'?sides:[side.toLowerCase()])setValue(s,k,id,values[id]??0)
    }
  })
  const presets=Object.entries(regionalPresets[region]).map(([name,values])=>
    button(name,()=>apply(values),'','chip','Replace '+region.toLowerCase()+' on '+(side==='Both'?'both sides':'the character’s '+side.toLowerCase())))
  return {apply,presets}
}
