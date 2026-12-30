import {groomMismatch,bindGroom} from '../portrait/fiber-recipe.js'
import {hasClothing} from '../clothing/visibility.js'
import {toeOutline} from './toe-outline.js'
import {footTestsPanel} from './foot-tests.js'
import {nailControlAvailable,nailSupport} from '../extremities/nails.js'
import {footContactSupport} from '../extremities/foot-contact.js'
import {responseDefaults} from '../extremities/foot-response.js'
import {liftButtons,footStudies,restPanel} from './foot-identity.js'
import {footDetailPanel,resetFootSurface,copyFootSurface} from './foot-detail-panel.js'
import {handDetailPanel,resetHandSurface,copyHandSurface} from './hand-detail-panel.js'
import {handLibrary} from './hand-library.js'
import {clothingPanel,garmentLibrary} from '../clothing/panel.js'
import {freeMove} from '../posing/ik.js'
import {supportLocks} from './support-locks.js'
import {precisionState} from './precision-panel.js'
import {boneLabel,writeJoint} from './pose-gizmo.js'
import {propertyReadout} from './inspector.js'
import {nixiePicker} from './nixie/picker.jsx'
import {Color} from 'three'
import {creatorOn,skinFor} from '../skin/creator.js'
import {defaults} from '../portrait/complexion.js'
import {copyDigitValue,restoreKeys,restoreNailPolish} from './reset.js'
import {faceFidelityStudy} from '../content/face-fidelity.js'
import {naturalHandNails,naturalFootNails} from '../content/nail-looks.js'
import {groomBrushPanel} from './groom-brush.js'
import {fidelitySwitch,fiberPanel} from './fidelity-panel.js'
import {lashPanel} from './dental-panel.js'
import {makeupPanel} from './makeup-panel.js'
import {measurePanel} from './digit-measure.js'
import {contactInspector} from './contact-inspector.js'
import {texturePanel} from './texture-panel.js'
import {qualityPanel} from './quality-panel.js'
import {closeLightPanel} from './close-light-panel.js'
import {templateFor} from '../posing/templates.js'
import {div,h,span,button,tool,choose,toggle,select,row,titleRow,info,slider,section,component,groupBy,picker,colorPicker,pressed,fmt,attr} from './ui.js'
import {hairPanel} from '../hair-studio/panel.js'
import {skinPanel} from '../skin/panel.js'
import {appearanceControls} from '../studio/fabric.js'
import {moods,defaultKeyElevation,localLights} from '../studio/rig-light.js'
import {wardrobeItems} from '../wardrobe/index.js'
import {digitControls,digitPresets} from '../extremities/index.js'
import {project,lookFor,poseChoices,poseLabels} from './models.js'
import {transferPose} from './transfer-pose.js'
const hair=['#161618','#352729','#583c35','#7b4731','#975b3d','#ce9c67','#d7c4a7','#d3d1ca']
const fabric=['#242431','#474e5d','#755a78','#557777','#294a64','#8c374b','#c89e76','#e5dfd7']
const lipColors=['#be826b','#ae6f62','#af565f','#903b48','#9a2342','#932735','#793641','#744a46']
const palette={
  browColor:hair,lipColor:lipColors,lipLowerColor:lipColors
}
const studio=s=>{s.look.shade='studio'}
const outfit=s=>{studio(s);s.look.clothing=true}
const look=s=>s.look
function polishControls(ctx,nail='Toenail'){
  const creator=creatorOn(ctx.s.look)
  const label=creator?nail:'Nail'
  const color=nail+'TintColor',strength=nail+'TintIntensity'
  const skin=s=>skinFor(s.look,s.preset).Skin
  const read=()=>creator?'#'+new Color().fromArray(skin(ctx.s)[color]).getHexString():ctx.s.look.nailColor??defaults.nailColor
  const intensity=s=>creator?skin(s)[strength]*100:s.look.nailTint??defaults.nailTint
  const set=(s,v)=>{
    if(creator)skin(s)[strength]=v/100
    else s.look.nailTint=v
  }
  const paint=(hex,phase)=>ctx.editPolish(s=>{
    if(creator)skin(s)[color]=[...new Color(hex).toArray(),1]
    else s.look.nailColor=hex
    // Some presets often start with invisible polish.
    set(s,intensity(s)||100)
  },phase)
  return [
    nixiePicker(ctx,label+' color',read,paint),
    slider(ctx,{label:label+' polish',min:0,max:100,step:1,unit:'%'},()=>intensity(ctx.s),
      (v,phase)=>ctx.editPolish(s=>set(s,v),phase),{saved:intensity})
  ]
}
export function stylePanel(ctx){
  const s=ctx.s,epic=s.engine==='epic'
  if(epic&&ctx.tab==='Clothing'&&ctx.sub==='Library')return garmentLibrary(ctx)
  const panel=div('param-body')
  const visible=ctx.tab==='Clothing'?outfit:studio
  const field=(id,label,min=0,max=100,init=0,unit='%')=>component(ctx,{id,label,min,max,step:1,unit,default:init},look,{onSet:visible})
  const set=(key,v)=>ctx.edit(s=>{s.look[key]=v;visible(s)},'commit',{panel:true})
  const style=(id,label,colors)=>picker(ctx,id,label,colors,visible)
  if(ctx.tab==='Clothing'&&!epic&&hasClothing(s)&&s.look.clothing===false)panel.append(div('pad',button('Show clothing',()=>ctx.edit(outfit,'commit',{panel:true}),'Eye','secondary fill')))
  else if(ctx.tab!=='Clothing'&&ctx.s.look.shade!=='studio')panel.append(div('pad',button('View materials',()=>ctx.edit(visible,'commit',{panel:true}),'Eye','secondary fill')))
  if(ctx.sub==='Makeup')return makeupPanel(ctx)
  if(ctx.sub==='Skin'){
    if(ctx.s.look.shade!=='studio'){
      if(epic)panel.append(fidelitySwitch(ctx))
      return panel
    }
    ctx.skinInspector=skinPanel({ctx,
      packages:()=>ctx.preferences('packages'),
      saved:()=>ctx.origin.state.look,resetLabel:()=>ctx.resetLabel,
      stage:ctx.stage,view:ctx.view,read:()=>ctx.s.look,base:()=>ctx.library?.get(ctx.s.preset)?.look?.skin||lookFor(ctx.s.preset,ctx.s.engine).skin,
      focus:id=>ctx.focus(id),onMacro:()=>{if(ctx.isolatedHands)ctx.crop='head'},open:ctx.open,
      change:(fn,phase)=>ctx.edit(s=>{
        const lastSkin=s.look.skin
        fn(s.look)
        ctx.stage.figure.surface.update(s.look)
        if(s.look.faceFidelity===true&&s.look.eyeSource==='creator'&&s.look.skin!==lastSkin)
          ctx.stage.figure.portrait?.previewEyes(s.look)
        ctx.stage.render()
      },phase,{scene:false})
    })
    ctx.watch(ctx.skinInspector.refresh)
    if(creatorOn(ctx.s.look))ctx.skinInspector.root.prepend(info('This project uses a retired skin library. Its original settings are preserved. The preview uses procedural skin.'))
    if(epic)ctx.skinInspector.root.prepend(fidelitySwitch(ctx))
    return ctx.skinInspector.root
  }
  if(ctx.sub==='Textures'){panel.append(texturePanel(ctx));return panel}
  if(ctx.sub==='Materials'){
    const groups=groupBy(appearanceControls.filter(c=>c.group!=='Skin'&&(c.id!=='lipWetness'||s.look.faceFidelity===true)))
    for(const [key,list] of Object.entries(groups)){
      if(key==='Beard'&&!epic)continue
      if(epic&&s.look.faceFidelity===true&&['Brows','Beard'].includes(key)){
        if(key==='Brows')panel.append(div('pad',button('Edit facial hair',()=>ctx.switchTab('Hair',false,'Brows & lashes'),'Scissors','secondary fill')))
        continue
      }
      if(key==='Nails'){
        const fields=creatorOn(s.look)?[...polishControls(ctx,'Fingernail'),...polishControls(ctx)]:polishControls(ctx)
        panel.append(section(ctx,key,fields))
        continue
      }
      if(key==='Eyes'){
        panel.append(div('pad',button('Iris, pupil and cornea',()=>ctx.switchTab('Eyes',false,'Iris'),'Eye','secondary fill')))
        continue
      }
      const rows=list.map(c=>c.type==='color'?style(c.id,c.label,palette[c.id]||hair):component(ctx,c,look,{onSet:visible}))
      panel.append(section(ctx,key,rows,key==='Brows'))
    }
    return panel
  }
  if(ctx.sub==='Hairstyle')return hairPanel(ctx,hair)
  if(ctx.sub==='Brows & lashes'){
    const editShape=()=>{
      Object.assign(precisionState(ctx),{mode:'Regions',region:'Brows'})
      ctx.switchTab('Face',false,'Precision')
    }
    if(epic){
      const open=()=>ctx.task('Opening stubble study…',async()=>{
        const state=faceFidelityStudy(project('neutral'),ctx.body)
        if(!await ctx.replace(state,{newProject:true,tab:'Hair',sub:'Brows & lashes'}))return
        ctx.origin.study='face-fidelity'
        ctx.files.remember()
        ctx.focus('head',false)
      })
      const controls=fidelitySwitch(ctx)
      controls.append(button('Open stubble study',open,'FilePlus2','link','Open an editable portrait in a new project tab'))
      panel.append(controls)
    }
    if(epic&&s.look.faceFidelity===true){
      const mismatch=groomMismatch(s.look,ctx.body)
      if(mismatch){
        const rebind=()=>ctx.edit(s=>bindGroom(s.look,ctx.body,{discardStaleSites:true}),'commit',{panel:true})
        panel.append(div('pad stack',
          info(mismatch+' Rebind to restore brush strokes and spatial photo grids. Check the result and use Undo to restore the original groom.'),
          button('Rebind groom',rebind,'RotateCcw','secondary')))
      }else panel.append(groomBrushPanel(ctx))
      panel.append(...fiberPanel(ctx,hair,editShape),lashPanel(ctx))
      return panel
    }
    panel.append(div('pad stack',titleRow('Eyebrows',epic?button('Shape and thickness',editShape,'','link'):null),style('browColor','Brow color',hair),
      field('browDensity','Density',0,100,68),epic?field('browFill','Brow fill'):null,
      field('browLength','Brow length'),field('browSoftness','Brow softness')),lashPanel(ctx))
    if(epic)panel.append(div('pad stack',titleRow('Facial hair'),
      info('Lower chin coverage for sparse stubble. Set mustache density independently or use −1 to follow beard density and linked coverage. Use the fitted head in Realistic or Anime fill. Saved in projects only. Mesh exports omit facial hair.'),
      style('beardColor','Beard color',hair),
      ...appearanceControls.filter(c=>c.group==='Beard'&&c.type==='range').map(c=>component(ctx,c,look,{onSet:visible}))))
    return panel
  }
  if(ctx.sub==='Scene'){
    const options=Object.entries(moods).map(([id,m])=>{
      const chip=h('button','mood',span('lamp'),span('',m.name))
      chip.firstChild.style.background=m.bg
      chip.onclick=()=>ctx.edit(s=>s.look.light=id,'commit',{panel:true})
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
    panel.append(qualityPanel(ctx),div('pad stack',titleRow('Light rig'),div('mood-grid',options),params,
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
  const slot=(key,label)=>{
    const item=ctx.s.attachments[key]
    // Retired meshes are editable while worn by an older project.
    const choices=wardrobeItems[key].filter(option=>option.id==='none'||option.id===s.look[key])
    if(item)choices.push({id:'custom',name:item.name})
    const list=choices.length>1?[select(label,choices,s.look[key],v=>set(key,v))]:[]
    const current=s.look[key]
    const footer=div('split',button('Import GLB',()=>ctx.addGarment(key),'Upload','link'))
    if(item)footer.append(button('Remove file',()=>ctx.removeGarment(key),'X','link'))
    if(current!=='none'&&current!=='custom'){
      if(key==='outer')list.push(field('outerFit','Ease',-100,100))
      if(key==='bottom')list.push(field('bottomFit','Ease',-100,100),field('bottomLength','Length',-100,100))
      if(key==='head')list.push(style('scarfColor','Scarf',fabric))
    }
    if(key==='bottom'&&current==='none'&&s.look.skirt){
      list.push(toggle('Pleated overskirt',s.look.skirt,v=>set('skirt',v)))
      list.push(field('skirtLength','Length',-100,100))
    }
    list.push(footer)
    return section(ctx,label,list,true)
  }
  // Old mesh garments still use these colors. Empty slots have no fabric.
  const {outer,bottom,head,skirt}=s.look
  if(epic&&(outer==='warmup'||bottom==='trousers'||bottom==='longskirt'||head==='scarf'||skirt)){
    panel.append(div('pad stack',outer==='warmup'&&style('top','Top',fabric),
      (bottom==='trousers'||bottom==='longskirt'||skirt)&&style('shorts','Bottom',fabric),style('trim','Trim',fabric)))
  }
  if(epic)panel.append(slot('outer','Outer layer'),slot('bottom','Bottom'),slot('head','Headwear'))
  if(!epic||s.look.stockings>0)panel.append(section(ctx,'Hosiery',[field('stockings','Opacity'),field('stockTop','Cuff height',0,100,54)],true))
  panel.append(section(ctx,'Fabric',[field('details','Weave',0,100,74)]))
  return epic&&ctx.tab==='Clothing'?clothingPanel(ctx,panel):panel
}
const sides=[['left','Left'],['both','Mirrored'],['right','Right']]
export const overallSizes={
  Hands:[['hands','Hand size']],
  Feet:[['length','Foot length'],['feet','Foot width'],['instep','Instep'],['ankles','Ankle width']]
}
export function partsPanel(ctx){
  if(ctx.sub==='Measure')return measurePanel(ctx)
  const area=ctx.tab,pose=ctx.sub==='Pose',kind=pose?'pose':'shape'
  const surface=area==='Feet'&&!pose&&ctx.s.engine==='epic'
  const contact=area==='Feet'&&footContactSupport(ctx.runtime.root,ctx.s.engine)
  const hands=area==='Hands'&&!pose&&ctx.s.engine==='epic'
  const fingers=area==='Hands'
  const nail=fingers?'Fingernail':'Toenail',plate=fingers?'fingerPlate':'toePlate'
  const support=!pose&&nailSupport(ctx.runtime.root,fingers?'fingers':'toes',ctx.side)
  const subset=digitControls.filter(x=>x.area===area&&
    nailControlAvailable(ctx.runtime.root,ctx.side,x)&&(x.kind===kind||surface&&x.kind==='response'||
    !pose&&contact.status==='available'&&x.group==='Plantar response'))
  const read=id=>ctx.s.digits[ctx.side==='right'?'right':'left']?.[id]??ctx.s.digits[id]??responseDefaults[id]??0
  const put=(s,id,v)=>{
    const d=s.digits
    if(ctx.side==='both'){
      delete d.left[id];delete d.right[id]
      if(v===(responseDefaults[id]??0))delete d[id];else d[id]=v
    }else d[ctx.side][id]=v
  }
  const side=ctx.side
  const active=side==='both'?['left','right']:[side]
  const saved=(s,id)=>active.map(k=>s.digits[k]?.[id]??s.digits[id]??responseDefaults[id]??0)
  const restore=(fields,polish=false)=>ctx.edit(s=>{
    const base=ctx.origin.state
    if(polish)restoreNailPolish(s,base,nail)
    if(hands&&fields===subset)resetHandSurface(ctx,s)
    if(surface&&fields===subset){
      resetFootSurface(ctx,s)
      for(const k of active)restoreKeys(s.digits[k],base.digits[k],['relax'])
    }
    for(const {id} of fields){
      if(ctx.side==='both'){
        restoreKeys(s.digits,base.digits,[id])
        for(const k of active)restoreKeys(s.digits[k],base.digits[k],[id])
      }else copyDigitValue(s.digits,side,base.digits,side,id)
    }
  })
  function preset(values,fields=subset){
    ctx.edit(s=>{
      for(const {id} of fields){
        if(side!=='both'&&values[id]==null&&s.digits[id]==null)delete s.digits[side][id]
        else put(s,id,values[id]??0)
      }
    },'commit',{panel:true})
  }
  const laterality=choose('Edit side',sides,ctx.side,v=>{
    if(ctx.footLift.side&&v!=='both'&&ctx.footLift.side!==v)ctx.footLift.cancel()
    ctx.setDigitSide(v)
  })
  const panel=div('param-body')
  const top=div('pad stack',laterality,div('split',button('Focus '+(area==='Feet'?'foot':'hand'),()=>ctx.focus(area.toLowerCase()),'Focus','link'),
    button('Reset '+kind,()=>restore(subset),'RotateCcw','link')))
  if(ctx.side==='both')top.append(info('Each change applies to both sides. Other left and right values stay independent.'))
  else top.append(button('Copy to '+(ctx.side==='left'?'right':'left'),()=>ctx.edit(s=>{
    const to=ctx.side==='left'?'right':'left'
    if(hands)copyHandSurface(s,ctx.side,to)
    if(surface){
      copyFootSurface(s,ctx.side,to)
      restoreKeys(s.digits[to],s.digits[ctx.side],['relax'])
    }
    for(const {id} of subset)copyDigitValue(s.digits,to,s.digits,ctx.side,id)
  }),'FlipHorizontal2','secondary fill'))
  if(area==='Feet')top.append(liftButtons(ctx))
  if(contact&&(ctx.runtime.root?.soles?.motion||ctx.s.engine==='epic'))top.append(footTestsPanel(ctx,footContactSupport(ctx.runtime.root,ctx.s.engine,{motion:true})))
  if(surface)top.append(footStudies(ctx))
  if(hands)top.append(handLibrary(ctx))
  if(pose){
    const list=Object.entries(digitPresets).filter(([,p])=>p.area===area)
    top.append(div('chip-grid',list.map(([id,p])=>{
      const b=button(p.label,()=>preset(p.values),'','chip');b.dataset.id=id
      ctx.watch(()=>pressed(b,subset.every(c=>(p.values[c.id]??0)===read(c.id))))
      return b
    })))
  }
  panel.append(top)
  if(support&&support.status!=='available')panel.append(info(support.reason))
  if(hands)panel.append(handDetailPanel(ctx))
  if(surface)panel.append(toeOutline(ctx),restPanel(ctx))
  else if(area==='Feet')panel.append(restPanel(ctx))
  if(!pose)panel.append(section(ctx,'Overall size · both sides',overallSizes[area].map(([id,label])=>
    component(ctx,{id,label,min:-100,max:100,step:1,unit:'%'},s=>s.detail,{inspect:true,onSet:s=>s.custom=true})),true))
  const groups=Object.entries(groupBy(subset))
  // Surface the opt-in plate switch before the individual nail parameters.
  if(!pose){
    const priority=['Proportions','Toe gaps','Plantar response','Lower leg','Toe springs','Individual springs','Nails']
    const rank=group=>priority.includes(group)?priority.indexOf(group):priority.length
    groups.sort(([a],[b])=>rank(a)-rank(b))
  }
  for(const [group,fields] of groups){
    const reset=tool('RotateCcw','Reset '+group,e=>{
      e.preventDefault();restore(fields,group==='Nails')
    },'reset-section')
    const channels=['Red','Green','Blue'].map(channel=>plate+channel)
    const plateOff=()=>!saved(ctx.s,plate+'s').every(Boolean)
    const list=fields.filter(c=>!channels.includes(c.id)).map(c=>{
      if(c.id===plate+'Tint'){
        const current=()=>read(c.id)||channels.some(read)?
          '#'+channels.map(k=>Math.round(read(k)).toString(16).padStart(2,'0')).join(''):
          ctx.s.look.nailColor??defaults.nailColor
        const paint=(s,hex)=>channels.forEach((key,i)=>put(s,key,parseInt(hex.slice(1+i*2,3+i*2),16)))
        const color=nixiePicker(ctx,'Local plate color',current,(hex,phase)=>ctx.edit(s=>{
          paint(s,hex)
          if(!read(c.id))put(s,c.id,40)
        },phase),plateOff)
        const amount=slider(ctx,c,()=>read(c.id),(v,phase)=>ctx.edit(s=>{
          if(v&&!read(c.id)&&!channels.some(read))paint(s,current())
          put(s,c.id,v)
        },phase),{saved:s=>saved(s,c.id),restore:()=>restore(fields.filter(f=>f===c||channels.includes(f.id))),
          disabled:plateOff})
        return div('stack',color,amount,info('Local polish affects only the selected raised '+nail.toLowerCase()+'s. Set it to zero to use the shared polish.'))
      }
      if(c.id===plate+'s'){
        const control=toggle(c.label,read(c.id),v=>ctx.edit(s=>put(s,c.id,v?100:0),'commit'))
        const box=control.querySelector('input')
        ctx.watch(()=>{
          const values=saved(ctx.s,c.id)
          box.checked=values.every(Boolean)
          box.indeterminate=!box.checked&&values.some(Boolean)
        })
        return control
      }
      return slider(ctx,c,()=>read(c.id),(v,p)=>ctx.edit(s=>put(s,c.id,v),p),{
        inspect:{side,valid:()=>ctx.side===side},aria:group+' '+c.label,saved:s=>saved(s,c.id),restore:()=>restore([c]),
        disabled:contact&&contact.status!=='available'&&(group==='Plantar response'||c.id==='padCompression')?()=>true:
          c.plate||c.fingerPlate?plateOff:undefined,
        title:()=>(c.plate||c.fingerPlate)&&plateOff()?'Enable raised '+nail.toLowerCase()+'s in Nails':group+' · '+c.label
      })
    })
    if(group==='Plantar response')list.unshift(info('Raise pressure deformation to soften the heel, ball and toe pads under load.'))
    if(group==='Lower leg')list.unshift(info('Lengthen either head towards the ankle. Raise the soleus junction to expose more tendon. Fat padding softens the relief. Tissue stiffness is relative: 0% keeps the base response. Compare Sit on heels or a landing with Muscle response on. Knee response moves the kneecap relief and spreads a planted knee.'))
    if(group==='Toe springs')list.unshift(info('Raise spring response to let unloaded toes bend and flatten against the floor. Posed bends stay locked.'))
    if(group==='Individual springs')list.unshift(info('Each toe scales the resting curvature in Toe springs.'))
    if(group==='Toe gaps')list.unshift(info('Master and pair adjustments multiply from the resting gaps, limited to 0.25–2×. Contact can change the result.'))
    if(group==='Nails'){
      const scope=creatorOn(ctx.s.look)?fingers?'both hands':'both feet':'all fingernails and toenails'
      list.splice(1,0,...polishControls(ctx,nail),info('Polish applies to '+scope+'. '+(fingers?
        'Adjust the free edge, tilt and taper in each finger section.':'Adjust raised plates in each toe section. Hosiery hides the plates.')))
      const natural=fingers?naturalHandNails:naturalFootNails
      if(natural){
        // Per-digit nail controls live in the other sections, so the chip
        // covers every nail control rather than only this group.
        const nails=subset.filter(c=>c[fingers?'fingerPlate':'plate'])
        const chip=button(natural.name,()=>preset(natural.values,nails),'','chip',natural.description)
        chip.dataset.id=natural.id
        ctx.watch(()=>pressed(chip,nails.every(c=>saved(ctx.s,c.id).every(v=>v===(natural.values[c.id]??0)))))
        list.unshift(div('chip-grid',chip))
      }
      if(!fingers&&ctx.s.look.clothing!==false&&ctx.s.look.stockings>0)
        list.push(button('Remove hosiery',()=>ctx.edit(s=>{s.look.stockings=0},'commit',{panel:true}),'Eye','secondary fill'))
    }
    panel.append(section(ctx,group,list,['Gesture','Action','Palm','Sole','Thumb','Big toe','Nails'].includes(group),reset))
  }
  if(surface)panel.append(footDetailPanel(ctx))
  return panel
}
const spineGroups={
  'Pelvis & lower back':[['pelvis','Pelvic tilt'],['spine_01','Lower lumbar'],['spine_02','Upper lumbar']],
  'Rib cage':[['spine_03','Mid back'],['spine_04','Chest pitch'],['spine_05','Upper back']],
  'Neck & head':[['neck_01','Lower neck'],['neck_02','Upper neck'],['head','Head pitch']]
}
function poseTools(ctx){
  const show=toggle('Show skeleton',ctx.poseBones!==false,v=>{ctx.poseBones=v;ctx.repaint()})
  ctx.watch(()=>show.querySelector('input').checked=ctx.poseBones!==false)
  const mirror=toggle('Mirror edits',ctx.poseMirror,v=>{ctx.poseMirror=v;ctx.repaint()})
  mirror.title='Reflect movement and rotation across the body. Turn off to edit one side.'
  ctx.watch(()=>mirror.querySelector('input').checked=ctx.poseMirror)
  const tools=div('pad stack',div('split',show,mirror))
  if(ctx.sub==='Skeleton')tools.append(button('Joint visibility',()=>ctx.preferences('overlays'),'Settings','link'))
  tools.append(info('Drag a dot to pose. Select a bone, then drag its ring to twist. Shift-drag to edit one side.'))
  if(ctx.sub==='Skeleton'&&ctx.s.engine==='epic'&&ctx.model?.skin)tools.append(supportLocks(ctx))
  return tools
}
function posturePanel(ctx){
  const panel=div('param-body',poseTools(ctx))
  for(const [group,joints] of Object.entries(spineGroups)){
    const rows=joints.map(([joint,label])=>{
      const read=()=>ctx.s.angles[joint]?.[2]??0
      const set=(value,phase)=>ctx.edit(s=>{
        const [x,y]=s.angles[joint]??[0,0]
        if(x||y||value)s.angles[joint]=[x,y,value]
        else delete s.angles[joint]
      },phase)
      const saved=s=>s.angles[joint]?.[2]??0
      return slider(ctx,{label,unit:'°',min:-25,max:25,step:.1},read,set,{
        saved,tip:joint+' · local Z',
        bounds:()=>({min:Math.min(-25,read(),saved(ctx.origin.state)),max:Math.max(25,read(),saved(ctx.origin.state))})
      })
    })
    panel.append(section(ctx,group,rows,true))
  }
  panel.append(div('pad',button('Clear posture offsets',()=>ctx.edit(s=>{
    for(const [key] of Object.values(spineGroups).flat()){
      const [x,y]=s.angles[key]??[0,0]
      if(x||y)s.angles[key]=[x,y,0]
      else delete s.angles[key]
    }
  }),'RotateCcw','secondary fill')))
  return panel
}
export function posePanel(ctx){
  if(ctx.sub==='Posture')return posturePanel(ctx)
  if(ctx.sub==='Motion')return ctx.motion.panel()
  const s=ctx.s,epic=s.engine==='epic'
  const choices=poseLabels(s.engine)
  const panel=div('param-body',poseTools(ctx))
  if(ctx.sub==='Preview'){
    const cards=div('pose-cards')
    for(const [id,name] of poseChoices(ctx.body.poses)){
      const template=epic&&templateFor(id)
      const b=pressed(h('button','pose-card',poseIcon(id,template?.base),span('',template?.shortLabel??name)),s.pose===id)
      if(template)attr(b,{'aria-label':name,title:name})
      b.onclick=()=>ctx.setPose(id)
      cards.append(b)
    }
    const stack=div('pad stack',cards)
    if(epic&&s.pose==='sitting'&&ctx.motion.hasClip('Sitting'))stack.append(button('Play seated motion',()=>{
      ctx.creatorSequence=false
      ctx.switchTab('Pose',true,'Motion')
      ctx.motion.selectClip('Sitting')
    },'Play','primary fill'))
    if(epic)stack.append(component(ctx,{id:'amount',label:'Pose strength',unit:'%',min:0,max:100,step:1,default:100},s=>s))
    stack.append(toggle('Pose correctives',s.correctives,v=>ctx.edit(s=>s.correctives=v)))
    panel.append(stack)
    if(epic&&ctx.model?.skin)panel.append(transferPose(ctx))
  }
  if(ctx.sub==='Skeleton'){
    const tools=div('pad stack')
    const all=ctx.body.jointNames.map(k=>[k,k.replace(/_/g,' ')])
    const picker=select('Selected joint',[['','Select a joint'],...all],ctx.joint||'',v=>ctx.selectJoint(v||null),'joint-picker')
    const field=picker.querySelector('select')
    ctx.watch(()=>{if(field.value!==(ctx.joint||''))field.value=ctx.joint||''})
    tools.append(picker)
    panel.append(tools)
    if(epic&&ctx.model?.skin)panel.append(contactInspector(ctx))
  }
  if(epic){
    const groups={'Spine & neck':choices.slice(0,5),'Left side':choices.slice(5,13),'Right side':choices.slice(13)}
    for(const [key,list] of Object.entries(groups))panel.append(section(ctx,key,list.map(([id,name])=>angleGroup(ctx,id,name)),key==='Spine & neck'&&ctx.sub==='Preview'))
  }else panel.append(section(ctx,'Pose offsets',choices.map(([id,label])=>{
    const other=choices.find(([,name])=>name===label.replace(/^(Left|Right)/,side=>side==='Left'?'Right':'Left'))?.[0]
    return component(ctx,{id,label,min:-90,max:90,step:1,unit:'°'},s=>s.angles,{
      onSet(s,value){if(ctx.poseMirror&&other&&other!==id)s.angles[other]=value}
    })
  }),true))
  panel.append(div('pad',button('Clear pose offsets',()=>ctx.edit(s=>{ctx.supports?.clear();s.angles={};s.translations={};s.poseOffsets=null;delete s.poseGround;delete s.fittedArms;delete s.keepRootHeight;delete s.footContact},'commit',{panel:true}),'RotateCcw','secondary fill')))
  return panel
}
export function jointProperties(ctx,id,end=null){
  return {
    key:end?'bone:'+id+':'+end:'joint:'+id,icon:'Bone',
    title:end?boneLabel(id,end):freeMove(id)?id:poseLabels(ctx.s.engine).find(([key])=>key===id)?.[1]??id.replaceAll('_',' '),
    valid:()=>ctx.body.jointNames.includes(id)&&(!end||ctx.body.jointNames.includes(end)),
    release(){
      if(ctx.joint!==id||ctx.boneEnd!==end)return
      ctx.joint=ctx.boneEnd=null
      ctx.guides.paint()
      const picker=ctx.dom.editor.querySelector('.joint-picker select')
      if(picker)picker.value=''
    },
    render(watch){
      const controls=div('pad stack'),rotation=angleGroup(ctx,id,'Rotation · °','angles',watch)
      if(end)controls.append(rotation,info('Drag the ring to twist along the bone. The fields show local rotation.'))
      else if(freeMove(id))controls.append(angleGroup(ctx,id,'Translation · cm','translations',watch),rotation)
      else{
        const index=ctx.body.jointNames.indexOf(id)*3
        for(const [i,axis] of ['X','Y','Z'].entries())
          controls.append(propertyReadout(watch,'Position '+axis,()=>fmt(ctx.model.joints[index+i]*100,2)+' cm'))
        const remove=button('Remove old translation',()=>ctx.edit(s=>delete s.translations[id]),'RotateCcw','secondary small')
        watch(()=>remove.hidden=!ctx.s.translations[id])
        controls.append(remove,info('Drag the dot to move this joint within reach. Select a connecting bone to twist it.'),
          section(ctx,'Local angles',[rotation]))
      }
      return controls
    }
  }
}
function angleGroup(ctx,id,name,field='angles',watch=ctx.watch){
  const move=field==='translations',scale=move?100:1,limit=move?400:180
  const cells=div('axis-values')
  const reset=tool('RotateCcw','Reset '+name,()=>ctx.edit(s=>restoreKeys(s[field],ctx.origin.state[field],[id])),'reset-section')
  for(const [i,axis] of ['X','Y','Z'].entries()){
    const el=attr(h('input'),{type:'number','aria-label':name+' '+axis,min:-limit,max:limit,step:move?.1:1})
    const set=(v,phase)=>ctx.edit(s=>{
      const vector=[...(s[field][id]||[0,0,0])]
      vector[i]=Math.max(-limit,Math.min(limit,+v||0))/scale
      writeJoint(ctx,s,id,field,vector)
    },phase)
    el.onchange=()=>set(el.value,'commit')
    el.onkeydown=e=>{if(e.key==='Enter')el.blur()}
    el.onfocus=()=>el.select()
    watch(()=>{if(document.activeElement!==el)el.value=fmt((ctx.s[field][id]?.[i]||0)*scale,move?2:1)})
    const grip=span('axis-'+i,axis)
    grip.title='Drag horizontally'
    grip.onpointerdown=e=>{
      const start=e.clientX,v=+el.value;grip.setPointerCapture(e.pointerId)
      grip.onpointermove=evt=>set(v+Math.round(evt.clientX-start)*(move?.1:1),'drag')
      grip.onlostpointercapture=()=>{grip.onpointermove=null;set(el.value,'end')}
    }
    cells.append(div('axis-value',grip,el))
  }
  const row=div('axes',div('split',span('line-label',name),reset),cells)
  if(watch===ctx.watch){
    row.addEventListener('focusin',()=>{if(ctx.joint!==id)ctx.selectJoint(id)})
    row.addEventListener('click',()=>{if(ctx.joint!==id)ctx.selectJoint(id)})
  }
  return row
}
function poseIcon(id,base){
  const points={
    a:'4 22 9 12 15 12 20 22M12 12V24M7 35 12 24 17 35',
    t:'1 12H23M12 12V24M7 35 12 24 17 35',
    kawaii:'5 10 2 15 9 12 16 12 18 19 22 13M12 12V24M8 35 11 29 10 24H14L13 29 16 35',
    relaxed:'8 23 9 12H15L16 23M12 12V24M9 35 12 24 15 35',
    study:'7 23 9 12H15L17 23M12 12V24M10 35 12 24 14 35',
    contrapposto:'5 22 8 13 15 11 20 17 16 22M11 12 13 23M14 35 13 23 8 29 6 35',
    stride:'3 19 10 12 20 18M10 12 12 22M2 33 12 22 19 28 22 34',
    squat:'2 13H16M15 13 19 23M19 23 6 25 10 34M19 23 10 26 16 34',
    reach:'4 21 9 12 16 12 23 1M12 12 13 23M7 35 13 23 17 35'
  }
  const el=document.createElementNS('http://www.w3.org/2000/svg','svg')
  attr(el,{width:30,height:40,viewBox:'0 0 24 38',fill:'none',stroke:'currentColor','stroke-width':2.6,'stroke-linecap':'round','stroke-linejoin':'round'})
  el.innerHTML='<circle fill="currentColor" stroke="none" cx="'+(id==='squat'?15:12)+'" cy="6.2" r="3.4"/><path d="M'+(points[id]??points[base])+'"/>'
  return el
}
