import {qualityPanel} from './quality-panel.js'
import {closeLightPanel} from './close-light-panel.js'
import {backgroundPanel} from './background-panel.js'
import {sceneLightingMode,setSceneLightingMode,setLightRigPreset} from './scene-light.js'
import {moods,defaultKeyElevation,localLights} from '../studio/rig-light.js'
import {div,h,span,choose,toggle,info,section,component,colorPicker,pressed} from './ui.js'

const look=s=>s.look

export function scenePanel(ctx,panel=div('param-body')){
  const s=ctx.s,mode=sceneLightingMode(s.look)
  panel.append(qualityPanel(ctx),
    div('pad scene-mode-bar',choose('Scene lighting',['Light rig','Background'],mode,value=>setSceneLightingMode(ctx,value),'scene-modes')))
  if(mode==='Background'){
    panel.append(backgroundPanel(ctx))
    return panel
  }
  const options=Object.entries(moods).filter(([id])=>id!=='none').map(([id,m])=>{
    const chip=h('button','mood',span('lamp'),span('',m.name))
    chip.firstChild.style.background=m.bg
    chip.onclick=()=>setLightRigPreset(ctx,id)
    return pressed(chip,id===s.look.light)
  })
  const params=[
    ['lightAngle','Light rotation',-180,180,0,'°'],['keyElevation','Key elevation',-30,80,moods[s.look.light]?.elevation??defaultKeyElevation,'°'],
    ['exposure','Exposure',-2,2,0,'EV',.05],['keyPower','Key light',0,200,100,'%'],
    ['keyShadow','Key shadow strength',0,100,76,'%'],
    ['keyWarmth','Key warmth',-100,100,0,'%'],['fillPower','Fill light',0,200,100,'%'],
    ['edgePower',s.look.rimIndependent===true?'Back light':'Rim light',0,200,100,'%'],
    ['ambientPower','Ambient light',0,200,100,'%']
  ].map(([id,label,min,max,v,unit,step=1])=>component(ctx,{id,label,min,max,unit,step,default:v},look))
  panel.append(div('pad stack',div('mood-grid',options),params,
    toggle('Ground shadow',s.look.floor!==false,v=>ctx.edit(s=>s.look.floor=v))),closeLightPanel(ctx))
  const tints=['#ffb277','#ffd4ac','#ffebd9','#ffffff','#e4efff','#c8e5ff','#b3cbff']
  for(const {label,color,controls} of localLights){
    const rows=controls.map(c=>component(ctx,c,look,{aria:label+' '+c.label.toLowerCase()}))
    panel.append(section(ctx,label,[
      info('Move the light in the scene. Set intensity to zero to turn it off.'),
      ...rows,colorPicker(ctx,'Light color',tints,()=>ctx.s.look[color]??'#ffffff',
        (value,phase)=>ctx.edit(s=>s.look[color]=value,phase))
    ]))
  }
  return panel
}
