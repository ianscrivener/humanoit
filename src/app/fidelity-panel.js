import {button,choose,colorPicker,component,div,info,pressed,row,section,select,titleRow,toggle,tool} from './ui.js'
import {previewBake} from './groom-preview.js'
import {groomInspectionPanel} from './groom-inspection.js'
import {appearanceControls} from '../portrait/complexion.js'
import {beardZones,beardPresets,browPresets,fuzzPresets,fidelityControls,fidelitySettings,fiberFinishFields} from '../portrait/fidelity-settings.js'

const fields=Object.fromEntries([...appearanceControls,...fidelityControls,
  {id:'browFill',label:'Brow fill',min:0,max:100,step:1,default:0}].map(c=>[c.id,c]))
const studio=s=>{s.look.shade='studio'}
const commit=(ctx,changes)=>ctx.edit(s=>{Object.assign(s.look,changes);studio(s)},'commit',{panel:true})

export function fidelitySwitch(ctx){
  const enabled=ctx.s.look.faceFidelity===true
  const illustrated=ctx.s.look.renderStyle==='anime'&&ctx.s.look.animeFace===true
  return div('pad stack',
    toggle('Face fidelity',enabled,value=>commit(ctx,{faceFidelity:value})),
    !enabled?info('Enable strand grooming, expression detail and close-up shading for the fitted face.'):
      illustrated?info('The illustrated face is active. Turn it off in Preview to inspect the fitted face.'):null)
}

const outputNotes={
  strands:'Export facial hair as ribbons in the GLB.',
  bake:'Flatten all facial hair onto the GLB skin except eyelashes, which keep their geometry.',
  hybrid:'Keep raised brows, selected hairs and lashes in 3D. Bake the remaining hairs onto skin.',
  both:'Keep ribbons in the GLB. Choose Face textures separately for the baked composite.',
  none:'Omit facial hair from mesh and texture exports.'
}
export function fiberPanel(ctx,palette,editShape){
  const look=ctx.s.look,settings=fidelitySettings(look)
  function presets(name,options){
    const buttons=choose(name,Object.keys(options),null,id=>commit(ctx,options[id]),'wrap')
    ctx.watch(()=>{
      for(const el of buttons.children){
        const patch=options[el.dataset.id]
        pressed(el,Object.entries(patch).every(([key,v])=>(ctx.s.look[key]??fields[key].default)===v))
      }
    })
    return buttons
  }
  function field(id,label=fields[id].label,extra={}){
    const c=fields[id]
    const control=component(ctx,{unit:'%',...c,label},s=>s.look,{
      aria:c.group?c.group+' '+label.toLowerCase():label,onSet:studio,places:c.step===.001?3:undefined,...extra
    })
    control.dataset.search=[c.group,id].join(' ')
    return control
  }
  function pigment(id,label){
    const control=colorPicker(ctx,label,palette,()=>ctx.s.look[id]??fields[id].default,
      (value,phase)=>ctx.edit(s=>{s.look[id]=value;studio(s)},phase))
    control.dataset.search=[fields[id].group,id].join(' ')
    return control
  }
  function menu(id,labels){
    const {label,options}=fields[id]
    const list=options.map((key,i)=>[key,labels?.[i]??String(key)])
    return row(label,select(label,list,settings[id],key=>commit(ctx,{[id]:options.find(v=>String(v)===key)})))
  }
  function finish(prefix){
    if(prefix==='mustache'&&settings.mustacheLinked)return []
    const name=fields[prefix+'Color'].group
    return [
      pigment(prefix+'Color',fields[prefix+'Color'].label),
      field(prefix+'Gray'),field(prefix+'GrayBrightness'),field(prefix+'Roughness'),
      section(ctx,'Pigment and dye',[
        field(prefix+'Melanin'),field(prefix+'Redness'),
        pigment(prefix+'DyeColor',name+' dye'),field(prefix+'Dye')
      ],false,null,prefix)
    ]
  }
  function linkFinish(linked){
    const changes={mustacheLinked:linked}
    // The first separate material starts at the linked appearance. Keep
    // previous independent edits available through any future relinking.
    if(!linked)for(const suffix of fiberFinishFields){
      const key='mustache'+suffix,source='beard'+suffix
      if(look[key]===undefined)changes[key]=look[source]??fields[source].default
    }
    commit(ctx,changes)
  }
  function shape(prefix){
    return section(ctx,'Shape and variation',
      ['Taper','Lift','Direction','Curl','Variation','RootShadow'].map(key=>field(prefix+key)),
      false,null,prefix)
  }
  // The link has its own control. Keep the −1 sentinel out of the drag
  // range, and rebuild after a reset that restores a saved link.
  function linked(id,linkLabel,fieldLabel,initial){
    const linked=(look[id]??-1)<0
    const link=toggle(linkLabel,linked,on=>commit(ctx,{[id]:on?-1:initial(ctx.s.look)}))
    if(linked)return link
    const group=id==='mustacheLengthMm'||id==='beardMustacheDensity'?'Mustache':'Beard'
    return [link,field(id,fieldLabel,{
      aria:group+' '+fieldLabel.toLowerCase(),
      bounds:()=>({min:0,max:fields[id].max}),
      restore:base=>ctx.edit(s=>{
        if(Object.hasOwn(base.look,id))s.look[id]=base.look[id]
        else delete s.look[id]
      },'commit',{panel:true})
    })]
  }
  return [
    div('pad stack',
      titleRow('Facial hair',tool('Focus','Frame face',()=>ctx.focus('head'))),
      row('Detail',choose('Hair detail',[['auto','Auto'],['low','Low'],['high','High']],settings.fiberQuality,
        value=>commit(ctx,{fiberQuality:value}))),
      field('fiberSeed'),
      menu('fiberDebug',['Shaded','Roots','Direction','Density','Visibility']),
      groomInspectionPanel(ctx),
      titleRow('Beard and mustache',tool('Focus','Frame mouth',()=>ctx.focus('mouth'))),
      presets('Beard preset',beardPresets),
      field('beardStubbleShade'),
      info('Set length to 0 mm for shaved roots. Set density to 0 to remove the roots too.'),
      look.faceGroomPhoto?button('Clear photo fit',()=>ctx.edit(s=>{delete s.look.faceGroomPhoto},'commit',{panel:true}),'X','secondary'):null),
    section(ctx,'Eyebrows',[
      presets('Eyebrow preset',browPresets),
      button('Shape and thickness',editShape,'','link'),field('browDensity'),field('browLength','Brow span'),field('browLengthMm'),field('browDiameterMm'),
      field('browFill'),field('browSoftness'),...finish('brow'),shape('brow')
    ],true),
    section(ctx,'Beard',[
      field('beardDensity'),field('beardLengthMm'),field('beardDiameterMm'),
      field('beardCheeks'),field('beardChin'),
      linked('beardSoulPatchDensity','Link soul patch to chin','Soul patch',s=>Math.round((s.beardDensity??0)*(s.beardChin??100)/100)),
      ...beardZones.map(zone=>{
        const key='beard'+zone
        return section(ctx,zone==='Sideburn'?'Sideburns':zone,[
          linked(key+'Density','Link '+zone.toLowerCase()+' density',zone+' density',
            s=>Math.round((s.beardDensity??0)*(zone==='Neck'?s.beardChin??100:s.beardCheeks??80)/100)),
          linked(key+'LengthMm','Link '+zone.toLowerCase()+' length',zone+' length',s=>s.beardLengthMm??1),
          field(key+'Direction'),field(key+'Swirl')
        ],false,null,key)
      }),
      ...finish('beard'),shape('beard')
    ]),
    section(ctx,'Mustache',[
      linked('beardMustacheDensity','Link density to beard','Density',s=>Math.round((s.beardDensity??0)*(s.beardMustache??85)/100)),
      (look.beardMustacheDensity??-1)<0?field('beardMustache','Coverage'):null,
      linked('mustacheLengthMm','Use beard length','Length',s=>Math.min(30,s.beardLengthMm??1)),
      field('mustacheDiameterMm'),field('mustacheCenterFill'),
      toggle('Use beard color and finish',settings.mustacheLinked,linkFinish),
      ...finish('mustache'),shape('mustache')
    ]),
    section(ctx,'Peach fuzz',[
      presets('Peach fuzz preset',fuzzPresets),
      field('fuzzDensity'),field('fuzzLengthMm'),field('fuzzDiameterMm'),...finish('fuzz'),shape('fuzz')
    ]),
    section(ctx,'Hair output',[
      menu('fiberOutput',['Strands','Bake onto skin','Strands + maps','None','Hybrid']),info(outputNotes[settings.fiberOutput]),
      settings.fiberOutput!=='none'&&[
        titleRow('Hair maps'),menu('fiberBakeGroup',['All','Beard','Mustache','Peach fuzz','Brows','Lashes']),
        menu('fiberBakeMode',['Both sides','Exterior','Interior']),field('fiberBakeReachMm'),
        field('fiberBakePadding'),menu('fiberRootSize'),field('fiberRootPixels'),
        button('Preview bake',()=>previewBake(ctx),'Columns2','secondary'),
        info('Use Face textures to export the selected group. The GLB includes all active groups.')
      ]
    ])
  ]
}
