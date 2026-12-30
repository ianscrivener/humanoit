import {nixiePicker} from './nixie/picker.jsx'
import {button,component,div,info,section,toggle} from './ui.js'
import {defaultRimElevation,moods} from '../studio/rig-light.js'
import {keyDiameterLimit} from '../studio/close-light.js'
import {keyFlagControls} from '../studio/key-flag.js'

const source=s=>s.look
const hex=n=>'#'+n.toString(16).padStart(6,'0')

export function closeLightPanel(ctx){
  const look=ctx.s.look,spot=look.keySpot===true||look.fillSpot===true
  const rim=look.rimIndependent===true
  const strip=look.polishStrip===true
  // Keep a half-degree setting legible when switching back to broad lamps.
  const reflectionStep=value=>strip||Number.isFinite(value)&&!Number.isInteger(value) ? .5 : 1
  const target=()=>ctx.stage.orbit.target.toArray()
  const control=(id,label,min,max,value,unit,step=1)=>
    component(ctx,{id,label,min,max,default:value,unit,step},source)
  const tint=(id,label,lamp)=>nixiePicker(ctx,label,()=>{
    const s=ctx.s.look
    return s[id]??hex((moods[s.light]??moods.nocturne)[lamp][0])
  },(value,phase)=>ctx.edit(s=>s.look[id]=value,phase))
  const keyFlag=()=>[
    toggle('Key flag',look.keyFlag===true,on=>ctx.edit(s=>{
      if(on)s.look.keyFlag=true
      else delete s.look.keyFlag
    },'commit',{panel:true})),
    look.keyFlag===true&&[
      info('Shade part of the beam with a flag. Depth moves it inward and shift slides it sideways. Sizes use the beam diameter.'),
      ...keyFlagControls.map(c=>component(ctx,c,source)),
      nixiePicker(ctx,'Flag filter',()=>ctx.s.look.keyFlagColor??'#000000',
        (value,phase)=>ctx.edit(s=>s.look.keyFlagColor=value,phase)),
      info('Black blocks the light. White lets it through. A color filters the light behind the flag.')
    ]
  ]
  const spotlight=(role,name)=>{
    const flag=role+'Spot',point=role+'Target'
    const aim=()=>ctx.edit(s=>s.look[point]=target())
    const enable=toggle(name+' spotlight',look[flag]===true,on=>ctx.edit(s=>{
      if(on){
        s.look[flag]=true
        s.look[point]??=target()
      }else delete s.look[flag]
    },'commit',{panel:true}))
    return [enable,look[flag]===true&&[
      button('Aim '+role+' at view center',aim,'Focus','secondary fill'),
      role==='fill'&&control('fillAngle','Fill rotation',-180,180,45,'°',.5),
      role==='fill'&&control('fillElevation','Fill elevation',-30,80,25,'°',.5),
      control(role+'Distance',name+' distance',25,300,60,'cm',.5),
      role==='key'&&control('keyDiameter','Key diameter',0,keyDiameterLimit,0,'mm'),
      role==='key'&&info('A wider key softens cast shadows on skin. Contact stays sharp. Set the diameter to zero for the original shadow.'),
      control(role+'Cone',name+' beam angle',8,144,48,'°',.5),
      control(role+'Feather',name+' soft edge',0,100,12,'%'),
      role==='key'&&keyFlag()
    ],tint(role+'Color',name+' color',role)]
  }
  const reset=()=>ctx.edit(s=>{
    delete s.look.keyColor
    delete s.look.fillColor
    delete s.look.rimColor
    delete s.look.ambientColor
  })
  return div('',section(ctx,'Close-up lighting',[
    spot&&info('The aim stays fixed as you orbit. Center a new area and aim again to move a light.'),
    spotlight('key','Key'),spotlight('fill','Fill'),
    toggle('Independent rim',rim,on=>ctx.edit(s=>{
      if(on){
        // The first switch keeps the current lighting. Later switches
        // restore the separately authored direction and brightness.
        s.look.rimIndependent=true
        s.look.rimAngle??=s.look.lightAngle??0
        s.look.rimPower??=s.look.edgePower??100
      }else delete s.look.rimIndependent
    },'commit',{panel:true})),
    rim&&[
      control('rimAngle','Rim rotation',-180,180,0,'°',.5),
      control('rimElevation','Rim elevation',-80,80,defaultRimElevation,'°',.5),
      control('rimPower','Rim intensity',0,200,100,'%',.5),
      tint('rimColor','Rim color','edge')
    ],
    tint('ambientColor','Ambient color','hemi'),
    button('Use scene colors',reset,'RotateCcw','link')
  ],spot||rim),section(ctx,'Nail reflections',[
    control('polishPower','Nail reflections',0,200,0,'%'),
    info('Studio reflections follow the rounded surfaces of raised fingernails and toenails.'),
    toggle('Strip lights on fingernails',strip,on=>ctx.edit(s=>{
      if(on)s.look.polishStrip=true
      else delete s.look.polishStrip
    },'commit',{panel:true})),
    strip&&info('With the key spotlight on, the close strip follows its aim and distance.'),
    control('polishAngle','Reflection angle',-180,180,0,'°',reflectionStep(look.polishAngle)),
    control('polishElevation','Reflection height',-80,80,28,'°',reflectionStep(look.polishElevation)),
    control('polishSize','Reflection size',45,180,100,'%')
  ],look.polishPower>0),section(ctx,'Backdrop',[
    toggle('Solid backdrop',!!look.backdrop,on=>ctx.edit(s=>{
      if(on)s.look.backdrop='#181818'
      else delete s.look.backdrop
    },'commit',{panel:true})),
    look.backdrop&&nixiePicker(ctx,'Backdrop color',()=>ctx.s.look.backdrop,
      (value,phase)=>{
        const live=phase==='drag'&&!ctx.motion.active
        ctx.edit(s=>{
          s.look.backdrop=value
          if(live)ctx.stage.previewBackdrop(value)
        },phase,{scene:!live})
      })
  ],!!look.backdrop))
}
